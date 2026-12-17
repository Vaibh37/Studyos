import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { buildProgressSubjectBreakdown, dateKey, getProgressPeriods, startOfDay, sumFocusDays } from "../src/services/progressActivity.js";

// Reference the previous Progress page (not the Subjects page, whose
// historical attribution rules are intentionally different).
function previousBreakdown(subjects, validSessions, tasks, notes) {
  const idOf = value => !value ? "" : typeof value === "object"
    ? String(value._id || value.id || "") : String(value);
  const entry = (id, name, color) => ({
    id, name, color, focusSeconds: 0, sessions: 0, tasks: 0, completedTasks: 0, notes: 0,
  });
  const map = new Map(subjects.map(s => [String(s._id), entry(String(s._id), s.name, s.color || "#64748b")]));
  const general = entry("general", "General Study", "#64748b");
  function resolve(item) {
    const id = idOf(item.subjectId);
    let target = id ? map.get(id) : null;
    if (!target && item.subjectName) {
      const match = subjects.find(s => s.name?.trim().toLowerCase() === item.subjectName?.trim().toLowerCase());
      if (match) target = map.get(String(match._id));
    }
    return target;
  }
  for (const item of validSessions) {
    const target = resolve(item) || general;
    target.focusSeconds += item._duration;
    target.sessions++;
  }
  for (const task of tasks) {
    const id = idOf(task.subjectId);
    const target = id ? map.get(id) : null;
    if (target) {
      target.tasks++;
      if (task.completed) target.completedTasks++;
    }
  }
  for (const note of notes) {
    const target = resolve(note);
    if (target) target.notes++;
  }
  const result = Array.from(map.values());
  if (general.focusSeconds > 0) result.push(general);
  return result.sort((a, b) => b.focusSeconds - a.focusSeconds);
}

test("Progress keeps first-name match, live ID precedence, stale-ID fallback, and task-only ID attribution", () => {
  const subjects = [
    { _id: "first", name: "Math", color: "#123456" },
    { _id: "second", name: "  MATH " },
    { _id: "bio", name: "Biology" },
    { _id: "duplicate", name: "Old" },
    { _id: "duplicate", name: "New" },
    { _id: 7, name: "Chemistry" },
    { _id: "empty", name: "" },
    { _id: "missing-name" },
  ];
  const sessions = [
    { subjectId: { _id: "second" }, subjectName: "Biology", _duration: 600 },
    { subjectName: " MATH ", _duration: 500 },
    { subjectId: "stale", subjectName: "math", _duration: 100 },
    { subjectId: { id: "bio" }, subjectName: "Math", _duration: 60 },
    { subjectName: "Old", _duration: 40 },
    { subjectName: "New", _duration: 30 },
    { subjectId: 7, _duration: 30 },
    { subjectName: " ", _duration: 20 },
    { subjectName: "General Study", _duration: 90 },
    { subjectId: "unknown", _duration: 10 },
  ];
  const tasks = [
    { subjectId: "first", completed: true },
    { subjectId: { id: "first" }, completed: false },
    { subjectId: "stale", subjectName: "Math", completed: true },
    { subjectName: "Math", completed: true },
    { subjectId: 7, completed: true },
  ];
  const notes = [
    { subjectId: "second", subjectName: "Math" },
    { subjectName: " math " },
    { subjectId: "stale", subjectName: "math" },
    { subjectName: "Old" },
    { subjectName: "unknown" },
    { subjectName: " " },
  ];
  const actual = buildProgressSubjectBreakdown(subjects, sessions, tasks, notes);
  assert.deepEqual(actual, previousBreakdown(subjects, sessions, tasks, notes));
  const byId = new Map(actual.map(s => [s.id, s]));
  assert.deepEqual(actual.slice(0, 2).map(s => s.id), ["first", "second"]); // stable focus tie
  assert.deepEqual(byId.get("first"), { id: "first", name: "Math", color: "#123456", focusSeconds: 600, sessions: 2, tasks: 2, completedTasks: 1, notes: 2 });
  assert.equal(byId.get("second").notes, 1);
  assert.equal(byId.get("duplicate").name, "New");
  assert.equal(byId.get("duplicate").focusSeconds, 70);
  assert.equal(byId.get("general").focusSeconds, 100);
  assert.equal(byId.get("general").notes, 0);
  assert.deepEqual(buildProgressSubjectBreakdown([], sessions, tasks, notes), previousBreakdown([], sessions, tasks, notes));
  assert.deepEqual(buildProgressSubjectBreakdown(subjects, [], [], []), previousBreakdown(subjects, [], [], []));
  assert.deepEqual(buildProgressSubjectBreakdown([], [], [], []), []);
});

test("large history resolves normalized names once rather than reading every subject for every legacy record", t => {
  let nameReads = 0;
  const subjects = Array.from({ length: 60 }, (_, i) => ({
    _id: "subject-" + i,
    get name() { nameReads++; return " Subject " + i + " "; },
  }));
  const sessions = Array.from({ length: 18000 }, (_, i) => ({
    subjectId: i % 3 === 0 ? "missing-id" : i % 3 === 1 ? "subject-" + (i % 60) : null,
    subjectName: i % 2 === 0 ? "General Study" : "subject " + (i % 60),
    _duration: 1800 + i % 60,
  }));
  const notes = Array.from({ length: 6000 }, (_, i) => ({
    subjectName: i % 2 === 0 ? "removed subject" : "subject " + (i % 60),
  }));
  const tasks = Array.from({ length: 6000 }, (_, i) => ({ subjectId: "subject-" + (i % 60), completed: i % 2 === 0 }));
  const start = performance.now();
  const expected = previousBreakdown(subjects, sessions, tasks, notes);
  const oldMs = performance.now() - start;
  const oldReads = nameReads;
  nameReads = 0;
  const current = performance.now();
  const actual = buildProgressSubjectBreakdown(subjects, sessions, tasks, notes);
  const newMs = performance.now() - current;
  assert.deepEqual(actual, expected);
  assert.equal(nameReads, 60);
  assert(oldReads > 500000);
  t.diagnostic(`30,000 records, 60 subjects: ${oldReads} → ${nameReads} subject-name reads; ${oldMs.toFixed(1)} → ${newMs.toFixed(1)} ms (informational)`);
});

test("previous-week totals reuse seven local day buckets with matching inclusive boundaries", t => {
  for (const today of [new Date(2027, 0, 2), new Date(2026, 2, 14), new Date(2026, 10, 7), new Date(2012, 0, 6)]) {
    const { previousWeekStart: start, previousWeekEnd: end } = getProgressPeriods(today);
    const records = Array.from({ length: 24000 }, (_, i) => ({
      _date: new Date(today.getFullYear(), today.getMonth(), today.getDate() - (i % 90), i % 24, i % 60),
      _duration: 30 + i % 3600,
    }));
    records.push({ _date: new Date(start), _duration: 123 }, { _date: new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999), _duration: 456 });
    const byDay = new Map();
    for (const item of records) {
      const key = dateKey(item._date);
      byDay.set(key, (byDay.get(key) || 0) + item._duration);
    }
    const expected = records.reduce((total, item) => {
      const day = startOfDay(item._date);
      return day < start || day > end ? total : total + item._duration;
    }, 0);
    let reads = 0;
    const observed = { get(key) { reads++; return byDay.get(key); } };
    assert.equal(sumFocusDays(observed, start, end), expected);
    assert(reads <= 7, "No full-history scan or duplicate day on a skipped calendar day");
  }
  t.diagnostic("Previous-week comparison: 24,002 session date checks → at most seven day-index lookups per calculation");
});

test("keep orphan focus and unassigned tasks out of subject totals", async () => {
  const rows = buildProgressSubjectBreakdown([{ _id: "math", name: "Math" }], [{ subjectId: "deleted", _duration: 60 }], [{ subjectId: "deleted", completed: true }], [{ subjectId: "deleted" }]);
  const general = rows.find(row => row.id === "general");
  assert.equal(general.focusSeconds, 60); assert.equal(general.tasks, 0); assert.equal(general.notes, 0);
});
