import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const key = Symbol.for("studyos-guest-count-fixture");
const fixture = { reads: [], tasks: [], counts: {} };
globalThis[key] = fixture;
const storage = "data:text/javascript," + encodeURIComponent(`
  const fixture = globalThis[Symbol.for("studyos-guest-count-fixture")];
  export const localDb = {
    async getAll(store) { fixture.reads.push(["getAll", store]); assertTaskStore(store); return fixture.tasks; },
    async getCounts(stores) { fixture.reads.push(["count", stores]); return fixture.counts; },
  };
  function assertTaskStore(store) { if (store !== "tasks") throw new Error("Unexpected full record read"); }
`);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./localDb" && context.parentURL?.endsWith("/guestStudyCounts.js")) {
      return { url: storage, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let readGuestStudyCounts;
try { ({ readGuestStudyCounts } = await import("../src/services/guestStudyCounts.js")); }
finally { hooks.deregister(); }

test("guest Settings counts avoid reading note bodies and histories and count tasks only once", async () => {
  fixture.reads = [];
  fixture.tasks = [
    { dueDate: "2026-12-01" }, { dueDate: "2026-12-01", completed: true },
    { dueDate: "", completed: false }, { dueDate: "2026-12-03", completed: false },
    { dueDate: null }, { dueDate: "legacy", completed: 0 },
  ];
  fixture.counts = { subjects: 2, notes: 1000, events: 7, studySessions: 20_000 };
  assert.deepEqual(await readGuestStudyCounts(), { tasks: 6, subjects: 2, notes: 1000, events: 10, sessions: 20_000 });
  assert.deepEqual(fixture.reads, [["getAll", "tasks"], ["count", ["subjects", "notes", "events", "studySessions"]]]);
});

test("exclude completed guest deadlines from calendar totals", async () => {
  fixture.reads.length = 0;
  fixture.tasks = [{ dueDate: "2026-12-17", completed: true }, { completed: false }];
  fixture.counts = { subjects: 0, notes: 0, events: 2, studySessions: 0 };
  assert.deepEqual(await readGuestStudyCounts(), { tasks: 2, subjects: 0, notes: 0, events: 2, sessions: 0 });
  assert.equal(fixture.reads.length, 2);
});
