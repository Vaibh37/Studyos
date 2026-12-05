const test = require("node:test");
const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { createLeaderboardScorer, nodeScores, runWorker } = require("../utils/leaderboardBatch");

const date = new Date("2026-12-05T12:00:00Z");
const at = (day, hour = 0) => new Date(Date.UTC(2026, 10, 29 + day, hour));
const profiles = [{ userId: "synthetic-a", displayName: "Not sent" }, { userId: "synthetic-b" }];
const sessions = new Map([["synthetic-a", [
  { startedAt: at(0), durationSeconds: 10800 },
  { endedAt: at(0), durationSeconds: 10800 },
  { createdAt: at(0), durationSeconds: 10800 },
  { startedAt: at(6, 13), durationSeconds: 900 },
  { startedAt: at(6, 12), durationSeconds: 3660 },
  { startedAt: "bad", endedAt: at(1), durationSeconds: 120 },
  { startedAt: at(-1, 23), durationSeconds: 1800 },
  { startedAt: at(1), durationSeconds: -100 },
]]]);
const tasks = new Map([["synthetic-a", [
  ...Array.from({ length: 6 }, () => ({ completed: true, completedAt: at(0), priority: "high" })),
  { completed: true, completedAt: at(6), firstCompletedAt: at(6), scoredPriority: "MEDIUM", priority: "low" },
  { completed: true, completedAt: at(2), priority: "low" },
  { completed: true, completedAt: at(3), firstCompletedAt: at(-1) },
  { completed: false, completedAt: at(1) },
  { completed: true, firstCompletedAt: at(1) },
]]]);
const expected = [{ score: 526, focusMinutes: 421, completedTasks: 7 }, { score: 0, focusMinutes: 0, completedTasks: 0 }];
const args = [profiles, sessions, tasks, date];

test("default path preserves existing scoring", async () => {
  assert.deepEqual(nodeScores(...args), expected);
  const scorer = createLeaderboardScorer({ binary: "", run: () => assert.fail("worker disabled") });
  assert.deepEqual(await scorer(...args), expected);
});

test("worker receives bounded anonymous records; original row order is preserved", async () => {
  const scorer = createLeaderboardScorer({
    binary: resolve("test-worker"), minRecords: 0,
    reportFailure: () => assert.fail("worker unexpectedly fell back"),
    run: async (_binary, payload) => {
      const decoded = JSON.parse(payload);
      assert.deepEqual(decoded, { version: 1, users: [
        { focus: [[0, 180], [0, 180], [0, 180], [6, 61], [1, 0]],
          tasks: [[0, 22], [0, 22], [0, 22], [0, 22], [0, 22], [0, 22], [6, 18], [2, 15]] },
        { focus: [], tasks: [] },
      ] });
      assert.ok(!payload.includes("synthetic"));
      return { version: 1, scores: expected };
    },
  });
  assert.deepEqual(await scorer(...args), expected);
});

test("bad response, rejected worker, relative path and busy worker fall back to Node", async () => {
  for (const run of [
    async () => { throw new Error("timeout"); },
    async () => ({ version: 2, scores: expected }),
    async () => ({ version: 1, scores: [] }),
    async () => ({ version: 1, scores: [{ ...expected[0], score: 100000 }, expected[1]] }),
  ]) {
    let failures = 0;
    let now = 1000;
    const scorer = createLeaderboardScorer({
      binary: resolve("test-worker"), minRecords: 0, run, clock: () => now, reportFailure: () => { failures++; },
    });
    assert.deepEqual(await scorer(...args), expected);
    assert.equal(failures, 1);
    assert.deepEqual(await scorer(...args), expected);
    assert.equal(failures, 1, "a failed worker is cooled down");
    now += 60000;
    assert.deepEqual(await scorer(...args), expected);
    assert.equal(failures, 2, "worker retries after cooldown");
  }
  for (const options of [{ binary: "relative" }, { binary: resolve("test-worker") }]) {
    const scorer = createLeaderboardScorer({ ...options, run: () => assert.fail("worker should not run") });
    assert.deepEqual(await scorer(...args), expected);
  }
  let finish;
  const scorer = createLeaderboardScorer({
    binary: resolve("test-worker"), minRecords: 0, run: () => new Promise(resolve => { finish = resolve; }),
  });
  const pending = scorer(...args);
  assert.deepEqual(await scorer(...args), expected);
  finish({ version: 1, scores: expected });
  assert.deepEqual(await pending, expected);
});

test("oversize workloads do not launch a process", async () => {
  const scorer = createLeaderboardScorer({
    binary: resolve("test-worker"), minRecords: 0, run: () => assert.fail("worker should not run"),
    reportFailure: () => assert.fail("worker should not run"),
  });
  const oversized = new Map([["synthetic-a", Array(100001).fill({ startedAt: at(-1), durationSeconds: 1 })]]);
  assert.deepEqual(await scorer(profiles, oversized, new Map(), date), [expected[1], expected[1]]);
});

test("missing executable rejects without leaking the configured path", async () => {
  await assert.rejects(runWorker(resolve("missing-go-executable"), "{}"), {
    message: "leaderboard worker failed",
  });
});

test("compiled Go worker matches original JS across seeded synthetic history", {
  skip: !process.env.STUDYOS_TEST_GO_LEADERBOARD_BINARY,
}, async () => {
  const binary = process.env.STUDYOS_TEST_GO_LEADERBOARD_BINARY;
  const users = Array.from({ length: 250 }, (_, i) => ({ userId: String(i) }));
  let seed = 37;
  const random = max => {
    seed = ( Math.imul(seed, 1664525) + 1013904223 ) >>> 0;
    return seed % max;
  };
  const focusMap = new Map();
  const taskMap = new Map();
  for (const { userId } of users) {
    focusMap.set(userId, Array.from({ length: random(50) }, () => ({
      startedAt: at(random(9) - 1, random(24)), durationSeconds: random(20000) - 100,
    })));
    taskMap.set(userId, Array.from({ length: random(60) }, () => ({
      completed: random(4) !== 0, completedAt: at(random(9) - 1, random(24)),
      firstCompletedAt: random(2) ? at(random(9) - 1, random(24)) : null,
      priority: ["low", "medium", "high", "legacy"][random(4)],
      scoredPriority: random(2) ? "high" : null,
    })));
  }
  const scorer = createLeaderboardScorer({
    binary, minRecords: 0,
    reportFailure: () => assert.fail("compiled worker unexpectedly fell back"),
  });
  assert.deepEqual(await scorer(...args), expected);
  assert.deepEqual(await scorer(users, focusMap, taskMap, date), nodeScores(users, focusMap, taskMap, date));
});
