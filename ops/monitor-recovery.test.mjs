import test from "node:test";
import assert from "node:assert/strict";
import { recoveryDecision, PROBE_STEP, MAX_AGE_MS } from "./monitor-recovery.mjs";

const now = Date.parse("2026-12-02T06:47:00Z");
const stamp = ms => new Date(now + ms).toISOString();
const run = (id, overrides = {}) => ({
  id, created_at: stamp(-180_000), head_branch: "main", event: "schedule", status: "completed", updated_at: stamp(-60_000), ...overrides,
});
const job = (overrides = {}) => ({
  name: "production-smoke", status: "completed", steps: [{
    name: PROBE_STEP, status: "completed", conclusion: "success", started_at: stamp(-120_000),
    completed_at: stamp(-60_000), ...overrides,
  }],
});
function scenario({ primary = [], backup = [], manual = [], jobs = {}, apiStatus = 200 } = {}) {
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push(url);
    assert.equal(new URL(url).hostname, "api.github.com");
    assert.equal(opts.method, "GET");
    const parsed = new URL(url);
    const id = parsed.pathname.match(/\/runs\/(\d+)\/jobs$/)?.[1];
    let rows = parsed.searchParams.get("event") === "workflow_dispatch"
      ? (parsed.pathname.includes("recovery") ? [] : manual)
      : parsed.pathname.includes("recovery") ? backup : primary;
    // Emulate the workflow runs API's created filter and first-page limit.
    const created = parsed.searchParams.get("created");
    if (created) {
      assert.match(created, /^>=/);
      rows = rows.filter(row => Date.parse(row.created_at) >= Date.parse(created.slice(2)));
    }
    const limit = Number(parsed.searchParams.get("per_page") ?? 100);
    return Response.json(id ? { jobs: jobs[id] ?? [] } : { total_count: rows.length, workflow_runs: rows.slice(0, limit) }, { status: apiStatus });
  };
  return { calls, decide: () => recoveryDecision({ token: "test-token", runId: 99, now, fetcher }) };
}

test("no recent real probe means recovery is due", async () => {
  const { decide, calls } = scenario({ primary: [run(1, { updated_at: stamp(-MAX_AGE_MS - 1) })] });
  assert.deepEqual(await decide(), { due: true });
  assert.equal(calls.length, 4);
});

test("recent primary, manual, and recovery probe completions suppress duplicates", async () => {
  for (const source of ["primary", "manual", "backup"]) {
    const { decide } = scenario({ [source]: [run(1, { event: source === "manual" ? "workflow_dispatch" : "schedule" })], jobs: { 1: [job()] } });
    assert.deepEqual(await decide(), { due: false, runId: 1, conclusion: "success", completedAt: stamp(-60_000) });
  }
});

test("a recent confirmed failure is coverage, not a green result or immediate re-probe", async () => {
  const { decide } = scenario({ primary: [run(1)], jobs: { 1: [job({ conclusion: "failure" })] } });
  assert.equal((await decide()).conclusion, "failure");
  assert.equal((await decide()).due, false);
});

test("skipped, cancelled, fixture-only, other branch and current runs do not count", async () => {
  const { decide } = scenario({
    primary: [run(1), run(2), run(3, { event: "push" }), run(4, { head_branch: "dev" }), run(99)],
    backup: [run(5), run(6)], jobs: {
      1: [job({ conclusion: "skipped", started_at: null, completed_at: null })],
      2: [job({ conclusion: "cancelled" })],
      3: [job()], 4: [job()], 99: [job()],
      5: [{ ...job(), name: "monitor-tests" }], 6: [{ ...job(), steps: [] }],
    },
  });
  assert.deepEqual(await decide(), { due: true });
});

test("workflow updated recently is not proof that the actual probe finished recently", async () => {
  const { decide } = scenario({ primary: [run(1)], jobs: { 1: [job({
    started_at: stamp(-MAX_AGE_MS - 120_000), completed_at: stamp(-MAX_AGE_MS - 1),
  })] } });
  assert.deepEqual(await decide(), { due: true });
});

test("API errors and malformed timestamps fail closed without production requests", async () => {
  await assert.rejects(scenario({ apiStatus: 403 }).decide(), /history unavailable/);
  await assert.rejects(scenario({ primary: [run(1)], jobs: { 1: [job({ completed_at: "invalid" })] } }).decide(), /timestamps/);
});

test("long historical schedule does not suppress recovery during a missed probe", async () => {
  const older = Array.from({ length: 130 }, (_, i) => run(i + 100, {
    created_at: stamp(-(i + 1) * MAX_AGE_MS - MAX_AGE_MS),
    updated_at: stamp(-(i + 2) * MAX_AGE_MS),
  }));
  const { decide, calls } = scenario({
    backup: [run(99, { status: "in_progress" }), run(98), ...older],
    jobs: { 98: [job({ conclusion: "skipped" })] },
  });
  assert.deepEqual(await decide(), { due: true });
  assert.equal(calls.filter(url => url.includes("/jobs")).length, 1);
});

test("a genuinely incomplete recent history remains fail-closed", async () => {
  const recent = Array.from({ length: 101 }, (_, i) => run(i + 100));
  await assert.rejects(scenario({ primary: recent }).decide(), /Incomplete workflow history|truncated/);
});

test("recent actual probe can cover a delayed workflow created before the one-hour cutoff", async () => {
  const { decide } = scenario({
    primary: [run(1, { created_at: stamp(-2 * MAX_AGE_MS) })],
    jobs: { 1: [job()] },
  });
  assert.equal((await decide()).due, false);
});
