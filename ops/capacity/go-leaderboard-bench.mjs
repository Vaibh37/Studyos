// Synthetic only. Measures the entire compute path, including normalization,
// serialization, process launch, output validation and IPC, not just Go loops.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import batch from "../../server/utils/leaderboardBatch.js";

const binary = resolve(process.argv[2] || "");
if (!process.argv[2]) throw new Error("Usage: node ops/capacity/go-leaderboard-bench.mjs /absolute/path/to/worker");
const date = new Date("2026-12-05T12:00:00Z");
const at = (day, hour) => new Date(Date.UTC(2026, 10, 29 + day, hour));
const sample = count => {
  const profiles = Array.from({ length: count }, (_, i) => ({ userId: String(i) }));
  const sessions = new Map();
  const tasks = new Map();
  for (const { userId } of profiles) {
    const index = Number(userId);
    sessions.set(userId, Array.from({ length: 14 }, (_, i) => ({
      startedAt: at(i % 7, i % 12), durationSeconds: 600 + (index * 29 + i * 41) % 10800,
    })));
    tasks.set(userId, Array.from({ length: 6 }, (_, i) => ({
      completed: true, completedAt: at(i % 7, 11), priority: ["low", "medium", "high"][(index + i) % 3],
    })));
  }
  return [profiles, sessions, tasks, date];
};
const native = batch.createLeaderboardScorer({
  binary, minRecords: 0,
  reportFailure: () => assert.fail("Go benchmark fell back to Node"),
});
const percentile = (values, q) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * q) - 1];
const rounded = value => Number(value.toFixed(2));

async function measure(fn, args, expected) {
  // Probe scheduling delay on the API's main thread as well as wall time.
  const begin = performance.now();
  const timer = new Promise(resolve => setImmediate(() => resolve(performance.now() - begin)));
  const cpuStart = process.cpuUsage();
  const result = await fn(...args);
  const cpu = process.cpuUsage(cpuStart);
  const wall = performance.now() - begin;
  const loopDelay = await timer;
  assert.deepEqual(result, expected);
  return { wall, loopDelay, nodeCpu: (cpu.user + cpu.system) / 1000 };
}

for (const count of [100, 1000, 5000]) {
  const args = sample(count);
  const expected = batch.nodeScores(...args);
  for (let i = 0; i < 4; i++) {
    batch.nodeScores(...args);
    assert.deepEqual(await native(...args), expected);
  }
  const timings = { node: [], go: [] };
  for (let i = 0; i < 20; i++) {
    // Alternate order to reduce systematic warm-up bias.
    const order = i % 2 ? [["go", native], ["node", batch.nodeScores]] : [["node", batch.nodeScores], ["go", native]];
    for (const [name, fn] of order) timings[name].push(await measure(fn, args, expected));
  }
  const summarize = rows => ({
    p50Ms: rounded(percentile(rows.map(row => row.wall), 0.5)),
    p95Ms: rounded(percentile(rows.map(row => row.wall), 0.95)),
    mainThreadDelayP95Ms: rounded(percentile(rows.map(row => row.loopDelay), 0.95)),
    nodeCPUPerRequestP50Ms: rounded(percentile(rows.map(row => row.nodeCpu), 0.5)),
  });
  console.log(JSON.stringify({
    event: "studyos_go_leaderboard_benchmark", users: count, records: count * 20, samples: 20,
    node: summarize(timings.node), go: summarize(timings.go),
    note: "Node CPU does not include Go child CPU; synthetic compute only, not HTTP or production results.",
  }));
}
