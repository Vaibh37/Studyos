#!/usr/bin/env bash
# Disposable CI drill only; NEVER pass a real database URI to this script.
set -euo pipefail
[[ "${STUDYOS_BACKUP_DRILL:-}" == isolated-ci-only ]] || { echo 'Refusing backup drill outside isolated CI'; exit 1; }
umask 077
# Hardcoded loopback MongoDB inside the dedicated ephemeral CI container.
base="mongodb://127.0.0.1:27017"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
prefix="studyos_drill_$(date +%s)_$$"

seed_study="$(cat <<'JS'
const subjectA = ObjectId("000000000000000000000001");
const subjectB = ObjectId("000000000000000000000002");
const when = ISODate("2026-01-01T12:00:00Z");
db.subjects.insertMany([
  { _id: subjectA, userId: "synthetic-a", name: "Math" },
  { _id: subjectB, userId: "synthetic-b", name: "Math" },
]);
db.subjects.createIndex({ userId: 1, createdAt: -1 });
db.notes.insertMany([
  { _id: ObjectId("000000000000000000000011"), userId: "synthetic-a", subjectId: subjectA, content: "synthetic only", pinned: true, updatedAt: when },
  { _id: ObjectId("000000000000000000000012"), userId: "synthetic-b", subjectId: subjectB, content: "synthetic only", pinned: false, updatedAt: when },
]);
db.notes.createIndex({ userId: 1, pinned: -1, updatedAt: -1 });
db.tasks.insertOne({ _id: ObjectId("000000000000000000000021"), userId: "synthetic-a", subjectId: subjectA, completed: true, completedAt: when, firstCompletedAt: when, scoredPriority: "high" });
db.tasks.createIndex({ userId: 1, firstCompletedAt: 1, completedAt: 1 }, { name: "leaderboard_completed_tasks_by_user_date", partialFilterExpression: { completed: true } });
db.focusruns.insertOne({ _id: ObjectId("000000000000000000000031"), userId: "synthetic-a", startedAt: when, expiresAt: new Date(Date.now() + 7 * 86400000), consumedAt: when, revokedAt: null });
db.focusruns.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
JS
)"

seed_social="$(cat <<'JS'
const group = ObjectId("000000000000000000000101");
const original = ObjectId("000000000000000000000111");
const reply = ObjectId("000000000000000000000112");
const when = ISODate("2026-01-01T12:00:00Z");
db.groups.insertOne({ _id: group, name: "Synthetic group", ownerId: "synthetic-a", inviteCode: "DRILLONLY", visibility: "private", memberCount: 2 });
db.groups.createIndex({ inviteCode: 1 }, { unique: true });
db.groupmembers.insertMany([
  { _id: ObjectId("000000000000000000000121"), groupId: group, userId: "synthetic-a", role: "owner", joinedAt: when },
  { _id: ObjectId("000000000000000000000122"), groupId: group, userId: "synthetic-b", role: "member", joinedAt: when, lastReadMessageId: original },
]);
db.groupmembers.createIndex({ groupId: 1, userId: 1 }, { unique: true });
db.groupmessages.insertMany([
  { _id: original, groupId: group, userId: "synthetic-a", message: "Synthetic attachment", attachments: [{ storageKey: "drill/object.txt", fileName: "object.txt", mimeType: "text/plain", size: 12, uploadedBy: "synthetic-a", uploadedAt: when }], deletedFor: ["synthetic-b"], createdAt: when },
  { _id: reply, groupId: group, userId: "synthetic-b", message: "Synthetic reply", replyTo: { messageId: original, userId: "synthetic-a", attachmentCount: 1 }, attachments: [], reactions: [{ emoji: "👍", userId: "synthetic-a", reactedAt: when }], createdAt: when },
]);
db.groupmessages.createIndex({ "attachments.storageKey": 1 }, { name: "group_message_attachment_storage_key", sparse: true });
db.groupmessages.createIndex({ groupId: 1, "replyTo.messageId": 1 }, { name: "group_message_reply_source", partialFilterExpression: { "replyTo.messageId": { $exists: true } } });
db.groupattachmentuploads.insertOne({ _id: ObjectId("000000000000000000000131"), groupId: group, userId: "synthetic-a", storageKey: "drill/object.txt", fileName: "object.txt", mimeType: "text/plain", size: 12, expiresAt: when, consumedAt: when });
db.groupattachmentuploads.createIndex({ storageKey: 1 }, { unique: true });
db.groupattachmentuploads.createIndex({ groupId: 1, userId: 1 });
JS
)"

verify_common="$(cat <<'JS'
function requireCheck(ok, message) {
  if (!ok) throw new Error(message);
}
function canonical(value) {
  return EJSON.stringify(value, null, 0, { relaxed: false });
}
function indexSpecs(collection) {
  // Preserve compound key order and compare metadata that affects behavior.
  return collection.getIndexes().map(i => ({
    name: i.name, key: i.key, unique: i.unique ?? false,
    sparse: i.sparse ?? false, expireAfterSeconds: i.expireAfterSeconds ?? null,
    partialFilterExpression: i.partialFilterExpression ?? null,
  })).sort((a, b) => a.name.localeCompare(b.name));
}
function compareDatabase(source, target, expected) {
  const names = Object.keys(expected).sort();
  requireCheck(canonical(source.getCollectionNames().sort()) === canonical(names), "Unexpected source namespaces");
  requireCheck(canonical(target.getCollectionNames().sort()) === canonical(names), "Unexpected restored namespaces");
  for (const name of names) {
    const src = source.getCollection(name);
    const dst = target.getCollection(name);
    const records = src.find().sort({ _id: 1 }).toArray();
    const restored = dst.find().sort({ _id: 1 }).toArray();
    requireCheck(records.length === expected[name], "Unexpected fixture document count: " + name);
    requireCheck(canonical(records) === canonical(restored), "BSON payload mismatch: " + name);
    requireCheck(canonical(indexSpecs(src)) === canonical(indexSpecs(dst)), "Index metadata mismatch: " + name);
  }
}
JS
)"

verify_study="$(cat <<'JS'
compareDatabase(source, db, { subjects: 2, notes: 2, tasks: 1, focusruns: 1 });
for (const note of db.notes.find().toArray()) {
  requireCheck(db.subjects.countDocuments({ _id: note.subjectId, userId: note.userId }) === 1, "Restored note ownership link is invalid");
}
const task = db.tasks.findOne();
requireCheck(db.subjects.countDocuments({ _id: task.subjectId, userId: task.userId }) === 1, "Restored task ownership link is invalid");
requireCheck(task.firstCompletedAt instanceof Date && task.scoredPriority === "high", "Leaderboard receipt fields missing");
requireCheck(db.tasks.getIndexes().some(i => i.name === "leaderboard_completed_tasks_by_user_date" && i.partialFilterExpression?.completed === true), "Partial task index missing");
requireCheck(db.focusruns.getIndexes().some(i => i.key.expiresAt === 1 && Number(i.expireAfterSeconds) === 0), "Focus run TTL index missing");
JS
)"

verify_social="$(cat <<'JS'
compareDatabase(source, db, { groups: 1, groupmembers: 2, groupmessages: 2, groupattachmentuploads: 1 });
const group = db.groups.findOne();
requireCheck(group.visibility === "private" && db.groupmembers.countDocuments({ groupId: group._id }) === group.memberCount, "Group count or visibility mismatch");
requireCheck(db.groupmembers.countDocuments({ groupId: group._id, userId: group.ownerId, role: "owner" }) === 1, "Owner membership missing");
const reply = db.groupmessages.findOne({ "replyTo.messageId": { $exists: true } });
const original = db.groupmessages.findOne({ _id: reply.replyTo.messageId, groupId: group._id });
requireCheck(original && original.deletedFor.includes("synthetic-b"), "Reply or message deletion state missing");
requireCheck(db.groupmembers.countDocuments({ groupId: group._id, lastReadMessageId: original._id }) === 1, "Read receipt link missing");
requireCheck(db.groupattachmentuploads.countDocuments({ groupId: group._id, storageKey: original.attachments[0].storageKey, consumedAt: { $type: "date" } }) === 1, "Attachment authorization metadata missing");
requireCheck(db.groupmessages.getIndexes().some(i => i.name === "group_message_attachment_storage_key" && i.sparse === true), "Sparse attachment index missing");
requireCheck(!db.groupattachmentuploads.getIndexes().some(i => i.expireAfterSeconds !== undefined), "Unexpected upload grant TTL index");
let rejected = false;
try {
  db.groupmembers.insertOne({ groupId: group._id, userId: group.ownerId, role: "member" });
} catch (error) {
  if (error.code !== 11000) throw error;
  rejected = true;
}
requireCheck(rejected, "Restored unique membership index did not reject duplicate");
requireCheck(db.groupmembers.countDocuments({ groupId: group._id }) === 2, "Duplicate changed member count");
JS
)"

for area in study social; do
  src="${prefix}_${area}"
  dst="${src}_restored"
  # Names are generated, and neither URI nor database may be overridden.
  mongosh "$base/$src" --quiet --norc --eval 'if (db.getCollectionNames().length !== 0) quit(1)' >/dev/null
  mongosh "$base/$dst" --quiet --norc --eval 'if (db.getCollectionNames().length !== 0) quit(1)' >/dev/null
  if [[ "$area" == study ]]; then
    seed="$seed_study"; verify="$verify_study"
  else
    seed="$seed_social"; verify="$verify_social"
  fi
  mongosh "$base/$src" --quiet --norc --eval "$seed" >/dev/null
  mongodump --uri="$base/$src" --archive="$work/$area.gz" --gzip >/dev/null 2>&1
  [[ -s "$work/$area.gz" ]]
  # Restore only the synthetic source namespace to a separate empty namespace.
  mongorestore --uri="$base" --archive="$work/$area.gz" --gzip --nsInclude="$src.*" --nsFrom="$src.*" --nsTo="$dst.*" --stopOnError >/dev/null 2>&1
  mongosh "$base/$dst" --quiet --norc --eval "const source = db.getSiblingDB('$src'); $verify_common $verify" >/dev/null
  echo "PASS isolated $area database dump/restore: BSON records, indexes and relationship integrity"
done
