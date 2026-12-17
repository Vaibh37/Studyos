import test from "node:test";
import assert from "node:assert/strict";
import { watchRoomDisplayClock } from "../src/services/roomDisplayClock.js";
import { resolveRoomScene } from "../src/services/roomScenery.js";
import { participantDisplaySeconds, orderRoomParticipants } from "../src/services/studyRoomRoster.js";

const sec = 1000, min = 60 * sec, hour = 60 * min;
function fakeClock(start) {
  const doc = new EventTarget(), win = new EventTarget(), queue = new Map();
  doc.hidden = false;
  let time = start, id = 0, wakes = 0;
  win.setTimeout = (callback, delay) => {
    const timer = ++id;
    queue.set(timer, { callback, deadline: time + delay });
    assert.equal(queue.size, 1, "Only one pending display timer");
    return timer;
  };
  win.clearTimeout = timer => queue.delete(timer);
  function advance(ms) {
    const end = time + ms;
    while (queue.size) {
      const [timer, entry] = queue.entries().next().value;
      if (entry.deadline > end) break;
      time = entry.deadline;
      queue.delete(timer);
      wakes++;
      entry.callback();
    }
    time = end;
  }
  function visible(value) {
    doc.hidden = !value;
    doc.dispatchEvent(new Event("visibilitychange"));
  }
  return { options: { win, doc, now: () => time }, queue, advance, visible, win, doc, wakes: () => wakes, jump: ms => { time += ms; } };
}

test("fixed scenery with idle or paused desks needs no timer or React clock updates", t => {
  const clock = fakeClock(new Date(2026, 10, 30, 10).getTime());
  const samples = [];
  const stop = watchRoomDisplayClock({ running: false, automatic: false }, value => samples.push(value), clock.options);
  clock.advance(8 * hour);
  clock.visible(false); clock.visible(true);
  clock.win.dispatchEvent(new Event("focus"));
  assert.equal(clock.wakes(), 0);
  assert.equal(clock.queue.size, 0);
  assert.deepEqual(samples, []);
  t.diagnostic("Fixed scenery, no moving desks: 28,800 -> 0 wakes and clock-driven UI updates over eight hours");
  stop();
});

test("idle automatic scenery wakes only once a minute and notifies only for phase changes", t => {
  const start = new Date(2026, 10, 30, 4, 59, 59, 500).getTime();
  const clock = fakeClock(start);
  const phases = [];
  const stop = watchRoomDisplayClock({ running: false, automatic: true }, value => phases.push(resolveRoomScene("auto", new Date(value)).phase), clock.options);
  assert.deepEqual(phases, ["night"]);
  clock.advance(499);
  assert.deepEqual(phases, ["night"]);
  clock.advance(1);
  assert.deepEqual(phases, ["night", "dawn"]);
  clock.advance(3 * hour);
  assert.deepEqual(phases, ["night", "dawn", "day"]);
  clock.advance(9 * hour);
  assert.deepEqual(phases, ["night", "dawn", "day", "dusk"]);
  clock.advance(3 * hour);
  assert.deepEqual(phases, ["night", "dawn", "day", "dusk", "night"]);
  assert.equal(clock.wakes(), 901);
  t.diagnostic("15 hours spanning all four scene phases: 54,000 periodic render triggers -> four phase updates (plus initial sample)");
  stop();
  assert.equal(clock.queue.size, 0);
});

test("running desks keep second-level elapsed labels and duration ranking as the clock advances", () => {
  const start = new Date(2026, 10, 30, 10).getTime();
  const clock = fakeClock(start);
  const participants = [
    { id: "running", elapsedMs: 1000, startedAt: start },
    { id: "paused", elapsedMs: 2500, startedAt: null },
  ];
  const rows = [], orders = [];
  const stop = watchRoomDisplayClock({ running: true, automatic: false }, value => {
    rows.push(participants.map(p => participantDisplaySeconds(p, value)));
    orders.push(orderRoomParticipants(participants, "", "duration", value).map(p => p.id));
  }, clock.options);
  clock.advance(3 * sec);
  assert.deepEqual(rows, [[1,2],[2,2],[3,2],[4,2]]);
  assert.deepEqual(orders, [["paused","running"],["paused","running"],["running","paused"],["running","paused"]]);
  assert.equal(clock.wakes(), 3);
  stop();
  assert.equal(clock.queue.size, 0);
});

test("hidden and restored tabs catch up without scheduling or replaying missed ticks", () => {
  const start = new Date(2026, 10, 30, 16, 59, 50).getTime();
  const clock = fakeClock(start), samples = [];
  const stop = watchRoomDisplayClock({ running: true, automatic: true }, value => samples.push(value), clock.options);
  clock.advance(sec);
  clock.visible(false);
  clock.advance(5 * hour);
  assert.deepEqual(samples, [start, start + sec]);
  assert.equal(clock.wakes(), 1);
  assert.equal(clock.queue.size, 0);
  clock.win.dispatchEvent(new Event("focus"));
  assert.equal(samples.length, 2);
  clock.visible(true);
  assert.equal(samples.at(-1), start + sec + 5 * hour);
  assert.equal(resolveRoomScene("auto", new Date(samples.at(-1))).phase, "night");
  clock.advance(sec);
  assert.equal(samples.at(-1), start + 2 * sec + 5 * hour);
  stop(); stop();
  clock.win.dispatchEvent(new Event("pageshow"));
  clock.advance(hour);
  assert.equal(samples.length, 4);
  assert.equal(clock.queue.size, 0);
});

test("mode changes replace timers; automatic scenery resamples after device clock changes", () => {
  const start = new Date(2026, 10, 30, 7, 59, 30).getTime();
  const clock = fakeClock(start), phases = [];
  let stop = watchRoomDisplayClock({ running: true, automatic: true }, value => phases.push(resolveRoomScene("auto", new Date(value)).phase), clock.options);
  clock.advance(3 * sec);
  stop();
  stop = watchRoomDisplayClock({ running: false, automatic: true }, value => phases.push(resolveRoomScene("auto", new Date(value)).phase), clock.options);
  clock.jump(2 * hour);
  clock.win.dispatchEvent(new Event("pageshow"));
  assert.equal(phases.at(-1), "day");
  assert.equal(clock.queue.size, 1);
  stop();
  stop = watchRoomDisplayClock({ running: false, automatic: false }, () => assert.fail("Fixed scenery should not update"), clock.options);
  clock.advance(8 * hour);
  assert.equal(clock.queue.size, 0);
  stop();
});

test("prevent room clock callbacks from creating duplicate or post-disposal timers", async () => {
  const { watchRoomDisplayClock } = await import("../src/services/roomDisplayClock.js");
  const win=new EventTarget(),doc=new EventTarget(),queue=new Set();let id=0,samples=0,stop;doc.hidden=false;
  win.setTimeout=()=>{queue.add(++id);return id};win.clearTimeout=i=>queue.delete(i);
  stop=watchRoomDisplayClock({running:true,automatic:false},()=>{samples++;if(samples===1)win.dispatchEvent(new Event("focus"));else stop();},{win,doc,now:()=>1000});
  assert.equal(samples,1);assert.equal(queue.size,1);
  win.dispatchEvent(new Event("pageshow"));assert.equal(samples,2);assert.equal(queue.size,0);
});

test("start a hidden running room clock only when its page becomes visible", async () => {
  const clock=fakeClock(new Date(2026,11,17,10).getTime());clock.doc.hidden=true;let count=0;
  const stop=watchRoomDisplayClock({running:true,automatic:true},()=>count++,clock.options);
  assert.equal(count,0);assert.equal(clock.queue.size,0);
  clock.visible(true);assert.equal(count,1);assert.equal(clock.queue.size,1);stop();assert.equal(clock.queue.size,0);
});
