import test from "node:test";
import assert from "node:assert/strict";
import { buildStudyPlan, defaultPlanBudget, makePlanFocusIntent, makeTaskFocusIntent, resolvePlanFocusIntent } from "../src/services/studyPlan.js";

const today = "2026-12-05";
const task = (id, overrides = {}) => ({ _id: id, title: id, completed: false, priority: "medium", ...overrides });

test("plan puts overdue and imminent work first, then priority; excludes completed tasks and duplicates", () => {
  const items = [
    task("later", { dueDate: "2026-12-20" }),
    task("complete", { completed: true, dueDate: "2026-12-01" }),
    task("tomorrow", { dueDate: "2026-12-06", priority: "high" }),
    task("today-low", { dueDate: today, priority: "low" }),
    task("today-high", { dueDate: today, priority: "high" }),
    task("overdue", { dueDate: "2026-12-04T00:00:00.000Z" }),
    task("today-high", { dueDate: today, priority: "high" }),
    task("invalid", { title: "" }),
  ];
  const snapshot = structuredClone(items);
  const plan = buildStudyPlan(items, today, 90);
  assert.deepEqual(plan.blocks.map(item => [item.id, item.reason]), [
    ["overdue", "Overdue"], ["today-high", "Due today"], ["today-low", "Due today"],
  ]);
  assert.deepEqual(items, snapshot);
  assert.equal(plan.focusMinutes, 80);
  assert.equal(plan.breakMinutes, 10);
  assert.equal(plan.unusedMinutes, 0);
});

test("available time is never exceeded; distinct tasks, bounded work, explicit breaks", () => {
  const items = Array.from({ length: 8 }, (_, index) => task(String(index)));
  for (let minutes = 1; minutes <= 90; minutes++) {
    const plan = buildStudyPlan(items, today, minutes);
    assert.equal(plan.focusMinutes + plan.breakMinutes + plan.unusedMinutes, minutes);
    assert.equal(plan.blocks.reduce((sum, block) => sum + block.minutes, 0), plan.focusMinutes);
    assert.equal(plan.blocks.reduce((sum, block) => sum + block.breakBefore, 0), plan.breakMinutes);
    assert.equal(new Set(plan.blocks.map(block => block.id)).size, plan.blocks.length);
    assert(plan.blocks.every(block => block.minutes >= 1 && block.minutes <= 40));
    assert(plan.blocks.length <= 3);
  }
});

test("high priority undated tasks outrank ordinary distant deadlines", () => {
  const plan = buildStudyPlan([task("future", { dueDate: "2026-12-14" }), task("important", { priority: "high" })], today, 15);
  assert.equal(plan.blocks[0].id, "important");
  assert.equal(plan.blocks[0].reason, "High priority");
});

test("no tasks suggests an open session; achieved goal suggests rest with no automatic extra work", () => {
  assert.equal(defaultPlanBudget(0), 0);
  assert.equal(defaultPlanBudget(-20), 0);
  assert.equal(defaultPlanBudget(Infinity), 0);
  assert.equal(defaultPlanBudget(500), 90);
  assert.deepEqual(buildStudyPlan([], today, 0).blocks, []);
  const plan = buildStudyPlan([], today, 90);
  assert.equal(plan.blocks[0].title, "Open study session");
  assert.equal(plan.blocks[0].minutes, 40);
  assert.equal(plan.unusedMinutes, 50);
});

test("route intent is workspace-bound, bounded, subject-validated, and contains no private task title", () => {
  const block = buildStudyPlan([task("assignment-1", { title: "secret assignment", subjectId: { _id: "math" }, subjectName: "Math" })], today, 30).blocks[0];
  const state = makePlanFocusIntent(block, "account:alice");
  assert.deepEqual(state, { studyPlan: { owner: "account:alice", minutes: 30, subjectId: "math", taskId: "assignment-1" } });
  assert.deepEqual(resolvePlanFocusIntent(state, "account:alice", [{ _id: "math" }]), { minutes: 30, subjectId: "math", subjectMissing: false, taskId: "assignment-1" });
  assert.equal(resolvePlanFocusIntent(state, "account:bob", [{ _id: "math" }]), null);
  assert.equal(resolvePlanFocusIntent(state, "guest", [{ _id: "math" }]), null);
  assert.equal(resolvePlanFocusIntent({ studyPlan: { ...state.studyPlan, minutes: 720 } }, "account:alice", []), null);
  assert.deepEqual(resolvePlanFocusIntent(state, "account:alice", []), { minutes: 30, subjectId: "", subjectMissing: true, taskId: "assignment-1" });
});

test("direct task focus carries only opaque IDs and general sessions are unlinked", () => {
  const intent = makeTaskFocusIntent({ _id: "task-1", title: "Private title", subjectId: "math" }, "guest");
  assert.deepEqual(intent, { studyPlan: { owner: "guest", minutes: 25, subjectId: "math", taskId: "task-1" } });
  const general = makePlanFocusIntent(buildStudyPlan([], today, 15).blocks[0], "guest");
  assert.equal(resolvePlanFocusIntent(general, "guest", []).taskId, null);
  assert.equal(resolvePlanFocusIntent({ studyPlan: { ...intent.studyPlan, taskId: "x".repeat(129) } }, "guest", []).taskId, null);
});

test("study plan budgets bound fractional and nonfinite available minutes", async () => {
  const { defaultPlanBudget, buildStudyPlan } = await import("../src/services/studyPlan.js");
  for(const value of [NaN,Infinity,-1,0]) assert.equal(defaultPlanBudget(value),0);
  assert.equal(defaultPlanBudget(.25),1);assert.equal(defaultPlanBudget(35.9),35);assert.equal(defaultPlanBudget(180),90);
  const plan=buildStudyPlan([], "2026-12-17",90);
  assert.equal(plan.focusMinutes,40);assert.equal(plan.unusedMinutes,50);
});

test("discard oversized focus task identifiers without losing valid plan intent", async () => {
  const { resolvePlanFocusIntent } = await import("../src/services/studyPlan.js");
  const state = { studyPlan: { owner: "a", minutes: 25, subjectId: "s", taskId: "x".repeat(129) } };
  const result = resolvePlanFocusIntent(state, "a", [{ _id: "s" }]);
  assert.equal(result.taskId, null); assert.equal(result.minutes, 25);
  assert.equal(resolvePlanFocusIntent(state, "b", [{ _id: "s" }]), null);
});
