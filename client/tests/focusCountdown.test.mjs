import test from "node:test";
import assert from "node:assert/strict";
import { focusRemainingSeconds, watchFocusCountdown } from "../src/services/focusCountdown.js";

function clock(start = 1000) {
  const win = new EventTarget(), doc = new EventTarget(), queue = new Map();
  let time = start, seq = 0, fired = 0;
  win.setTimeout = (fn, delay) => { queue.set(++seq, { fn, at: time + delay }); return seq; };
  win.clearTimeout = id => queue.delete(id);
  function advance(ms) {
    const end = time + ms;
    for (;;) {
      const next = [...queue].sort((a,b) => a[1].at-b[1].at)[0];
      if (!next || next[1].at > end) break;
      queue.delete(next[0]); time = Math.max(time, next[1].at); fired++; next[1].fn();
    }
    time = end;
  }
  const options = { win, doc, now: () => time };
  return { win, doc, queue, advance, options, fired: () => fired, jump: ms => { time += ms; } };
}

test("countdown follows the absolute second boundary and finishes once with no outstanding work", () => {
  const c = clock(), seen = [];
  const stop = watchFocusCountdown(3500, value => seen.push(value), c.options);
  assert.deepEqual(seen, [3]);
  c.advance(499);
  assert.deepEqual(seen, [3]);
  c.advance(1);
  assert.deepEqual(seen, [3,2]);
  c.advance(1000);
  assert.deepEqual(seen, [3,2,1]);
  c.advance(1000);
  assert.deepEqual(seen, [3,2,1,0]);
  assert.equal(c.queue.size,0);
  c.doc.dispatchEvent(new Event("visibilitychange"));
  c.win.dispatchEvent(new Event("focus"));
  c.win.dispatchEvent(new Event("pageshow"));
  c.advance(5000);
  assert.deepEqual(seen, [3,2,1,0]);
  stop(); stop();
});

test("delayed background timers and page restoration catch up immediately without drift or duplicate completion", () => {
  const c=clock(), seen=[];
  watchFocusCountdown(61_000,value=>seen.push(value),c.options);
  c.jump(31_250); // Browser froze timers, but the wall clock kept moving.
  c.doc.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(seen,[60,29]);
  assert.equal(c.queue.size,1);
  c.win.dispatchEvent(new Event("focus"));
  assert.deepEqual(seen,[60,29]);
  c.advance(750);
  assert.deepEqual(seen,[60,29,28]);
  c.jump(45_000);
  c.win.dispatchEvent(new Event("pageshow"));
  assert.deepEqual(seen,[60,29,28,0]);
  assert.equal(c.queue.size,0);
});

test("pause cleanup prevents a previous deadline completing a resumed or replacement run", () => {
  const c=clock(), old=[], resumed=[];
  const stop=watchFocusCountdown(11_000,value=>old.push(value),c.options);
  c.advance(2000);
  const remaining=focusRemainingSeconds(11_000,c.options.now());
  assert.equal(remaining,8);
  stop();
  c.advance(60_000);
  c.doc.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(old,[10,9,8]);
  const newDeadline=c.options.now()+remaining*1000;
  watchFocusCountdown(newDeadline,value=>resumed.push(value),c.options);
  c.advance(8000);
  assert.deepEqual(resumed,[8,7,6,5,4,3,2,1,0]);
});

test("12-hour run uses one timeout per second instead of four polls per second", t => {
  const c=clock(), duration=12*60*60;
  let calls=0, last;
  watchFocusCountdown(c.options.now()+duration*1000,value=>{ calls++; last=value; }, c.options);
  c.advance(duration*1000);
  assert.equal(c.fired(),duration);
  assert.equal(calls,duration+1);
  assert.equal(last,0);
  assert.equal(c.queue.size,0);
  t.diagnostic(`Scheduled countdown wakes: ${duration*4} → ${c.fired()} (75% fewer during a continuous run)`);
});

test("already elapsed and invalid deadlines never create an interval", () => {
  const c=clock(), values=[];
  watchFocusCountdown(500,n=>values.push(n),c.options);
  assert.deepEqual(values,[0]);
  watchFocusCountdown(NaN,n=>values.push(n),c.options);
  assert.deepEqual(values,[0]);
  assert.equal(c.queue.size,0);
});

test("a reentrant focus event keeps only one scheduled wake and cleanup removes it", () => {
  const c = clock(), seen = [];
  const stop = watchFocusCountdown(4500, seconds => {
    seen.push(seconds);
    c.win.dispatchEvent(new Event("focus"));
  }, c.options);
  assert.deepEqual(seen, [4]);
  assert.equal(c.queue.size, 1);
  c.advance(500);
  assert.deepEqual(seen, [4, 3]);
  assert.equal(c.queue.size, 1);
  stop();
  assert.equal(c.queue.size, 0);
});

test("calculate sub-second and already-expired focus remaining values", async () => {
  const {focusRemainingSeconds}=await import("../src/services/focusCountdown.js");
  assert.equal(focusRemainingSeconds(11001,10000),2);assert.equal(focusRemainingSeconds(10001,10000),1);assert.equal(focusRemainingSeconds(9999,10000),0);
});
