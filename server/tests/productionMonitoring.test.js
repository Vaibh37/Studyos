const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const http = require("node:http");
const express = require("express");
const cors = require("cors");
const { pingMongo, createReadinessProbe } = require("../utils/readiness");
const { createProductionMetrics } = require("../utils/productionMetrics");
const corsOptions = require("../config/corsOptions");
const { safeApiErrorHandler } = require("../middleware/apiRequestSafety");

test("Mongo readiness requires connected state and uses bounded driver ping", async () => {
  let called = 0;
  const db = { command: async (command, options) => {
    called++;
    assert.deepEqual(command, { ping: 1 });
    assert.ok(options.timeoutMS > 0 && options.timeoutMS <= 5000);
    return { ok: 1 };
  }};
  assert.equal(await pingMongo({ readyState: 0, db }), false);
  assert.equal(called, 0);
  assert.equal(await pingMongo({ readyState: 1, db }), true);
  assert.equal(called, 1);
  assert.equal(await pingMongo({ readyState: 1, db: { command: async () => ({ ok: 0 }) } }), false);
  assert.equal(await pingMongo({ readyState: 1, db: { command: async () => undefined } }), false);
});

test("readiness coalesces concurrent probes, caches briefly, and recovers after dependency failure", async () => {
  let now = 0, mainCalls = 0, socialCalls = 0, authCalls = 0, socialHealthy = true;
  const probe = createReadinessProbe({
    clock: () => now, healthyTtlMs: 100, failedTtlMs: 20,
    checkMain: async () => { mainCalls++; return true; },
    checkSocial: async () => { socialCalls++; if (!socialHealthy) throw new Error("internal database details"); return true; },
    checkAuthConfiguration: () => { authCalls++; return true; },
  });
  const values = await Promise.all(Array.from({ length: 10 }, () => probe()));
  assert.ok(values.every(value => value.status === "ok"));
  assert.deepEqual([mainCalls, socialCalls, authCalls], [1,1,1]);
  socialHealthy = false;
  now = 101;
  const failure = await probe();
  assert.equal(failure.status, "unavailable");
  assert.equal(failure.checks.socialDatabase, "unavailable");
  assert.ok(!JSON.stringify(failure).includes("internal"));
  socialHealthy = true;
  assert.equal((await probe()).status, "unavailable");
  now += 21;
  assert.equal((await probe()).status, "ok");
  assert.deepEqual([mainCalls, socialCalls, authCalls], [3,3,3]);
});

test("readiness times out a stalled dependency and rejects non-boolean success", async () => {
  const probe = createReadinessProbe({
    checkMain: () => new Promise(() => {}), checkSocial: () => ({ ok: 1 }),
    checkAuthConfiguration: () => true, timeoutMs: 20,
  });
  const result = await probe();
  assert.deepEqual(result, { status: "unavailable", checks: {
    studyDatabase: "unavailable", socialDatabase: "unavailable", authConfiguration: "ready",
  }});
});

test("metric windows record status classes, latency and aborted requests without private identifiers", () => {
  let now = 0, elapsed = 0, active = 2;
  const logs = [];
  const metrics = createProductionMetrics({ clock: () => now, monotonic: () => elapsed, write: entry => logs.push(entry), activeSocketCount: () => active });
  function request(path, status, duration, abort = false) {
    const reply = new EventEmitter();
    reply.statusCode = status;
    reply.writableFinished = !abort;
    metrics.middleware({ path, originalUrl: path + "?private=query", body: { note: "private content" } }, reply, () => {});
    elapsed += duration;
    if (!abort) reply.emit("finish");
    reply.emit("close");
  }
  request("/notes/private-user-id", 200, 40);
  request("/tasks/sensitive-task-id", 401, 100);
  request("/groups/private-group-id", 403, 250);
  request("/groups", 429, 500);
  request("/notes", 503, 2000);
  request("/unbounded-private-slug", 500, 30001);
  request("/health/ready", 200, 4);
  request("/notes", 200, 25, true);
  metrics.socketOpened();
  metrics.socketClosed();
  now = 300_000;
  const window = metrics.flush();
  assert.deepEqual(window.counts, {
    requests:8, completed:7, success:2, clientErrors:3, serverErrors:2,
    unauthorized:1, forbidden:1, rateLimited:1, aborted:1,
  });
  assert.equal(window.windowSeconds, 300);
  assert.equal(window.p95UpperBoundMs, "over_30000");
  assert.deepEqual(window.sockets,{opened:1,closed:1,active:2});
  assert.equal(window.byArea.notes.requests, 3);
  assert.equal(window.byArea.other.requests, 1);
  assert.equal(window.byArea.system.success, 1);
  assert.equal(window.latencyBuckets.reduce((total,bucket) => total + bucket.count,0), 7);
  const serialized = JSON.stringify(window);
  for (const privateValue of ["private-user-id","private-group-id","sensitive-task-id","private content","private=query","unbounded-private-slug"]) {
    assert.ok(!serialized.includes(privateValue));
  }
  active = 0;
  now += 300_000;
  assert.equal(metrics.flush().counts.requests, 0);
  assert.equal(logs.length, 1, "quiet windows should not add log noise");
});

test("real HTTP middleware counts early CORS denial as 403, not a server crash", async () => {
  const logs = [];
  const app = express();
  const metrics = createProductionMetrics({ write: entry => logs.push(entry) });
  app.use("/api", metrics.middleware);
  app.use(cors(corsOptions));
  app.get("/api/health", (req, res) => res.json({status:"ok"}));
  app.use("/api", safeApiErrorHandler);
  const server = http.createServer(app);
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + server.address().port + "/api/health";
    const denied = await fetch(url, { headers: { Origin: "https://unknown-origin.invalid" }});
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
    assert.deepEqual(await denied.json(), { message: "Origin not allowed" });
    const ok = await fetch(url);
    assert.equal(ok.status, 200);
    await ok.json();
    const entry = metrics.flush();
    assert.equal(entry.counts.requests, 2);
    assert.equal(entry.counts.forbidden, 1);
    assert.equal(entry.counts.serverErrors, 0);
    assert.equal(entry.byArea.system.requests, 2);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

const { createServerLifecycle, closeSocketHttpServer } = require("../utils/serverLifecycle");
const { Server: SocketServer } = require("socket.io");
const { setTimeout: delay } = require("node:timers/promises");

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("shutdown drains a real HTTP response, closes a live websocket and then closes databases", async t => {
  const app = express();
  const server = http.createServer(app);
  const io = new SocketServer(server);
  const entered = deferred(), release = deferred();
  const stages = [];
  const errors = [];
  const lifecycle = createServerLifecycle({
    closeTransport: () => closeSocketHttpServer(io, server),
    closeDatabases: async () => { stages.push("databases"); },
    flushMetrics: () => stages.push("metrics"),
    logError: (...args) => errors.push(args),
    deadlineMs: 2000,
  });
  app.use(lifecycle.rejectNewRequests);
  app.get("/slow", async (req, res) => {
    entered.resolve();
    await release.promise;
    res.json({ ok: true });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = "127.0.0.1:" + server.address().port;
  const socket = new WebSocket("ws://" + address + "/socket.io/?EIO=4&transport=websocket");
  t.after(async () => {
    release.resolve();
    socket.close();
    server.closeAllConnections();
    await io.close();
  });
  const connected = new Promise((resolve, reject) => {
    socket.addEventListener("error", reject, { once: true });
    socket.addEventListener("message", event => {
      if (event.data.startsWith("0")) socket.send("40");
      if (event.data.startsWith("40")) resolve();
    });
  });
  const disconnected = new Promise(resolve => socket.addEventListener("close", resolve, { once: true }));
  await connected;
  assert.equal(io.sockets.sockets.size, 1);

  const response = fetch("http://" + address + "/slow");
  await entered.promise;
  const shutdown = lifecycle.shutdown();
  assert.equal(lifecycle.draining, true);
  assert.equal(lifecycle.shutdown(), shutdown, "repeated signals reuse the same shutdown");
  await disconnected;
  assert.deepEqual(stages, [], "databases stay open while the HTTP request is active");
  const reply = {
    headers: {}, set(key, value) { this.headers[key] = value; return this; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; },
  };
  lifecycle.rejectNewRequests({}, reply, () => assert.fail("new request admitted during drain"));
  assert.equal(reply.code, 503);
  assert.equal(reply.headers.Connection, "close");
  release.resolve();
  assert.deepEqual(await (await response).json(), { ok: true });
  assert.equal(await shutdown, true);
  assert.deepEqual(stages, ["databases", "metrics"]);
  assert.deepEqual(errors, []);
  assert.equal(server.listening, false);
});

test("shutdown stops queued timers, waits for active jobs, and prevents new jobs", async () => {
  const started = deferred(), release = deferred();
  let calls = 0, lateCalls = 0;
  const stages = [];
  const lifecycle = createServerLifecycle({
    closeTransport: async () => { stages.push("transport"); },
    closeDatabases: async () => { stages.push("databases"); },
    flushMetrics: () => stages.push("metrics"),
    logError: () => assert.fail("unexpected job error"),
  });
  lifecycle.schedule(async () => {
    calls++;
    started.resolve();
    await release.promise;
  }, 5, true);
  lifecycle.schedule(() => { lateCalls++; }, 100);
  await delay(25);
  await started.promise;
  assert.equal(calls, 1, "periodic work must not overlap itself");
  const stopped = lifecycle.shutdown();
  lifecycle.schedule(() => { lateCalls++; }, 0);
  await delay(10);
  assert.deepEqual(stages, ["transport"]);
  release.resolve();
  assert.equal(await stopped, true);
  await delay(100);
  assert.equal(calls, 1);
  assert.equal(lateCalls, 0);
  assert.deepEqual(stages, ["transport", "databases", "metrics"]);
});

test("shutdown waits for startup and bounds a stalled or failed cleanup", async () => {
  const startup = deferred();
  const stages = [], errors = [];
  const lifecycle = createServerLifecycle({
    closeTransport: async () => { stages.push("transport"); },
    closeDatabases: async () => { stages.push("databases"); },
    flushMetrics: () => stages.push("metrics"),
    logError: message => errors.push(message),
    deadlineMs: 1000,
  });
  const stopped = lifecycle.shutdown(startup.promise);
  assert.equal(lifecycle.draining, true);
  await delay(5);
  assert.deepEqual(stages, []);
  startup.resolve();
  assert.equal(await stopped, true);
  assert.deepEqual(stages, ["transport", "databases", "metrics"]);

  const stalled = createServerLifecycle({
    closeTransport: () => new Promise(() => {}),
    closeDatabases: () => assert.fail("must not close the database before draining"),
    flushMetrics: () => assert.fail("must not report a completed drain"),
    logError: message => errors.push(message),
    deadlineMs: 20,
  });
  assert.equal(await stalled.shutdown(), false);
  assert.deepEqual(errors, ["Server shutdown deadline exceeded:"]);

  const failed = createServerLifecycle({
    closeTransport: async () => { throw new Error("private details"); },
    closeDatabases: () => assert.fail("must not close the database before draining"),
    flushMetrics: () => assert.fail("must not report a completed drain"),
    logError: message => errors.push(message),
  });
  assert.equal(await failed.shutdown(), false);
  assert.deepEqual(errors, ["Server shutdown deadline exceeded:", "Server shutdown failed:"]);
});


test("flashcard requests have their own fixed-cardinality metrics area", () => {
  const metrics = createProductionMetrics({ write: () => {} });
  for (const [path, status] of [["/flashcards/private-deck", 429], ["/flashcards", 200], ["/unknown/private-deck", 404]]) {
    const reply = new EventEmitter();
    reply.statusCode = status;
    reply.writableFinished = true;
    metrics.middleware({ path }, reply, () => {});
    reply.emit("finish");
    reply.emit("close");
  }
  const window = metrics.flush();
  assert.equal(window.byArea.flashcards.requests, 2);
  assert.equal(window.byArea.flashcards.rateLimited, 1);
  assert.equal(window.byArea.other.requests, 1);
  assert.ok(!JSON.stringify(window).includes("private-deck"));
});

test("make cached readiness results immutable until their exact expiry", async () => {
  const { createReadinessProbe } = require("../utils/readiness");
  let time = 0, calls = 0;
  const probe = createReadinessProbe({ clock: () => time, healthyTtlMs: 100, checkMain: () => { calls++; return true; }, checkSocial: () => true, checkAuthConfiguration: () => true });
  const first = await probe();
  assert.ok(Object.isFrozen(first)); assert.ok(Object.isFrozen(first.checks));
  time = 99; assert.equal(await probe(), first);
  time = 100; assert.notEqual(await probe(), first);
  assert.equal(calls, 2);
});

test("avoid pinging an unavailable database connection", async () => {
  const { pingMongo } = require("../utils/readiness");
  let calls = 0;
  const db = { command: async () => { calls++; return { ok: 1 }; } };
  assert.equal(await pingMongo({ readyState: 0, db }), false);
  assert.equal(await pingMongo({ readyState: 1 }), false);
  assert.equal(calls, 0);
  assert.equal(await pingMongo({ readyState: 1, db }), true);
  assert.equal(calls, 1);
});

test("reject new requests immediately when shutdown starts", async () => {
  const { createServerLifecycle } = require("../utils/serverLifecycle");
  let next = 0, status; const headers = {}, response = { set(key, value) { headers[key] = value; }, status(value) { status = value; return this; }, json(value) { return value; } };
  const lifecycle = createServerLifecycle({ closeTransport: async () => {}, closeDatabases: async () => {}, flushMetrics() {}, logError() {} });
  lifecycle.rejectNewRequests({}, response, () => next++);
  const shutdown = lifecycle.shutdown();
  assert.equal(lifecycle.shutdown(), shutdown);
  lifecycle.rejectNewRequests({}, response, () => next++);
  assert.equal(status, 503);
  assert.deepEqual(headers, { Connection: "close", "Retry-After": "5" });
  assert.equal(next, 1);
  assert.equal(await shutdown, true);
});

test("reset latency buckets after flushing a reporting window", async () => {
  const { EventEmitter } = require("node:events");
  const { createProductionMetrics } = require("../utils/productionMetrics");
  let time = 0; const writes = [];
  const metrics = createProductionMetrics({ monotonic: () => time, clock: () => time, write: value => writes.push(value) });
  for (const duration of [25, 30001]) {
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    metrics.middleware({ path: "/api/notes" }, res, () => {});
    time += duration; res.emit("finish"); res.emit("close");
  }
  const first = metrics.flush();
  assert.equal(first.counts.completed, 2);
  assert.equal(first.p95UpperBoundMs, "over_30000");
  assert.equal(first.latencyBuckets[0].count, 1);
  assert.equal(first.latencyBuckets.at(-1).count, 1);
  const next = metrics.flush();
  assert.equal(next.counts.requests, 0); assert.equal(next.p95UpperBoundMs, null);
  assert.equal(writes.length, 1);
});
