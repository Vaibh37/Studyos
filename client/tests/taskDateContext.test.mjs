import test from "node:test";
import assert from "node:assert/strict";
import { getTaskDateContext, sameTaskDateContext, watchTaskDateContext } from "../src/services/taskDateContext.js";

function fakeTime(start) {
  const win = new EventTarget(), doc = new EventTarget(), timers = new Map();
  doc.hidden = false;
  let current = start, nextId = 0, wakes = 0;
  win.setTimeout = (fn, delay) => {
    timers.set(++nextId, { fn, at: current + delay });
    assert.equal(timers.size, 1, "The entire Tasks page has at most one pending date timer");
    return nextId;
  };
  win.clearTimeout = id => timers.delete(id);
  function advance(ms) {
    const target = current + ms;
    while (timers.size) {
      const [id, entry] = timers.entries().next().value;
      if (entry.at > target) break;
      current = entry.at;
      timers.delete(id);
      wakes++;
      entry.fn();
    }
    current = target;
  }
  function visibility(visible) {
    doc.hidden = !visible;
    doc.dispatchEvent(new Event("visibilitychange"));
  }
  return { timers, win, doc, advance, visibility, wakes: () => wakes, options: { win, doc, now: () => current } };
}

test("calendar context follows the local day and includes display locale and time zone", () => {
  const context = getTaskDateContext(new Date(2026, 10, 30, 23, 59, 59));
  assert.equal(context.todayKey, "2026-11-30");
  assert.equal(context.locale, Intl.DateTimeFormat().resolvedOptions().locale);
  assert.equal(context.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert(sameTaskDateContext(context, { ...context }));
  assert(!sameTaskDateContext(context, { ...context, todayKey: "2026-12-01" }));
  assert(!sameTaskDateContext(context, { ...context, timeZone: "Different/Zone" }));
  assert(!sameTaskDateContext(context, { ...context, locale: "fr-FR" }));
});

test("one page clock updates the due-date context at local midnight, not every row or minute", () => {
  const start = new Date(2026, 10, 30, 23, 59, 59, 900).getTime();
  const clock = fakeTime(start), samples = [];
  const stop = watchTaskDateContext(value => samples.push(value.todayKey), clock.options);
  clock.advance(99);
  assert.deepEqual(samples, ["2026-11-30"]);
  assert.equal(clock.wakes(), 0);
  clock.advance(1);
  assert.deepEqual(samples, ["2026-11-30", "2026-12-01"]);
  assert.equal(clock.wakes(), 1);
  clock.advance(12 * 60 * 60 * 1000);
  assert.equal(clock.wakes(), 1);
  stop();
  assert.equal(clock.timers.size, 0);
});

test("hidden pages have no clock wakes and immediately catch up on resume", () => {
  const start = new Date(2026, 10, 30, 20).getTime();
  const clock = fakeTime(start), samples = [];
  const stop = watchTaskDateContext(value => samples.push(value.todayKey), clock.options);
  clock.visibility(false);
  clock.advance(24 * 60 * 60 * 1000);
  assert.deepEqual(samples, ["2026-11-30"]);
  assert.equal(clock.wakes(), 0);
  clock.win.dispatchEvent(new Event("focus"));
  assert.equal(clock.timers.size, 0);
  clock.visibility(true);
  assert.deepEqual(samples, ["2026-11-30", "2026-12-01"]);
  assert.equal(clock.timers.size, 1);
  stop();
  clock.win.dispatchEvent(new Event("pageshow"));
  clock.advance(48 * 60 * 60 * 1000);
  assert.deepEqual(samples, ["2026-11-30", "2026-12-01"]);
});

test("local midnight scheduling observes short and long daylight-saving days", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    for (const [month, day, hours] of [[2, 8, 23], [10, 1, 25]]) {
      const start = new Date(2026, month, day).getTime();
      const clock = fakeTime(start), samples = [];
      const stop = watchTaskDateContext(value => samples.push(value.todayKey), clock.options);
      clock.advance(hours * 60 * 60 * 1000 - 1);
      assert.equal(samples.length, 1);
      clock.advance(1);
      assert.equal(samples.length, 2);
      assert.notEqual(samples[0], samples[1]);
      stop();
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("reentrant date events and disposal inside a sample leave no extra timer", () => {
  const clock = fakeTime(new Date(2026, 10, 30, 12).getTime());
  let samples = 0, stop;
  stop = watchTaskDateContext(() => {
    samples++;
    if (samples === 1) clock.win.dispatchEvent(new Event("focus"));
    else stop();
  }, clock.options);
  assert.equal(samples, 1);
  assert.equal(clock.timers.size, 1);
  clock.win.dispatchEvent(new Event("languagechange"));
  assert.equal(samples, 2);
  assert.equal(clock.timers.size, 0);
});

test("resample the task date context immediately after a language change", async () => {
  const clock=fakeTime(new Date(2026,11,17,10).getTime());const values=[];
  const stop=watchTaskDateContext(value=>values.push(value),clock.options);
  clock.win.dispatchEvent(new Event("languagechange"));
  assert.equal(values.length,2);assert.equal(clock.timers.size,1);
  stop();clock.win.dispatchEvent(new Event("languagechange"));assert.equal(values.length,2);
});
