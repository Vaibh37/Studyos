import test from "node:test";
import assert from "node:assert/strict";
import { createModuleResource } from "../src/services/moduleResource.js";
import { loadModuleWithDeadline } from "../src/services/deadline.js";
import { getMobileStartupDestination, getLoadedWorkspacePage, loadWorkspacePage } from "../src/services/routePreload.js";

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

test("only measured direct-entry touch routes on eligible connections use the startup resource", async () => {
  const mobile = { coarsePointer: true, allowPreload: true };
  for (const page of ["dashboard", "subjects", "progress"]) {
    assert.equal(getMobileStartupDestination("/app/" + page, mobile), page);
    assert.equal(getMobileStartupDestination("/app/" + page + "/", mobile), page);
    assert.equal(getMobileStartupDestination("/app/" + page, { ...mobile, coarsePointer: false }), null);
    assert.equal(getMobileStartupDestination("/app/" + page, { ...mobile, allowPreload: false }), null);
    assert.equal(getMobileStartupDestination("/app/" + page), null);
  }
  for (const path of ["/", "/app", "/get-started", "/app/security", "/app/unknown",
    "/app/notes", "/app/tasks", "/app/focus", "/app/study-rooms", "/app/settings",
    "/app/dashboard/private", "/application", "/app/__proto__"]) {
    assert.equal(getMobileStartupDestination(path, mobile), null, path);
  }
  assert.equal(getLoadedWorkspacePage("unknown"), undefined);
  await assert.rejects(loadWorkspacePage("unknown"), /Unknown workspace route/);
});

test("retry lazy module after synchronous loader exception", async () => {
  const { createModuleResource } = await import("../src/services/moduleResource.js");
  let attempts = 0; const module = { default: "ready" };
  const resource = createModuleResource(() => { if (++attempts === 1) throw Error("broken"); return Promise.resolve(module); });
  await assert.rejects(resource.load(), /broken/);
  assert.equal(resource.started(), false); assert.equal(resource.peek(), undefined);
  assert.equal(await resource.load(), module); assert.equal(attempts, 2);
});
