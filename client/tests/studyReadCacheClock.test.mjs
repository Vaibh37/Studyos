import test from "node:test";
import assert from "node:assert/strict";
import { createStudyReadCache } from "../src/services/studyReadCache.js";

function fixture() {
  let wall = 100_000, elapsed = 0, calls = 0;
  const cache = createStudyReadCache({ ttl: 20_000, now: () => wall, monotonic: () => elapsed });
  const user = { uid: "reader" };
  const read = (account = user, options) => cache.read(account, "/api/tasks", async () => [{ id: ++calls }], options);
  return { cache, user, read, advance: (wallMs, elapsedMs) => { wall += wallMs; elapsed += elapsedMs; } };
}

test("a backwards wall-clock change cannot extend the private read cache TTL", async () => {
  const { read, advance } = fixture();
  assert.deepEqual(await read(), [{ id: 1 }]);
  advance(-60 * 60_000, 19_999);
  assert.deepEqual(await read(), [{ id: 1 }]);
  advance(1, 1);
  assert.deepEqual(await read(), [{ id: 2 }]);
});

test("a suspended elapsed clock cannot retain data after wall-clock expiry", async () => {
  const { read, advance } = fixture();
  assert.deepEqual(await read(), [{ id: 1 }]);
  advance(19_999, 0);
  assert.deepEqual(await read(), [{ id: 1 }]);
  advance(1, 0);
  assert.deepEqual(await read(), [{ id: 2 }]);
});

test("fresh reads, mutation invalidation and account isolation still override TTL", async () => {
  const { cache, user, read } = fixture();
  const rows = await read();
  rows[0].id = -1;
  assert.deepEqual(await read(), [{ id: 1 }]);
  assert.deepEqual(await read(user, { fresh: true }), [{ id: 2 }]);
  const finish = cache.beginWrite(user);
  assert.deepEqual(await read(), [{ id: 3 }]);
  finish();
  assert.deepEqual(await read(), [{ id: 4 }]);
  assert.deepEqual(await read({ uid: user.uid }), [{ id: 5 }]);
});

test("overlapping writes keep cached private data disabled until both finish", async () => {
  const { createStudyReadCache } = await import("../src/services/studyReadCache.js");
  const cache=createStudyReadCache();const user={uid:"alice"};let count=0;
  const read=()=>cache.read(user,"/tasks",async()=>[{count:++count}]);
  await read();const first=cache.beginWrite(user), second=cache.beginWrite(user);first();
  assert.deepEqual(await read(),[{count:2}]);assert.deepEqual(await read(),[{count:3}]);
  first();second();assert.deepEqual(await read(),[{count:4}]);assert.deepEqual(await read(),[{count:4}]);
});

test("release failed coalesced private reads for a clean retry", async () => {
  const { createStudyReadCache } = await import("../src/services/studyReadCache.js");
  const cache = createStudyReadCache(); let calls = 0;
  const bad = () => { calls++; return Promise.reject(Error("offline")); };
  const first = cache.read("uid", "/notes", bad), second = cache.read("uid", "/notes", bad);
  await Promise.all([assert.rejects(first, /offline/), assert.rejects(second, /offline/)]);
  assert.equal(calls, 1);
  assert.deepEqual(await cache.read("uid", "/notes", () => { calls++; return [{ id: "n" }]; }), [{ id: "n" }]);
  assert.equal(calls, 2);
});
