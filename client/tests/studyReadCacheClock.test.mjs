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
