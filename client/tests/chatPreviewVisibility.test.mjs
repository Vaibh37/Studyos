import test from "node:test";
import assert from "node:assert/strict";
import { createChatPreviewVisibility } from "../src/services/chatPreviewVisibility.js";

function fixture() {
  const instances = [];
  class Observer {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.targets = new Set();
      this.disconnects = 0;
      instances.push(this);
    }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.disconnects++; this.targets.clear(); }
    emit(entries) { this.callback(entries.map(([target, isIntersecting]) => ({ target, isIntersecting }))); }
  }
  const target = root => ({ closest: selector => {
    assert.equal(selector, ".chats-message-viewport");
    return root;
  } });
  return { instances, target, observe: createChatPreviewVisibility(Observer) };
}

test("one observer per chat scrollport; distant cards never trigger signing", () => {
  const { instances, target, observe } = fixture();
  const root = {}, cards = Array.from({ length: 100 }, () => target(root));
  const activated = [];
  const cleanups = cards.map((card, index) => observe(card, () => activated.push(index)));
  assert.equal(instances.length, 1);
  const [observer] = instances;
  assert.strictEqual(observer.options.root, root);
  assert.equal(observer.options.rootMargin, "240px 0px");
  observer.emit(cards.map((card, index) => [card, index >= 96]));
  assert.deepEqual(activated, [96, 97, 98, 99]);
  assert.equal(observer.targets.size, 96);
  observer.emit([[cards[99], true], [cards[0], false]]);
  assert.deepEqual(activated, [96, 97, 98, 99], "A near card activates at most once");
  observer.emit([[cards[3], true]]);
  assert.deepEqual(activated, [96, 97, 98, 99, 3]);
  cleanups.forEach(cleanup => cleanup());
  assert.equal(observer.targets.size, 0);
  assert.equal(observer.disconnects, 1);
});

test("unmount or explicit activation removes the target before an old queued entry", () => {
  const { instances, target, observe } = fixture();
  const root = {}, a = target(root), b = target(root);
  let count = 0;
  const stopA = observe(a, () => count++);
  const stopB = observe(b, () => count++);
  stopA(); stopA();
  instances[0].emit([[a, true], [b, true]]);
  assert.equal(count, 1);
  assert.equal(instances[0].disconnects, 1);
  stopB();
  assert.equal(instances[0].disconnects, 1);
  const stopAgain = observe(a, () => count++);
  assert.equal(instances.length, 2);
  instances[0].emit([[a, true]]);
  assert.equal(count, 1);
  instances[1].emit([[a, true]]);
  assert.equal(count, 2);
  stopAgain();
});

test("distinct chat roots and the document viewport stay independent", () => {
  const { instances, target, observe } = fixture();
  const rootA = {}, rootB = {}, a = target(rootA), b = target(rootB), c = target(null), d = target(null);
  const active = [];
  const cleanups = [a, b, c, d].map((card, index) => observe(card, () => active.push(index)));
  assert.equal(instances.length, 3);
  assert.equal(instances[2].options.root, null);
  instances[1].emit([[b, true]]);
  assert.deepEqual(active, [1]);
  cleanups.forEach(stop => stop());
});

test("browsers without IntersectionObserver retain eager preview compatibility", () => {
  const observe = createChatPreviewVisibility(null);
  let active = 0;
  const stop = observe({}, () => active++);
  assert.equal(active, 1);
  stop();
});

test("stale preview cleanup cannot remove a replacement subscription", async () => {
  const { createChatPreviewVisibility } = await import("../src/services/chatPreviewVisibility.js");
  let emit, disconnected=0;
  class Observer {
    constructor(fn) { emit=fn; }
    observe() {}
    unobserve() {}
    disconnect() { disconnected++; }
  }
  const observe = createChatPreviewVisibility(Observer), target = { closest: () => null }, seen=[];
  const first=observe(target,()=>seen.push("old")); const second=observe(target,()=>seen.push("new"));
  first(); emit([{ target, isIntersecting:true }]); second();
  assert.deepEqual(seen, ["new"]);
  assert.equal(disconnected,1);
});

test("fall back immediately when a preview has no mounted target", async () => {
  const {observe,instances}=fixture();let calls=0;
  const clean=observe(null,()=>calls++);
  assert.equal(calls,1);assert.equal(instances.length,0);assert.doesNotThrow(clean);
});

test("release an activated preview even if its callback fails", async () => {
  const {observe,instances,target}=fixture(),card=target({});
  const dispose=observe(card,()=>{throw Error("preview failed")});
  assert.throws(()=>instances[0].emit([[card,true]]),/preview failed/);
  assert.equal(instances[0].targets.size,0);assert.equal(instances[0].disconnects,1);
  dispose();assert.equal(instances[0].disconnects,1);
});

test("recreate the observer after the final near-preview subscription releases", async () => {
  const {observe,instances,target}=fixture();const root={},one=target(root),two=target(root);let count=0;
  observe(one,()=>count++);instances[0].emit([[one,true]]);
  const release=observe(two,()=>count++);
  assert.equal(instances.length,2);instances[0].emit([[two,true]]);
  assert.equal(count,1);instances[1].emit([[two,true]]);assert.equal(count,2);release();
});
