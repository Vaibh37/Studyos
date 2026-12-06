/* Run with Node 24, from the repository root:
 *   git show <baseline>:server/utils/leaderboardScore.js > /tmp/score-baseline.cjs
 *   node server/scripts/benchmarkLeaderboardScore.js /tmp/score-baseline.cjs
 * No network, production records or database required.
 */
const assert = require("node:assert/strict");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const current = require("../utils/leaderboardScore").calculateLeaderboardScore;
if (!process.argv[2]) throw new Error("Supply a baseline leaderboardScore module");
const baseline = require(path.resolve(process.argv[2])).calculateLeaderboardScore;
const referenceDate = new Date("2026-12-06T18:00:00Z");
const users = Array.from({ length: 400 }, (_, user) => ({
  referenceDate,
  sessions: Array.from({ length: 56 }, (_, index) => ({
    startedAt: new Date(referenceDate.getTime() - (index % 7) * 86400000 - index * 60000),
    durationSeconds: 900 + ((user + index) % 12) * 600,
  })),
  tasks: Array.from({ length: 84 }, (_, index) => ({
    completed: true,
    completedAt: new Date(referenceDate.getTime() - (index % 7) * 86400000 - index * 60000),
    priority: ["low", "medium", "high"][(user + index) % 3],
  })),
}));
for (const user of users) assert.deepEqual(current(user), baseline(user));
function measure(fn) {
  const start = performance.now();
  for (let repeat = 0; repeat < 5; repeat++) for (const user of users) fn(user);
  return performance.now() - start;
}
for (let i = 0; i < 3; i++) { measure(baseline); measure(current); }
const before = [], after = [];
for (let i = 0; i < 9; i++) {
  if (i % 2) { after.push(measure(current)); before.push(measure(baseline)); }
  else { before.push(measure(baseline)); after.push(measure(current)); }
}
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log(JSON.stringify({
  node: process.version, usersPerRound: users.length, recordsPerRound: users.length * 140,
  repetitionsPerSample: 5, samples: 9,
  baselineMedianMs: median(before), currentMedianMs: median(after),
}, null, 2));
