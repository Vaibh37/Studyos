import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const stores = ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks"];
const fixture = { counts: {}, records: {}, calls: [], error: null };
const key = Symbol.for("studyos-test-guest-migration-counts");
globalThis[key] = fixture;
const moduleText = source => "data:text/javascript," + encodeURIComponent(source);
const storage = moduleText(`
  const fixture = globalThis[Symbol.for("studyos-test-guest-migration-counts")];
  export const localDb = {
    async clearStudyData() {
      fixture.calls.push(["clearStudyData"]);
      if (fixture.error) throw fixture.error;
      return true;
    },
    async getCounts(stores) {
      fixture.calls.push(["count", stores]);
      if (fixture.error) throw fixture.error;
      return fixture.counts;
    },
    async getAll(store) {
      fixture.calls.push(["getAll", store]);
      return fixture.records[store];
    },
  };
`);
const dependencies = {
  "./localDb": storage,
  "./flashcards": moduleText("export function restoreDecks() {}"),
  "./api": moduleText("export default function apiRequest() {}"),
  "./calendarData": moduleText("export function createCalendarEvent() {}"),
  "./studySessionData": moduleText("export function createStudySession() {}"),
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith("/guestMigration.js") && dependencies[specifier]) {
      return { url: dependencies[specifier], shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let getGuestDataCount, hasGuestData, getGuestDataSnapshot, clearGuestData;
try {
  ({ getGuestDataCount, hasGuestData, getGuestDataSnapshot, clearGuestData } =
    await import("../src/services/guestMigration.js"));
} finally { hooks.deregister(); }

test("guest eligibility counts each source store once with no record reads", async () => {
  fixture.counts = Object.fromEntries(stores.map((store, index) => [store, (index + 1) * 1000]));
  fixture.calls = [];
  assert.equal(await getGuestDataCount(), 21000);
  assert.equal(await hasGuestData(), true);
  assert.deepEqual(fixture.calls, [["count", stores], ["count", stores]]);
  for (const store of stores) {
    fixture.counts = Object.fromEntries(stores.map(name => [name, Number(name === store)]));
    fixture.calls = [];
    assert.equal(await hasGuestData(), true, `An existing ${store} record must suppress the tour`);
    assert.deepEqual(fixture.calls, [["count", stores]]);
  }
});

test("an empty guest workspace is eligible; storage failures propagate rather than assuming empty", async () => {
  fixture.counts = Object.fromEntries(stores.map(name => [name, 0]));
  fixture.calls = [];
  assert.equal(await hasGuestData(), false);
  assert.deepEqual(fixture.calls, [["count", stores]]);
  fixture.error = new Error("Storage unavailable");
  try {
    await assert.rejects(hasGuestData(), /Storage unavailable/);
    assert.deepEqual(fixture.calls, [["count", stores], ["count", stores]]);
  } finally { fixture.error = null; }
});

test("actual migration still reads every complete record including note and card contents", async () => {
  fixture.records = Object.fromEntries(stores.map(name => [name, [{ _id: name }]]));
  fixture.records.notes[0].content = "# Rich note\nDetails to migrate";
  fixture.records.flashcardDecks[0].cards = [{ front: "Question", back: "Answer" }];
  fixture.calls = [];
  assert.deepEqual(await getGuestDataSnapshot(), fixture.records);
  assert.deepEqual(fixture.calls, stores.map(name => ["getAll", name]));
});

test("migration cleanup delegates to one atomic guest storage clear and propagates failures", async () => {
  fixture.calls = [];
  await clearGuestData();
  assert.deepEqual(fixture.calls, [["clearStudyData"]]);
  fixture.error = new Error("Storage clear failed");
  try {
    await assert.rejects(clearGuestData(), /Storage clear failed/);
    assert.deepEqual(fixture.calls, [["clearStudyData"], ["clearStudyData"]]);
  } finally { fixture.error = null; }
});
