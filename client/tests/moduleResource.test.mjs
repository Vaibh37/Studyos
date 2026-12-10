import test from "node:test";
import assert from "node:assert/strict";
import { createModuleResource } from "../src/services/moduleResource.js";
import { loadModuleWithDeadline } from "../src/services/deadline.js";
import { requestedWorkspacePage, getLoadedWorkspacePage, loadWorkspacePage } from "../src/services/routePreload.js";

test("preload and lazy consumer share one flight and can read its fulfilled module", async () => {
  const module = { default: () => null };
  let finish, loads = 0;
  const resource = createModuleResource(() => {
    loads++;
    return new Promise(resolve => { finish = resolve; });
  });
  assert.equal(resource.started(), false);
  assert.equal(resource.peek(), undefined);
  const preload = resource.load();
  const consumer = resource.load();
  assert.equal(preload, consumer);
  assert.equal(resource.started(), true);
  assert.equal(resource.peek(), undefined);
  await Promise.resolve();
  assert.equal(loads, 1);
  finish(module);
  assert.equal(await consumer, module);
  assert.equal(resource.peek(), module);
  assert.equal(resource.load(), preload);
  assert.equal(loads, 1);
});

test("failed or timed-out asset loads never become synchronously renderable", async () => {
  const module = { default: () => null };
  let attempts = 0, finishOld;
  const resource = createModuleResource(() => {
    attempts++;
    return attempts === 1 ? new Promise(resolve => { finishOld = resolve; }) : Promise.resolve(module);
  }, loader => loadModuleWithDeadline(loader, 10));
  await assert.rejects(resource.load(), error => error.code === "MODULE_LOAD_TIMEOUT");
  assert.equal(resource.started(), false);
  assert.equal(resource.peek(), undefined);
  finishOld({ default: () => "obsolete" });
  await Promise.resolve();
  assert.equal(resource.peek(), undefined);
  assert.equal(await resource.load(), module);
  assert.equal(resource.peek(), module);
  assert.equal(attempts, 2);
});

test("explicit destination selection never resolves public, unknown or admin routes", async () => {
  for (const page of ["dashboard", "notes", "study-rooms", "subjects", "progress"]) {
    assert.equal(requestedWorkspacePage("/app/" + page), page);
    assert.equal(requestedWorkspacePage("/app/" + page + "/"), page);
  }
  assert.equal(requestedWorkspacePage("/app"), "dashboard");
  for (const path of ["/", "/get-started", "/app/security", "/app/unknown",
    "/app/notes/private", "/application", "/app/__proto__"]) {
    assert.equal(requestedWorkspacePage(path), null, path);
  }
  assert.equal(getLoadedWorkspacePage("unknown"), undefined);
  await assert.rejects(loadWorkspacePage("unknown"), /Unknown workspace route/);
});
