import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { sortCalendarEvents, sortCalendarGuestSessions, sortGuestStudySessions } from "../src/services/historyOrder.js";

const oldEvents = events => [...events].sort((a, b) => new Date(a.date) - new Date(b.date));
const oldCalendarSessions = sessions => [...sessions].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
const oldStudySessions = sessions => [...sessions].sort((a, b) =>
  new Date(b.startedAt || b.endedAt || b.createdAt || 0) - new Date(a.startedAt || a.endedAt || a.createdAt || 0));

test("history sorts match previous stable date ordering without changing record identity", () => {
  const values = [
    "2026-11-30T01:00:00Z", "2026-11-30T06:30:00+05:30", // same instant
    "2026-11-30", "2026-11-30T00:00:00", "2026-11-29T23:00:00-02:00",
    "2026-03-08T01:59:00", "2026-03-08T03:01:00", // DST boundaries
    "invalid", null, undefined, 0, Date.UTC(2026, 10, 30), new Date(2026, 10, 30, 7),
  ];
  for (const dates of [values, [...values].reverse(), [...values.slice(4), ...values.slice(0, 4)]]) {
    const events = Object.freeze(dates.map((date, i) => Object.freeze({ _id: i, date })));
    const sessions = Object.freeze(dates.map((startedAt, i) => Object.freeze({
      _id: i, startedAt,
      endedAt: i % 2 ? "2026-11-29T22:00:00Z" : null,
      createdAt: i % 3 ? "2026-10-01" : undefined,
    })));
    for (const [rows, original, optimized] of [
      [events, oldEvents, sortCalendarEvents],
      [sessions, oldCalendarSessions, sortCalendarGuestSessions],
      [sessions, oldStudySessions, sortGuestStudySessions],
    ]) {
      const before = original(rows);
      const after = optimized(rows);
      assert.notEqual(after, rows);
      assert.deepEqual(after.map(row => row._id), before.map(row => row._id));
      after.forEach((row, index) => assert.equal(row, before[index]));
    }
  }
});

test("calendar retains original event-before-task ordering for identical timestamps", () => {
  const events = [
    { _id: "later", date: "2026-12-02" },
    { _id: "event", date: "2026-12-01T00:00:00Z" },
    { _id: "task:one", date: "2026-12-01" },
    { _id: "task:two", date: "2026-11-30T19:00:00-05:00" },
    { _id: "earlier", date: "2026-11-30" },
  ];
  assert.deepEqual(sortCalendarEvents(events).map(row => row._id),
    ["earlier", "event", "task:one", "task:two", "later"]);
});

test("guest study and calendar session fallback rules stay distinct; empty and sparse lists stay compatible", () => {
  const rows = [
    { _id: "missing-start", endedAt: "2026-12-02" },
    { _id: "missing-both", createdAt: "2026-12-01" },
    { _id: "invalid-start", startedAt: "bad", endedAt: "2026-12-03" },
    { _id: "normal", startedAt: "2026-11-30" },
    {},
  ];
  const sparse = [rows[0], undefined, rows[3], undefined];
  delete sparse[1];
  for (const fixture of [rows, [], rows.slice(0, 1), sparse]) {
    assert.deepEqual(sortCalendarGuestSessions(fixture), oldCalendarSessions(fixture));
    assert.deepEqual(sortGuestStudySessions(fixture), oldStudySessions(fixture));
    assert.deepEqual(sortCalendarEvents(fixture), oldEvents(fixture));
  }
});

test("large histories parse only one timestamp per record", t => {
  const size = 20_000;
  let seed = 37;
  const fixtures = Array.from({ length: size }, (_, i) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return { id: i, value: new Date(Date.UTC(2026, 0, 1) + (seed % 400_000) * 60_000).toISOString() };
  });
  for (const [key, original, optimized] of [
    ["date", oldEvents, sortCalendarEvents],
    ["startedAt", oldCalendarSessions, sortCalendarGuestSessions],
    ["startedAt", oldStudySessions, sortGuestStudySessions],
  ]) {
    let reads = 0;
    const rows = fixtures.map(({ id, value }) => ({ id, get [key]() { reads++; return value; } }));
    const begin = performance.now();
    const expected = original(rows);
    const oldMs = performance.now() - begin;
    const oldReads = reads;
    reads = 0;
    const start = performance.now();
    const actual = optimized(rows);
    const newMs = performance.now() - start;
    assert.equal(actual.length, size);
    actual.forEach((row, i) => assert.equal(row, expected[i]));
    assert.equal(reads, size);
    assert(oldReads > size * 10);
    t.diagnostic(`${optimized.name}: date reads ${oldReads} -> ${reads}; ${oldMs.toFixed(1)} -> ${newMs.toFixed(1)} ms (informational)`);
  }
});

test("server-sorted events and task deadlines still preserve stable merge order", t => {
  let reads = 0;
  const count = 10_000;
  const records = ["event", "task"].flatMap(source => Array.from({ length: count }, (_, index) => {
    const value = new Date(Date.UTC(2026, 10, 1) + index * 60_000).toISOString();
    return { id: source + index, get date() { reads++; return value; } };
  }));
  const expected = oldEvents(records);
  const oldReads = reads;
  reads = 0;
  const actual = sortCalendarEvents(records);
  actual.forEach((row, index) => assert.equal(row, expected[index]));
  assert.equal(reads, count * 2);
  assert(oldReads >= count * 2);
  t.diagnostic(`Two sorted runs: ${oldReads} -> ${reads} date reads`);
});

test("return detached arrays while retaining immutable history rows", async () => {
  const { sortCalendarEvents }=await import("../src/services/historyOrder.js");
  const row=Object.freeze({date:"2026-12-17"});const rows=Object.freeze([row]);
  const sorted=sortCalendarEvents(rows);
  assert.notEqual(sorted,rows);assert.equal(sorted[0],row);sorted.pop();assert.equal(rows.length,1);
});
