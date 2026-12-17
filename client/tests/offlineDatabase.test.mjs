import { test } from "node:test";
import assert from "node:assert/strict";
import { createOfflineDatabaseOpener, OFFLINE_STORE } from "../src/services/offlineDatabase.js";

function fixture(timeoutMs = 1000) {
  const requests = [];
  const openDb = createOfflineDatabaseOpener({ timeoutMs, open: () => {
    const request = {};
    requests.push(request);
    return request;
  } });
  return { openDb, requests };
}

function connection() {
  return { closed: 0, stores: [], close() { this.closed++; }, createObjectStore(name) { this.stores.push(name); } };
}

function succeed(request, db = connection()) {
  request.result = db;
  request.onsuccess();
  return db;
}

test("blocked offline storage rejects shared callers, retries and disposes a late connection", { timeout: 2000 }, async () => {
  const { openDb, requests } = fixture();
  const first = openDb();
  assert.equal(openDb(), first);
  assert.equal(requests.length, 1);
  requests[0].onblocked?.();
  await assert.rejects(first, /Close other StudyOS tabs/);
  const retry = openDb();
  assert.equal(requests.length, 2);
  const db = succeed(requests[1]);
  assert.equal(await retry, db);
  const late = succeed(requests[0]);
  assert.equal(late.closed, 1);
  assert.equal(openDb(), retry);
});

test("stalled open times out, aborts a late schema upgrade and permits retry", { timeout: 2000 }, async () => {
  const { openDb, requests } = fixture(10);
  await assert.rejects(openDb(), /too long/);
  let aborted = 0;
  const late = connection();
  requests[0].result = late;
  requests[0].transaction = { abort() { aborted++; } };
  requests[0].onupgradeneeded();
  assert.equal(aborted, 1);
  assert.deepEqual(late.stores, []);
  const retry = openDb();
  const db = connection();
  requests[1].result = db;
  requests[1].onupgradeneeded();
  assert.deepEqual(db.stores, [OFFLINE_STORE]);
  succeed(requests[1], db);
  assert.equal(await retry, db);
});

test("unexpected close and version changes invalidate only their own connection", { timeout: 2000 }, async () => {
  const { openDb, requests } = fixture();
  const first = openDb();
  const db = succeed(requests[0]);
  assert.equal(await first, db);
  db.onclose?.();
  const second = openDb();
  assert.equal(requests.length, 2);
  const next = succeed(requests[1]);
  await second;
  db.onversionchange();
  assert.equal(db.closed, 1);
  assert.equal(openDb(), second);
  next.onversionchange();
  assert.equal(next.closed, 1);
  const third = openDb();
  assert.equal(requests.length, 3);
  succeed(requests[2]);
  await third;
});

test("synchronous and asynchronous open errors release the cached attempt", { timeout: 2000 }, async () => {
  const requests = [];
  let calls = 0;
  const openDb = createOfflineDatabaseOpener({ open: () => {
    if (++calls === 1) throw Error("Storage denied");
    const request = {};
    requests.push(request);
    return request;
  } });
  await assert.rejects(openDb(), /Storage denied/);
  const failed = openDb();
  requests[0].error = Error("Open failed");
  requests[0].onerror();
  await assert.rejects(failed, /Open failed/);
  const retry = openDb();
  const db = succeed(requests[1]);
  assert.equal(await retry, db);
});

test("initialize the offline schema only for a current open", async () => {
  const { openDb, requests } = fixture();
  const pending = openDb(); const db = connection();
  requests[0].result = db; requests[0].onupgradeneeded();
  assert.deepEqual(db.stores, [OFFLINE_STORE]);
  succeed(requests[0], db);
  assert.equal(await pending, db); assert.equal(await openDb(), db); assert.equal(requests.length, 1);
});
