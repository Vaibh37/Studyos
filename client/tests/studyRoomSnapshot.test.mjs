import test from "node:test";
import assert from "node:assert/strict";
import { applyRoomSnapshot, reconcileRoomParticipants } from "../src/services/studyRoomSnapshot.js";
import { participantDisplaySeconds } from "../src/services/studyRoomRoster.js";

const desk = Object.freeze({ character: "classic", lamp: "angle", activity: "writing", accessory: "books", encouragement: false });
const row = (id, fields = {}) => ({ id, name: "Student " + id, subject: "", status: "idle", elapsedMs: 0, startedAt: null, desk: { ...desk }, ...fields });
const decoded = value => JSON.parse(JSON.stringify(value));

test("a separately decoded identical snapshot reuses the array and every participant", () => {
  const previous = [row("a"), row("b", { status: "running", startedAt: 1000 })];
  const next = decoded(previous);
  assert.notStrictEqual(next[0], previous[0]);
  assert.notStrictEqual(next[0].desk, previous[0].desk);
  assert.strictEqual(reconcileRoomParticipants(previous, next), previous);
  const empty = [];
  assert.strictEqual(reconcileRoomParticipants(empty, []), empty);
});

test("any participant or desk value change replaces that participant only", () => {
  const previous = [row("a"), row("b")];
  const changes = [
    { name: "Changed" }, { subject: "Math" }, { status: "paused" },
    { startedAt: 1000 }, { elapsedMs: 2500 },
    ...Object.entries({ character: "short", lamp: "round", activity: "reading", accessory: "plant", encouragement: true })
      .map(([key, value]) => ({ desk: { ...desk, [key]: value } })),
  ];
  for (const change of changes) {
    const incoming = decoded(previous);
    Object.assign(incoming[1], change);
    const result = reconcileRoomParticipants(previous, incoming);
    assert.notStrictEqual(result, previous);
    assert.strictEqual(result[0], previous[0]);
    assert.strictEqual(result[1], incoming[1]);
    assert.deepEqual(result, incoming);
  }
});

test("new, removed and reordered participants follow authoritative packet order", () => {
  const previous = [row("a"), row("b"), row("c")];
  Object.freeze(previous);
  const incoming = [decoded(previous[2]), row("d"), decoded(previous[0])];
  const next = reconcileRoomParticipants(previous, incoming);
  assert.strictEqual(next[0], previous[2]);
  assert.strictEqual(next[1], incoming[1]);
  assert.strictEqual(next[2], previous[0]);
  assert.deepEqual(next.map(p => p.id), ["c", "d", "a"]);
  assert.deepEqual(reconcileRoomParticipants(previous, []), []);
  assert.deepEqual(previous.map(p => p.id), ["a", "b", "c"]);
});

test("added, removed and changed unknown fields never leave stale data, including nested values", () => {
  const previous = [row("a", { future: "one", desk: { ...desk, future: 1 } })];
  const samples = [
    row("a", { future: "two", desk: { ...desk, future: 1 } }),
    row("a", { future: "one", desk: { ...desk, future: 2 } }),
    row("a", { future: "one", desk: { ...desk, future: 1, tint: "red" } }),
    row("a", { future: "one", desk: { ...desk, future: 1 }, extra: true }),
    row("a"), row("a", { desk: null }), row("a", { future: { nested: true } }),
  ];
  for (const candidate of samples) {
    const incoming = [candidate];
    assert.strictEqual(reconcileRoomParticipants(previous, incoming)[0], candidate);
  }
  const nested = [row("a", { future: { nested: true } })];
  const copy = decoded(nested);
  assert.strictEqual(reconcileRoomParticipants(nested, copy)[0], copy[0]);
});

test("clock resamples even if roster is unchanged; an identical clock keeps state identity", () => {
  const participants = [row("a", { status: "running", startedAt: 1000 })];
  const before = { roomId: "room1", participants, offset: 0, connected: true, deskEvent: { id: "event" } };
  const incoming = { roomId: "room1", participants: decoded(participants), serverNow: 3000 };
  const next = applyRoomSnapshot(before, incoming, 2000);
  assert.strictEqual(next.participants, participants);
  assert.equal(next.offset, 1000);
  assert.equal(participantDisplaySeconds(next.participants[0], 2000 + next.offset), 2);
  assert.strictEqual(next.deskEvent, before.deskEvent);
  assert.equal(next.connected, true);
  assert.strictEqual(applyRoomSnapshot(next, incoming, 2000), next);
});

test("room switches and cleared presence never reuse a previous room's objects", () => {
  const original = [row("a")];
  const previous = { roomId: "room1", participants: original, offset: 0 };
  const incoming = { roomId: "room2", participants: decoded(original), serverNow: 1000 };
  const next = applyRoomSnapshot(previous, incoming, 1000);
  assert.strictEqual(next.participants, incoming.participants);
  assert.notStrictEqual(next.participants[0], original[0]);
  const rejoin = { roomId: "room1", participants: decoded(original), serverNow: 2000 };
  assert.strictEqual(applyRoomSnapshot({ ...previous, participants: [] }, rejoin, 2000).participants, rejoin.participants);
});

test("200-member rooms keep 199 unchanged row identities per one-person update", t => {
  let previous = Array.from({ length: 200 }, (_, index) => row(String(index)));
  let changed = 0;
  for (let i = 0; i < 60; i++) {
    const incoming = decoded(previous);
    incoming[i].subject = "Math";
    const next = reconcileRoomParticipants(previous, incoming);
    changed += next.filter((row, index) => row !== previous[index]).length;
    assert.deepEqual(next, incoming);
    previous = next;
  }
  assert.equal(changed, 60);
  t.diagnostic("60 one-member updates in a 200-member room: 12,000 → 60 changed row identities (99.5% fewer)");
});

test("unchanged empty room snapshots reuse state but new clock offsets do not", async () => {
  const { applyRoomSnapshot } = await import("../src/services/studyRoomSnapshot.js");
  const prior={roomId:"public:quiet",participants:[],offset:0};
  assert.strictEqual(applyRoomSnapshot(prior,{roomId:"public:quiet",participants:[],serverNow:100},100),prior);
  const updated=applyRoomSnapshot(prior,{roomId:"public:quiet",participants:[],serverNow:99},100);
  assert.notStrictEqual(updated,prior);assert.strictEqual(updated.participants,prior.participants);assert.equal(updated.offset,-1);
});

test("retain room participant identity only under identical server clock offset", async () => {
  const { applyRoomSnapshot }=await import("../src/services/studyRoomSnapshot.js");
  const p={roomId:"r",participants:[{id:"a",desk:{lamp:"angle"}}],offset:5};
  const incoming={roomId:"r",participants:structuredClone(p.participants),serverNow:15};
  assert.equal(applyRoomSnapshot(p,incoming,10),p);
  const changed=applyRoomSnapshot(p,incoming,9);
  assert.equal(changed.participants,p.participants);assert.equal(changed.offset,6);
});

test("conservatively replace a desk when a future nested property changes", async () => {
  const {reconcileRoomParticipants}=await import("../src/services/studyRoomSnapshot.js");
  const prior=[{id:"a",desk:{lamp:"angle",extra:"old"}},{id:"b"}];
  const incoming=[{id:"a",desk:{lamp:"angle",extra:"new"}},{id:"b"}];
  const result=reconcileRoomParticipants(prior,incoming);assert.equal(result[0],incoming[0]);assert.equal(result[1],prior[1]);
});
