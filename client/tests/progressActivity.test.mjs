import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  addDays, dateKey, getCurrentStreak, getProgressPeriods, getRecentActivity, startOfDay,
} from "../src/services/progressActivity.js";

const formatStudyTime = seconds => {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  if (minutes > 0) return `${minutes}m`;
  if (safe > 0) return `${Math.floor(safe)}s`;
  return "0m";
};

// The former implementation builds every display item before the stable sort.
const previousActivity = (sessions, tasks, format) => [
  ...sessions.map(session => ({
    id: `session-${session._id || session.id || session._date.getTime()}`,
    type: "session",
    date: session._date,
    title: session.subjectName || "Focus session",
    meta: format(session._duration),
  })),
  ...tasks.map(task => ({
    id: `task-${task._id || task.id}`,
    type: "task",
    date: task._date,
    title: task.title || "Completed task",
    meta: "Completed",
  })),
].sort((a, b) => b.date - a.date).slice(0, 8);

const record = (id, timestamp, extra = {}) => Object.freeze({ _id: id, _date: new Date(timestamp), ...extra });

test("recent activity keeps exact titles, IDs, metadata and stable tie order", () => {
  const sessions = Object.freeze([
    record("old", 10, { _duration: 1 }),
    record("first-tie", 20, { _duration: 60, subjectName: "Math" }),
    record(undefined, 30, { _duration: 3660, id: "guest" }),
    record("second-tie", 20, { _duration: 150 }),
    record(undefined, 40, { _duration: 8 }),
  ]);
  const tasks = Object.freeze([
    record("task-tied", 20),
    record("newest", 50, { title: "Read" }),
    record("oldest", 0),
    record(undefined, 20, { id: "local", title: "Practice" }),
    record("third-tie", 20),
  ]);
  const actual = getRecentActivity(sessions, tasks, formatStudyTime);
  assert.deepEqual(actual, previousActivity(sessions, tasks, formatStudyTime));
  assert.deepEqual(actual.map(item => item.id), [
    "task-newest", "session-40", "session-guest", "session-first-tie",
    "session-second-tie", "task-task-tied", "task-local", "task-third-tie",
  ]);
  assert.deepEqual(actual.map(item => item.meta), [
    "Completed", "8s", "1h 1m", "1m", "2m", "Completed", "Completed", "Completed",
  ]);
  assert.deepEqual(getRecentActivity([], [], formatStudyTime), []);
  assert.deepEqual(getRecentActivity([], tasks, formatStudyTime), previousActivity([], tasks, formatStudyTime));
});

test("selection matches a complete stable sort for ascending, descending, shuffled and all-equal histories", () => {
  for (const timeFor of [
    i => i,
    i => 1000 - i,
    i => (i * 733) % 997,
    () => 500,
  ]) {
    for (const size of [1, 7, 8, 9, 1000]) {
      const sessions = Array.from({ length: size }, (_, i) => record(`s${i}`, timeFor(i), { _duration: i + 1 }));
      const tasks = Array.from({ length: size }, (_, i) => record(`t${i}`, timeFor(i + size)));
      assert.deepEqual(getRecentActivity(sessions, tasks, formatStudyTime), previousActivity(sessions, tasks, formatStudyTime));
    }
  }
});

test("60,000 activity records produce identical results while formatting only visible items", t => {
  let titleReads = 0;
  let formats = 0;
  const format = seconds => { formats++; return formatStudyTime(seconds); };
  const sessions = Array.from({ length: 40000 }, (_, i) => ({
    _id: `s${i}`,
    _date: new Date(1700000000000 + (i * 15485863 % 40001) * 1000),
    _duration: 1 + i % 3600,
    get subjectName() { titleReads++; return "Focus"; },
  }));
  const tasks = Array.from({ length: 20000 }, (_, i) => ({
    _id: `t${i}`,
    _date: new Date(1700000000000 + (i * 104729 % 40001) * 1000),
    get title() { titleReads++; return "Task"; },
  }));
  const oldStart = performance.now();
  const expected = previousActivity(sessions, tasks, format);
  const oldMs = performance.now() - oldStart;
  const oldTitleReads = titleReads;
  const oldFormats = formats;
  titleReads = formats = 0;
  const newStart = performance.now();
  const actual = getRecentActivity(sessions, tasks, format);
  const newMs = performance.now() - newStart;
  assert.deepEqual(actual, expected);
  assert.equal(oldTitleReads, 60000);
  assert.equal(oldFormats, 40000);
  assert.equal(titleReads, 8);
  assert.equal(formats, actual.filter(item => item.type === "session").length);
  t.diagnostic(`Activity display items: ${oldTitleReads} -> ${titleReads}; duration formats: ${oldFormats} -> ${formats}; local elapsed: ${oldMs.toFixed(1)} ms -> ${newMs.toFixed(1)} ms (informational)`);
});

test("local progress period boundaries survive year rollover and daylight-saving changes", () => {
  const periods = getProgressPeriods(startOfDay(new Date(2027, 0, 2, 12)).getTime());
  assert.deepEqual(Object.fromEntries(Object.entries(periods).map(([key, date]) => [key, dateKey(date)])), {
    today: "2027-01-02",
    currentWeekStart: "2026-12-27",
    previousWeekStart: "2026-12-20",
    previousWeekEnd: "2026-12-26",
    thirtyDayStart: "2026-12-04",
  });
  const spring = getProgressPeriods(startOfDay(new Date(2026, 2, 10, 12)).getTime());
  assert.equal(dateKey(spring.currentWeekStart), "2026-03-04");
  assert.equal(dateKey(spring.previousWeekEnd), "2026-03-03");
  assert.equal(spring.currentWeekStart.getHours(), 0);
  assert.equal(dateKey(addDays(new Date(2026, 2, 8, 12), -1)), "2026-03-07");
  assert.equal(dateKey(addDays(new Date(2026, 10, 1, 12), 1)), "2026-11-02");
});

test("streak uses existing focus-day index and preserves today/yesterday grace and gaps", () => {
  const today = startOfDay(new Date(2026, 10, 30, 12));
  const focusByDay = new Map([
    ["2026-11-29", 1800],
    ["2026-11-28", 2700],
    ["2026-11-27", 600],
    ["2026-11-25", 100],
    ["2026-12-01", 900],
  ]);
  assert.equal(getCurrentStreak(focusByDay, today), 3);
  focusByDay.set("2026-11-30", 1800);
  assert.equal(getCurrentStreak(focusByDay, today), 4);
  assert.equal(getCurrentStreak(new Map([["2026-11-25", 100], ["2026-12-01", 100]]), today), 0);
  assert.equal(getCurrentStreak(new Map(), today), 0);
  const acrossDst = new Map([["2026-03-07", 100], ["2026-03-08", 100], ["2026-03-09", 100]]);
  assert.equal(getCurrentStreak(acrossDst, startOfDay(new Date(2026, 2, 10, 12))), 3);
});

test("focus-day aggregation includes both local endpoints and excludes adjacent days", async () => {
  const { sumFocusDays } = await import("../src/services/progressActivity.js");
  const focus=new Map([["2026-12-15",10],["2026-12-16",20],["2026-12-17",30],["2026-12-18",40]]);
  assert.equal(sumFocusDays(focus,new Date(2026,11,16),new Date(2026,11,17)),50);
  assert.equal(sumFocusDays(focus,new Date(2026,11,17),new Date(2026,11,16)),0);
});
