import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { buildSubjectMetrics } from "../src/services/subjectMetrics.js";

// Reference implementation of the old Subjects page: filter per subject,
// sum focus twice, then sort parsed session dates to find last activity.
function previousMetrics(subjects, tasks, sessions, notes, now) {
  const getId = value => !value ? "" : typeof value === "object"
    ? String(value._id || value.id || "") : String(value);
  const matches = (item, subject) => {
    const id = getId(item.subjectId);
    if (id) return id === String(subject._id);
    return Boolean(item.subjectName && subject.name &&
      item.subjectName.trim().toLowerCase() === subject.name.trim().toLowerCase());
  };
  const dateOf = session => {
    const value = session.startedAt || session.endedAt || session.createdAt;
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const seconds = session => Math.max(0, Number(session.durationSeconds) || 0);
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  weekStart.setHours(0, 0, 0, 0);
  return new Map(subjects.map(subject => {
    const subjectTasks = tasks.filter(task => getId(task.subjectId) === String(subject._id));
    const subjectSessions = sessions.filter(session => matches(session, subject));
    const subjectNotes = notes.filter(note => matches(note, subject));
    const completed = subjectTasks.filter(task => Boolean(task.completed)).length;
    const lastStudiedAt = subjectSessions.map(dateOf).filter(Boolean).sort((a, b) => b - a)[0] || null;
    return [String(subject._id), {
      taskCount: subjectTasks.length,
      completedTasks: completed,
      pendingTasks: subjectTasks.length - completed,
      completionRate: subjectTasks.length ? Math.round(completed / subjectTasks.length * 100) : 0,
      sessionCount: subjectSessions.length,
      noteCount: subjectNotes.length,
      totalFocusSeconds: subjectSessions.reduce((total, session) => total + seconds(session), 0),
      weekFocusSeconds: subjectSessions.reduce((total, session) => {
        const date = dateOf(session);
        return !date || date < weekStart ? total : total + seconds(session);
      }, 0),
      lastStudiedAt,
    }];
  }));
}

test("subject metrics preserve ID precedence, legacy names, duplicates and empty subjects", () => {
  const now = new Date(2026, 10, 30, 12);
  const subjects = [
    { _id: "math", name: "Math" },
    { _id: "math2", name: "  MATH " },
    { _id: "bio", name: "Biology" },
    { _id: "duplicate", name: "Old" },
    { _id: "duplicate", name: "New" },
    { _id: 7, name: "Chemistry" },
    { _id: "empty", name: "" },
  ];
  const tasks = [
    { subjectId: "math", completed: true },
    { subjectId: { _id: "math" }, completed: false },
    { subjectId: { id: "math" }, completed: 1 },
    { subjectId: 7, completed: false },
    { subjectName: "Math", completed: true },
    { subjectId: "missing", subjectName: "Math", completed: true },
  ];
  const sessions = [
    { subjectId: "math", subjectName: "Biology", startedAt: "2026-11-24T00:00:00", durationSeconds: 1800 },
    { subjectName: "  MATH  ", endedAt: "2026-11-30T11:00:00", durationSeconds: "90.5" },
    { subjectId: {}, subjectName: "Math", createdAt: "2026-11-23T23:59:59.999", durationSeconds: 120 },
    { subjectId: "math", startedAt: "invalid", endedAt: "2026-11-30T12:00:00", durationSeconds: 20 },
    { subjectId: "math", startedAt: "2026-11-30T11:00:00", durationSeconds: -10 },
    { subjectId: "math", startedAt: "2026-12-01T10:00:00", durationSeconds: 5 },
    { subjectId: "missing", subjectName: "Math", durationSeconds: 999 },
    { subjectId: { id: "bio" }, durationSeconds: "invalid" },
    { subjectName: "Old", durationSeconds: 50 },
    { subjectName: "New", durationSeconds: 20 },
    { subjectId: 7, durationSeconds: 10 },
  ];
  const notes = [
    { subjectId: { _id: "math" }, subjectName: "Biology" },
    { subjectName: "  math " },
    { subjectId: "missing", subjectName: "Math" },
    { subjectId: "", subjectName: "New" },
  ];
  const actual = buildSubjectMetrics(subjects, tasks, sessions, notes, now);
  assert.deepEqual(actual, previousMetrics(subjects, tasks, sessions, notes, now));
  assert.deepEqual(actual.get("math"), {
    taskCount: 3, completedTasks: 2, pendingTasks: 1, completionRate: 67,
    sessionCount: 6, noteCount: 2, totalFocusSeconds: 2035.5,
    weekFocusSeconds: 1895.5, lastStudiedAt: new Date("2026-12-01T10:00:00"),
  });
  assert.equal(actual.get("math2").sessionCount, 2);
  assert.equal(actual.get("duplicate").totalFocusSeconds, 20);
  assert.equal(actual.get("empty").lastStudiedAt, null);
  assert.deepEqual(buildSubjectMetrics([], tasks, sessions, notes, now), new Map());
});

test("local seven-day boundary and latest activity are correct even across month/year boundaries", () => {
  const subjects = [{ _id: "s", name: "Study" }];
  const sessions = [
    { subjectId: "s", startedAt: "2026-12-26T23:59:59.999", durationSeconds: 100 },
    { subjectId: "s", startedAt: "2026-12-27T00:00:00", durationSeconds: 30 },
    { subjectId: "s", endedAt: "2026-12-31T23:00:00", durationSeconds: 60 },
    { subjectId: "s", createdAt: "2026-12-29T12:00:00", durationSeconds: 20 },
    { subjectId: "s", durationSeconds: 900 },
  ];
  const now = new Date(2027, 0, 2, 12);
  const actual = buildSubjectMetrics(subjects, [], sessions, [], now);
  assert.deepEqual(actual, previousMetrics(subjects, [], sessions, [], now));
  assert.equal(actual.get("s").weekFocusSeconds, 110);
  assert.deepEqual(actual.get("s").lastStudiedAt, new Date("2026-12-31T23:00:00"));
});

test("large histories match the reference with one association lookup per record", t => {
  const subjects = Array.from({ length: 60 }, (_, i) => ({ _id: String(i + 1), name: `Subject ${i + 1}` }));
  let associationReads = 0;
  let sessionDateReads = 0;
  const makeRecords = (length, kind) => Array.from({ length }, (_, i) => {
    const id = String((i % subjects.length) + 1);
    return {
      get subjectId() { associationReads++; return kind !== "task" && i % 10 === 0 ? "" : id; },
      subjectName: ` SUBJECT ${id} `,
      completed: i % 3 === 0,
      durationSeconds: 60 + i % 3600,
      get startedAt() {
        sessionDateReads++;
        return `2026-11-${String(i % 30 + 1).padStart(2, "0")}T12:00:00`;
      },
    };
  });
  const tasks = makeRecords(12000, "task");
  const sessions = makeRecords(24000, "session");
  const notes = makeRecords(6000, "note");
  const now = new Date(2026, 10, 30, 12);
  const records = tasks.length + sessions.length + notes.length;
  const startOld = performance.now();
  const expected = previousMetrics(subjects, tasks, sessions, notes, now);
  const oldMs = performance.now() - startOld;
  const oldReads = associationReads;
  const oldDateReads = sessionDateReads;
  associationReads = sessionDateReads = 0;
  const startNew = performance.now();
  const actual = buildSubjectMetrics(subjects, tasks, sessions, notes, now);
  const newMs = performance.now() - startNew;
  assert.deepEqual(actual, expected);
  assert.equal(oldReads, subjects.length * records);
  assert.equal(associationReads, records);
  assert.equal(oldDateReads, sessions.length * 2);
  assert.equal(sessionDateReads, sessions.length);
  assert.deepEqual(buildSubjectMetrics([], tasks, sessions, notes, now), new Map());
  assert.equal(associationReads, records, "empty subject list does not scan history");
  t.diagnostic(`Association lookups: ${oldReads} -> ${associationReads}; session date reads: ${oldDateReads} -> ${sessionDateReads}; local elapsed: ${oldMs.toFixed(1)} ms -> ${newMs.toFixed(1)} ms (informational)`);
});

test("subject completion rate rounds by completed task count without unrelated tasks", async () => {
  const { buildSubjectMetrics } = await import("../src/services/subjectMetrics.js");
  const result=buildSubjectMetrics([{_id:"a",name:"Math"},{_id:"b",name:"Empty"}], [{subjectId:"a",completed:true},{subjectId:"a",completed:false},{subjectId:"a",completed:false},{subjectId:"missing",completed:true}],[],[]);
  assert.equal(result.get("a").completionRate,33);assert.equal(result.get("a").pendingTasks,2);assert.equal(result.get("b").completionRate,0);
});

test("ignore malformed nontext legacy subject names without losing valid ID totals", async () => {
  const { buildSubjectMetrics } = await import("../src/services/subjectMetrics.js");
  const result = buildSubjectMetrics([{ _id: "s", name: 123 }], [], [{ subjectId: "s", durationSeconds: 60 }, { subjectName: 42, durationSeconds: 80 }], [{ subjectName: {} }]);
  assert.equal(result.get("s").totalFocusSeconds, 60);
  assert.equal(result.get("s").noteCount, 0);
});

test("skip library inspection entirely when no subjects exist", async () => {
  const { buildSubjectMetrics }=await import("../src/services/subjectMetrics.js");
  const inaccessible=new Proxy([], {get(){throw Error("unexpected history scan")}});
  assert.equal(buildSubjectMetrics([],inaccessible,inaccessible,inaccessible).size,0);
});

test("retain valid total focus when a legacy session has no usable date", async () => {
  const {buildSubjectMetrics}=await import("../src/services/subjectMetrics.js");
  const m=buildSubjectMetrics([{_id:"s",name:"Math"}],[],[{subjectId:"s",durationSeconds:60,startedAt:"invalid"}],[],new Date(2026,11,17)).get("s");
  assert.equal(m.totalFocusSeconds,60);assert.equal(m.sessionCount,1);assert.equal(m.weekFocusSeconds,0);assert.equal(m.lastStudiedAt,null);
});
