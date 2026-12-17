import test from "node:test";
import assert from "node:assert/strict";
import { createRoomParticipantOrder, filterRoomParticipants, orderRoomParticipants, participantDisplaySeconds, participantSeconds } from "../src/services/studyRoomRoster.js";

const room = [
  { id: "paused", name: "Asha", subject: "Linear Algebra", status: "paused", elapsedMs: 5500, startedAt: null },
  { id: "active", name: "Bob", subject: "Physics", status: "running", elapsedMs: 400, startedAt: 1000 },
  { id: "self", name: "Chris", subject: "", status: "idle", elapsedMs: 0, startedAt: null },
  { id: "second", name: "Daniel", subject: "PHYSICS", status: "running", elapsedMs: 200, startedAt: 1000 },
];
const ids = rows => rows.map(p => p.id);

test("display time changes at whole-second boundaries only for running desks", () => {
  assert.equal(participantDisplaySeconds(room[0], 1000), 5);
  assert.equal(participantDisplaySeconds(room[0], 60000), 5);
  assert.equal(participantDisplaySeconds(room[1], 1000), 0);
  assert.equal(participantDisplaySeconds(room[1], 1599), 0);
  assert.equal(participantDisplaySeconds(room[1], 1600), 1);
  assert.equal(participantDisplaySeconds(room[1], 500), 0, "future starts are clamped");
  assert.equal(participantSeconds(room[1], 2000), 1.4, "duration ranking retains fractional precision");
});

test("activity order is stable and self-first; duration order changes as running students pass paused ones", () => {
  assert.deepEqual(ids(orderRoomParticipants(room, "self", "activity", null)), ["self", "active", "second", "paused"]);
  assert.deepEqual(ids(orderRoomParticipants(room, "self", "duration", 6000)), ["self", "paused", "active", "second"]);
  assert.deepEqual(ids(orderRoomParticipants(room, "self", "duration", 6300)), ["self", "active", "paused", "second"]);
  assert.deepEqual(ids(orderRoomParticipants(room, "self", "duration", 7000)), ["self", "active", "second", "paused"]);
  assert.deepEqual(ids(room), ["paused", "active", "self", "second"], "source order is unchanged");
});

test("search retains ranking, subject matches and the self alias", () => {
  const ordered = orderRoomParticipants(room, "self", "activity", null);
  assert.strictEqual(filterRoomParticipants(ordered, "self", ""), ordered);
  assert.deepEqual(ids(filterRoomParticipants(ordered, "self", "physics")), ["active", "second"]);
  assert.deepEqual(ids(filterRoomParticipants(ordered, "self", "algebra")), ["paused"]);
  assert.deepEqual(ids(filterRoomParticipants(ordered, "self", "you")), ["self"]);
  assert.deepEqual(ids(filterRoomParticipants(ordered, "self", "chris")), ["self"]);
  assert.deepEqual(filterRoomParticipants(ordered, "self", "no match"), []);
});


test("duration ticks reuse the ordered array until exact ranking changes", () => {
  const source = Object.freeze(room.map(row => Object.freeze({ ...row })));
  const select = createRoomParticipantOrder(source, "self", "duration");
  const initial = select(6000);
  assert.deepEqual(ids(initial), ["self", "paused", "active", "second"]);
  assert.strictEqual(select(6100), initial, "exact tie keeps original snapshot order");
  assert.strictEqual(select(6090), initial, "clock resample without crossing reuses the array");
  const passed = select(6200);
  assert.notStrictEqual(passed, initial);
  assert.deepEqual(ids(passed), ["self", "active", "paused", "second"]);
  assert.strictEqual(select(6250), passed);
  const rolledBack = select(6100);
  assert.deepEqual(ids(rolledBack), ids(initial), "a backwards tie restores the snapshot order");
  assert.deepEqual(ids(passed), ["self", "active", "paused", "second"], "old result is immutable");
  assert.deepEqual(ids(source), ids(room), "source is immutable");
  assert.strictEqual(rolledBack[0], source[2]);
  const changedSnapshot = source.map(row => row.id === "active" ? { ...row, elapsedMs: 9000, startedAt: null } : row);
  const next = createRoomParticipantOrder(changedSnapshot, "self", "duration")(6100);
  assert.strictEqual(next[1], changedSnapshot[1]);
  assert.deepEqual(ids(next), ids(orderRoomParticipants(changedSnapshot, "self", "duration", 6100)));
});

test("cached room ordering equals every full stable sort at room capacity", () => {
  let seed = 0x37bad;
  const random = max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % max;
  };
  const start = 1_800_000_000_000;
  const participants = Object.freeze(Array.from({ length: 200 }, (_, index) => Object.freeze({
    id: "desk-" + index, name: "Student " + index, subject: index % 3 ? "Physics" : "Math",
    status: index % 2 ? "running" : "paused",
    elapsedMs: random(300) * 1000,
    startedAt: index % 2 ? start + (random(180) - 90) * 1000 : null,
  })));
  const select = createRoomParticipantOrder(participants, "desk-133", "duration");
  let now = start - 100_000, previous = null, reused = 0;
  for (let tick = 0; tick < 1600; tick++) {
    // Includes future-start clamping, clock rollback, equal elapsed times,
    // long periods of stable rank and active desks crossing paused desks.
    now += tick % 97 === 0 ? -8000 : 1000;
    const expected = orderRoomParticipants(participants, "desk-133", "duration", now);
    const actual = select(now);
    assert.deepEqual(ids(actual), ids(expected), "same rank on tick " + tick);
    for (let index = 0; index < actual.length; index++) assert.strictEqual(actual[index], expected[index]);
    if (previous === actual) reused++;
    previous = actual;
  }
  assert(reused > 1000, "most timer ticks reuse the roster");
});

test("snapshot-scoped activity order is reused; ambiguous or nonfinite ranks keep legacy behavior", () => {
  const selectActivity = createRoomParticipantOrder(room, "self", "activity");
  assert.strictEqual(selectActivity(1), selectActivity(2));
  assert.deepEqual(ids(selectActivity(2)), ids(orderRoomParticipants(room, "self", "activity", 2)));
  const empty = createRoomParticipantOrder([], "self", "duration");
  assert.strictEqual(empty(1), empty(2));
  for (const broken of [
    [...room, { ...room[2] }],
    [...room, { id: "invalid", elapsedMs: NaN, startedAt: null }],
    [...room, { id: "infinite", elapsedMs: Infinity, startedAt: null }],
  ]) {
    const select = createRoomParticipantOrder(broken, "self", "duration");
    for (const now of [1, 6200, 1000]) {
      const expected = orderRoomParticipants(broken, "self", "duration", now);
      const actual = select(now);
      assert.deepEqual(actual, expected);
      assert(actual.every((row, index) => row === expected[index]));
    }
  }
});

test("running desk elapsed time never becomes negative after clock rollback", async () => {
  const { participantSeconds, participantDisplaySeconds } = await import("../src/services/studyRoomRoster.js");
  const row={id:"peer",status:"running",elapsedMs:2500,startedAt:10000};
  assert.equal(participantSeconds(row,9000),2.5);
  assert.equal(participantDisplaySeconds(row,9000),2);
  assert.equal(participantDisplaySeconds({...row,startedAt:null,elapsedMs:-1000},9000),0);
});

test("keep malformed infinite presence durations out of the display", async () => {
  for (const elapsedMs of [Infinity, -Infinity, NaN]) assert.equal(participantDisplaySeconds({ elapsedMs, startedAt: null }, 0), 0);
  assert.equal(participantDisplaySeconds({ elapsedMs: 1999, startedAt: null }, 0), 1);
});

test("retain stable equal durations independently of previous sorting calls", async () => {
  const a={id:"a",elapsedMs:1000,startedAt:null}, b={id:"b",elapsedMs:1000,startedAt:null};
  const sort=createRoomParticipantOrder([b,a],"self","duration");
  assert.deepEqual(sort(0),[b,a]);assert.equal(sort(1000),sort(0));
});

test("leave the incoming roster unchanged during duration ordering", async () => {
  const initial=room.map(row=>Object.freeze({...row}));Object.freeze(initial);
  const before=ids(initial);orderRoomParticipants(initial,"self","duration",12000);
  createRoomParticipantOrder(initial,"self","duration")(30000);
  assert.deepEqual(ids(initial),before);
});
