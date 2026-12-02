import test from "node:test";
import assert from "node:assert/strict";
import { runPool, summarize } from "./stats.mjs";
import { setTimeout as delay } from "node:timers/promises";

test("capacity pool bounds concurrency and visits every item exactly once", async () => {
  let active = 0, peak = 0;
  const visited = [];
  await runPool(Array.from({ length: 23 }, (_, i) => i), 5, async item => {
    active++;
    peak = Math.max(peak, active);
    await delay(2);
    visited.push(item);
    active--;
  });
  assert.equal(peak, 5);
  assert.deepEqual(visited.sort((a, b) => a - b), Array.from({ length: 23 }, (_, i) => i));
  await assert.rejects(runPool([1], 0, () => {}), /Invalid concurrency/);
});

test("pool stops admission after a failure but awaits active work", async () => {
  let completed = 0, started = 0;
  await assert.rejects(runPool([0, 1, 2, 3, 4], 2, async item => {
    started++;
    if (item === 0) {
      await delay(5);
      throw Error("failed fixture");
    }
    await delay(20);
    completed++;
  }), /failed fixture/);
  assert.equal(started, 2);
  assert.equal(completed, 1);
});

test("capacity stats count rejected responses and compute nearest-rank successful latency", () => {
  const samples = Array.from({ length: 100 }, (_, i) => ({ ok: true, ms: i + 1, status: "200" }));
  samples.push({ ok: false, ms: 9999, status: "429" }, { ok: false, ms: 9999, status: "timeout" });
  assert.deepEqual(summarize(samples, 2000), {
    attempted: 102, succeeded: 100, failed: 2, statuses: { 200: 100, 429: 1, timeout: 1 },
    elapsedMs: 2000, successfulRequestsPerSecond: 50, p50Ms: 50, p95Ms: 95, p99Ms: 99,
  });
  assert.deepEqual(summarize([], 0), {
    attempted: 0, succeeded: 0, failed: 0, statuses: {}, elapsedMs: 0,
    successfulRequestsPerSecond: 0, p50Ms: null, p95Ms: null, p99Ms: null,
  });
});
