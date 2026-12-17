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

test("include both years in a recap spanning New Year", async () => {
  const days = Array.from({ length: 7 }, (_, i) => ({ date: new Date(2026,11,29+i), focusSeconds: 0, tasks: 0 }));
  assert.match(buildStudyRecap(days).range, /29 Dec 2026.*4 Jan 2027/);
});

test("round individual daily values before aggregating recap counts", async () => {
  const days=Array.from({length:7},(_,i)=>({date:new Date(2026,11,i+1),focusSeconds:1.9,tasks:2.9}));
  const recap=buildStudyRecap(days);assert.equal(recap.totalSeconds,7);assert.equal(recap.completed,14);assert.equal(recap.activeDays,7);
});

test("handle unavailable canvas context without misleading image output", async () => {
  const { drawStudyRecap }=await import("../src/services/studyRecap.js");
  assert.throws(()=>drawStudyRecap({getContext:()=>null},buildStudyRecap(week)),/Image generation is unavailable/);
});

test("draw only aggregate data into the exported recap image", async () => {
  const {drawStudyRecap}=await import("../src/services/studyRecap.js");const text=[];
  const ctx={fillRect(){},beginPath(){},roundRect(){},fill(){},fillText(value){text.push(String(value))}};
  const canvas={getContext:()=>ctx};
  drawStudyRecap(canvas,buildStudyRecap(week));
  assert.equal(canvas.width,1080);assert.equal(canvas.height,1080);
  assert(text.includes("Tasks completed"));assert(!text.some(value=>value.includes("secret")||value.includes("private")));
});
