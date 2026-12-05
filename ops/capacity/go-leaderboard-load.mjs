// Synthetic loopback HTTP harness. No databases, credentials, external URLs,
// production traffic or external network calls. Linux resource counters only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import http from "node:http";
import { availableParallelism, cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import batch from "../../server/utils/leaderboardBatch.js";

const self = fileURLToPath(import.meta.url);
const usageScript = fileURLToPath(new URL("./process-usage.py", import.meta.url));
const date = new Date("2026-12-05T12:00:00Z");
const at = (day, hour) => new Date(Date.UTC(2026, 10, 29 + day, hour));
function fixture(count) {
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
}
const round = value => Number(value.toFixed(2));
const quantiles = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const q = p => round(sorted[Math.ceil(sorted.length * p) - 1]);
  return { p50Ms: q(.5), p95Ms: q(.95), p99Ms: q(.99) };
};

async function serve(mode, count, binary) {
  assert(["node", "hybrid"].includes(mode));
  assert([100, 250, 500, 1000, 5000].includes(count));
  const args = fixture(count);
  let goRuns = 0, requests = 0, failures = 0;
  const scorer = mode === "node" ? batch.nodeScores : batch.createLeaderboardScorer({
    binary,
    run: async (...params) => { goRuns++; return batch.runWorker(...params); },
    reportFailure: () => { failures++; },
  });
  const server = http.createServer(async (req, res) => {
    if (req.method !== "GET") { res.writeHead(405).end(); return; }
    if (req.url === "/health") { res.writeHead(200).end("ok"); return; }
    if (req.url === "/stats") { res.writeHead(200).end(JSON.stringify({ requests, goRuns, failures })); return; }
    if (req.url !== "/score") { res.writeHead(404).end(); return; }
    try {
      requests++;
      const result = await scorer(...args);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(500).end();
    }
  });
  server.requestTimeout = 5000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  console.log(JSON.stringify({ pid: process.pid, port: server.address().port }));
  // Parent owns the pipe and ends it only after every request is complete.
  process.stdin.resume();
  process.stdin.once("end", () => {
    server.close();
    server.closeIdleConnections();
  });
}

function treeRssKiB(pid) {
  // Reading every task's children handles a child spawned by a non-main thread.
  // A sampled tree sum includes shared pages and can miss short-lived peaks.
  const visited = new Set();
  const pending = [pid];
  let total = 0;
  while (pending.length) {
    const current = pending.pop();
    if (visited.has(current)) continue;
    visited.add(current);
    try {
      const status = readFileSync(`/proc/${current}/status`, "utf8");
      total += Number(status.match(/^VmRSS:\s+(\d+)\s+kB$/m)?.[1] || 0);
      for (const thread of readdirSync(`/proc/${current}/task`)) {
        try {
          const children = readFileSync(`/proc/${current}/task/${thread}/children`, "utf8");
          for (const child of children.trim().split(/\s+/).filter(Boolean)) pending.push(Number(child));
        } catch { /* thread exited */ }
      }
    } catch { /* exited between samples */ }
  }
  return total;
}
function request(port, path, agent) {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const req = http.get({
      hostname: "127.0.0.1", port, path, agent, signal: AbortSignal.timeout(10000),
    }, res => {
      const chunks = [];
      let size = 0;
      res.on("data", bytes => {
        size += bytes.length;
        if (size > 1024 * 1024) req.destroy(Error("response too large"));
        else chunks.push(bytes);
      });
      res.on("error", reject);
      res.on("end", () => {
        if (res.statusCode !== 200) { reject(Error("non-200 response")); return; }
        resolve({ ms: performance.now() - started, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.on("error", reject);
  });
}

async function measureStage({ binary, mode, count, concurrent, samples, affinity, cpu, folder, serial }) {
  const resourceFile = join(folder, `time-${serial}`);
  const command = [process.execPath, self, "--serve", mode, String(count), binary];
  const target = affinity === "single-core" ? ["/usr/bin/taskset", "-c", cpu, ...command] : command;
  const child = spawn("python3", [usageScript, resourceFile, ...target], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: folder, TMPDIR: folder },
  });
  const closed = new Promise(resolve => {
    child.once("error", error => resolve({ error }));
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  const agent = new http.Agent({ keepAlive: true, maxSockets: concurrent });
  const probeAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  let sampler, probeTimer, peakRss = 0, idleRss = 0, probePending;
  let probing = true;
  const health = [], latency = [];
  let initialStats, finalStats, elapsed;
  try {
    const ready = await new Promise((resolve, reject) => {
      let line = "";
      const timeout = setTimeout(() => reject(Error("server startup timeout")), 15000);
      child.once("close", () => { clearTimeout(timeout); reject(Error("server closed before startup")); });
      child.stdout.on("data", chunk => {
        line += chunk.toString();
        if (!line.includes("\n")) return;
        clearTimeout(timeout);
        try { resolve(JSON.parse(line.split("\n")[0])); } catch (err) { reject(err); }
      });
    });
    assert(Number.isSafeInteger(ready.pid) && ready.pid > 1);
    assert(Number.isSafeInteger(ready.port) && ready.port > 0 && ready.port <= 65535);
    const { pid, port } = ready;
    const expected = batch.nodeScores(...fixture(count));
    // Warm both modes equally and verify full output parity before measuring.
    for (let i = 0; i < 4; i++) {
      const result = await request(port, "/score", agent);
      assert.deepEqual(JSON.parse(result.body), expected);
    }
    initialStats = JSON.parse((await request(port, "/stats", agent)).body);
    idleRss = treeRssKiB(pid);
    peakRss = idleRss;
    sampler = setInterval(() => { peakRss = Math.max(peakRss, treeRssKiB(pid)); }, 5);
    const probe = () => {
      if (!probing || probePending) return;
      probePending = request(port, "/health", probeAgent).then(result => { health.push(result.ms); }).finally(() => { probePending = null; });
      // Propagate a probe failure when joining instead of unhandled rejection.
      probePending.catch(() => { probing = false; });
    };
    probe();
    probeTimer = setInterval(probe, 10);
    const started = performance.now();
    let next = 0;
    await Promise.all(Array.from({ length: concurrent }, async () => {
      while (next < samples) {
        next++;
        const result = await request(port, "/score", agent);
        latency.push(result.ms);
        assert.deepEqual(JSON.parse(result.body), expected);
      }
    }));
    elapsed = performance.now() - started;
    assert.equal(latency.length, samples);
    assert(probing, "health probe failed");
    probing = false;
    clearInterval(probeTimer);
    await probePending;
    finalStats = JSON.parse((await request(port, "/stats", agent)).body);
    assert.equal(finalStats.requests - initialStats.requests, samples);
    // A worker timeout/failure is an observed reliability result, not a
    // failed HTTP request when the verified JS fallback returns the same score.
    // Record it rather than silently dropping the scenario or stopping later stages.
    assert.equal(initialStats.failures, 0, "worker failed before measured load");
    assert(finalStats.failures >= initialStats.failures);
    assert(finalStats.failures - initialStats.failures <= finalStats.goRuns - initialStats.goRuns);
  } finally {
    probing = false;
    clearInterval(sampler);
    clearInterval(probeTimer);
    agent.destroy();
    probeAgent.destroy();
    child.stdin.end();
    const deadline = new Promise(resolve => { const timer = setTimeout(() => resolve(null), 5000); timer.unref(); });
    const result = await Promise.race([closed, deadline]);
    if (!result) {
      child.kill("SIGKILL");
      throw Error("benchmark server did not stop");
    }
    assert.equal(result.code, 0, "benchmark process failed");
  }
  const { userSeconds, systemSeconds, maxProcessRssKiB } = JSON.parse(readFileSync(resourceFile, "utf8"));
  assert([userSeconds, systemSeconds, maxProcessRssKiB].every(Number.isFinite));
  return {
    mode, records: count * 20, concurrent, affinity, samples,
    successful: latency.length,
    goDispatches: finalStats.goRuns - initialStats.goRuns,
    goFailures: finalStats.failures - initialStats.failures,
    successfulGoDispatches: finalStats.goRuns - initialStats.goRuns - (finalStats.failures - initialStats.failures),
    nodeResponses: samples - (finalStats.goRuns - initialStats.goRuns) + finalStats.failures - initialStats.failures,
    ...quantiles(latency), healthProbeSamples: health.length, healthP95Ms: health.length ? quantiles(health).p95Ms : null,
    throughputRps: round(samples * 1000 / elapsed),
    // Linux RUSAGE_CHILDREN includes reaped descendants; CPU covers startup, same warmup and shutdown.
    processTreeCpuMs: round((userSeconds + systemSeconds) * 1000), largestProcessPeakRssMiB: round(maxProcessRssKiB / 1024),
    sampledIdleTreeRssMiB: round(idleRss / 1024), sampledPeakTreeRssMiB: round(peakRss / 1024),
  };
}

async function main(binaryArg) {
  if (!binaryArg || process.platform !== "linux" || !existsSync("/usr/bin/taskset")) {
    throw Error("Usage on Linux: node ops/capacity/go-leaderboard-load.mjs /path/to/worker");
  }
  const binary = resolve(binaryArg);
  assert(existsSync(binary), "Go binary does not exist");
  const cpu = readFileSync("/proc/self/status", "utf8").match(/^Cpus_allowed_list:\s*(\d+)/m)?.[1];
  assert(cpu !== undefined);
  const folder = mkdtempSync(join(tmpdir(), "studyos-go-load-"));
  console.log(JSON.stringify({ event: "studyos_go_load_environment", node: process.version,
    cpuModel: cpus()[0]?.model, availableParallelism: availableParallelism(),
    scope: "synthetic-loopback-http-no-db-auth", memory: "sampled process tree RSS (shared pages counted), RUSAGE_CHILDREN largest process peak",
    cpu: "RUSAGE_CHILDREN server+reaped children, includes setup/warmup/shutdown" }));
  // The 10k production cutoff and a range of native/fallback behavior. The
  // single-core stages probe CPU contention; affinity is not a hosting quota.
  const smoke = process.env.STUDYOS_GO_LOAD_SMOKE === "1";
  const scenarios = smoke ? [[100, 1, "host"], [500, 4, "single-core"]] : [
    [100, 1, "host"], [250, 1, "host"], [500, 1, "host"],
    [1000, 1, "host"], [1000, 4, "host"], [1000, 16, "host"],
    [5000, 1, "host"], [5000, 4, "host"], [5000, 16, "host"],
    [1000, 1, "single-core"], [1000, 4, "single-core"],
    [5000, 1, "single-core"], [5000, 4, "single-core"],
  ];
  let serial = 0;
  try {
    for (const [count, concurrent, affinity] of scenarios) {
      const samples = smoke ? 8 : count >= 5000 ? 32 : 48;
      const results = {};
      // Alternate execution order to avoid systematic mode bias.
      for (const mode of serial % 4 ? ["hybrid", "node"] : ["node", "hybrid"]) {
        results[mode] = await measureStage({ binary, mode, count, concurrent, samples, affinity, cpu, folder, serial: serial++ });
      }
      console.log(JSON.stringify({ event: "studyos_go_load_comparison", ...results }));
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[2] === "--serve") {
  await serve(process.argv[3], Number(process.argv[4]), process.argv[5]);
} else {
  await main(process.argv[2]);
}
