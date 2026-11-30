import test from "node:test";
import assert from "node:assert/strict";
import { filterRoomParticipants, orderRoomParticipants, participantDisplaySeconds, participantSeconds } from "../src/services/studyRoomRoster.js";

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
