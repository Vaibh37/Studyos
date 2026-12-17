import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  ANALYTICS_PREFERENCE_KEY,
  analyticsAllowed,
  filterAnalyticsEvent,
} from "../src/services/analyticsPrivacy.js";

const storage = value => ({ getItem: key => key === ANALYTICS_PREFERENCE_KEY ? value : null });
const page = url => ({ type: "pageview", url });
const origin = "https://studyos37.space";
const filter = (url, allowed = true, currentURL = origin + "/") =>
  filterAnalyticsEvent(page(url), { allowed, currentURL });

test("optional analytics require an explicit browser preference and fail closed", () => {
  assert.equal(analyticsAllowed(storage(null)), false);
  assert.equal(analyticsAllowed(storage("deny")), false);
  assert.equal(analyticsAllowed(storage("unexpected")), false);
  assert.equal(analyticsAllowed(storage("allow")), true);
  assert.equal(analyticsAllowed(storage("allow"), true), false);
  assert.equal(analyticsAllowed({ getItem() { throw Error("blocked"); } }), false);
  assert.equal(analyticsAllowed(undefined), false);
});

test("only public pageviews are allowed; sensitive URL components are removed", () => {
  assert.deepEqual(filter(origin + "/privacy?invite=secret#sensitive"), page(origin + "/privacy"));
  for (const path of ["/app", "/app/notes", "/app/groups", "/get-started", "/not-found"]) {
    assert.equal(filter(origin + path), null);
    assert.equal(filter(origin + "/", true, origin + path), null);
  }
  assert.equal(filter("https://other.example/"), null);
  assert.equal(filter("invalid://path"), null);
  assert.equal(filter(origin + "/", false), null);
  assert.equal(filterAnalyticsEvent({ type: "event", url: origin }, { allowed: true, currentURL: origin }), null);
});

test("initial HTML no longer loads Google Analytics", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /googletagmanager|gtag\(|google-analytics/i);
});

test("relative public URLs are sanitized and normalized private or lookalike origins are denied", () => {
  assert.deepEqual(filter("/privacy?token=secret#private"), page(origin + "/privacy"));
  assert.deepEqual(filter("../terms", true, origin + "/privacy"), page(origin + "/terms"));
  for (const url of ["/privacy/../app", "/%2e%2e/app", "//other.example/privacy", "https://studyos37.space.other.example/privacy"]) {
    assert.equal(filter(url), null);
  }
});

test("retain analytics opt-out even if preference storage is blocked", async () => {
  const { browserAnalyticsAllowed, setBrowserAnalyticsAllowed } = await import("../src/services/analyticsPrivacy.js");
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  let blocked = true, preference = "allow";
  const win = Object.assign(new EventTarget(), { localStorage: {
    getItem: () => preference,
    setItem(_key, value) { if (blocked) throw Error("blocked"); preference = value; }
  } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: win });
  try {
    assert.equal(setBrowserAnalyticsAllowed(false), false);
    assert.equal(preference, "allow");
    assert.equal(browserAnalyticsAllowed(), false);
    blocked = false;
    assert.equal(setBrowserAnalyticsAllowed(false), true);
    assert.equal(preference, "deny");
    assert.equal(browserAnalyticsAllowed(), false);
  } finally {
    blocked = false; setBrowserAnalyticsAllowed(true);
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor); else delete globalThis.window;
  }
});
