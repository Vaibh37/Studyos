const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const StudySession = require("../models/StudySession");
const { loadDeskProgress, allowedDesk, DESK_DEFAULT } = require("../utils/studyDesk");

const indexName = "desk_verified_long_sessions_by_user";

test("partial desk progress index bounds verified-session count scans without changing unlocks", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing query-plan benchmark outside isolated CI MongoDB");
  }
  const uri = "mongodb://127.0.0.1:27017/studyos_desk_progress_query_plans_ci";
  const users = ["desk-none", "desk-three", "desk-capped", "desk-other"];
  const expected = [0, 3, 10, 2];
  const eligibleCounts = [0, 3, 14, 2];
  const now = new Date("2026-11-30T12:00:00Z");
  let opened = false;

  async function measure(userId) {
    // Same bounded count pipeline as the native driver's countDocuments.
    const pipeline = [
      { $match: { userId, verified: true, durationSeconds: { $gte: 1200 } } },
      { $limit: 10 },
      { $group: { _id: 1, n: { $sum: 1 } } },
    ];
    const [progress, explain] = await Promise.all([
      loadDeskProgress(userId),
      StudySession.collection.aggregate(pipeline).explain("executionStats"),
    ]);
    const stats = explain.executionStats || explain.stages?.find(stage => stage.$cursor)?.$cursor.executionStats;
    assert.ok(stats, "MongoDB must report execution stats for the bounded count");
    return { progress, docs: stats.totalDocsExamined, keys: stats.totalKeysExamined };
  }

  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
    opened = true;
    await StudySession.createCollection();
    const records = [];
    for (const [i, userId] of users.entries()) {
      const base = { userId, startedAt: now, endedAt: now, plannedMinutes: 20, subjectName: "Desk test" };
      // Most history is ineligible, including verified short sessions and
      // unverified/legacy long sessions. Exactly 1200 seconds qualifies.
      for (let n = 0; n < 4000; n++) records.push({ ...base, verified: true, durationSeconds: 1199 });
      for (let n = 0; n < 1000; n++) records.push({ ...base, verified: false, durationSeconds: 3600 });
      for (let n = 0; n < 1000; n++) records.push({ ...base, durationSeconds: 3600 });
      records.push({ ...base, verified: null, durationSeconds: 3600 });
      for (let n = 0; n < eligibleCounts[i]; n++) records.push({ ...base, verified: true, durationSeconds: 1200 + n });
    }
    await StudySession.collection.insertMany(records);
    const index = StudySession.schema.indexes().find(([, options]) => options.name === indexName);
    assert.ok(index, "desk index must be defined on the production model");
    for (const [keys, options] of StudySession.schema.indexes()) {
      if (options.name !== indexName) await StudySession.collection.createIndex(keys, options);
    }
    const before = await Promise.all(users.map(measure));
    assert.deepEqual(before.map(result => result.progress), expected);
    assert(before[0].docs >= 4000, "fixture must reproduce a long ineligible owner-history scan");
    assert(before[1].docs >= 4000, "a below-cap owner still has to scan all ineligible history");

    const [keys, options] = index;
    await StudySession.collection.createIndex(keys, options);
    const after = await Promise.all(users.map(measure));
    assert.deepEqual(after.map(result => result.progress), expected);
    for (const [i, userId] of users.entries()) {
      console.info(`${userId}: ${before[i].docs} -> ${after[i].docs} documents examined; ${before[i].keys} -> ${after[i].keys} keys; progress ${after[i].progress}`);
      assert.equal(after[i].docs, 0, "all desk eligibility fields should be covered");
      assert(after[i].keys <= 11, "bounded count must examine at most ten hits plus an index boundary");
    }
    // Actual count result still drives the same unlock rules.
    assert.equal(allowedDesk({ ...DESK_DEFAULT, accessory: "plant" }, after[0].progress).accessory, "books");
    assert.equal(allowedDesk({ ...DESK_DEFAULT, accessory: "plant" }, after[1].progress).accessory, "plant");
    assert.equal(allowedDesk({ ...DESK_DEFAULT, accessory: "bonsai" }, after[1].progress).accessory, "books");
    assert.equal(allowedDesk({ ...DESK_DEFAULT, accessory: "bonsai" }, after[2].progress).accessory, "bonsai");
    // Index membership updates when real verified sessions are inserted/deleted.
    const fresh = await StudySession.collection.insertOne({ userId: users[0], durationSeconds: 1200, verified: true });
    assert.equal(await loadDeskProgress(users[0]), 1);
    await StudySession.collection.deleteOne({ _id: fresh.insertedId });
    assert.equal(await loadDeskProgress(users[0]), 0);
  } finally {
    if (opened) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
});
