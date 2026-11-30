const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const { socialDB } = require("../config/socialDb");
const GroupMessage = require("../models/social/GroupMessage");

const replyIndexes = new Set(["group_message_reply_source", "group_message_reply_author"]);

test("reply snapshot indexes bound unsend and account deletion scans without changing cleanup scope", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing query-plan benchmark outside isolated CI MongoDB");
  }
  const uri = "mongodb://127.0.0.1:27017/studyos_group_reply_query_plans_ci";
  const groupIds = Array.from({ length: 8 }, () => new Types.ObjectId());
  const source = new Types.ObjectId(), unrelated = new Types.ObjectId();
  const author = "ci-deleting-author";
  const scrubFilter = { groupId: groupIds[0], "replyTo.messageId": source };
  const deletionFilter = { "replyTo.userId": author };
  const scrubUpdate = { $set: {
    "replyTo.message": null, "replyTo.attachmentCount": 0, "replyTo.firstAttachmentName": null,
  } };
  const deletionUpdate = { $set: { replyTo: null } };
  let opened = false;

  async function createIndexes(includeReplyIndexes) {
    for (const [keys, options] of GroupMessage.schema.indexes()) {
      if (replyIndexes.has(options.name) === includeReplyIndexes) {
        await GroupMessage.collection.createIndex(keys, options);
      }
    }
  }
  async function measure(filter, update) {
    const [rows, explain] = await Promise.all([
      GroupMessage.collection.find(filter, { projection: { _id: 1 } }).toArray(),
      socialDB.db.command({
        explain: { update: GroupMessage.collection.name, updates: [{ q: filter, u: update, multi: true }] },
        verbosity: "executionStats",
      }),
    ]);
    return {
      ids: rows.map(row => String(row._id)).sort(),
      examined: explain.executionStats.totalDocsExamined,
      keys: explain.executionStats.totalKeysExamined,
    };
  }

  try {
    await socialDB.openUri(uri, { autoIndex: false, autoCreate: false });
    opened = true;
    await GroupMessage.createCollection();
    const records = [];
    for (const groupId of groupIds) {
      for (let i = 0; i < 1500; i++) {
        records.push({
          groupId, userId: "ci-other-" + i % 20, createdAt: new Date(1700000000000 + i * 1000),
          message: "Ordinary chat message", ...(i % 2 ? { replyTo: null } : {}),
        });
      }
      // Unrelated replies in all groups must be preserved.
      records.push({ groupId, userId: "peer", replyTo: {
        messageId: unrelated, userId: "someone-else", message: "Keep this",
      } });
    }
    // Include cross-room legacy references to prove unsend retains group scope.
    for (const [groupId, messageId, userId] of [
      [groupIds[0], source, author], [groupIds[0], source, author],
      [groupIds[1], source, author], [groupIds[2], unrelated, author],
    ]) {
      records.push({ groupId, userId: "peer", replyTo: {
        messageId, userId, message: "Quote to scrub", attachmentCount: 1, firstAttachmentName: "test.txt",
      } });
    }
    await GroupMessage.collection.insertMany(records);
    await createIndexes(false);
    const before = await Promise.all([measure(scrubFilter, scrubUpdate), measure(deletionFilter, deletionUpdate)]);
    assert.equal(before[0].ids.length, 2);
    assert.equal(before[1].ids.length, 4);

    await createIndexes(true);
    const after = await Promise.all([measure(scrubFilter, scrubUpdate), measure(deletionFilter, deletionUpdate)]);
    for (let i = 0; i < before.length; i++) {
      const label = i === 0 ? "Unsend reply cleanup" : "Account reply cleanup";
      assert.deepEqual(after[i].ids, before[i].ids, label + " scope changed");
      assert(before[i].examined >= 1000, label + " fixture did not exercise a historical scan");
      assert(after[i].examined <= before[i].examined / 10, label + " must examine at least 90% fewer docs");
      assert(after[i].keys <= 10, label + " must bound index scans to matching replies");
      console.info(label + ": " + before[i].examined + " -> " + after[i].examined +
        " documents examined; " + before[i].keys + " -> " + after[i].keys + " keys");
    }

    // Explain is non-mutating; now execute actual cleanup and verify scope.
    const scrubbed = await GroupMessage.collection.updateMany(scrubFilter, scrubUpdate);
    assert.equal(scrubbed.modifiedCount, 2);
    assert.equal(await GroupMessage.collection.countDocuments({ ...scrubFilter, "replyTo.message": null,
      "replyTo.attachmentCount": 0, "replyTo.firstAttachmentName": null }), 2);
    assert.equal(await GroupMessage.collection.countDocuments({
      groupId: groupIds[1], "replyTo.messageId": source, "replyTo.message": "Quote to scrub",
    }), 1);
    const deleted = await GroupMessage.collection.updateMany(deletionFilter, deletionUpdate);
    assert.equal(deleted.modifiedCount, 4);
    assert.equal(await GroupMessage.collection.countDocuments(deletionFilter), 0);
    assert.equal(await GroupMessage.collection.countDocuments({ "replyTo.message": "Keep this" }), groupIds.length);
    assert.equal(await GroupMessage.collection.countDocuments({}), records.length);
  } finally {
    if (opened) {
      await socialDB.dropDatabase();
      await socialDB.close();
    }
  }
});
