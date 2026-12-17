import test from "node:test";
import assert from "node:assert/strict";
import { getSelectPosition, reuseSelectPosition, watchSelectPosition } from "../src/services/studySelectPosition.js";

function fakeViewport() {
  const listeners = new Map(), frames = new Map();
  let id = 0;
  const win = {
    addEventListener(type, callback, capture = false) { listeners.set(type, { callback, capture }); },
    removeEventListener(type, callback, capture = false) {
      assert.deepEqual(listeners.get(type), { callback, capture });
      listeners.delete(type);
    },
    requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  return {
    win, listeners, frames,
    emit(type, target = win) { listeners.get(type)?.callback({ type, target }); },
    flush() {
      for (const [id, callback] of [...frames]) {
        frames.delete(id);
        callback();
      }
    },
  };
}

test("menu placement keeps the existing above/below, width and viewport constraints", () => {
  assert.deepEqual(getSelectPosition({ top: 50, bottom: 92, left: 20, width: 160 }, 800, 600, 10),
    { top: 99, left: 20, width: 190, maxHeight: 300 });
  assert.deepEqual(getSelectPosition({ top: 550, bottom: 592, left: 690, width: 220 }, 800, 600, 10),
    { top: 243, left: 570, width: 220, maxHeight: 300 });
  assert.deepEqual(getSelectPosition({ top: 40, bottom: 82, left: -5, width: 400 }, 320, 220, 1),
    { top: 89, left: 10, width: 300, maxHeight: 121 });
});

test("unchanged geometry reuses the previous state; any changed field is retained", () => {
  const old = { top: 99, left: 20, width: 190, maxHeight: 300 };
  assert.strictEqual(reuseSelectPosition(old, { ...old }), old);
  for (const key of Object.keys(old)) {
    const next = { ...old, [key]: old[key] + 1 };
    assert.strictEqual(reuseSelectPosition(old, next), next);
  }
});

test("menu and descendant scrolling never schedules a trigger measurement", () => {
  const viewport = fakeViewport();
  const child = { nodeType: 1 }, menu = { nodeType: 1, contains: node => node === menu || node === child };
  let measures = 0;
  const stop = watchSelectPosition(viewport.win, () => menu, () => measures++);
  for (let i = 0; i < 200; i++) viewport.emit("scroll", i % 2 === 0 ? menu : child);
  viewport.flush();
  assert.equal(measures, 0);
  assert.equal(viewport.frames.size, 0);
  stop();
  assert.equal(viewport.listeners.size, 0);
});

test("external scroll and resize share one measurement per frame, including window scroll", () => {
  const viewport = fakeViewport();
  const other = { nodeType: 1 };
  const menu = { contains: () => false };
  let measures = 0;
  const stop = watchSelectPosition(viewport.win, () => menu, () => measures++);
  assert.equal(viewport.listeners.get("scroll").capture, true);
  for (let i = 0; i < 100; i++) {
    viewport.emit("scroll", other);
    viewport.emit("scroll");
    viewport.emit("resize");
  }
  assert.equal(viewport.frames.size, 1);
  assert.equal(measures, 0);
  viewport.flush();
  assert.equal(measures, 1);
  viewport.emit("scroll", other);
  viewport.flush();
  assert.equal(measures, 2);
  stop();
});

test("closing, unmounting or changing the option count cancels the pending measurement", () => {
  const viewport = fakeViewport();
  let measures = 0;
  const stop = watchSelectPosition(viewport.win, () => null, () => measures++);
  viewport.emit("scroll");
  stop();
  viewport.flush();
  assert.equal(measures, 0);
  assert.equal(viewport.frames.size, 0);
  assert.equal(viewport.listeners.size, 0);
  const reopen = watchSelectPosition(viewport.win, () => null, () => measures++);
  viewport.emit("resize");
  viewport.flush();
  assert.equal(measures, 1);
  reopen();
});

test("date and time portals reuse unchanged three-field positions without a max height", () => {
  const previous = { top: 120, left: 12, width: 286 };
  assert.strictEqual(reuseSelectPosition(previous, { ...previous }), previous);
  const changed = { ...previous, top: 90 };
  assert.strictEqual(reuseSelectPosition(previous, changed), changed);
});

test("dropdown minimum width and horizontal clipping respect narrow viewports", async () => {
  const { getSelectPosition } = await import("../src/services/studySelectPosition.js");
  const left=getSelectPosition({width:30,left:-10,top:200,bottom:230},170,600,1);
  assert.equal(left.left,10);assert.equal(left.width,150);
  const right=getSelectPosition({width:220,left:290,top:200,bottom:230},320,600,2);
  assert.equal(right.left+right.width,310);
});

test("position a large dropdown above a near-bottom trigger", async () => {
  const { getSelectPosition } = await import("../src/services/studySelectPosition.js");
  const result = getSelectPosition({ top: 500, bottom: 540, left: 40, width: 200 }, 400, 560, 100);
  assert.equal(result.maxHeight, 300);
  assert.ok(result.top + result.maxHeight < 500);
  assert.equal(result.width, 200); assert.equal(result.left, 40);
});
