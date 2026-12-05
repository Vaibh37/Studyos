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
