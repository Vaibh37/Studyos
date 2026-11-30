const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Task = require("../models/Task");
const StudySession = require("../models/StudySession");
const { leaderboardActivityFilters } = require("../utils/leaderboardActivityFilters");

const rankingIndexes = new Set([
  "leaderboard_sessions_by_user_start",
  "leaderboard_completed_tasks_by_user_date",
]);

test("weekly leaderboard predicates retain both legacy and verified eligibility", () => {
  const start = new Date("2026-11-23T12:00:00Z");
  const end = new Date("2026-11-30T12:00:00Z");
  const dateRange = { $gte: start, $lte: end };
  assert.deepEqual(leaderboardActivityFilters(["student-a"], start, end), {
    sessions: {
      userId: { $in: ["student-a"] },
      startedAt: dateRange,
      $or: [{ verified: true }, { createdAt: { $lt: new Date("2026-11-23T06:00:00Z") } }],
    },
    tasks: {
      userId: { $in: ["student-a"] },
      completed: true,
      $or: [
        { firstCompletedAt: dateRange },
        { firstCompletedAt: null, completedAt: dateRange },
      ],
    },
  });
});

test("ranking indexes bound historical scans without changing eligible records", async () => {
  // Never create fixtures or drop a database on a real StudyOS connection.
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing query-plan benchmark outside isolated CI MongoDB");
  }
  const uri = "mongodb://127.0.0.1:27017/studyos_leaderboard_query_plans_ci";
  const now = new Date("2026-11-30T12:00:00Z");
  const start = new Date("2026-11-23T12:00:00Z");
  const recent = new Date("2026-11-27T12:00:00Z");
  const old = new Date("2026-08-15T12:00:00Z");
  const authCutoffLegacy = new Date("2026-11-22T12:00:00Z");
  const users = Array.from({ length: 12 }, (_, n) => "query-ci-student-" + n);
  const ranked = users.slice(0, 4);
  const filters = leaderboardActivityFilters(ranked, start, now);
  let opened = false;

  // Deliberately use the native collection to prevent Mongoose hydration,
  // automatic indexes or schema hooks from altering this synthetic history.
  async function createSchemaIndexes(model, includeRanking) {
    for (const [keys, options] of model.schema.indexes()) {
      if (rankingIndexes.has(options.name) !== includeRanking) continue;
      await model.collection.createIndex(keys, { ...options });
    }
  }

  async function measure(model, filter, projection) {
    const query = () => model.collection.find(filter, { projection });
    const [rows, explain] = await Promise.all([
      query().toArray(),
      query().explain("executionStats"),
    ]);
    return {
      ids: rows.map(row => String(row._id)).sort(),
      examined: explain.executionStats.totalDocsExamined,
      keys: explain.executionStats.totalKeysExamined,
      returned: explain.executionStats.nReturned,
    };
  }

  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
    opened = true;
    await Promise.all([Task.createCollection(), StudySession.createCollection()]);
    const sessions = [], tasks = [];
    for (const userId of users) {
      for (let i = 0; i < 1000; i++) {
        const date = new Date(old.getTime() - i * 60_000);
        sessions.push({ userId, startedAt: date, endedAt: date, createdAt: date, verified: true, durationSeconds: 60 });
        tasks.push({ userId, completed: true, firstCompletedAt: date, completedAt: date, priority: "medium" });
      }
      sessions.push(
        { userId, startedAt: recent, endedAt: recent, createdAt: recent, verified: true, durationSeconds: 60 },
        { userId, startedAt: recent, endedAt: recent, createdAt: authCutoffLegacy, verified: false, durationSeconds: 60 },
        { userId, startedAt: recent, endedAt: recent, createdAt: recent, verified: false, durationSeconds: 60 },
      );
      tasks.push(
        { userId, completed: true, firstCompletedAt: recent, completedAt: recent, priority: "medium", scoredPriority: "medium" },
        { userId, completed: true, firstCompletedAt: null, completedAt: recent, priority: "low" },
        { userId, completed: true, completedAt: recent, priority: "high" },
        { userId, completed: true, firstCompletedAt: old, completedAt: recent, priority: "high" },
        { userId, completed: false, firstCompletedAt: recent, completedAt: null },
      );
    }
    await Promise.all([Task.collection.insertMany(tasks), StudySession.collection.insertMany(sessions)]);
    await Promise.all([createSchemaIndexes(Task, false), createSchemaIndexes(StudySession, false)]);

    const sessionProjection = { userId: 1, durationSeconds: 1, verified: 1, startedAt: 1, endedAt: 1, createdAt: 1 };
    const taskProjection = { userId: 1, completed: 1, completedAt: 1, firstCompletedAt: 1, priority: 1, scoredPriority: 1 };
    const [beforeTasks, beforeSessions] = await Promise.all([
      measure(Task, filters.tasks, taskProjection),
      measure(StudySession, filters.sessions, sessionProjection),
    ]);
    assert.equal(beforeTasks.returned, ranked.length * 3);
    assert.equal(beforeSessions.returned, ranked.length * 2);

    // Add only the new ranking indexes. The planner must select useful plans
    // without hints, matching production; never force an index on live traffic.
    await Promise.all([createSchemaIndexes(Task, true), createSchemaIndexes(StudySession, true)]);
    const [afterTasks, afterSessions] = await Promise.all([
      measure(Task, filters.tasks, taskProjection),
      measure(StudySession, filters.sessions, sessionProjection),
    ]);
    for (const [label, before, after] of [
      ["Tasks", beforeTasks, afterTasks],
      ["Focus sessions", beforeSessions, afterSessions],
    ]) {
      assert.deepEqual(after.ids, before.ids, label + " eligibility changed");
      console.info(label + ": " + before.examined + " -> " + after.examined +
        " documents examined; " + before.keys + " -> " + after.keys + " keys; " + after.returned + " results");
      assert(before.examined >= 1000, label + " fixture did not exercise historical scans");
      assert(after.examined <= before.examined / 10, label + " must examine at least 90% fewer documents");
      assert(after.keys <= 200, label + " must bound index scans to matching date ranges");
    }
  } finally {
    if (opened) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
});
