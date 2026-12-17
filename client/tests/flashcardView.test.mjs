import test from "node:test";
import assert from "node:assert/strict";
import { DAY, MINUTE } from "../src/services/flashcardCore.mjs";
import { cardDisplayLabel, indexFlashcardSearch, searchFlashcards, nextCardDisplayChange, nextDeckDisplayChange, nextLibraryDue, watchFlashcardClock, watchLibraryDue } from "../src/services/flashcardView.js";

const card = (dueAt, stage = "learning") => ({ dueAt, stage });
const label = (c, now) => cardDisplayLabel(c, now);

test("row status uses the exact existing New, Due and rounded interval labels", () => {
  const now = 1_800_000_000_000;
  assert.equal(cardDisplayLabel(card(now + DAY, "new"), now), "New");
  assert.equal(cardDisplayLabel(card(now, "review"), now), "Due");
  assert.equal(cardDisplayLabel(card(now + 1), now), "In 1m");
  assert.equal(cardDisplayLabel(card(now + MINUTE + 1), now), "In 2m");
  assert.equal(cardDisplayLabel(card(now + DAY), now), "In 1d");
});

test("display wakeups occur at exact rounded minute/hour/day and due boundaries", () => {
  const now = 1_800_000_000_000;
  for (const remaining of [1, MINUTE, MINUTE + 1, 3 * MINUTE + 12, 60 * MINUTE - 1,
    60 * MINUTE, 60 * MINUTE + 1, 3 * 60 * MINUTE + 42, DAY - 1, DAY, DAY + 1, 4 * DAY + 17]) {
    const c = card(now + remaining);
    const next = nextCardDisplayChange(c, now);
    assert(next > now && next <= c.dueAt);
    assert.equal(label(c, next - 1), label(c, now));
    assert.notEqual(label(c, next), label(c, now));
  }
  assert.equal(nextCardDisplayChange(card(now, "review"), now), null);
  assert.equal(nextCardDisplayChange(card(now + DAY, "new"), now), null);
  assert.equal(nextDeckDisplayChange([card(now + 3 * MINUTE + 100), card(now + MINUTE + 50)], now), now + 50);
  assert.equal(nextDeckDisplayChange([card(now), card(0, "new")], now), null);
  assert.equal(nextLibraryDue([{ stats: { nextDue: 50 } }, { stats: { nextDue: null } }, { stats: { nextDue: 30 } }]), 30);
  assert.equal(nextLibraryDue([{ stats: { nextDue: null } }]), null);
});

function clock(start = 1000) {
  const win = new EventTarget(), doc = new EventTarget(), timers = new Map();
  let time = start, sequence = 0, wakes = 0;
  win.setTimeout = (callback, delay) => { timers.set(++sequence, { callback, at: time + delay }); return sequence; };
  win.clearTimeout = id => timers.delete(id);
  function advance(ms) {
    const end = time + ms;
    while (timers.size) {
      const next = [...timers].sort((a,b) => a[1].at - b[1].at)[0];
      if (next[1].at > end) break;
      timers.delete(next[0]); time = Math.max(time, next[1].at); wakes++; next[1].callback();
    }
    time = end;
  }
  return { win, doc, timers, advance, jump: ms => { time += ms; }, wakes: () => wakes, options: { win, doc, now: () => time } };
}

test("static deck/library schedules no idle wakeups and a long wait uses bounded checks", t => {
  const c = clock(), samples = [];
  const stop = watchFlashcardClock(() => null, time => samples.push(time), c.options);
  c.advance(12 * 60 * MINUTE);
  assert.equal(c.wakes(), 0);
  assert.equal(samples.length, 1);
  stop();
  const end = c.options.now() + 12 * 60 * MINUTE;
  const oldWakes = 12 * 60 * 60 / 15;
  watchFlashcardClock(time => time < end ? end : null, () => {}, c.options);
  c.advance(12 * 60 * MINUTE);
  assert.equal(c.wakes(), 144);
  assert.equal(c.timers.size, 0);
  t.diagnostic(`12-hour static clock: ${oldWakes} → 0 wakes; far-future due: ${oldWakes} → ${c.wakes()} wakes`);
});

test("resume catches up after suspended timers, handles clock rollback, and cleans up", () => {
  const c = clock(), seen = [];
  const cards = [card(71_000)];
  const stop = watchFlashcardClock(time => nextDeckDisplayChange(cards, time), time => seen.push(label(cards[0], time)), c.options);
  assert.deepEqual(seen, ["In 2m"]);
  c.advance(10_000);
  assert.deepEqual(seen, ["In 2m", "In 1m"]);
  c.jump(100_000);
  c.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(seen.at(-1), "Due");
  assert.equal(c.timers.size, 0);
  c.jump(-100_000);
  c.win.dispatchEvent(new Event("pageshow"));
  assert.equal(seen.at(-1), "In 1m");
  assert.equal(c.timers.size, 1);
  stop();
  c.advance(200_000);
  c.win.dispatchEvent(new Event("focus"));
  assert.equal(seen.at(-1), "In 1m");
  assert.equal(c.timers.size, 0);
});

test("library fires exactly at the next due deadline, without repeating on visibility events", () => {
  const c = clock(), target = 31_000;
  let refreshes = 0;
  const stop = watchLibraryDue(target, 0, () => { refreshes++; }, c.options);
  c.advance(29_999);
  assert.equal(refreshes, 0);
  c.advance(1);
  assert.equal(refreshes, 1);
  c.doc.dispatchEvent(new Event("visibilitychange"));
  c.advance(60_000);
  assert.equal(refreshes, 1);
  assert.equal(c.timers.size, 0);
  stop();
});

test("past-due summary retries are throttled after a previous automatic refresh", () => {
  const c = clock(40_000), times = [];
  const stop = watchLibraryDue(35_000, 39_000, time => times.push(time), c.options);
  assert.deepEqual(times, []);
  c.advance(13_999);
  assert.deepEqual(times, []);
  c.advance(1);
  assert.deepEqual(times, [54_000]);
  c.win.dispatchEvent(new Event("focus"));
  assert.deepEqual(times, [54_000]);
  stop();
});

test("indexed search preserves literal matching and card order without repeated field reads", t => {
  let reads = 0;
  const cards = Array.from({ length: 500 }, (_, id) => ({
    id, get front() { reads++; return "日本語 " + id; },
    get back() { reads++; return "Japanese " + id; },
    get reading() { reads++; return "にほんご"; },
    get example() { reads++; return "Example " + id; },
  }));
  const queries = ["", " japanese 1 ", "日本語", "にほんご", "x", "example 2", "[", "JAPANESE"];
  const oldSearch = search => cards.filter(c => [c.front, c.back, c.reading, c.example].some(v => v.toLowerCase().includes(search.toLowerCase().trim())));
  const baseline = queries.map(oldSearch);
  const oldReads = reads;
  reads = 0;
  const indexed = indexFlashcardSearch(cards);
  for (let i = 0; i < queries.length; i++) assert.deepEqual(searchFlashcards(indexed, queries[i]), baseline[i]);
  // get accessors are on the same objects (assert compares identical references).
  assert.equal(reads, 2000);
  t.diagnostic(`500 cards / 8 searches: ${oldReads} → ${reads} text field reads`);
});

test("prevent reentrant flashcard clock samples from scheduling duplicate timers", async () => {
  const { watchFlashcardClock } = await import("../src/services/flashcardView.js");
  const win=new EventTarget(),doc=new EventTarget(),queue=new Set();let id=0,samples=0;
  win.setTimeout=()=>{queue.add(++id);return id};win.clearTimeout=i=>queue.delete(i);
  const stop=watchFlashcardClock(()=>10000,()=>{samples++;if(samples===1)win.dispatchEvent(new Event("focus"));},{win,doc,now:()=>1000});
  assert.equal(samples,1);assert.equal(queue.size,1);stop();assert.equal(queue.size,0);
});

test("skip missing deck summary metadata when scheduling due refreshes", async () => {
  const { nextLibraryDue } = await import("../src/services/flashcardView.js");
  assert.equal(nextLibraryDue([null, {}, { stats: { nextDue: 3000 } }, { stats: { nextDue: 2000 } }]), 2000);
  assert.equal(nextLibraryDue([{}, { stats: {} }]), null);
});

test("tolerate missing optional text in legacy card search", async () => {
  const { indexFlashcardSearch, searchFlashcards } = await import("../src/services/flashcardView.js");
  const cards = [{ id: "a", front: "Physics", back: "Motion" }, { id: "b", front: "Math", back: "Numbers", example: null }];
  const index = indexFlashcardSearch(cards);
  assert.deepEqual(searchFlashcards(index, "motion"), [cards[0]]);
  assert.deepEqual(searchFlashcards(index, "absent"), []);
});

test("avoid automatic library reloads when no next due date exists", async () => {
  const { watchLibraryDue } = await import("../src/services/flashcardView.js");
  const win = new EventTarget(),doc = new EventTarget(); let scheduled=0, refreshed=0;
  win.setTimeout=()=>++scheduled; win.clearTimeout=()=>{};
  const stop = watchLibraryDue(null,0,()=>refreshed++,{win,doc,now:()=>100000});
  stop(); assert.equal(refreshed,0); assert.equal(scheduled,0);
});

test("select the earliest valid library due date without mutating input", async () => {
  const { nextLibraryDue }=await import("../src/services/flashcardView.js");
  const rows=Object.freeze([{stats:{nextDue:0}},{stats:{nextDue:Infinity}},{stats:{nextDue:2000}},{stats:{nextDue:null}}]);
  assert.equal(nextLibraryDue(rows),0);
});

test("ignore invalid card timestamps when choosing the next display update", async () => {
  const now=1000;
  assert.equal(nextDeckDisplayChange([card(NaN),card(Infinity),card(now-1),card(now+2500)],now),now+2500);
  assert.equal(nextDeckDisplayChange([card(NaN),card(0),card(Infinity)],now),null);
});

test("search card examples and readings literally without regex interpretation", async () => {
  const cards=[{front:"formula",back:"a",reading:"",example:"x+y?"},{front:"similar",back:"xy",reading:"かな",example:""}];
  const index=indexFlashcardSearch(cards);
  assert.deepEqual(searchFlashcards(index,"x+y?"),[cards[0]]);
  assert.deepEqual(searchFlashcards(index,"かな"),[cards[1]]);assert.deepEqual(searchFlashcards(index,"x.*"),[]);
});
