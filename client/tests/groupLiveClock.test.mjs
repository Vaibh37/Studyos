import test from "node:test";
import assert from "node:assert/strict";
import { formatGroupElapsed, nextGroupClockWake, watchGroupLiveClock } from "../src/services/groupPresentation.js";

const sec = 1000, min = 60 * sec, hour = 60 * min;

function fakeClock(start) {
  const win = new EventTarget(), doc = new EventTarget(), queue = new Map();
  doc.hidden = false;
  let time = start, seq = 0, fired = 0;
  win.setTimeout = (fn, delay) => { queue.set(++seq, { fn, at: time + delay }); return seq; };
  win.clearTimeout = id => queue.delete(id);
  function advance(ms) {
    const end = time + ms;
    for (;;) {
      const next = [...queue].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      queue.delete(next[0]); time = Math.max(time, next[1].at); fired++; next[1].fn();
      assert(queue.size <= 1, "Exactly one timer for the entire group");
    }
    time = end;
  }
  return { win, doc, queue, advance, fired: () => fired, jump: ms => { time += ms; }, options: { win, doc, now: () => time } };
}

function previous(startedAt, now) {
  const start = new Date(startedAt).getTime();
  if (!Number.isFinite(start)) return "0m";
  const total = Math.max(0, Math.floor((now - start) / 1000));
  const hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60), seconds = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

test("elapsed labels retain the exact previous formats for future, invalid, legacy and boundary timestamps", () => {
  const now = 20 * hour;
  const samples = [undefined, "invalid", null, "1970-01-01T00:00:00.000Z", now + 10, now, now - 999, now - sec, now - 59 * sec, now - min, now - hour + 1, now - hour, now - hour - min, now - 13 * hour];
  for (const start of samples) assert.equal(formatGroupElapsed(new Date(start).getTime(), now), previous(start, now));
  for (let elapsed = -1000; elapsed < 3 * hour; elapsed += 137) {
    assert.equal(formatGroupElapsed(now - elapsed, now), previous(now - elapsed, now));
  }
});

test("next wake crosses the hour boundary and coalesces staggered starts at the existing one-second resolution", () => {
  const now = 20 * hour;
  assert.equal(nextGroupClockWake([now - hour + 400], now), now + sec);
  assert.equal(nextGroupClockWake([now - hour + 400], now + sec), now + min + sec);
  assert.equal(nextGroupClockWake([NaN, now + 1500], now), now + 3 * sec);
  assert.equal(nextGroupClockWake([NaN], now), null);
  assert.equal(nextGroupClockWake([], now), null);
  const c = fakeClock(now), starts = Array.from({ length: 200 }, (_, i) => now - i * 3), samples = [];
  watchGroupLiveClock(starts, time => samples.push(time), c.options);
  c.advance(60 * sec);
  assert.equal(c.fired(), 60, "Staggered millisecond starts must never cause a timer per member");
  assert(samples.every(time => time % sec === 0));
});

test("long sessions only wake at minute boundaries: 12 hours of unchanged seconds no longer refresh the list", t => {
  const now = 20 * hour, c = fakeClock(now), starts = [now - 2 * hour];
  let last;
  const stop = watchGroupLiveClock(starts, time => { last = formatGroupElapsed(starts[0], time); }, c.options);
  c.advance(12 * hour);
  assert.equal(last, "14h 0m");
  assert.equal(c.fired(), 720);
  assert.equal(c.queue.size, 1);
  t.diagnostic(`Single long-running session, 12h: ${12 * 3600} -> ${c.fired()} scheduled wakes (98.3% fewer)`);
  stop();
  assert.equal(c.queue.size, 0);
});

test("hidden tabs have zero scheduled wakes; visibility, page restoration and clock rollback resample immediately", () => {
  const now = 20 * hour, c = fakeClock(now), starts = [now - 30 * sec], labels = [];
  const stop = watchGroupLiveClock(starts, time => labels.push(formatGroupElapsed(starts[0], time)), c.options);
  assert.deepEqual(labels, ["30s"]);
  c.advance(sec);
  assert.deepEqual(labels, ["30s", "31s"]);
  c.doc.hidden = true; c.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(c.queue.size, 0);
  c.advance(6 * hour);
  assert.equal(c.fired(), 1);
  c.win.dispatchEvent(new Event("focus"));
  assert.deepEqual(labels, ["30s", "31s"]);
  c.doc.hidden = false; c.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(labels.at(-1), "6h 0m");
  c.jump(-6 * hour); c.win.dispatchEvent(new Event("pageshow"));
  assert.equal(labels.at(-1), "31s");
  c.advance(sec);
  assert.equal(labels.at(-1), "32s");
  stop(); stop();
  assert.equal(c.queue.size, 0);
  const length = labels.length;
  c.win.dispatchEvent(new Event("focus"));c.doc.dispatchEvent(new Event("visibilitychange"));
  c.advance(2 * hour);
  assert.equal(labels.length, length);
});

test("future timestamps are resampled at most once a minute; invalid/empty lists need no timer", () => {
  const now = 20 * hour, c = fakeClock(now), labels = [];
  const stopInvalid = watchGroupLiveClock([NaN], time => labels.push(formatGroupElapsed(NaN, time)), c.options);
  assert.deepEqual(labels, ["0m"]);
  assert.equal(c.queue.size, 0);
  stopInvalid();
  const start = now + 2 * hour, stopFuture = watchGroupLiveClock([start], time => labels.push(formatGroupElapsed(start, time)), c.options);
  c.advance(2 * hour);
  assert.equal(c.fired(), 120);
  assert.equal(labels.at(-1), "0s");
  c.advance(sec);
  assert.equal(labels.at(-1), "1s");
  stopFuture();
});

test("prevent reentrant group clock sampling from leaking timers", async () => {
  const { watchGroupLiveClock } = await import("../src/services/groupPresentation.js");
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false });
  const timers = new Map(); let seq = 0, samples = 0;
  win.setTimeout = (fn) => { timers.set(++seq, fn); return seq; };
  win.clearTimeout = id => timers.delete(id);
  const stop = watchGroupLiveClock([1000], () => {
    if (++samples === 1) win.dispatchEvent(new Event("focus"));
  }, { win, doc, now: () => 2000 });
  try { assert.equal(samples, 1); assert.equal(timers.size, 1); }
  finally { stop(); }
  assert.equal(timers.size, 0);
});
