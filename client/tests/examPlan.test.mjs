import test from "node:test";
import assert from "node:assert/strict";
import { parseTopics, buildExamItems, scheduleExam, groupExamPlans, dayNumber } from "../src/services/examPlan.mjs";

const plan = { planId: "exam-test-123456789", name: "Algorithms", examDate: "2028-03-03", dailyMinutes: 60 };
const topics = parseTopics("Arrays\n- Graphs | 50\n3. Trees", 30);
const items = buildExamItems(topics, plan);
test("parse real syllabus lists and explicit effort, reject ambiguous input", () => {
  assert.deepEqual(topics, [{name:"Arrays",minutes:30},{name:"Graphs",minutes:50},{name:"Trees",minutes:30}]);
  for (const bad of ["", "Arrays\narrays", "Topic | 0", "Topic | 120.5", "Topic | 30 | 40"]) assert.throws(()=>parseTopics(bad,30));
  assert(Number.isNaN(dayNumber("2028-02-30")));
  assert.equal(dayNumber("2028-03-01")-dayNumber("2028-02-28"),2);
});
test("real dated tasks stay within the budget and revision follows study", () => {
  const result = scheduleExam(items, {today:"2028-02-28", examDate:plan.examDate, dailyMinutes:60});
  assert.equal(result.unscheduled.length,0);
  assert.equal(result.scheduled.length,6);
  assert.equal(result.totalMinutes,140);
  for (const day of result.days) assert(day.minutes <= 60 && day.date < plan.examDate);
  for (const r of result.scheduled.filter(r=>r.examPlan.kind==="review")) {
    const learn = result.scheduled.find(item=>item.examPlan.item===r.examPlan.item-1);
    assert(r.dueDate > learn.dueDate);
  }
  assert.equal(groupExamPlans(result.scheduled)[0].tasks.length,6);
});
test("does not drop impossible work and shows same-day recall for emergency cramming", () => {
  const result = scheduleExam(items, {today:"2028-03-02",examDate:plan.examDate,dailyMinutes:60});
  assert(result.unscheduled.length > 0);
  assert.equal(result.scheduled.length + result.unscheduled.length,items.length);
  const cram = scheduleExam(items.slice(0,2), {today:"2028-03-02",examDate:plan.examDate,dailyMinutes:60});
  assert.equal(cram.sameDayReviews,1);
  assert.equal(cram.unscheduled.length,0);
});
test("recovery ignores completed work, preserves task identifiers, and reserves completed time today", () => {
  const rows = items.map((r,i)=>({...r, _id:String(i), dueDate:"2028-02-27"}));
  rows[0].completed=true; rows[0].completedAt="2028-02-28T12:00:00";
  const result = scheduleExam(rows, {today:"2028-02-28",examDate:plan.examDate,dailyMinutes:60});
  assert.equal(result.unscheduled.length,0);
  assert(!result.scheduled.some(r=>r._id==="0"));
  assert(result.days.find(d=>d.date==="2028-02-28").minutes<=30);
  assert(result.scheduled.find(r=>r._id==="1").dueDate>"2028-02-28");
  assert.equal(rows[1].dueDate,"2028-02-27");
  assert.throws(()=>scheduleExam(rows,{today:plan.examDate,examDate:plan.examDate,dailyMinutes:60}));
});

test("tight two-day capacity permits disclosed same-day recalls rather than rejecting a feasible plan", () => {
  const shortPlan = { ...plan, examDate: "2028-03-01" };
  const rows = buildExamItems([{ name: "Arrays", minutes: 50 }, { name: "Graphs", minutes: 50 }], shortPlan);
  const result = scheduleExam(rows, { today: "2028-02-28", examDate: shortPlan.examDate, dailyMinutes: 60 });
  assert.equal(result.unscheduled.length, 0);
  assert.equal(result.sameDayReviews, 2);
  assert.deepEqual(result.days.map(day => day.minutes), [60, 60]);
  assert.deepEqual(result.scheduled.map(row => row.examPlan.item), [0, 1, 2, 3]);
  assert.equal(new Set(result.scheduled.map(row => row.examPlan.item)).size, rows.length);
  assert.ok(result.scheduled.every(row => row.dueDate < shortPlan.examDate));
  // With spare days, the normal spaced-recall strategy is still preferred.
  const spaced = scheduleExam(rows, { today: "2028-02-27", examDate: "2028-03-03", dailyMinutes: 60 });
  assert.equal(spaced.unscheduled.length, 0);
  assert.equal(spaced.sameDayReviews, 0);
});

test("recovery never subtracts today's completed excess from future days' capacity", () => {
  const rows = buildExamItems([{ name: "Graphs", minutes: 100 }], plan).map((row, i) => ({ ...row, _id: String(i) }));
  rows[0].completed = true;
  rows[0].completedAt = "2028-03-01T12:00:00";
  const result = scheduleExam(rows, { today: "2028-03-01", examDate: "2028-03-03", dailyMinutes: 60 });
  assert.equal(result.unscheduled.length, 0);
  assert.equal(result.availableMinutes, 60);
  assert.equal(result.totalMinutes, 10);
  assert.deepEqual(result.scheduled.map(row => [row._id, row.dueDate]), [["1", "2028-03-02"]]);
});

test("exam calendar rejects nonexistent days and enforces ninety-day planning limit", async () => {
  const { dayNumber, taskDay, scheduleExam } = await import("../src/services/examPlan.mjs");
  assert(Number.isFinite(dayNumber("2028-02-29")));
  assert(Number.isNaN(dayNumber("2027-02-29")));
  assert.equal(taskDay("2026-04-31"),"");
  assert.equal(scheduleExam([],{today:"2027-01-01",examDate:"2027-04-01",dailyMinutes:20}).daysRemaining,90);
  assert.throws(()=>scheduleExam([],{today:"2027-01-01",examDate:"2027-04-02",dailyMinutes:20}),/90 days/);
});

test("exclude malformed exam metadata from calendar plans", async () => {
  const { groupExamPlans } = await import("../src/services/examPlan.mjs");
  const plan = { planId: "valid", examDate: "2027-01-10", minutes: 30, dailyMinutes: 60, topic: 0, item: 0, kind: "learn" };
  const valid = { _id: "v", examPlan: plan };
  const invalid = [{ dailyMinutes: 241 }, { kind: "other" }, { examDate: "2027-02-30" }].map((overrides, i) => ({ _id: String(i), examPlan: { ...plan, ...overrides } }));
  const result = groupExamPlans([valid, ...invalid]);
  assert.equal(result.length, 1); assert.deepEqual(result[0].tasks, [valid]);
});
