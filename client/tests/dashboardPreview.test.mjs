import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { dashboardDateKey as key, getDashboardTaskPreview, getDashboardEventPreview } from "../src/services/dashboardPreview.js";

// Reference full filter/sort/preview with the corrected date-only schedule semantics.
const taskKey = value => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
};
const eventKey = value => {
  const match = typeof value === "string" && value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? key(new Date(+match[1], +match[2] - 1, +match[3])) : key(value);
};
const priorityOrder = { high: 0, medium: 1, low: 2 };
function previousTasks(tasks, today) {
  const pending = tasks.filter(task => !task.completed);
  const completedToday = tasks.filter(task => task.completed && key(task.completedAt) === today).length;
  const eligible = pending.filter(task => !task.dueDate || taskKey(task.dueDate) <= today).sort((a, b) => {
    const firstDate = taskKey(a.dueDate), secondDate = taskKey(b.dueDate);
    if (firstDate && secondDate && firstDate !== secondDate) return firstDate.localeCompare(secondDate);
    if (firstDate !== secondDate) return firstDate ? -1 : 1;
    return (priorityOrder[a.priority] ?? 1) - (priorityOrder[b.priority] ?? 1);
  });
  return { items: eligible.slice(0, 5), count: eligible.length, pendingCount: pending.length, completedToday };
}

function previousEvents(events, today) {
  const eligible = events.filter(event => eventKey(event.date) >= today)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { items: eligible.slice(0, 4), count: eligible.length };
}

const today = "2026-11-30";

test("task preview preserves exact due/priority/tie order and distinguishes totals from visible rows", () => {
  const tasks = [
    { id: "none-high", priority: "high" },
    { id: "old-low", dueDate: "2026-11-28", priority: "low" },
    { id: "today-high", dueDate: today, priority: "high" },
    { id: "old-high-first", dueDate: "2026-11-28", priority: "high" },
    { id: "old-high-second", dueDate: "2026-11-28", priority: "high" },
    { id: "today-medium", dueDate: today },
    { id: "invalid", dueDate: "invalid", priority: "low" },
    { id: "future", dueDate: "2026-12-01", priority: "high" },
    { id: "done-today", completed: true, completedAt: today },
    { id: "done-earlier", completed: true, completedAt: "2026-11-29" },
    { id: "done-undated", completed: true },
  ];
  const expected = previousTasks(tasks, today);
  const actual = getDashboardTaskPreview(tasks, today);
  assert.deepEqual(actual, expected);
  assert.deepEqual(actual.items.map(task => task.id), ["old-high-first", "old-high-second", "old-low", "today-high", "today-medium"]);
  assert.deepEqual({ ...actual, items: undefined }, { items: undefined, count: 7, pendingCount: 8, completedToday: 1 });
  for (const task of actual.items) assert(tasks.includes(task), "Keep the original task reference for completion");
  const after = tasks.map(task => task.id === "old-high-first" ? { ...task, completed: true, completedAt: today } : task);
  assert.deepEqual(getDashboardTaskPreview(after, today), previousTasks(after, today));
  const added = [{ id: "added", dueDate: "2026-11-27", priority: "high" }, ...after];
  assert.deepEqual(getDashboardTaskPreview(added, today), previousTasks(added, today));
});

test("event preview preserves raw-date sort, same-date ties and total count", () => {
  const events = [
    { id: "past", date: "2026-11-29" },
    { id: "future", date: "2026-12-01" },
    { id: "today-a", date: today },
    { id: "today-b", date: today },
    { id: "late", date: "2026-11-30T20:00:00Z" },
    { id: "invalid", date: "not a date" },
    { id: "today-c", date: today },
    { id: "early", date: "2026-11-30T01:00:00+05:30" },
  ];
  const actual = getDashboardEventPreview(events, today);
  assert.deepEqual(actual, previousEvents(events, today));
  assert.deepEqual(actual.items.slice(0, 3).map(e => e.id), ["today-a", "today-b", "today-c"]);
  assert.equal(actual.items.length, 4);
  assert(actual.count >= 4);
});

test("bounded selection matches full stable sort for arbitrary and equal-rank histories", () => {
  for (const days of [i => i % 28 + 1, i => 28 - i % 28, i => (i * 733) % 28 + 1, () => 28]) {
    for (const size of [0, 1, 4, 5, 6, 500]) {
      const tasks = Array.from({ length: size }, (_, i) => ({
        id: i,
        dueDate: i % 11 === 0 ? null : i % 13 === 0 ? "2026-12-01" : `2026-11-${String(days(i)).padStart(2, "0")}T12:00:00`,
        priority: ["high", "medium", "low", undefined][i % 4],
        completed: i % 7 === 0,
        completedAt: i % 2 === 0 ? today : "2026-11-29",
      }));
      const events = Array.from({ length: size }, (_, i) => ({
        id: i, date: `2026-12-${String(days(i)).padStart(2, "0")}T12:00:00`,
      }));
      assert.deepEqual(getDashboardTaskPreview(tasks, today), previousTasks(tasks, today));
      assert.deepEqual(getDashboardEventPreview(events, today), previousEvents(events, today));
      assert.deepEqual(getDashboardTaskPreview(tasks, "2026-12-02"), previousTasks(tasks, "2026-12-02"));
    }
  }
});

test("large unsorted histories read each date once and retain only the visible prefixes", t => {
  let taskReads = 0, eventReads = 0;
  const dates = Array.from({ length: 20000 }, (_, i) => (
    `2026-11-${String((i * 733) % 29 + 1).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}:00:00`
  ));
  const tasks = dates.map((date, id) => ({
    id, priority: ["high", "medium", "low"][id % 3],
    get dueDate() { taskReads++; return date; },
  }));
  const events = dates.map((date, id) => ({
    id, get date() { eventReads++; return date.replace("-11-", "-12-"); },
  }));
  const start = performance.now();
  const expectedTasks = previousTasks(tasks, today), expectedEvents = previousEvents(events, today);
  const oldMs = performance.now() - start;
  const oldTaskReads = taskReads, oldEventReads = eventReads;
  taskReads = eventReads = 0;
  const current = performance.now();
  const taskPreview = getDashboardTaskPreview(tasks, today), eventPreview = getDashboardEventPreview(events, today);
  const newMs = performance.now() - current;
  assert.deepEqual(taskPreview, expectedTasks);
  assert.deepEqual(eventPreview, expectedEvents);
  assert.equal(taskReads, tasks.length);
  assert.equal(eventReads, events.length);
  assert.equal(taskPreview.items.length, 5);
  assert.equal(eventPreview.items.length, 4);
  assert(oldTaskReads > taskReads * 10);
  assert(oldEventReads > eventReads * 10);
  t.diagnostic(`40,000 records: task date reads ${oldTaskReads} → ${taskReads}; event date reads ${oldEventReads} → ${eventReads}; elapsed ${oldMs.toFixed(1)} → ${newMs.toFixed(1)} ms (informational)`);
});

test("legacy unknown priorities use the medium rank without prototype lookups", () => {
  const today = "2026-11-30";
  const tasks = ["low", "__proto__", "constructor", "high", "toString"].map(priority => ({ priority, dueDate: today }));
  assert.deepEqual(getDashboardTaskPreview(tasks, today).items.map(task => task.priority),
    ["high", "__proto__", "constructor", "toString", "low"]);
});

test("count completed tasks only on the displayed local day", async () => {
  const {getDashboardTaskPreview}=await import("../src/services/dashboardPreview.js");
  const today="2026-12-17",rows=[{completed:true,completedAt:today},{completed:true,completedAt:"2026-12-16"},{completed:true},{_id:"p",completed:false}];
  const preview=getDashboardTaskPreview(rows,today);
  assert.equal(preview.completedToday,1);assert.equal(preview.pendingCount,1);assert.equal(preview.count,1);assert.equal(preview.items[0],rows[3]);
});

test("return empty dashboard previews and zero totals for a new workspace", async () => {
  const {getDashboardTaskPreview,getDashboardEventPreview}=await import("../src/services/dashboardPreview.js");
  assert.deepEqual(getDashboardTaskPreview([],"2026-12-17"),{items:[],count:0,pendingCount:0,completedToday:0});assert.deepEqual(getDashboardEventPreview([],"2026-12-17"),{items:[],count:0});
});

test("preserve raw event identity and date semantics for offset timestamps", async () => {
  const {getDashboardEventPreview}=await import("../src/services/dashboardPreview.js");
  const row=Object.freeze({date:"2026-12-17T23:00:00-11:00"});const result=getDashboardEventPreview(Object.freeze([row]),"2026-12-18");
  assert.equal(result.count,0);
  assert.equal(getDashboardEventPreview([row],"2026-12-17").items[0],row);
});
