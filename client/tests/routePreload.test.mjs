import test from "node:test";
import assert from "node:assert/strict";
import { requestedWorkspacePage } from "../src/services/routePreload.js";

test("early preload recognizes only actual workspace routes", () => {
  assert.equal(requestedWorkspacePage("/app/dashboard"), "dashboard");
  assert.equal(requestedWorkspacePage("/app/notes/"), "notes");
  assert.equal(requestedWorkspacePage("/app/study-rooms"), "study-rooms");
  for (const path of ["/", "/get-started", "/app/security", "/app/unknown",
    "/app/notes/private", "/application", "/app/__proto__"]) {
    assert.equal(requestedWorkspacePage(path), null, path);
  }
});
