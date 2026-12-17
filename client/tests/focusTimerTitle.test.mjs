import test from "node:test";
import assert from "node:assert/strict";
import { FOCUS_TIMER_EVENT, watchFocusTimerTitle } from "../src/services/focusTimerTitle.js";

function fixture(initial = null, options = {}) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { title: "StudyOS" });
  const queue = new Map();
  const key = "studyos_active_focus_timer:guest";
  let time = 1000, seq = 0, reads = 0;
  let value = initial;
  const storage = { getItem: () => { reads++; return JSON.stringify(value); } };
  win.setTimeout = (fn, delay) => { queue.set(++seq, { fn, at: time + delay }); return seq; };
  win.clearTimeout = id => queue.delete(id);
  function advance(ms) {
    const end = time + ms;
    for (;;) {
      const next = [...queue].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      queue.delete(next[0]); time = next[1].at; next[1].fn();
    }
    time = end;
  }
  const set = (snapshot, eventKey = key, external = false) => {
    value = snapshot;
    const event = external ? new Event("storage") : new Event(FOCUS_TIMER_EVENT);
    Object.defineProperty(event, external ? "key" : "detail", { value: eventKey });
    win.dispatchEvent(event);
  };
  const cleanup = watchFocusTimerTitle(key, { win, doc, storage, now: () => time, ...options });
  return { doc, queue, set, advance, cleanup, reads: () => reads, docEvent: () => doc.dispatchEvent(new Event("visibilitychange")) };
}

test("idle and paused timers do not repeatedly read storage or schedule work", () => {
  const f = fixture();
  f.advance(60_000);
  assert.equal(f.reads(), 1);
  assert.equal(f.queue.size, 0);
  f.set({ status: "paused", remainingSeconds: 61 });
  assert.equal(f.doc.title, "01:01 · Paused — StudyOS");
  f.advance(60_000);
  assert.equal(f.reads(), 2);
  assert.equal(f.queue.size, 0);
  f.set(null);
  assert.equal(f.doc.title, "StudyOS");
  f.cleanup();
});

test("running title uses the original clock target and stops scheduling at zero", () => {
  const f = fixture({ status: "running", targetEndAt: 2500 });
  assert.equal(f.doc.title, "00:02 — StudyOS");
  f.advance(500);
  assert.equal(f.doc.title, "00:01 — StudyOS");
  f.advance(1000);
  assert.equal(f.doc.title, "Focus complete — StudyOS");
  assert.equal(f.queue.size, 0);
  assert.equal(f.reads(), 1);
  f.set(null);
  assert.equal(f.doc.title, "StudyOS");
  f.cleanup();
});

test("cross-tab changes, visibility and teardown are account scoped", () => {
  const f = fixture();
  f.set({ status: "paused", remainingSeconds: 15 }, "wrong-account", true);
  assert.equal(f.reads(), 1);
  f.set({ status: "running", targetEndAt: 10_000 }, "studyos_active_focus_timer:guest", true);
  assert.equal(f.doc.title, "00:09 — StudyOS");
  f.docEvent();
  assert.equal(f.reads(), 3);
  f.cleanup();
  assert.equal(f.doc.title, "StudyOS");
  assert.equal(f.queue.size, 0);
  f.set({ status: "paused", remainingSeconds: 15 });
  assert.equal(f.reads(), 3);
});

test("focus indicator publishes only changed display state and unsubscribes", async () => {
  const { createFocusIndicator, hasStoredFocusTimer } = await import("../src/services/focusTimerTitle.js");
  const indicator = createFocusIndicator();
  let notifications = 0;
  const stop = indicator.subscribe(() => notifications++);
  const running = { status: "running", label: "01:00" };
  indicator.publish(running);
  indicator.publish({ ...running });
  assert.equal(indicator.getSnapshot(), running);
  assert.equal(notifications, 1);
  indicator.publish({ status: "paused", label: "01:00" });
  indicator.publish(null);
  assert.equal(indicator.getSnapshot(), null);
  assert.equal(notifications, 3);
  stop();
  indicator.publish(running);
  assert.equal(notifications, 3);
  for (const [value, expected] of [[{status:"running",targetEndAt:1000},true],[{status:"paused",remainingSeconds:0},true],[{status:"idle"},false],[{status:"running",targetEndAt:null},false]]) {
    assert.equal(hasStoredFocusTimer("guest", {getItem:()=>JSON.stringify(value)}), expected);
  }
});
test("passive timer subscribers receive live state without taking ownership of the tab title", () => {
  const updates = [];
  const f = fixture({ status: "running", targetEndAt: 2500, taskId: "task-1" }, { manageTitle: false, onUpdate: value => updates.push(value) });
  assert.equal(f.doc.title, "StudyOS");
  assert.deepEqual(updates.at(-1), { status: "running", seconds: 2, display: "00:02", taskId: "task-1" });
  f.advance(1500);
  assert.equal(updates.at(-1).seconds, 0);
  assert.equal(f.queue.size, 0);
  f.set({ status: "paused", remainingSeconds: 80 }, "wrong-account", true);
  assert.equal(updates.at(-1).seconds, 0);
  f.set({ status: "paused", remainingSeconds: 80, taskId: "task-1" });
  assert.equal(updates.at(-1).display, "01:20");
  f.set(null);
  assert.equal(updates.at(-1), null);
  f.cleanup();
  assert.equal(f.doc.title, "StudyOS");
});

test("stored focus indicator rejects invalid serialized timer data", async () => {
  const { hasStoredFocusTimer } = await import("../src/services/focusTimerTitle.js");
  const storage=value=>({getItem:()=>value});
  for(const raw of ["{broken","null","{}","{\"status\":\"running\",\"targetEndAt\":\"1000\"}","{\"status\":\"done\",\"remainingSeconds\":5}"]) assert.equal(hasStoredFocusTimer("key",storage(raw)),false);
  assert.equal(hasStoredFocusTimer("key",storage('{"status":"paused","remainingSeconds":0}')),true);
  assert.equal(hasStoredFocusTimer("key",{getItem(){throw Error("blocked");}}),false);
});

test("prevent focus title and timer updates after a subscriber disposes", async () => {
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { title: "StudyOS" });
  const timers = new Map(); let seq = 0, samples = 0, stop;
  win.setTimeout = fn => { timers.set(++seq, fn); return seq; };
  win.clearTimeout = id => timers.delete(id);
  stop = watchFocusTimerTitle("focus", { win, doc, now: () => 1000,
    storage: { getItem: () => JSON.stringify({ status: "running", targetEndAt: 60000 }) },
    onChange(value) { if (value && ++samples === 2) stop(); }
  });
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(doc.title, "StudyOS");
  assert.equal(timers.size, 0);
});
