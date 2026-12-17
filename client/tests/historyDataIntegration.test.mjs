import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

// Exercise the real data services without Firebase or IndexedDB. Resolve only
// their I/O dependencies and extensionless Vite imports in this test worker.
const fixtureKey = Symbol.for("studyos-test-history-data");
const fixture = { reads: [], stores: {}, responses: {} };
globalThis[fixtureKey] = fixture;
const moduleText = source => "data:text/javascript," + encodeURIComponent(source);
const storage = moduleText(`
  const fixture = globalThis[Symbol.for("studyos-test-history-data")];
  export const createLocalId = () => "unused";
  export const localDb = {
    async getAll(store) { fixture.reads.push(["guest", store]); return fixture.stores[store]; },
    async updateCalendarEventIfUnchanged(original, changes) {
      fixture.reads.push(["guest-update", original, changes]);
      return fixture.responses.updated;
    }
  };
`);
const api = moduleText(`
  const fixture = globalThis[Symbol.for("studyos-test-history-data")];
  export default async function apiRequest(path, options) {
    if (options) fixture.reads.push(["api-write", path, options.method, JSON.parse(options.body)]);
    else fixture.reads.push(["api", path]);
    return fixture.responses[path];
  }
  export async function readStudyData(path, options) {
    fixture.reads.push(["cache", path, options]); return fixture.responses[path];
  }
`);
const services = /\/src\/services\/(calendarData|studySessionData)\.js$/;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (services.test(context.parentURL || "")) {
      if (specifier === "./localDb") return { url: storage, shortCircuit: true };
      if (specifier === "./api") return { url: api, shortCircuit: true };
      if (specifier === "./historyOrder") return nextResolve("./historyOrder.js", context);
    }
    return nextResolve(specifier, context);
  },
});
let getCalendarEvents, getCalendarStudySessions, getStudySessions, updateCalendarEvent;
try {
  ({ getCalendarEvents, getCalendarStudySessions, updateCalendarEvent } = await import("../src/services/calendarData.js"));
  ({ getStudySessions } = await import("../src/services/studySessionData.js"));
} finally {
  hooks.deregister();
}

test("Calendar/Dashboard service keeps pending deadlines, stable ties and shared read inputs", async () => {
  const events = [
    { _id: "late", title: "Late", date: "2026-12-02" },
    { _id: "first", title: "First", date: "2026-11-30" },
  ];
  const tasks = [
    { _id: "one", title: "One", dueDate: "2026-11-30", completed: false, priority: "high" },
    { _id: "done", dueDate: "2026-11-29", completed: true },
    { _id: "undated", completed: false },
  ];
  fixture.stores = { events, tasks };
  fixture.reads = [];
  const guest = await getCalendarEvents(true);
  assert.deepEqual(guest.map(row => row._id), ["first", "task:one", "late"]);
  assert.equal(guest[0], events[1]);
  assert.equal(guest[1].priority, "high");
  assert.equal(guest[1].taskId, tasks[0]._id);
  assert.equal(guest[1].source, "task");
  assert.deepEqual(fixture.reads, [["guest", "events"], ["guest", "tasks"]]);

  fixture.reads = [];
  assert.deepEqual(await getCalendarEvents(false, {
    tasksPromise: Promise.resolve(tasks), eventsPromise: Promise.resolve(events),
  }), guest);
  assert.deepEqual(fixture.reads, [], "Dashboard's bundle must not trigger redundant reads");

  fixture.responses = { "/api/events": events, "/api/tasks": tasks };
  assert.deepEqual(await getCalendarEvents(false, { cache: true, fresh: true }), guest);
  assert.deepEqual(fixture.reads, [
    ["cache", "/api/events", { fresh: true }], ["cache", "/api/tasks", { fresh: true }],
  ]);
  fixture.reads = [];
  assert.deepEqual(await getCalendarEvents(false, { cache: true, view: "calendar" }), guest);
  assert.deepEqual(fixture.reads, [
    ["cache", "/api/events", { fresh: false, view: "calendar" }],
    ["cache", "/api/tasks", { fresh: false, view: "calendar" }],
  ]);
});

test("session service applies only its guest ordering while preserving authenticated response order", async () => {
  const sessions = [
    { _id: "old", startedAt: "2026-11-29" },
    { _id: "recent", startedAt: "2026-11-30" },
    { _id: "legacy", endedAt: "2026-12-01" },
  ];
  fixture.stores = { studySessions: sessions };
  fixture.responses = { "/api/study-sessions": sessions };
  fixture.reads = [];
  assert.deepEqual((await getStudySessions(true)).map(row => row._id), ["legacy", "recent", "old"]);
  assert.deepEqual(await getCalendarStudySessions(true), [...sessions].sort((a, b) =>
    new Date(b.startedAt) - new Date(a.startedAt)));
  assert.equal(await getStudySessions(false, { cache: true, fresh: true }), sessions);
  assert.equal(await getCalendarStudySessions(false), sessions);
  assert.equal(await getCalendarStudySessions(false, { cache: true, fresh: true }), sessions);
  assert.deepEqual(fixture.reads, [
    ["guest", "studySessions"], ["guest", "studySessions"],
    ["cache", "/api/study-sessions", { fresh: true }], ["api", "/api/study-sessions"],
    ["cache", "/api/study-sessions", { fresh: true, view: "calendar" }],
  ]);
});

test("calendar edits use the original form baseline for both local and account writes", async () => {
  const original = { _id: "e", title: "Original", date: "2026-12-02", type: "exam", __v: 3 };
  const changes = { title: "Edited", date: "2026-12-03", type: "study" };
  const saved = { ...original, ...changes, __v: 4 };
  fixture.responses = { updated: saved, "/api/events/e": saved };
  fixture.reads = [];
  assert.equal(await updateCalendarEvent(true, "e", changes, original), saved);
  assert.equal(await updateCalendarEvent(false, "e", changes, original), saved);
  const { __v, ...legacy } = original;
  assert.equal(await updateCalendarEvent(false, "e", changes, legacy), saved);
  assert.deepEqual(fixture.reads, [
    ["guest-update", original, changes],
    ["api-write", "/api/events/e", "PUT", { ...changes, expectedRevision: 3 }],
    ["api-write", "/api/events/e", "PUT", { ...changes, expectedRevision: 0 }],
  ]);
  fixture.reads = [];
  for (const guest of [true, false]) {
    await assert.rejects(updateCalendarEvent(guest, "e", changes), /Reopen the event/);
    await assert.rejects(updateCalendarEvent(guest, "other", changes, original), /Reopen the event/);
    await assert.rejects(updateCalendarEvent(guest, "task:e", changes, original), /Task deadlines/);
  }
  assert.deepEqual(fixture.reads, [], "Unapproved event updates cannot reach storage or the API");
});

test("reject attempts to update task-backed calendar deadlines before I/O", async () => {
  fixture.reads = [];
  for (const guest of [true, false]) {
    await assert.rejects(updateCalendarEvent(guest, "task:one", { title: "wrong" }, { _id: "task:one" }), /edited from Tasks/);
  }
  assert.deepEqual(fixture.reads, []);
});

test("handle malformed authenticated session list responses consistently", async () => {
  fixture.responses = { "/api/study-sessions": { invalid: true } };
  fixture.reads = [];
  assert.deepEqual(await getStudySessions(false), []);
  assert.deepEqual(fixture.reads, [["api", "/api/study-sessions"]]);
});
