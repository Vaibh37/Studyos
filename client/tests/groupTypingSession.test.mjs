import assert from "node:assert/strict";
import { test } from "node:test";
import { createGroupTypingSession } from "../src/services/groupTypingSession.js";

function fixture(connected = true) {
  let resolveConnection, rejectConnection, nextId = 0, now = 0, connections = 0;
  const timers = new Map(), events = [], listeners = new Map(), updates = [], errors = [];
  let disconnects = 0;
  const socket = {
    connected,
    emit: (event, { groupId }) => events.push([event.split(":").at(-1), groupId]),
    on: (event, listener) => listeners.set(event, listener),
    off: (event, listener) => { if (listeners.get(event) === listener) listeners.delete(event); },
  };
  const session = createGroupTypingSession({
    connect: () => { connections++; return new Promise((resolve, reject) => { resolveConnection = resolve; rejectConnection = reject; }); },
    onUpdate: update => updates.push(update), onDisconnect: () => { disconnects++; }, onError: error => errors.push(error),
    setTimer: (fn, ms) => { const id = ++nextId; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimer: id => timers.delete(id),
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const advance = ms => {
    const end = now + ms;
    for (const [id, timer] of timers) {
      if (timer.at <= end) { now = timer.at; timers.delete(id); timer.fn(); }
    }
    now = end;
  };
  const receive = (event, payload) => listeners.get(event)?.(payload);
  return { session, socket, events, timers, listeners, updates, errors, flush, advance, receive,
    resolve: async () => { resolveConnection(socket); await flush(); },
    reject: async () => { rejectConnection(new Error("offline")); await flush(); },
    get connections() { return connections; }, get disconnects() { return disconnects; } };
}

test("rapid edits during a slow connection own one idle timer measured from the last key", async () => {
  const f = fixture(); f.session.connect(); f.session.start("A"); await f.flush();
  f.advance(500); f.session.start("A"); f.advance(500); f.session.start("A");
  assert.equal(f.connections, 1); assert.equal(f.timers.size, 1);
  await f.resolve(); assert.deepEqual(f.events, [["start", "A"]]);
  f.advance(2199); assert.equal(f.events.length, 1);
  f.advance(1); assert.deepEqual(f.events, [["start", "A"], ["stop", "A"]]);
  assert.equal(f.timers.size, 0);
});

test("blur, idle, group switch and disposal cancel stale pending connection work", async () => {
  for (const cancel of [f => f.session.stop(), f => f.advance(2200), f => f.session.select("B"), f => f.session.dispose()]) {
    const f = fixture(); f.session.start("A"); await f.flush();
    cancel(f); await f.resolve(); assert.deepEqual(f.events, []); assert.equal(f.timers.size, 0);
    f.session.dispose(); assert.equal(f.listeners.size, 0);
  }
});

test("switching active groups stops only the previous announcement, stale group stops are harmless", async () => {
  const f = fixture(); f.session.start("A"); await f.flush(); await f.resolve();
  f.session.start("B"); f.session.stop("A"); f.session.start("B");
  assert.equal(f.timers.size, 1);
  assert.deepEqual(f.events, [["start", "A"], ["stop", "A"], ["start", "B"]]);
  f.session.dispose(); assert.deepEqual(f.events.at(-1), ["stop", "B"]);
  assert.equal(f.connections, 1); assert.equal(f.listeners.size, 0); assert.equal(f.timers.size, 0);
});

test("offline events are not buffered; reconnect reannounces only still-active typing", async () => {
  const f = fixture(false); f.session.start("A"); await f.flush(); await f.resolve();
  assert.deepEqual(f.events, []);
  f.socket.connected = true; f.receive("connect");
  f.receive("group:typing:update", { groupId: "A" }); assert.equal(f.updates.length, 1);
  f.socket.connected = false; f.receive("disconnect"); assert.equal(f.disconnects, 1);
  f.socket.connected = true; f.receive("connect");
  assert.deepEqual(f.events, [["start", "A"], ["start", "A"]]);
  f.socket.connected = false; f.receive("disconnect"); f.advance(2200);
  f.socket.connected = true; f.receive("connect");
  assert.equal(f.events.length, 2); f.session.dispose();
});

test("a failed connection can retry on the next edit without leaving a stale timer", async () => {
  const f = fixture(); f.session.start("A"); await f.flush(); await f.reject();
  assert.equal(f.errors.length, 1);
  f.session.start("A"); await f.flush(); await f.resolve();
  assert.equal(f.connections, 2); assert.equal(f.timers.size, 1);
  f.session.stop(); f.session.stop();
  assert.deepEqual(f.events, [["start", "A"], ["stop", "A"]]);
});

test("a connection rejecting after disposal cannot update the former typing session", async () => {
  const f = fixture();
  f.session.start("A");
  await f.flush();
  f.session.dispose();
  await f.reject();
  f.session.start("B");
  await f.flush();
  assert.equal(f.connections, 1);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.events, []);
  assert.equal(f.timers.size, 0);
});

test("keep preconnecting separate from announcing typing", async () => {
  const f = fixture();
  f.session.connect(); await f.flush(); await f.resolve();
  assert.equal(f.connections, 1);
  assert.deepEqual(f.events, []);
  assert.equal(f.timers.size, 0);
  f.session.dispose();
  assert.equal(f.listeners.size, 0);
});
