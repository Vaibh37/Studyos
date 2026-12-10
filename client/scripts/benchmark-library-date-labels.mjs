// Compare the actual tracked baseline implementation with the current checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { formatTaskDueDate } from "../src/services/taskLibrary.js";
import { createNoteTileDateLabeler } from "../src/services/noteLibrary.js";

const ref = process.argv[2] || "e587b5584b6a4fc2918488c0aa1882ae24e62e90";
async function loadBaseline(path) {
  const source = execFileSync("git", ["show", ref + ":" + path]);
  return import("data:text/javascript;base64," + source.toString("base64"));
}
const [oldTask, oldNote] = await Promise.all([
  loadBaseline("client/src/services/taskLibrary.js"),
  loadBaseline("client/src/services/noteLibrary.js"),
]);
const before = { task: oldTask.formatTaskDueDate, note: oldNote.createNoteTileDateLabeler };
const after = { task: formatTaskDueDate, note: createNoteTileDateLabeler };
const now = Date.UTC(2029, 0, 1);
const dates = Array.from({ length: 1000 }, (_, i) => new Date(Date.UTC(2025, 0, 1+i, 23, 45)).toISOString());
const notes = dates.map(updatedAt => Object.freeze({ updatedAt }));
for (const locale of ["en-IN", "fr-FR", "ja-JP", "ar-EG", "th-TH", undefined]) {
  for (const date of dates.slice(0, 31)) assert.equal(after.task(date, locale), before.task(date, locale));
}
const oldLabel = before.note(), newLabel = after.note();
for (const zone of ["UTC", "Asia/Kolkata", "America/New_York", undefined, "Asia/Kolkata"]) {
  for (const note of notes.slice(0, 50)) assert.equal(newLabel(note, now, zone), oldLabel(note, now, zone));
}
function run(implementation, size) {
  let chars = 0;
  const start = performance.now();
  for (const date of dates.slice(0, size)) chars += implementation.task(date, "en-IN").length;
  const middle = performance.now(), label = implementation.note();
  for (const note of notes.slice(0, size)) chars += label(note, now, "Asia/Kolkata").length;
  return { taskMs: middle-start, noteMs: performance.now()-middle, chars };
}
for (const size of [12, 100, 1000]) {
  run(before, size); run(after, size);
  const baseline = [], candidate = [];
  for (let i = 0; i < 7; i++) {
    const first = run(i % 2 ? after : before, size), second = run(i % 2 ? before : after, size);
    baseline.push(i % 2 ? second : first); candidate.push(i % 2 ? first : second);
    assert.equal(first.chars, second.chars);
  }
  const med = (rows, key) => rows.map(row => row[key]).sort((a,b) => a-b)[3];
  console.log(JSON.stringify({ ref, node: process.version, icu: process.versions.icu, size, baseline, candidate,
    taskBeforeMs: med(baseline, "taskMs"), taskAfterMs: med(candidate, "taskMs"),
    noteBeforeMs: med(baseline, "noteMs"), noteAfterMs: med(candidate, "noteMs") }));
}
