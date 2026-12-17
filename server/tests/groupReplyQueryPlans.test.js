const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const { socialDB } = require("../config/socialDb");
const GroupMessage = require("../models/social/GroupMessage");

const { mongo: { BSON } } = require("mongoose");
const { buildReplySnapshot } = require("../utils/groupMessageReply");

function richMessage(groupId = new Types.ObjectId()) {
  return {
    _id: new Types.ObjectId(), groupId, userId: "author", displayName: "Author",
    message: "Synthetic source", isUnsent: false, deletedFor: ["hidden-user"],
    attachments: [{ fileName: "example.pdf", storageKey: "synthetic-key" }, {}],
    reactions: Array.from({ length: 400 }, (_, i) => ({
      emoji: "👍", userId: "synthetic-" + i, displayName: "Student " + i,
      picture: "https://example.invalid/" + "x".repeat(200), reactedAt: new Date(0),
    })),
    replyTo: { messageId: new Types.ObjectId(), message: "Nested reply", userId: "other" },
  };
}

test("reply preview reads only required fields while preserving authorization and legacy attachment counts", async () => {
  const row = richMessage();
  const oldFindOne = GroupMessage.findOne;
  let projection;
  GroupMessage.findOne = filter => {
    assert.equal(filter._id, String(row._id));
    assert.equal(filter.groupId, row.groupId);
    return {
      select(fields) { projection = fields; return this; },
      async lean() { return Object.fromEntries(Object.keys(projection).filter(key => Object.hasOwn(row,key)).map(key => [key,row[key]])); },
    };
  };
  const request = { groupId: row.groupId, userId: "reader", replyToMessageId: String(row._id) };
  try {
    const preview = await buildReplySnapshot(request);
    assert.deepEqual(preview, {
      messageId: row._id, userId: "author", displayName: "Author", message: row.message,
      attachmentCount: 2, firstAttachmentName: "example.pdf",
    });
    assert.deepEqual(Object.keys(projection).sort(),
      ["_id","userId","displayName","message","deletedFor","isUnsent","attachments"].sort());
    const before = BSON.calculateObjectSize(row);
    const after = BSON.calculateObjectSize(Object.fromEntries(Object.keys(projection).map(key => [key,row[key]])));
    assert(after < before / 100);
    console.info(`Synthetic source BSON: ${before} -> ${after} bytes (projection model; not network bytes)`);
    await assert.rejects(buildReplySnapshot({ ...request, userId: "hidden-user" }), /message you deleted/);
    row.isUnsent = true;
    await assert.rejects(buildReplySnapshot(request), /unsent message/);
    row.isUnsent = false;
    delete row.attachments;
    assert.deepEqual(await buildReplySnapshot(request), { ...preview, attachmentCount: 0, firstAttachmentName: null });
  } finally { GroupMessage.findOne = oldFindOne; }
});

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
    await socialDB.openUri(uri, { autoIndex: false, autoCreate: false, monitorCommands: true });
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

    // Use the real driver command, including legacy attachment subdocuments,
    // to verify projection and size reduction without touching production.
    const row = richMessage(groupIds[0]);
    await GroupMessage.collection.insertOne(row);
    const full = await GroupMessage.collection.findOne({ _id: row._id });
    const request = { groupId: row.groupId, userId: "reader", replyToMessageId: String(row._id) };
    const client = socialDB.getClient();
    const replies = [];
    const succeeded = event => {
      if (event.commandName === "find") replies.push(event.reply.cursor.firstBatch[0]);
    };
    client.on("commandSucceeded", succeeded);
    let preview;
    try { preview = await buildReplySnapshot(request); }
    finally { client.off("commandSucceeded", succeeded); }
    assert.deepEqual(preview, {
      messageId: row._id, userId: "author", displayName: "Author", message: row.message,
      attachmentCount: 2, firstAttachmentName: "example.pdf",
    });
    assert.equal(replies.length, 1);
    assert.equal(replies[0].reactions, undefined);
    assert.equal(replies[0].replyTo, undefined);
    assert(BSON.calculateObjectSize(replies[0]) < BSON.calculateObjectSize(full) / 100);
    await assert.rejects(buildReplySnapshot({ ...request, userId: "hidden-user" }), /message you deleted/);
    await assert.rejects(buildReplySnapshot({ ...request, groupId: groupIds[1] }), /not found/);
    await GroupMessage.collection.updateOne({ _id: row._id }, { $set: { isUnsent: true } });
    await assert.rejects(buildReplySnapshot(request), /unsent message/);

  } finally {
    if (opened) {
      await socialDB.dropDatabase();
      await socialDB.close();
    }
  }
});

test("skip reply snapshot storage reads for an empty reply selection", async () => {
  const old=GroupMessage.findOne;let reads=0;
  GroupMessage.findOne=()=>{reads++;throw Error("unexpected read")};
  try {assert.equal(await buildReplySnapshot({groupId:"g",userId:"u",replyToMessageId:"  "}),null);assert.equal(reads,0);}
  finally {GroupMessage.findOne=old;}
});

test("reject invalid reply identifiers before querying group storage", async () => {
  const old=GroupMessage.findOne;let reads=0;GroupMessage.findOne=()=>{reads++;throw Error("unexpected read")};
  try{await assert.rejects(buildReplySnapshot({groupId:"g",userId:"u",replyToMessageId:"not-an-id"}),error=>error.statusCode===400);assert.equal(reads,0);}
  finally{GroupMessage.findOne=old;}
});
