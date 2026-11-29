import test from "node:test";
import assert from "node:assert/strict";
import { mergeNativeFocus } from "../src/services/nativeFocusState.js";

const saved = { runId: "verified-run", nativeRevision: 0, status: "running", plannedMinutes: 25,
  targetEndAt: 1500000, remainingSeconds: 1500, activeSubjectId: "private-subject", shareGroupId: "private-room" };

test("a newer Android pause freezes the same session without changing save metadata", () => {
  const next = mergeNativeFocus(saved, { runId: saved.runId, revision: 1, status: "paused", targetEndAt: 0, remainingSeconds: 42 });
  assert.deepEqual(next, { ...saved, nativeRevision: 1, status: "paused", targetEndAt: null, remainingSeconds: 42 });
});
test("a newer Android resume preserves the native deadline", () => {
  const paused = { ...saved, nativeRevision: 1, status: "paused", targetEndAt: null, remainingSeconds: 42 };
  assert.deepEqual(mergeNativeFocus(paused, { runId: saved.runId, revision: 2, status: "running", remainingSeconds: 42, targetEndAt: 84000 }),
    { ...paused, nativeRevision: 2, status: "running", targetEndAt: 84000 });
});
test("stale revisions, foreign runs and malformed durations never replace the local run", () => {
  const cases = [
    { runId: "other", revision: 1, status: "paused", remainingSeconds: 42 },
    { runId: saved.runId, revision: 0, status: "paused", remainingSeconds: 42 },
    { runId: saved.runId, revision: 1, status: "paused", remainingSeconds: 1501 },
    { runId: saved.runId, revision: 1, status: "running", remainingSeconds: 42, targetEndAt: null },
    { runId: saved.runId, revision: 1, status: "paused", remainingSeconds: -1 },
  ];
  for (const candidate of cases) assert.equal(mergeNativeFocus(saved, candidate), saved);
});
test("an uncertain save must remain an explicit recovery, not a new running timer", () => {
  const pending = { ...saved, savePending: true, status: "paused", remainingSeconds: 0, targetEndAt: null };
  assert.equal(mergeNativeFocus(pending, { runId: saved.runId, revision: 1, status: "running", remainingSeconds: 42, targetEndAt: 84000 }), pending);
});
