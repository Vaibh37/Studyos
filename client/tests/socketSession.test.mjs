import test from "node:test";
import assert from "node:assert/strict";
import { createSocketSession } from "../src/services/socketSession.js";

const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture(options = {}) {
  const events = new Map(), timers = new Map(), intervals = new Map(), tokens = [], connections = [];
  let nextId = 0, currentUser, refresh = async () => "fresh", cached = async () => "cached";
  const socket = {
    connected: false,
    on(event, fn) { events.set(event, fn); },
    removeAllListeners() { events.clear(); },
    connect() { this.connected = true; connections.push({ ...this.auth }); return this; },
    disconnect(reason = "io client disconnect") {
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected) events.get("disconnect")?.(reason);
      return this;
    },
  };
  const user = { async getIdToken(force) { tokens.push(Boolean(force)); return force ? refresh() : cached(); } };
  currentUser = user;
  const session = createSocketSession({
    getUser: () => currentUser,
    getAppCheckToken: async () => "app-check",
    loadSocketClient: async () => ({ io: (_, { auth }) => { socket.auth = auth; return socket.connect(); } }),
    apiUrl: "https://example.invalid",
    logger: { log() {}, warn() {}, error() {} },
    setInterval(fn, ms) { intervals.set(++nextId, { fn, ms }); return nextId; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn, ms) { timers.set(++nextId, { fn, ms }); return nextId; },
    clearTimeout(id) { timers.delete(id); },
    ...options,
  });
  const fire = () => {
    assert.equal(timers.size, 1, "exactly one recovery retry must be scheduled");
    const [id, { fn, ms }] = timers.entries().next().value;
    assert(ms >= 1000 && ms <= 120_000, "retry must back off but not wait forty minutes");
    timers.delete(id); fn();
  };
  return { session, socket, user, tokens, timers, intervals, connections, fire,
    refresh(fn) { refresh = fn; }, cached(fn) { cached = fn; },
    switchUser(next) { currentUser = next; session.disconnectObsoleteSocket(next); } };
}

const transient = () => Object.assign(new Error("offline"), { code: "auth/network-request-failed" });
test("transient server-disconnect refresh failure retries with fresh credentials without another page action", async () => {
  const f = fixture();
  await f.session.connectSocket();
  f.refresh(async () => { throw transient(); });
  f.socket.disconnect("io server disconnect");
  await settle();
  assert.equal(f.socket.connected, false);
  assert.deepEqual(f.connections.map(x => x.token), ["cached"]);
  f.refresh(async () => "newly-refreshed");
  f.fire();
  await settle();
  assert.equal(f.socket.connected, true);
  assert.deepEqual(f.connections.map(x => x.token), ["cached", "newly-refreshed"]);
  assert.deepEqual(f.tokens, [false, true, true]);
  assert.equal(f.timers.size, 0);
  f.session.disconnectSocket();
});

test("repeated transient failures back off; another caller cannot reconnect with a cached token", async () => {
  const f = fixture();
  await f.session.connectSocket();
  f.refresh(async () => { throw transient(); });
  f.socket.disconnect("io server disconnect");
  await settle();
  let delay = 0;
  for (let i = 0; i < 8; i++) {
    const current = [...f.timers.values()][0].ms;
    assert(current >= delay);
    delay = current;
    assert.equal(await f.session.connectSocket(), f.socket);
    assert.equal(f.socket.connected, false);
    assert.deepEqual(f.connections.map(x => x.token), ["cached"]);
    // A periodic refresh while recovery is already scheduled must not create
    // a second credential request or timer.
    [...f.intervals.values()][0].fn();
    assert.equal(f.timers.size, 1);
    f.fire();
    await settle();
  }
  assert.equal(delay, 120_000);
  f.refresh(async () => "recovered");
  f.fire(); await settle();
  assert.deepEqual(f.connections.map(x => x.token), ["cached", "recovered"]);
  f.session.disconnectSocket();
  assert.equal(f.timers.size, 0);
});

test("permanent credential failures remain disconnected and do not schedule a retry", async () => {
  const f = fixture();
  await f.session.connectSocket();
  f.refresh(async () => { throw Object.assign(new Error("revoked"), { code: "auth/user-token-expired" }); });
  f.socket.disconnect("io server disconnect");
  await settle();
  assert.equal(f.timers.size, 0);
  assert.equal(await f.session.connectSocket(), f.socket);
  assert.equal(f.socket.connected, false);
  assert.deepEqual(f.connections.map(x => x.token), ["cached"]);
  f.session.disconnectSocket();
});

test("account change cancels scheduled recovery and ignores a late forced credential", async () => {
  const f = fixture();
  await f.session.connectSocket();
  f.refresh(async () => { throw transient(); });
  f.socket.disconnect("io server disconnect");
  await settle();
  const staleRetry = [...f.timers.values()][0].fn;
  f.switchUser(null);
  assert.equal(f.timers.size, 0);
  assert.equal(f.intervals.size, 0);
  staleRetry(); await settle();
  assert.deepEqual(f.tokens, [false, true]);

  f.switchUser(f.user);
  await f.session.connectSocket();
  let resolve;
  f.refresh(() => new Promise(done => { resolve = done; }));
  f.socket.disconnect("io server disconnect");
  await settle();
  f.switchUser(null);
  resolve("obsolete");
  await settle();
  assert.equal(f.socket.connected, false);
  assert.equal(f.session.getSocket(), null);
  assert.deepEqual(f.connections.map(x => x.token), ["cached", "cached"]);
  assert.equal(f.timers.size, 0);
});

test("periodic refresh timeout disconnects and retries; late credentials cannot reconnect", async () => {
  const f = fixture({ credentialTimeoutMs: 10 });
  await f.session.connectSocket();
  let resolve;
  f.refresh(() => new Promise(done => { resolve = done; }));
  [...f.intervals.values()][0].fn();
  await new Promise(done => setTimeout(done, 30));
  assert.equal(f.socket.connected, false);
  assert.equal(f.timers.size, 1);
  resolve("late-token"); await settle();
  assert.deepEqual(f.connections.map(x => x.token), ["cached"]);
  f.refresh(async () => "after-timeout");
  f.fire(); await settle();
  assert.deepEqual(f.connections.map(x => x.token), ["cached", "after-timeout"]);
  f.session.disconnectSocket();
});

test("ordinary credential acquisition cannot overwrite a newer forced refresh", async () => {
  const f = fixture();
  await f.session.connectSocket();
  let resolve;
  f.cached(() => new Promise(done => { resolve = done; }));
  const earlier = f.session.connectSocket();
  f.refresh(async () => "new-token");
  f.socket.disconnect("io server disconnect");
  await settle();
  assert.equal(f.socket.auth.token, "new-token");
  resolve("old-token"); await earlier;
  assert.equal(f.socket.auth.token, "new-token");
  f.session.disconnectSocket();
});

test("disconnect during initial credential acquisition cannot resurrect a socket", async () => {
  const f = fixture();
  let resolve;
  f.cached(() => new Promise(done => { resolve = done; }));
  const result = f.session.connectSocket();
  f.session.disconnectSocket();
  resolve("late-initial-token");
  await assert.rejects(result, /cancelled/);
  assert.equal(f.session.getSocket(), null);
  assert.equal(f.connections.length, 0);
  assert.equal(f.intervals.size, 0);
});

test("reject a logged-out connection before credentials or transport load", async () => {
  let requests = 0;
  const f = fixture({ getUser: () => null, getAppCheckToken: () => { requests++; }, loadSocketClient: () => { requests++; } });
  await assert.rejects(f.session.connectSocket(), /not logged in/);
  assert.equal(requests, 0);
  assert.equal(f.connections.length, 0);
  assert.equal(f.timers.size, 0);
});
