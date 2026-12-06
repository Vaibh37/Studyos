// Synthetic BSON and Mongoose hydration benchmark, no database connection.
// Each iteration pairs a reaction message read with a separate live-event
// membership read (reaction membership already used a lean projection).
// Run from the repository root: node server/scripts/benchmarkRealtimeChatReads.js
const { performance } = require("node:perf_hooks");
const assert = require("node:assert/strict");
const { Types, mongo: { BSON } } = require("mongoose");
const GroupMessage = require("../models/social/GroupMessage");
const GroupMember = require("../models/social/GroupMember");

const groupId = new Types.ObjectId();
const now = new Date("2026-12-01T12:00:00Z");
const message = {
  _id: new Types.ObjectId(), __v: 0, groupId, userId: "synthetic-author",
  displayName: "Synthetic sender", picture: "https://example.invalid/image.png",
  message: "m".repeat(2000),
  replyTo: { messageId: new Types.ObjectId(), userId: "synthetic-peer", message: "r".repeat(2000) },
  attachments: [{ storageKey: "synthetic/example.pdf", fileName: "example.pdf",
    mimeType: "application/pdf", uploadedBy: "synthetic-author", size: 1024, uploadedAt: now }],
  isUnsent: false, reactions: [], deletedFor: ["synthetic-outsider"], createdAt: now, updatedAt: now,
};
const membership = {
  _id: new Types.ObjectId(), __v: 0, groupId, userId: "synthetic-peer", role: "member",
  displayName: "Example student", picture: "https://example.invalid/image.png",
  lastReadAt: now, lastReadMessageId: message._id, joinedAt: now, createdAt: now, updatedAt: now,
};
const messageProjection = { _id: 1, groupId: 1, isUnsent: 1, reactions: 1, __v: 1 };
const memberProjection = { displayName: 1, picture: 1 };
const project = (record, fields) => Object.fromEntries(Object.keys(fields).map(key => [key, record[key]]));
const selectedMessage = project(message, messageProjection);
const selectedMember = project(membership, memberProjection);
const hydrateFull = () => ({
  member: GroupMember.hydrate(membership),
  message: GroupMessage.hydrate(message),
});
const hydrateSelected = () => ({
  member: selectedMember,
  message: GroupMessage.hydrate(selectedMessage, messageProjection),
});
const relevant = ({ member, message }) => ({
  groupId: String(message.groupId), messageId: String(message._id), reactions: [...message.reactions],
  isUnsent: message.isUnsent, displayName: member.displayName, picture: member.picture,
});
assert.deepEqual(relevant(hydrateFull()), relevant(hydrateSelected()));

const samples = { before: [], after: [] };
function sample(fn, iterations) {
  const start = performance.now();
  let consumed = 0;
  for (let i = 0; i < iterations; i++) {
    const { member, message } = fn();
    consumed += member.displayName.length + message.reactions.length + String(message.groupId).length;
  }
  assert(consumed > 0);
  return performance.now() - start;
}
sample(hydrateFull, 1000);
sample(hydrateSelected, 1000);
for (let i = 0; i < 7; i++) {
  const order = i % 2 ? ["after", "before"] : ["before", "after"];
  for (const key of order) samples[key].push(sample(key === "before" ? hydrateFull : hydrateSelected, 5000));
}
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log("Message BSON bytes:", BSON.calculateObjectSize(message), "->", BSON.calculateObjectSize(selectedMessage));
console.log("Membership BSON bytes:", BSON.calculateObjectSize(membership), "->", BSON.calculateObjectSize(selectedMember));
console.log("Median 5,000 paired message/live-membership reads (ms):", median(samples.before).toFixed(2), "->", median(samples.after).toFixed(2));
