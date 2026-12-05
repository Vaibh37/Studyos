import { test } from "node:test";
import assert from "node:assert/strict";
import { createComebackPlan, addDays, localDate, duration, planToText } from "../public/seo/comeback-plan.js";

const input = { today: "2026-12-03", examDate: "2026-12-10", dailyHours: 1.5, topicsText: "Algebra\nProbability\nCalculus" };
test("plan includes today, excludes exam day and accounts for every minute", () => {
  const p = createComebackPlan(input);
  assert.equal(p.days, 7);
  assert.equal(p.schedule[0].date, input.today);
  assert.equal(p.schedule.at(-1).date, "2026-12-09");
  assert.equal(p.totalMinutes, 630);
  assert.equal(p.coveredCount, 3);
  assert.equal(p.reviewMinutes, 120);
  const seen = new Set();
  for (const day of p.schedule) {
    assert.equal(day.sessions.reduce((sum, s) => sum + s.minutes, 0), 90);
    day.sessions.filter(s => s.kind === "study").forEach(s => seen.add(s.topic));
  }
  assert.deepEqual([...seen], ["Algebra", "Probability", "Calculus"]);
  assert.equal(p.schedule.flatMap(d => d.sessions).filter(s => s.kind === "review").reduce((sum, s) => sum + s.minutes, 0), p.reviewMinutes);
});
test("warns when the available blocks cannot cover every topic", () => {
  const p = createComebackPlan({ ...input, examDate: "2026-12-04", dailyHours: .25 });
  assert.equal(p.coveredCount, 1);
  assert.deepEqual(p.uncovered, ["Probability", "Calculus"]);
  assert.equal(p.reviewMinutes, 0);
  assert.match(planToText(p), /Not scheduled: Probability, Calculus/);
});
test("deduplicates and trims topics, avoids sacrificing coverage for review", () => {
  const p = createComebackPlan({ ...input, examDate: "2026-12-04", dailyHours: .75, topicsText: " A \n\nB\r\n A \n C" });
  assert.equal(p.topicCount, 3);
  assert.equal(p.coveredCount, 3);
  assert.equal(p.reviewMinutes, 0);
});
test("rejects invalid dates, out of range capacity and malformed topics", () => {
  for (const fields of [
    { examDate: "2026-12-03" }, { examDate: "2026-12-02" }, { examDate: "2027-12-04" },
    { examDate: "2027-02-30" }, { today: "invalid" }, { dailyHours: 0 }, { dailyHours: 1.1 },
    { dailyHours: 13 }, { topicsText: " " }, { topicsText: "a".repeat(121) },
    { topicsText: Array.from({ length: 41 }, (_, i) => String(i)).join("\n") },
  ]) assert.throws(() => createComebackPlan({ ...input, ...fields }));
});
test("calendar arithmetic is DST independent and supports leap day", () => {
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2028-02-29", 1), "2028-03-01");
  assert.equal(localDate(new Date(2026, 11, 3, 23, 55)), "2026-12-03");
  const p = createComebackPlan({ ...input, today: "2027-03-13", examDate: "2027-03-16" });
  assert.deepEqual(p.schedule.map(x => x.date), ["2027-03-13", "2027-03-14", "2027-03-15"]);
});
test("maximum supported plan remains bounded", () => {
  const p = createComebackPlan({ ...input, examDate: addDays(input.today, 365), dailyHours: 12 });
  assert.equal(p.schedule.length, 365);
  assert.equal(p.totalMinutes, 365 * 12 * 60);
  assert.equal(p.schedule.flatMap(d => d.sessions).reduce((sum, s) => sum + s.minutes, 0), p.totalMinutes);
  assert.equal(duration(90), "1h 30m");
});
