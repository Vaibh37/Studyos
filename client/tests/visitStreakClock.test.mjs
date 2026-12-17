import test from "node:test";
import assert from "node:assert/strict";
import { guestStreakCheckInDelay, streakCheckInDelay, watchVisitStreak } from "../src/services/visitStreakClock.js";

const minute = 60_000, hour = 60 * minute;
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function fakeClock() {
  const win = new EventTarget(), doc = new EventTarget(), queue = new Map();
  doc.hidden = false;
  let elapsed = 0, wall = 1_000_000, mono = 0, seq = 0, fired = 0;
  win.setTimeout = (fn, delay) => { queue.set(++seq, { fn, at: elapsed + delay }); return seq; };
  win.clearTimeout = id => queue.delete(id);
  function step(next) { const delta = next - elapsed; elapsed = next; wall += delta; mono += delta; }
  async function advance(ms) {
    const end = elapsed + ms;
    for (;;) {
      const next = [...queue].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      queue.delete(next[0]); step(next[1].at); fired++; next[1].fn(); await flush();
      assert(queue.size <= 1, "Only one timer per identity");
    }
    step(end);
  }
  return { win, doc, queue, advance, fired: () => fired, jumpWall: ms => { wall += ms; },
    options: { win, doc, now: () => wall, monotonic: () => mono } };
}
const noop = () => {};

test("one successful account check-in until the server's pinned day boundary", async t => {
  const c = fakeClock(), results = []; let posts = 0;
  const stop = watchVisitStreak({ checkIn: async () => ({ count: ++posts, checkInAfterMs: 8 * hour }),
    onSuccess: (record, celebration) => results.push([record.count, celebration]), onError: noop }, c.options);
  await flush();
  assert.equal(posts, 1);
  for (let i = 0; i < 12; i++) {
    await c.advance(30 * minute);
    c.win.dispatchEvent(new Event("focus"));
  }
  await c.advance(2 * hour - 1);
  assert.equal(posts, 1);
  assert.equal(c.fired(), 0);
  t.diagnostic(`Eight same-day hours: ${1 + Math.floor((8 * hour - 1) / (2 * minute))} -> ${posts} check-in requests (including mount)`);
  await c.advance(1);
  assert.equal(posts, 2);
  assert.deepEqual(results, [[1, true], [2, false]]);
  stop(); assert.equal(c.queue.size, 0);
});

test("zero/malformed/legacy hints, and guests retain a bounded fallback", () => {
  for (const hint of [undefined, null, -1, Infinity, NaN, "3000", 49 * hour]) assert.equal(streakCheckInDelay({ checkInAfterMs: hint }), 2 * minute);
  assert.equal(streakCheckInDelay({ checkInAfterMs: 0 }), 1000);
  assert.equal(streakCheckInDelay({ checkInAfterMs: 25 * hour }), 25 * hour);
  assert.equal(guestStreakCheckInDelay(new Date(2026, 10, 30, 12, 0)), 2 * minute);
  assert.equal(guestStreakCheckInDelay(new Date(2026, 10, 30, 23, 59, 55)), 5000);
});

test("failed requests and older server responses retry without hammering, and manual retry is immediate", async () => {
  const c = fakeClock(); let posts = 0; const successes = [], errors = [];
  const stop = watchVisitStreak({ checkIn: async () => { posts++; if (posts === 1 || posts === 3) throw Error("offline"); return posts === 2 ? {} : { checkInAfterMs: hour }; },
    onSuccess: (_, celebrate) => successes.push(celebrate), onError: (_, celebrate) => errors.push(celebrate) }, c.options);
  await flush(); assert.deepEqual(errors, [true]);
  await c.advance(2 * minute - 1); c.win.dispatchEvent(new Event("focus")); assert.equal(posts, 1);
  await c.advance(1); assert.deepEqual(successes, [false]);
  await c.advance(2 * minute); assert.deepEqual(errors, [true, false]);
  c.win.dispatchEvent(new Event("studyos-streak-retry")); await flush();
  assert.deepEqual(successes, [false, true]); assert.equal(posts, 4);
  await c.advance(30 * minute); assert.equal(posts, 4); stop();
});

test("background suspension removes scheduled wakes and a wall-clock resume catches up once", async () => {
  const c = fakeClock(); let posts = 0;
  watchVisitStreak({ checkIn: async () => { posts++; return { checkInAfterMs: hour }; }, onSuccess: noop, onError: noop }, c.options);
  await flush();
  c.doc.hidden = true; c.doc.dispatchEvent(new Event("visibilitychange")); assert.equal(c.queue.size, 0);
  c.jumpWall(3 * hour); // Some platforms suspend performance.now during sleep.
  c.win.dispatchEvent(new Event("focus")); assert.equal(posts, 1);
  c.doc.hidden = false; c.doc.dispatchEvent(new Event("visibilitychange")); c.win.dispatchEvent(new Event("pageshow")); c.win.dispatchEvent(new Event("focus"));
  await flush(); assert.equal(posts, 2); assert.equal(c.queue.size, 1); assert.equal(c.fired(), 0);
});

test("wall-clock rollback cannot defer the monotonic midnight timeout", async () => {
  const c = fakeClock(); let posts = 0;
  watchVisitStreak({ checkIn: async () => { posts++; return { checkInAfterMs: hour }; }, onSuccess: noop, onError: noop }, c.options);
  await flush(); c.jumpWall(-6 * hour); c.win.dispatchEvent(new Event("focus"));
  await c.advance(hour); assert.equal(posts, 2);
});

test("cleanup/account switch suppresses stale in-flight results and removes every event handler", async () => {
  const c = fakeClock(), seen = []; let finish, posts = 0;
  const stop = watchVisitStreak({ checkIn: () => { posts++; return new Promise(resolve => { finish = resolve; }); },
    onSuccess: value => seen.push(value), onError: value => seen.push(value) }, c.options);
  c.win.dispatchEvent(new Event("studyos-streak-retry")); assert.equal(posts, 1);
  stop(); finish({ checkInAfterMs: hour }); await flush();
  c.doc.dispatchEvent(new Event("visibilitychange")); c.win.dispatchEvent(new Event("focus")); c.win.dispatchEvent(new Event("pageshow")); c.win.dispatchEvent(new Event("studyos-streak-retry"));
  await c.advance(2 * hour); assert.equal(posts, 1); assert.deepEqual(seen, []); assert.equal(c.queue.size, 0);
});

test("server streak hints enforce an exact forty-eight-hour upper bound", async () => {
  const { streakCheckInDelay } = await import("../src/services/visitStreakClock.js");
  const max=48*60*60*1000;
  assert.equal(streakCheckInDelay({checkInAfterMs:max}),max);
  for(const hint of [max+1,-1,Infinity,"1000"])assert.equal(streakCheckInDelay({checkInAfterMs:hint}),120000);
  assert.equal(streakCheckInDelay({checkInAfterMs:999}),1000);
});

test("bound guest streak retries after invalid device clock readings", async () => {
  assert.equal(guestStreakCheckInDelay(new Date(NaN)),120000);
  assert.equal(guestStreakCheckInDelay(new Date(2026,11,17,0,0)),120000);
});

test("bound the exact maximum supported server retry hint", async () => {
  assert.equal(streakCheckInDelay({checkInAfterMs:48*hour}),48*hour);
  assert.equal(streakCheckInDelay({checkInAfterMs:48*hour+1}),120000);assert.equal(streakCheckInDelay({checkInAfterMs:"1000"}),120000);
});

test("cancel a delayed retry when the success callback disposes its account watcher", async () => {
  const clock=fakeClock();let finish;const pending=new Promise(resolve=>finish=resolve);
  let stop=watchVisitStreak({checkIn:()=>pending,onSuccess:()=>stop(),onError:noop},clock.options);
  finish({count:1,checkInAfterMs:60000});await flush();
  assert.equal(clock.queue.size,0);clock.win.dispatchEvent(new Event("studyos-streak-retry"));assert.equal(clock.queue.size,0);
});
