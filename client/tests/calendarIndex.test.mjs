import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  calendarMonthKey, emptyCalendarDay, getDateKey, indexCalendarEvents,
  indexCalendarSessions, parseEventDate,
} from "../src/services/calendarIndex.js";

const dateKey = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
function oldEventDate(value) {
  if (!value) return null;
  const match = typeof value === "string" && value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return new Date(Number(match[1]), Number(match[2])-1, Number(match[3]));
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : new Date(d.getFullYear(),d.getMonth(),d.getDate());
}
function oldSessionDate(s) {
  const value = s.startedAt || s.endedAt;
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
const sortEvents = events => [...events].sort((a,b) => {
  const x = oldEventDate(a.date), y = oldEventDate(b.date);
  if (!x && !y) return 0;
  if (!x) return 1;
  if (!y) return -1;
  return x-y;
});
const duration = records => records.reduce((total,s) => total + Number(s.durationSeconds || 0),0);
const oldDay = (events, sessions, day) => {
  const key = dateKey(day);
  const dayEvents = events.filter(e => {
    const d = oldEventDate(e.date); return d && dateKey(d) === key;
  });
  const daySessions = sessions.filter(s => {
    const d = oldSessionDate(s); return d && dateKey(d) === key;
  }).sort((a,b) => new Date(b.startedAt || b.endedAt) - new Date(a.startedAt || a.endedAt));
  return { events: dayEvents, sessions: daySessions, seconds: duration(daySessions) };
};
const oldMonth = (events,sessions,month) => {
  const sameMonth = d => d && d.getFullYear() === month.getFullYear() && d.getMonth() === month.getMonth();
  return {
    events: events.filter(e => sameMonth(oldEventDate(e.date))).length,
    seconds: duration(sessions.filter(s => sameMonth(oldSessionDate(s)))),
  };
};
const indexedDay = (events,sessions,date) => {
  const key = getDateKey(date);
  return { events: events.days.get(key) ?? emptyCalendarDay.events, ...(sessions.days.get(key) ?? { sessions: emptyCalendarDay.sessions, seconds: 0 }) };
};
const indexedMonth = (events,sessions,date) => ({
  events: events.months.get(calendarMonthKey(date)) ?? 0,
  seconds: sessions.months.get(calendarMonthKey(date)) ?? 0,
});
const freeze = list => Object.freeze(list.map(Object.freeze));

test("calendar indexes preserve date-only deadlines, stable ties, local dates, fallback, and month totals", () => {
  const events = freeze([
    { _id: "task:1", date: "2026-11-30T23:59:59Z", source: "task" },
    { _id: "same", date: "2026-11-30T00:00:00+14:00" },
    { _id: "last", date: "2026-12-01" },
    { _id: "previous", date: "2026-10-31" },
    { _id: "invalid", date: "no-date" },
    { _id: "missing" },
    { _id: "rollover", date: "2026-11-31" },
    { _id: "numeric", date: Date.UTC(2026,10,30,14) },
  ]);
  const sessions = freeze([
    { _id: "first-tie", startedAt: "2026-11-30T12:00:00", durationSeconds: "120" },
    { _id: "earlier", startedAt: "2026-11-30T03:00:00", durationSeconds: 60 },
    { _id: "second-tie", startedAt: "2026-11-30T12:00:00", durationSeconds: 5 },
    { _id: "latest", endedAt: "2026-11-30T23:59:00", durationSeconds: 90 },
    { _id: "cross-midnight", startedAt: "2026-12-01T00:05:00Z", durationSeconds: 555 },
    { _id: "invalid-start", startedAt: "bad", endedAt: "2026-11-30T20:00:00", durationSeconds: 999 },
    { _id: "missing", durationSeconds: 200 },
    { _id: "other-month", startedAt: "2026-10-31T12:00:00", durationSeconds: 600 },
    { _id: "dst-before", startedAt: "2026-03-08T01:00:00", durationSeconds: 60 },
    { _id: "dst-after", startedAt: "2026-03-08T04:00:00", durationSeconds: 210 },
  ]);
  const ei = indexCalendarEvents(events), si = indexCalendarSessions(sessions);
  const sorted = sortEvents(events);
  for (let i=-40; i<40; i++) {
    const date = new Date(2026,10,30+i);
    assert.deepEqual(indexedDay(ei,si,date),oldDay(sorted,sessions,date));
    assert.deepEqual(indexedMonth(ei,si,date),oldMonth(events,sessions,date));
  }
  const dst = new Date(2026,2,8);
  assert.deepEqual(indexedDay(ei,si,dst),oldDay(sorted,sessions,dst));
  assert.deepEqual(indexedDay(ei,si,new Date(2026,10,30)).events.slice(0,2).map(e=>e._id),["task:1","same"]);
  assert.equal(getDateKey(parseEventDate("2026-11-30T00:00:00+14:00")), "2026-11-30");
  assert.deepEqual(indexedDay(indexCalendarEvents([]),indexCalendarSessions([]),dst),emptyCalendarDay);
});

test("day totals retain sorted addition order; monthly totals retain original order", () => {
  const sessions = [
    { startedAt:"2026-11-30T02:00:00", durationSeconds:1e16 },
    { startedAt:"2026-11-30T03:00:00", durationSeconds:1 },
    { startedAt:"2026-11-30T04:00:00", durationSeconds:-1e16 },
    { startedAt:"2026-11-29T03:00:00", durationSeconds:"bad" },
  ];
  const ei = indexCalendarEvents([]), si = indexCalendarSessions(sessions);
  const date = new Date(2026,10,30);
  assert.deepEqual(indexedDay(ei,si,date),oldDay([],sessions,date));
  assert.deepEqual(indexedMonth(ei,si,date),oldMonth([],sessions,date));
});

test("42-cell calendar and repeated selection use one read per history record", t => {
  let eventReads=0, sessionReads=0, durationReads=0;
  const dateAt = i => new Date(2026,10,30-i%400,12).toISOString();
  const events = Array.from({length: 6000},(_,i) => {
    const value=dateAt(i);
    return { _id: i, get date() {eventReads++; return value;} };
  });
  const sessions = Array.from({length: 18000},(_,i) => {
    const value=dateAt(i);
    return { _id: i, get startedAt() {sessionReads++; return value;}, get durationSeconds() {durationReads++; return i%6000;} };
  });
  const days = Array.from({length:42},(_,i)=>new Date(2026,10,1+i));
  const oldStart = performance.now();
  const oldSorted = sortEvents(events);
  const expected = days.map(day=>oldDay(oldSorted,sessions,day));
  const expectedMonth = oldMonth(events,sessions,days[0]);
  const oldMs=performance.now()-oldStart;
  const oldEventReads=eventReads,oldSessionReads=sessionReads,oldDurationReads=durationReads;
  eventReads=sessionReads=durationReads=0;
  const start=performance.now();
  const ei=indexCalendarEvents(events),si=indexCalendarSessions(sessions);
  const actual=days.map(date=>indexedDay(ei,si,date));
  assert.deepEqual(actual,expected);
  assert.deepEqual(indexedMonth(ei,si,days[0]),expectedMonth);
  const newMs=performance.now()-start;
  // Navigate and select several dates with the same memoized indexes.
  for(let i=0;i<100;i++) {
    indexedDay(ei,si,days[i%42]);
    indexedMonth(ei,si,days[i%42]);
  }
  assert.equal(eventReads,events.length);
  assert.equal(sessionReads,sessions.length);
  assert.equal(durationReads,sessions.length);
  assert.ok(oldEventReads >= events.length*43);
  assert.ok(oldSessionReads >= sessions.length*43);
  t.diagnostic(`Source date reads: events ${oldEventReads} -> ${eventReads}, sessions ${oldSessionReads} -> ${sessionReads}; durations ${oldDurationReads} -> ${durationReads}; elapsed ${oldMs.toFixed(1)} -> ${newMs.toFixed(1)} ms (informational)`);
});

test("index leap-day events and keep adjacent month counts separate", async () => {
  const { indexCalendarEvents, indexCalendarSessions, calendarMonthKey, emptyCalendarDay } = await import("../src/services/calendarIndex.js");
  const event = { date: "2028-02-29T23:30:00-08:00" };
  const result = indexCalendarEvents([event, { date: "2028-03-01" }, { date: "not-a-date" }]);
  assert.deepEqual(result.days.get("2028-02-29"), [event]);
  assert.equal(result.months.get(calendarMonthKey(new Date(2028,1,1))), 1);
  assert.equal(result.months.get(calendarMonthKey(new Date(2028,2,1))), 1);
  assert.equal(indexCalendarSessions([{ startedAt: "invalid", durationSeconds: 60 }]).days.size, 0);
  assert(Object.isFrozen(emptyCalendarDay.events) && Object.isFrozen(emptyCalendarDay.sessions));
});

test("preserve frozen empty calendar state for consumers", async () => {
  const { emptyCalendarDay }=await import("../src/services/calendarIndex.js");
  assert.ok(Object.isFrozen(emptyCalendarDay));assert.ok(Object.isFrozen(emptyCalendarDay.events));assert.ok(Object.isFrozen(emptyCalendarDay.sessions));
  assert.throws(()=>emptyCalendarDay.events.push({}),TypeError);
});

test("keep event index construction independent of record mutation", async () => {
  const { indexCalendarEvents }=await import("../src/services/calendarIndex.js");
  const row=Object.freeze({_id:"one",date:"2026-12-17"}),rows=Object.freeze([row]);
  const first=indexCalendarEvents(rows),second=indexCalendarEvents(rows);
  first.days.get("2026-12-17").pop();
  assert.deepEqual(second.days.get("2026-12-17"),[row]);
});
