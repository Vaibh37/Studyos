import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Substitute only Vite's compile-time site key; execute the real module with
// a synthetic DOM and provider. No Cloudflare requests or real tokens.
const source = await readFile(new URL("../src/services/turnstile.js", import.meta.url), "utf8");
const moduleUrl = "data:text/javascript;base64," + Buffer.from(source.replace(
  "import.meta.env.VITE_TURNSTILE_SITE_KEY", JSON.stringify("test-site-key")
)).toString("base64");

function fixture(t) {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const scripts = [], timers = new Map();
  let id = 0;
  t.mock.method(globalThis, "setTimeout", (fn, ms) => {
    const key = ++id;
    timers.set(key, { fn, ms });
    return key;
  });
  t.mock.method(globalThis, "clearTimeout", key => timers.delete(key));
  globalThis.window = {};
  globalThis.document = {
    createElement: tag => ({ tag, style: {}, removed: false, remove() { this.removed = true; } }),
    head: { appendChild: script => scripts.push(script) },
    body: { appendChild() {} },
  };
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  return { scripts, timers, fireTimer() {
    const [key, timer] = timers.entries().next().value;
    timers.delete(key);
    timer.fn();
  } };
}

test("a stalled script rejects all callers, then a fresh attempt can succeed", async t => {
  const { scripts, timers, fireTimer } = fixture(t);
  const { getTurnstileToken } = await import(moduleUrl + "#stall");
  const first = getTurnstileToken("join");
  const second = getTurnstileToken("create");
  const rejected = Promise.allSettled([first, second]);
  assert.equal(scripts.length, 1);
  assert.equal(timers.size, 1, "script loading must have a deadline before rendering");
  fireTimer();
  for (const result of await rejected) {
    assert.equal(result.status, "rejected");
    assert.match(result.reason.message, /timed out/i);
  }
  assert.equal(scripts[0].removed, true);
  assert.equal(scripts[0].onload, null);
  assert.equal(timers.size, 0);

  const retry = getTurnstileToken("join");
  assert.equal(scripts.length, 2);
  let options;
  window.turnstile = {
    render(_container, config) { options = config; return "widget"; },
    execute() { options.callback("synthetic-token"); },
    remove() {},
  };
  scripts[1].onload();
  assert.equal(await retry, "synthetic-token");
  assert.equal(scripts[1].removed, false);
  assert.equal(timers.size, 0);
});

test("failed script attempts release handlers and deadlines and allow retry", async t => {
  const { scripts, timers } = fixture(t);
  const { getTurnstileToken } = await import(moduleUrl + "#error");
  const first = getTurnstileToken("join");
  scripts[0].onerror();
  await assert.rejects(first, /unavailable/i);
  assert.equal(scripts[0].removed, true);
  assert.equal(scripts[0].onerror, null);
  assert.equal(timers.size, 0);
  const second = getTurnstileToken("join");
  scripts[1].onload(); // load event without the provider global
  await assert.rejects(second, /unavailable/i);
  assert.equal(scripts[1].removed, true);
  assert.equal(timers.size, 0);
});

test("clean up a widget that settles during render", async (t) => {
  const { timers } = fixture(t);
  const { getTurnstileToken } = await import(moduleUrl + "#synchronous-render");
  const removed = []; let executed = 0;
  window.turnstile = {
    render(_container, options) { options.callback("synthetic"); return "widget"; },
    execute() { executed++; },
    remove(id) { removed.push(id); }
  };
  assert.equal(await getTurnstileToken("join"), "synthetic");
  assert.deepEqual(removed, ["widget"]);
  assert.equal(executed, 0);
  assert.equal(timers.size, 0);
});
