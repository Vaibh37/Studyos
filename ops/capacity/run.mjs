import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { runPool, summarize } from "./stats.mjs";

if (process.env.STUDYOS_CAPACITY !== "isolated-local-only" || process.argv.length !== 2) {
  throw Error("Set STUDYOS_CAPACITY=isolated-local-only; remote targets and arguments are unsupported.");
}
if (process.platform !== "linux") throw Error("This benchmark requires Linux loopback source addresses.");

const root = fileURLToPath(new URL("../../", import.meta.url));
const API_PORT = 5500, EMULATOR_PORT = 9099;
const ACCOUNTS = 50, TASKS = 12, NOTES = 4, EVENTS = 2;
const STAGES = [1, 5, 20, 50];
const OPERATIONS = ["dashboard", "counts", "tasks", "notes", "task-update", "events"];
const runId = randomUUID();
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
let child, childClosed, childStarted = false, interrupted = false;
let termination;

function requestJson(port, path, { method = "GET", body, token, source = "127.0.0.1", timeout = 10_000 } = {}) {
  // Host, destination ports and address range are code-owned. No URL, proxy,
  // database URI, existing user or production credentials are accepted.
  assert([API_PORT, EMULATOR_PORT].includes(port));
  assert(path.startsWith("/") && !path.startsWith("//"));
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const bytes = payload === undefined ? 0 : Buffer.byteLength(payload);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: "127.0.0.1", port, path, method, localAddress: source, agent,
      signal: AbortSignal.timeout(timeout),
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(payload === undefined ? {} : { "Content-Type": "application/json", "Content-Length": bytes }),
      },
    }, res => {
      const chunks = [];
      let size = 0;
      res.on("data", chunk => {
        size += chunk.length;
        if (size > 1024 * 1024) {
          req.destroy(Error("Unexpectedly large benchmark response"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        let data;
        try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { reject(Error("Invalid JSON response")); return; }
        resolve({ status: res.statusCode, data });
      });
    });
    req.on("error", reject);
    req.end(payload);
  });
}

async function assertPortFree(port) {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", () => probe.close(error => error ? reject(error) : resolve()));
  });
}

async function startBackend() {
  for (const port of [API_PORT, 5560]) await assertPortFree(port);
  if (interrupted) throw Error("Benchmark interrupted");
  const safeEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "TEMP", "SystemRoot"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  child = spawn(process.execPath, ["server/tests/e2e/start.cjs"], {
    cwd: root,
    env: { ...safeEnv, STUDYOS_E2E: "isolated-local-only" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  childClosed = new Promise(resolve => {
    child.once("error", () => resolve({ error: true }));
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  let tail = "";
  child.stdout.on("data", chunk => {
    process.stdout.write(chunk);
    tail = (tail + chunk.toString()).slice(-1024);
    if (tail.includes("StudyOS server running on port 5500")) childStarted = true;
  });

  const deadline = performance.now() + 90_000;
  while (!interrupted && performance.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw Error("Isolated API exited before readiness");
    if (childStarted) {
      try {
        const response = await requestJson(API_PORT, "/api/health/ready", { timeout: 2000 });
        if (response.status === 200 && response.data.status === "ok") return;
      } catch { /* startup retry */ }
    }
    await delay(500);
  }
  throw Error("Isolated API did not become ready");
}

async function stopBackend() {
  agent.destroy();
  if (!child) return;
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  let result = await Promise.race([childClosed, delay(8000, null, { ref: false })]);
  if (!result) {
    child.kill("SIGKILL");
    result = await childClosed;
  }
  if (result.code !== 0) throw Error("Isolated backend did not exit with successful database cleanup");
}

function stopOnce() {
  termination ??= stopBackend();
  return termination;
}
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => {
  interrupted = true;
  stopOnce().catch(() => {}).finally(() => process.exit(1));
});

function ensureOwner(data, actor) {
  assert(data && data.userId === actor.uid);
  assert(/^[a-f0-9]{24}$/i.test(data._id));
}
function ensureList(data, actor, count) {
  assert(Array.isArray(data));
  assert.equal(data.length, count);
  for (const row of data) ensureOwner(row, actor);
}
function actorRequest(actor, path, options) {
  if (interrupted) throw Error("Benchmark interrupted");
  return requestJson(API_PORT, path, { token: actor.token, source: actor.source, ...options });
}
async function seed(actor, index) {
  const signup = await requestJson(EMULATOR_PORT,
    "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=local-benchmark", {
      method: "POST",
      body: { email: `benchmark-${runId}-${index}@example.invalid`, password: randomUUID(), returnSecureToken: true },
    });
  assert.equal(signup.status, 200, "Local emulator signup failed");
  assert(typeof signup.data.idToken === "string" && typeof signup.data.localId === "string");
  actor.token = signup.data.idToken;
  actor.uid = signup.data.localId;
  actor.source = `127.0.0.${index + 2}`;

  async function create(path, body) {
    const result = await actorRequest(actor, path, { method: "POST", body });
    assert.equal(result.status, 201, "Fixture creation failed");
    ensureOwner(result.data, actor);
    return result.data._id;
  }
  for (let i = 0; i < TASKS; i++) {
    const id = await create("/api/tasks", { title: `Synthetic task ${i}`, priority: "medium" });
    if (i === 0) actor.taskId = id;
  }
  for (let i = 0; i < NOTES; i++) {
    await create("/api/notes", { title: `Synthetic note ${i}`, content: "Study material. ".repeat(96) });
  }
  for (let i = 0; i < EVENTS; i++) {
    await create("/api/events", { title: `Synthetic event ${i}`, date: "2027-01-15", type: "study" });
  }
}

async function journey(actor, label, sample) {
  const changedTitle = `Synthetic task updated ${label}`;
  const operations = [
    ["dashboard", "/api/dashboard", {}, data => {
      ensureList(data.tasks, actor, TASKS);
      ensureList(data.events, actor, EVENTS);
      ensureList(data.sessions, actor, 0);
    }],
    ["counts", "/api/dashboard/counts", {}, data => {
      assert.deepEqual(data, { tasks: TASKS, subjects: 0, notes: NOTES, events: EVENTS, sessions: 0 });
    }],
    ["tasks", "/api/tasks", {}, data => ensureList(data, actor, TASKS)],
    ["notes", "/api/notes", {}, data => ensureList(data, actor, NOTES)],
    ["task-update", "/api/tasks/" + actor.taskId, { method: "PATCH", body: { title: changedTitle } }, data => {
      ensureOwner(data, actor);
      assert.equal(data.title, changedTitle);
    }],
    ["events", "/api/events", {}, data => ensureList(data, actor, EVENTS)],
  ];
  for (const [name, path, options, verify] of operations) {
    let status = "transport-error", ok = false;
    const start = performance.now();
    try {
      const result = await actorRequest(actor, path, options);
      status = String(result.status);
      assert.equal(result.status, 200);
      verify(result.data);
      ok = true;
    } catch (error) {
      if (error.name === "AbortError" || error.name === "TimeoutError") status = "timeout";
      // Never print response bodies, IDs, credentials or token-bearing errors.
      throw Error(`${name} failed (${status})`);
    } finally {
      sample?.({ name, status, ok, ms: performance.now() - start });
    }
  }
}

async function stage(actors, concurrency) {
  const samples = [];
  const start = performance.now();
  let failure;
  try { await runPool(actors, concurrency, actor => journey(actor, concurrency, s => samples.push(s))); }
  catch (error) { failure = error; }
  const elapsed = performance.now() - start;
  const breakdown = Object.fromEntries(OPERATIONS.map(name => [name, summarize(samples.filter(s => s.name === name), elapsed)]));
  const report = { event: "studyos_capacity_stage", concurrency, expected: ACCOUNTS * OPERATIONS.length,
    ...summarize(samples, elapsed), byOperation: breakdown };
  console.log(JSON.stringify(report));
  if (failure) throw failure;
  if (report.attempted !== report.expected || report.failed !== 0) throw Error("Incomplete capacity stage");
}

try {
  await startBackend();
  const actors = Array.from({ length: ACCOUNTS }, () => ({}));
  // Distinct loopback source IPs model independent users without relaxing
  // the actual global/IP or per-account limits. One request/user at a time.
  await runPool(actors, 8, seed);
  console.log(JSON.stringify({ event: "studyos_capacity_fixture", accounts: ACCOUNTS,
    tasksPerAccount: TASKS, notesPerAccount: NOTES, eventsPerAccount: EVENTS, scope: "local-api-emulated-auth-real-mongo" }));
  await runPool(actors, 5, actor => journey(actor, "warmup"));
  for (const concurrency of STAGES) await stage(actors, concurrency);
} catch (error) {
  // Assertion errors from seeding may include document contents; log only a
  // fixed class rather than the underlying error or environment.
  console.error("Isolated benchmark failed:", /^(dashboard|counts|tasks|notes|task-update|events) failed \(/.test(error.message) ? error.message : error.name);
  process.exitCode = 1;
} finally {
  try { await stopOnce(); }
  catch { console.error("Isolated benchmark cleanup failed"); process.exitCode = 1; }
}
