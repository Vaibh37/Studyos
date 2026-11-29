import test from "node:test";
import assert from "node:assert/strict";
import { recordNativeRoute, nativeBackTarget } from "../src/services/nativeBackHistory.js";

const loc = (pathname, key, search = "") => ({ pathname, key, search });
const add = (stack, path, key, action = "PUSH", session = "guest", search = "") =>
  recordNativeRoute(stack, loc(path, key, search), action, session);

test("Android back follows workspace history and stops at the dashboard", () => {
  let stack = add([], "/app/dashboard", "a");
  stack = add(stack, "/app/tasks", "b");
  stack = add(stack, "/app/notes", "c");
  assert.deepEqual(nativeBackTarget(stack, loc("/app/notes", "c"), true), { delta: -1 });
  stack = add(stack, "/app/tasks", "b", "POP");
  assert.deepEqual(nativeBackTarget(stack, loc("/app/tasks", "b"), true), { delta: -1 });
  stack = add(stack, "/app/dashboard", "a", "POP");
  assert.equal(nativeBackTarget(stack, loc("/app/dashboard", "a"), true), null);
});

test("authentication boundaries prevent returning to sign-in or another account", () => {
  let stack = add([], "/get-started", "a", "PUSH", "signed-out");
  stack = add(stack, "/app/dashboard", "b", "REPLACE", "User-1");
  assert.equal(stack.length, 1);
  assert.equal(nativeBackTarget(stack, loc("/app/dashboard", "b"), true), null);
  stack = add(stack, "/app/notes", "c", "PUSH", "User-1");
  stack = add(stack, "/get-started", "d", "REPLACE", "signed-out");
  assert.equal(stack.length, 1);
  assert.equal(nativeBackTarget(stack, loc("/get-started", "d"), false), null);
});

test("fresh deep links return to a safe root without leaving StudyOS", () => {
  assert.deepEqual(nativeBackTarget(add([], "/app/notes", "a"), loc("/app/notes", "a"), true), { to: "/app/dashboard" });
  assert.deepEqual(nativeBackTarget(add([], "/privacy", "a", "PUSH", "signed-out"), loc("/privacy", "a"), false), { to: "/get-started" });
});

test("replace, query parameters, and duplicate taps retain safe history", () => {
  let stack = add([], "/app", "a");
  stack = add(stack, "/app/dashboard", "b", "REPLACE");
  stack = add(stack, "/app/settings", "c");
  stack = add(stack, "/app/settings", "d", "PUSH", "guest", "?section=profile");
  assert.deepEqual(nativeBackTarget(stack, loc("/app/settings", "d", "?section=profile"), true), { delta: -1 });
  stack = add(stack, "/app/settings", "e", "PUSH", "guest", "?section=profile");
  assert.deepEqual(nativeBackTarget(stack, loc("/app/settings", "e", "?section=profile"), true), { delta: -2 });
  stack = add(stack, "/app/tasks", "unknown", "POP");
  assert.deepEqual(nativeBackTarget(stack, loc("/app/tasks", "unknown"), true), { to: "/app/dashboard" });
});

test("public legal pages can return to sign-in", () => {
  let stack = add([], "/get-started", "a", "PUSH", "signed-out");
  stack = add(stack, "/terms", "b", "PUSH", "signed-out");
  assert.deepEqual(nativeBackTarget(stack, loc("/terms", "b"), false), { delta: -1 });
});
