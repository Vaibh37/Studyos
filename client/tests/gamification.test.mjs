import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  calculateGamification, calculateStudyStreak, calculateLongestStreak,
  calculateLevel, getLevelTitle, getSessionXp, getTaskXp,
} from "../src/services/gamification.js";

// Reference of the previous multi-pass summary. Keep the independent XP
// rules, date precedence, and streak calculation to detect semantic changes.
const finite = value => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};
const duration = session => Math.max(0, finite(session?.durationSeconds));
const focusXp = session => Math.min(Math.floor(duration(session) / 60), 180);
const taskXp = task => {
  if (!task?.completed) return 0;
  const priority = String(task.priority || "medium").toLowerCase();
  return 15 + (priority === "low" ? 0 : priority === "high" ? 7 : 3);
};
const safeDate = value => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const sessionDate = session => safeDate(session?.startedAt || session?.endedAt || session?.createdAt);
const key = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
};
const day = value => {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
};
const subtract = (value, days) => {
  const date = day(value);
  date.setDate(date.getDate() - days);
  return date;
};
const activeDays = sessions => new Set(sessions.filter(session => duration(session) >= 60)
  .map(sessionDate).filter(Boolean).map(key).filter(Boolean));
function oldStreak(sessions, ref) {
  const dates = activeDays(sessions);
  if (!dates.size) return 0;
  let cursor = day(ref);
  if (!dates.has(key(cursor))) cursor = subtract(cursor, 1);
  let streak = 0;
  while (dates.has(key(cursor))) {
    streak++;
    cursor = subtract(cursor, 1);
  }
  return streak;
}
function oldLongest(sessions) {
  const keys = [...activeDays(sessions)].sort();
  if (!keys.length) return 0;
  let longest = 1, current = 1;
  for (let i = 1; i < keys.length; i++) {
    const difference = Math.round((new Date(`${keys[i]}T00:00:00`) - new Date(`${keys[i-1]}T00:00:00`)) / 86400000);
    current = difference === 1 ? current + 1 : 1;
    longest = Math.max(current, longest);
  }
  return longest;
}
function oldRange(sessions, tasks, from, to) {
  const start = day(from);
  const end = new Date(to);
  end.setHours(23, 59, 59, 999);
  let focus = 0, task = 0;
  sessions.forEach(session => {
    const date = sessionDate(session);
    if (!date || date < start || date > end) return;
    focus += focusXp(session);
  });
  tasks.forEach(item => {
    if (!item.completed) return;
    const date = safeDate(item.completedAt);
    if (!date || date < start || date > end) return;
    task += taskXp(item);
  });
  return { focus, task };
}
function previousSummary({ sessions = [], tasks = [], referenceDate }) {
  const focus = sessions.reduce((total, session) => total + focusXp(session), 0);
  const task = tasks.reduce((total, item) => total + taskXp(item), 0);
  const streak = oldStreak(sessions, referenceDate);
  const longestStreak = oldLongest(sessions);
  const streakXp = Math.min(streak, 7) * 5;
  const info = calculateLevel(focus + task + streakXp);
  const today = day(referenceDate);
  const todayXp = oldRange(sessions, tasks, today, today);
  const weekXp = oldRange(sessions, tasks, subtract(today, 6), today);
  return {
    ...info,
    title: getLevelTitle(info.level),
    xpBreakdown: { focus, tasks: task, streak: streakXp },
    todayXp: todayXp.focus + todayXp.task,
    todayFocusXp: todayXp.focus,
    todayTaskXp: todayXp.task,
    weeklyXp: weekXp.focus + weekXp.task,
    weeklyFocusXp: weekXp.focus,
    weeklyTaskXp: weekXp.task,
    streak, longestStreak,
    totalFocusSeconds: sessions.reduce((total, session) => total + duration(session), 0),
    completedTasks: tasks.filter(item => Boolean(item.completed)).length,
    sessionCount: sessions.length,
  };
}

test("gamification preserves XP caps, priority bonuses, missing dates and inclusive local ranges", () => {
  const referenceDate = new Date(2026, 10, 30, 12);
  const sessions = [
    { durationSeconds: 60, startedAt: "2026-11-24T00:00:00" },
    { durationSeconds: 3600, startedAt: "2026-11-23T23:59:59.999" },
    { durationSeconds: 20000, endedAt: "2026-11-30T23:59:59.999" },
    { durationSeconds: 90.5, createdAt: "2026-11-29T12:00:00" },
    { durationSeconds: 59, startedAt: "2026-11-28T12:00:00" },
    { durationSeconds: "600", startedAt: "invalid", endedAt: "2026-11-30T12:00:00" },
    { durationSeconds: 120 },
    { durationSeconds: -90, startedAt: "2026-11-30T10:00:00" },
    { durationSeconds: Infinity, startedAt: "2026-11-30T10:00:00" },
    { durationSeconds: NaN, startedAt: "2026-11-30T10:00:00" },
    { durationSeconds: 120, startedAt: "2026-12-01T00:00:00" },
    { durationSeconds: 60, startedAt: "2026-11-29T18:00:00" },
    null,
  ];
  const tasks = [
    { completed: true, priority: "high", completedAt: "2026-11-30T20:00:00" },
    { completed: true, priority: "LOW", completedAt: "2026-11-24T00:00:00" },
    { completed: true, priority: "unknown", completedAt: "2026-11-23T23:59:59.999" },
    { completed: true, priority: "high" },
    { completed: 1, completedAt: "invalid" },
    { completed: true, priority: "medium", completedAt: "2026-12-01T00:00:00" },
    { completed: false, priority: "high", completedAt: "2026-11-30T12:00:00" },
  ];
  const actual = calculateGamification({ sessions, tasks, referenceDate });
  assert.deepEqual(actual, previousSummary({ sessions, tasks, referenceDate }));
  assert.deepEqual(actual.xpBreakdown, { focus: 257, tasks: 113, streak: 10 });
  assert.equal(actual.todayFocusXp, 180);
  assert.equal(actual.todayTaskXp, 22);
  assert.equal(actual.weeklyFocusXp, 183);
  assert.equal(actual.weeklyTaskXp, 37);
  assert.equal(actual.completedTasks, 6);
  assert.equal(getSessionXp(sessions[2]), 180);
  assert.equal(getSessionXp(sessions[4]), 0);
  assert.equal(getTaskXp(tasks[0]), 22);
  assert.equal(getTaskXp(tasks[1]), 15);
  assert.equal(getTaskXp(tasks[2]), 18);
  assert.equal(getTaskXp(null), 0);
});

test("shared active-day calculation preserves both streaks, grace periods, DST, and bonus cap", () => {
  const sessions = Array.from({ length: 12 }, (_, i) => ({
    startedAt: new Date(2026, 2, i + 1, 12),
    durationSeconds: 60,
  }));
  sessions.push({ startedAt: new Date(2026, 2, 12, 21), durationSeconds: 7200 });
  sessions.push({ startedAt: new Date(2026, 2, 13, 12), durationSeconds: 59 });
  const referenceDate = new Date(2026, 2, 13, 12);
  const actual = calculateGamification({ sessions, referenceDate });
  assert.deepEqual(actual, previousSummary({ sessions, referenceDate }));
  assert.equal(actual.streak, 12);
  assert.equal(actual.longestStreak, 12);
  assert.equal(actual.xpBreakdown.streak, 35);
  assert.equal(calculateStudyStreak(sessions, referenceDate), 12);
  assert.equal(calculateLongestStreak(sessions), 12);
  assert.equal(calculateStudyStreak(sessions, new Date(2026, 2, 14, 12)), 0);
  assert.equal(calculateStudyStreak([], referenceDate), 0);
  assert.equal(calculateLongestStreak([]), 0);
  assert.deepEqual(calculateGamification({ sessions: null, tasks: "invalid", referenceDate }),
    previousSummary({ referenceDate }));
  // Preserve sparse-array handling and source session count.
  const sparse = [sessions[0], , sessions[1]];
  assert.deepEqual(calculateGamification({ sessions: sparse, referenceDate }), previousSummary({ sessions: sparse, referenceDate }));
});

test("varied histories match the reference regardless of date order or missing and invalid values", () => {
  let seed = 123;
  const random = (max) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % max;
  };
  const durations = [0, 1, 59.9, 60, 18000, "3600", 210.5, -10, Infinity, undefined];
  const dates = [null, "invalid", "2026-11-24T00:00:00", "2026-11-23T23:59:59.999",
    "2026-11-30T23:59:59.999", "2026-12-01T00:00:00", 1, 0, "2026-03-08T11:30:00"];
  const priorities = ["high", "low", "medium", "HIGH", "unknown", "__proto__", null];
  const choose = items => items[random(items.length)];
  for (let i = 0; i < 100; i++) {
    const sessions = Array.from({ length: random(100) }, () => ({
      durationSeconds: choose(durations), startedAt: choose(dates),
      endedAt: choose(dates), createdAt: choose(dates),
    }));
    const tasks = Array.from({ length: random(70) }, () => ({
      completed: random(3), priority: choose(priorities), completedAt: choose(dates),
    }));
    const referenceDate = i % 10 === 0 ? new Date(NaN) : new Date(2026, 10, 30 - random(300), 12);
    const inputs = { sessions, tasks, referenceDate };
    assert.deepEqual(calculateGamification(inputs), previousSummary(inputs));
    assert.equal(calculateStudyStreak(sessions, referenceDate), oldStreak(sessions, referenceDate));
    assert.equal(calculateLongestStreak(sessions), oldLongest(sessions));
  }
});

test("45,000 records keep identical XP and streaks with one source-date read per eligible record", t => {
  const sessionCount = 30000, taskCount = 15000;
  const referenceDate = new Date(2026, 10, 30, 12);
  let sessionDateReads = 0, taskDateReads = 0, durationReads = 0, completionReads = 0;
  const sessions = Array.from({ length: sessionCount }, (_, i) => {
    const timestamp = new Date(2026, 10, 30 - (i % 600), 12).toISOString();
    const seconds = 60 + i % 20000;
    return {
      get startedAt() { sessionDateReads++; return timestamp; },
      get durationSeconds() { durationReads++; return seconds; },
    };
  });
  const tasks = Array.from({ length: taskCount }, (_, i) => {
    const timestamp = new Date(2026, 10, 30 - (i % 600), 12).toISOString();
    return {
      get completed() { completionReads++; return i % 3 !== 0; },
      get completedAt() { taskDateReads++; return timestamp; },
      priority: ["low", "medium", "high"][i % 3],
    };
  });
  const oldStart = performance.now();
  const expected = previousSummary({ sessions, tasks, referenceDate });
  const oldMs = performance.now() - oldStart;
  const oldSessionDates = sessionDateReads, oldTaskDates = taskDateReads;
  const oldDurations = durationReads, oldCompletions = completionReads;
  sessionDateReads = taskDateReads = durationReads = completionReads = 0;
  const newStart = performance.now();
  const actual = calculateGamification({ sessions, tasks, referenceDate });
  const newMs = performance.now() - newStart;
  assert.deepEqual(actual, expected);
  assert.equal(oldSessionDates, sessionCount * 4);
  assert.equal(sessionDateReads, sessionCount);
  assert.equal(oldTaskDates, actual.completedTasks * 2);
  assert.equal(taskDateReads, actual.completedTasks);
  assert.equal(durationReads, sessionCount);
  assert.equal(completionReads, taskCount);
  assert.ok(oldDurations >= 4 * sessionCount);
  assert.ok(oldCompletions >= 4 * taskCount);
  t.diagnostic(`Session date reads: ${oldSessionDates} -> ${sessionDateReads}; task date reads: ${oldTaskDates} -> ${taskDateReads}; duration reads: ${oldDurations} -> ${durationReads}; completion reads: ${oldCompletions} -> ${completionReads}; local elapsed: ${oldMs.toFixed(1)} ms -> ${newMs.toFixed(1)} ms (informational)`);
});

test("honor exact level thresholds and the corrupted XP safety ceiling", async () => {
  const { getTotalXpForLevel, calculateLevel } = await import("../src/services/gamification.js");
  for (const level of [2, 10, 100, 499]) {
    const threshold = getTotalXpForLevel(level);
    assert.equal(calculateLevel(threshold - 1).level, level - 1);
    assert.equal(calculateLevel(threshold).level, level);
  }
  assert.equal(calculateLevel(Number.MAX_SAFE_INTEGER).level, 500);
});
