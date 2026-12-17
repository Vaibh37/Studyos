import test from "node:test";
import assert from "node:assert/strict";
import { buildStudyRecap, recapDuration } from "../src/services/studyRecap.js";
const week = Array.from({ length: 7 }, (_, i) => ({
  date: new Date(2026, 11, i + 1), focusSeconds: i ? i * 600 : -1, tasks: i % 2,
  title: "secret title", subjectName: "secret subject", userId: "private user",
}));
test("weekly recap includes only aggregate metrics and local calendar labels", () => {
  const recap = buildStudyRecap(week);
  assert.equal(recap.totalSeconds, 12600);
  assert.equal(recap.activeDays, 6);
  assert.equal(recap.completed, 3);
  assert.equal(recap.days.length, 7);
  assert.match(recap.range, /1 Dec.*7 Dec 2026/);
  assert(!JSON.stringify(recap).includes("secret"));
  assert(!JSON.stringify(recap).includes("private"));
  assert.deepEqual(Object.keys(recap.days[0]), ["label", "seconds", "tasks"]);
});
test("negative and invalid data is not presented as real progress", () => {
  assert.equal(buildStudyRecap(week.map(day => ({ ...day, focusSeconds: NaN, tasks: -1 }))).totalSeconds, 0);
  assert.equal(recapDuration(0), "0m");
  assert.equal(recapDuration(25), "<1m");
  assert.equal(recapDuration(3690), "1h 1m");
  assert.throws(() => buildStudyRecap([]));
});

test("invalid recap durations never appear as positive sub-minute focus", async () => {
  const { recapDuration } = await import("../src/services/studyRecap.js");
  for(const seconds of [Infinity,NaN,-Infinity,-1,0]) assert.equal(recapDuration(seconds),"0m");
  assert.equal(recapDuration(0.5),"<1m");assert.equal(recapDuration(59),"<1m");assert.equal(recapDuration(3600),"1h 0m");
});
