const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { socialDB } = require("../config/socialDb");
const LiveSession = require("../models/social/LiveSession");

const isolatedUri = "mongodb://127.0.0.1:27017/studyos_security_ci";
const duplicateKey = error => error.code === 11000;

// Do not inherit deployment credentials or target any existing database.
// Every database touched here has a random, test-only name.
test("LiveSession enforces one session per user with a single unique index", async () => {
  assert.equal(process.env.STUDYOS_TEST_MONGO_URI, isolatedUri,
    "Refusing LiveSession index test outside isolated CI MongoDB");
  const name = `studyos_live_index_ci_${randomUUID().replaceAll("-", "")}`;
  try {
    await socialDB.openUri(`mongodb://127.0.0.1:27017/${name}`, { serverSelectionTimeoutMS: 5000 });
    await LiveSession.init();
    const indexes = await LiveSession.collection.indexes();
    const userIndexes = indexes.filter(index => index.key.userId === 1 && Object.keys(index.key).length === 1);
    assert.equal(userIndexes.length, 1);
    assert.equal(userIndexes[0].name, "userId_1");
    assert.equal(userIndexes[0].unique, true);
    assert(indexes.some(index => index.key.groupId === 1));

    const groupId = new mongoose.Types.ObjectId();
    const differentGroup = new mongoose.Types.ObjectId();
    const attempts = await Promise.allSettled([
      LiveSession.create({ userId: "index-test-alice", groupId }),
      LiveSession.create({ userId: "index-test-alice", groupId: differentGroup }),
    ]);
    assert.equal(attempts.filter(attempt => attempt.status === "fulfilled").length, 1);
    const failures = attempts.filter(attempt => attempt.status === "rejected");
    assert.equal(failures.length, 1);
    assert.equal(failures[0].reason.code, 11000);
    await LiveSession.create({ userId: "index-test-bob", groupId });
    assert.equal(await LiveSession.countDocuments({ userId: "index-test-alice" }), 1);
    assert.equal(await LiveSession.countDocuments({}), 2);
  } finally {
    try {
      if (socialDB.readyState === 1 && socialDB.name === name) await socialDB.dropDatabase();
    } finally { await socialDB.close(); }
  }
});

test("legacy userId index can be converted in place without deleting sessions", async () => {
  assert.equal(process.env.STUDYOS_TEST_MONGO_URI, isolatedUri,
    "Refusing legacy index test outside isolated CI MongoDB");
  const name = `studyos_live_index_legacy_ci_${randomUUID().replaceAll("-", "")}`;
  const client = new mongoose.mongo.MongoClient(`mongodb://127.0.0.1:27017/${name}`, { serverSelectionTimeoutMS: 5000 });
  let db;
  try {
    await client.connect();
    db = client.db(name);
    const collection = db.collection("livesessions");
    const groupId = new mongoose.Types.ObjectId();
    await collection.createIndex({ userId: 1 });
    await collection.createIndex({ groupId: 1 });
    await collection.insertMany([{ userId: "legacy-alice", groupId }, { userId: "legacy-bob", groupId }]);
    const before = await collection.find().sort({ _id: 1 }).toArray();
    // A normal createIndex cannot upgrade the existing legacy index.
    await assert.rejects(collection.createIndex({ userId: 1 }, { unique: true }), error => error.code === 86 || error.code === 85);
    const modify = (index, extra = {}) => db.command({ collMod: "livesessions", index: { name: "userId_1", ...index }, ...extra });
    await modify({ prepareUnique: true });
    await assert.rejects(collection.insertOne({ userId: "legacy-alice", groupId }), duplicateKey);
    await modify({ unique: true }, { dryRun: true });
    await modify({ unique: true });
    // The repaired database accepts the exact index definition the model uses.
    await collection.createIndex({ userId: 1 }, { unique: true });
    assert.deepEqual(await collection.find().sort({ _id: 1 }).toArray(), before);
    const indexes = await collection.indexes();
    assert.equal(indexes.find(index => index.name === "userId_1").unique, true);
    assert(indexes.some(index => index.name === "groupId_1"));
    await assert.rejects(collection.insertOne({ userId: "legacy-bob", groupId }), duplicateKey);

    // Existing duplicates must stop conversion; never silently delete data.
    const conflicting = db.collection("conflicting_sessions");
    await conflicting.createIndex({ userId: 1 });
    await conflicting.insertMany([{ userId: "duplicate-user", groupId }, { userId: "duplicate-user", groupId }]);
    await db.command({ collMod: "conflicting_sessions", index: { name: "userId_1", prepareUnique: true } });
    await assert.rejects(db.command({ collMod: "conflicting_sessions", index: { name: "userId_1", unique: true }, dryRun: true }),
      error => error.codeName === "CannotConvertIndexToUnique");
    assert.equal(await conflicting.countDocuments({}), 2);
    await assert.rejects(conflicting.insertOne({ userId: "duplicate-user", groupId }), duplicateKey);
  } finally {
    try { if (db) await db.dropDatabase(); } finally { await client.close(); }
  }
});
