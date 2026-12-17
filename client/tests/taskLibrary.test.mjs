import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import {
  buildTaskLibrary,
  buildTaskSubjectData,
  filterTaskLibrary,
  getTaskStats,
  visibleTaskRows,
  TASK_RENDER_BATCH,
} from "../src/services/taskLibrary.js";

// The previous Tasks page's filter-then-sort behavior, independent of the index.
const dateKey = value => {
  if (!value) return "";
  try { return new Date(value).toISOString().slice(0, 10); }
  catch { return ""; }
};
const priority = value => value === "high" || value === "low" ? value : "medium";
const subjectId = value => !value ? "" : typeof value === "object" ? String(value._id || value.id || "") : String(value);
const order = { high: 0, medium: 1, low: 2 };
const oldFilter = (tasks, { searchQuery, priorityFilter, subjectFilter, activeView, todayKey }) => {
  const query = searchQuery.trim().toLowerCase();
  return tasks.filter(task => {
    if (query && !String(task.title || "").toLowerCase().includes(query)) return false;
    if (priorityFilter !== "all" && priority(task.priority) !== priorityFilter) return false;
    if (subjectFilter !== "all" && subjectId(task.subjectId) !== String(subjectFilter)) return false;
    const date = dateKey(task.dueDate);
    if (activeView === "today") return !task.completed && date === todayKey;
    if (activeView === "upcoming") return !task.completed && Boolean(date) && date > todayKey;
    if (activeView === "completed") return Boolean(task.completed);
    return true;
  }).sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    const ad = dateKey(a.dueDate), bd = dateKey(b.dueDate);
    if (ad && !bd) return -1;
    if (!ad && bd) return 1;
    if (ad && bd && ad !== bd) return ad.localeCompare(bd);
    const difference = order[priority(a.priority)] - order[priority(b.priority)];
    if (difference !== 0) return difference;
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });
};
const oldStats = (tasks, todayKey) => {
  const completed = tasks.filter(task => task.completed).length;
  return {
    total: tasks.length, pending: tasks.length - completed, completed,
    dueToday: tasks.filter(task => !task.completed && dateKey(task.dueDate) === todayKey).length,
    // Unlike the legacy counter, an unparseable deadline belongs to No deadline.
    overdue: tasks.filter(task => {
      const key = dateKey(task.dueDate);
      return !task.completed && Boolean(key) && key < todayKey;
    }).length,
  };
};
const defaults = { searchQuery: "", priorityFilter: "all", subjectFilter: "all", activeView: "all", todayKey: "2026-11-30" };
const sample = [
  { title: "Math Quiz", dueDate: "2026-12-01", priority: "low", subjectId: "math" },
  { title: "QUIZ Review", dueDate: "2026-11-30T23:30:00Z", priority: "high", subjectId: { _id: "math" } },
  { title: "Read", dueDate: "2026-11-30T00:30:00Z", priority: "high", subjectId: { id: "history" } },
  { title: "Finished", dueDate: "2026-11-29", priority: "high", completed: true },
  { title: "No deadline", dueDate: null, priority: "low" },
  { title: "Invalid date", dueDate: "invalid", priority: "unknown", subjectId: "history" },
  { title: "Earlier", dueDate: "2026-11-29", priority: "medium" },
  { title: "Same day", dueDate: "2026-11-30", priority: "high", subjectId: "math" },
  { title: "Same priority", dueDate: "2026-11-30", priority: "high", subjectId: "math" },
  { title: "Another", dueDate: "", completed: true },
].map((task, index) => Object.freeze({ _id: String(index), completed: false, createdAt: "2026-11-28", ...task }));

function verifyParity(tasks) {
  const index = buildTaskLibrary(tasks);
  for (const todayKey of ["2026-11-29", "2026-11-30", "2026-12-01"]) {
    assert.deepEqual(getTaskStats(index, todayKey), oldStats(tasks, todayKey));
    for (const activeView of ["all", "today", "upcoming", "completed"]) {
      for (const priorityFilter of ["all", "high", "medium", "low"]) {
        for (const subjectFilter of ["all", "math", "history", ""]) {
          for (const searchQuery of ["", " QUiz ", "no", "unmatched"]) {
            const filters = { todayKey, activeView, priorityFilter, subjectFilter, searchQuery };
            const expected = oldFilter(tasks, filters);
            const actual = filterTaskLibrary(index, filters);
            assert.deepEqual(actual, expected, JSON.stringify(filters));
            actual.forEach((task, i) => assert.equal(task, expected[i]));
          }
        }
      }
    }
  }
  return index;
}

test("task index preserves ordering, search, filters, statistics and original objects", () => {
  const tasks = Object.freeze([...sample]);
  assert.ok(verifyParity(tasks).sortedEntries);
  verifyParity([]);
  const sparse = [...tasks];
  delete sparse[2];
  verifyParity(sparse);
  assert.deepEqual(tasks.map(task => task._id), sample.map(task => task._id));
});

test("malformed legacy completion flags and creation dates preserve filter-then-sort semantics", () => {
  const tasks = sample.map((task, i) => i === 1 ? { ...task, completed: undefined } : i === 2 ? { ...task, createdAt: "invalid" } : task);
  assert.equal(verifyParity(tasks).sortedEntries, null);
});

test("the shared subject options retain order, fallback labels and first duplicate lookup", () => {
  const subjects = Object.freeze([
    Object.freeze({ _id: 1, name: "Math", code: "M", color: "#123456" }),
    Object.freeze({ _id: "1", name: "Duplicate" }),
    Object.freeze({ _id: "history", name: "History", code: "", color: null }),
  ]);
  const { subjectsById, subjectOptions } = buildTaskSubjectData(subjects);
  assert.equal(subjectsById.get("1"), subjects[0]);
  assert.equal(subjectsById.get("history"), subjects[2]);
  assert.equal(subjectsById.get("missing"), undefined);
  assert.deepEqual(subjectOptions, [
    { value: "", label: "No subject", description: "Keep this task unassigned" },
    ...subjects.map(subject => ({ value: subject._id, label: subject.name, description: subject.code || "Subject", color: subject.color || "#6366f1" })),
  ]);
});

test("large task library parses each deadline once across repeated filter and stat updates", t => {
  let dueDateReads = 0;
  const count = 12_000;
  const tasks = Array.from({ length: count }, (_, i) => ({
    _id: String(i), title: ["Math quiz", "Read chapter", "Write notes"][i % 3],
    completed: i % 7 === 0, priority: ["high", "medium", "low"][i % 3],
    subjectId: String(i % 60), createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    get dueDate() { dueDateReads++; return i % 11 === 0 ? null : `2026-11-${String(1 + (i * 17 % 30)).padStart(2, "0")}`; },
  }));
  const filters = [
    defaults, { ...defaults, searchQuery: "quiz" }, { ...defaults, activeView: "today" },
    { ...defaults, activeView: "upcoming", todayKey: "2026-11-15" },
    { ...defaults, subjectFilter: "4" }, { ...defaults, priorityFilter: "high" },
    { ...defaults, activeView: "completed" }, defaults,
  ];
  const startOld = performance.now();
  const expectedStats = oldStats(tasks, defaults.todayKey);
  const expected = filters.map(filter => oldFilter(tasks, filter));
  const oldMs = performance.now() - startOld;
  const oldReads = dueDateReads;
  dueDateReads = 0;
  const startNew = performance.now();
  const library = buildTaskLibrary(tasks);
  assert.ok(library.sortedEntries);
  const actualStats = getTaskStats(library, defaults.todayKey);
  const actual = filters.map(filter => filterTaskLibrary(library, filter));
  const newMs = performance.now() - startNew;
  assert.equal(dueDateReads, count);
  assert.ok(oldReads > count * 10);
  assert.deepEqual(actualStats, expectedStats);
  assert.deepEqual(actual, expected);
  t.diagnostic(`12,000 tasks, 8 filter passes + stats: ${oldReads.toLocaleString("en-US")} → ${dueDateReads.toLocaleString("en-US")} deadline reads; ${oldMs.toFixed(1)} → ${newMs.toFixed(1)} ms (synthetic, non-gating timing)`);
});

test("subject index builds one options list instead of a list per task", t => {
  let reads = 0;
  const subjectCount = 60, taskCount = 2000;
  const subjects = Array.from({ length: subjectCount }, (_, i) => ({
    get _id() { reads++; return String(i); }, name: `Subject ${i}`,
  }));
  const taskSubjects = Array.from({ length: taskCount }, (_, i) => String(i % subjectCount));
  const old = taskSubjects.map(id => {
    const selected = subjects.find(subject => String(subject._id) === id);
    const options = [{ value: "", label: "No subject", description: "Keep this task unassigned" }, ...subjects.map(subject => ({ value: subject._id, label: subject.name, description: subject.code || "Subject", color: subject.color || "#6366f1" }))];
    return { selected, options };
  });
  const oldReads = reads;
  reads = 0;
  const { subjectsById, subjectOptions } = buildTaskSubjectData(subjects);
  for (let i = 0; i < taskCount; i++) {
    assert.equal(subjectsById.get(taskSubjects[i]), old[i].selected);
    assert.deepEqual(subjectOptions, old[i].options);
  }
  assert.equal(reads, subjectCount);
  t.diagnostic(`2,000 tasks, 60 subjects: ${oldReads.toLocaleString("en-US")} → ${reads} subject ID reads; ${(taskCount * (subjectCount + 1)).toLocaleString("en-US")} → ${subjectOptions.length} dropdown option objects`);
});

test("deadline sections preserve row identity and ordering, with completed work last", async () => {
  const { groupTasksByDeadline } = await import("../src/services/taskLibrary.js");
  const completed = { _id: "done", completed: true, dueDate: "2026-11-29" };
  const today = { _id: "today", completed: false, dueDate: "2026-11-30" };
  const todayPeer = { _id: "peer", completed: false, dueDate: "2026-11-30" };
  const late = { _id: "late", completed: false, dueDate: "2026-11-29" };
  const future = { _id: "future", completed: false, dueDate: "2026-12-01" };
  const anytime = { _id: "anytime", completed: false, dueDate: null };
  const groups = groupTasksByDeadline([completed, today, todayPeer, late, future, anytime], "2026-11-30");
  assert.deepEqual(groups.map(x => x.id), ["overdue","today","upcoming","anytime","completed"]);
  assert.equal(groups[1].tasks[0], today);
  assert.equal(groups[1].tasks[1], todayPeer);
  assert.equal(groups[4].tasks[0], completed);
  assert.deepEqual(groupTasksByDeadline([], "2026-11-30"), []);
  assert.deepEqual(groupTasksByDeadline([late, today], "2026-12-01").map(g => g.id), ["overdue"]);
});


test("large deadline groups reveal a stable ordered prefix, with no loss of retained rows", () => {
  const tasks = Object.freeze(Array.from({length: 10000}, (_,i)=>Object.freeze({_id:String(i), title:"Task "+i})));
  const retained = new Set(["99","500","9999"]);
  const initial = visibleTaskRows(tasks);
  assert.equal(initial.length,TASK_RENDER_BATCH);
  assert.deepEqual(initial,tasks.slice(0,100));
  const shown = visibleTaskRows(tasks,100,retained);
  assert.deepEqual(shown,[...tasks.slice(0,100),tasks[500],tasks[9999]]);
  shown.forEach(task=>assert.equal(task,tasks[Number(task._id)]));
  const inserted = [{_id:"new"},...tasks];
  const after = visibleTaskRows(inserted,100,retained);
  assert(after.includes(tasks[99]),"Retained draft stays visible after insertion");
  assert(after.includes(tasks[9999]));
  assert.deepEqual(visibleTaskRows(tasks,200,retained),[...tasks.slice(0,200),tasks[500],tasks[9999]]);
  assert.equal(visibleTaskRows(tasks,Infinity,retained),tasks);
  const small=tasks.slice(0,12);
  assert.equal(visibleTaskRows(small),small,"Small groups retain the original array");
  assert.equal(tasks.length,10000,"Rendering does not mutate the complete library");
});

test("invalid deadlines are unassigned, not overdue, and agree with deadline sections", async () => {
  const { groupTasksByDeadline } = await import("../src/services/taskLibrary.js");
  const todayKey = "2026-12-12";
  const tasks = [
    { _id: "invalid", dueDate: "invalid" },
    { _id: "empty", dueDate: "" },
    { _id: "missing", dueDate: null },
    { _id: "past", dueDate: "2026-12-11" },
    { _id: "today", dueDate: "2026-12-12T23:30:00Z" },
    { _id: "future", dueDate: "2026-12-13" },
    { _id: "completed", dueDate: "2026-12-10", completed: true },
  ].map(task => Object.freeze({ completed: false, ...task }));
  const stats = getTaskStats(buildTaskLibrary(tasks), todayKey);
  const groups = new Map(groupTasksByDeadline(tasks, todayKey).map(group => [group.id, group.tasks]));
  assert.equal(stats.overdue, 1);
  assert.equal(stats.overdue, groups.get("overdue").length);
  assert.equal(stats.dueToday, groups.get("today").length);
  assert.deepEqual(groups.get("anytime").map(task => task._id), ["invalid", "empty", "missing"]);
  assert.equal(stats.pending, 6);
  assert.equal(stats.completed, 1);
});

test("task deadline grouping handles ISO timezone offsets using the UTC day", async () => {
  const { getTaskDateKey, groupTasksByDeadline } = await import("../src/services/taskLibrary.js");
  const late={_id:"late",dueDate:"2026-12-16T23:30:00-08:00",completed:false};
  const early={_id:"early",dueDate:"2026-12-17T00:30:00+05:30",completed:false};
  assert.equal(getTaskDateKey(late.dueDate),"2026-12-17");assert.equal(getTaskDateKey(early.dueDate),"2026-12-16");
  assert.deepEqual(groupTasksByDeadline([late,early],"2026-12-17").map(g=>[g.id,g.tasks[0]._id]),[["overdue","early"],["today","late"]]);
});
