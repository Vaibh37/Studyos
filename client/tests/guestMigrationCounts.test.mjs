import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const stores = ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks"];
const fixture = { counts: {}, records: {}, calls: [], error: null, auth: { currentUser: null } };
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
    async getStudyDataSnapshot() {
      fixture.calls.push(["snapshot"]);
      const snapshot = structuredClone(fixture.records);
      fixture.afterRead?.();
      return snapshot;
    },
    async clearStudyDataIfUnchanged(snapshot, checkAccount) {
      fixture.calls.push(["conditionalClear", snapshot]);
      fixture.beforeCleanup?.();
      checkAccount();
      if (JSON.stringify(snapshot) !== JSON.stringify(fixture.records)) return false;
      fixture.records = Object.fromEntries(Object.keys(fixture.records).map(store => [store, []]));
      return true;
    },
  };
`);
const network = moduleText(`
  const fixture = globalThis[Symbol.for("studyos-test-guest-migration-counts")];
  async function upload(path, payload) {
    fixture.calls.push(["upload", path, fixture.auth.currentUser, payload]);
    fixture.afterUpload?.(path);
    return { _id: "cloud-" + path.split("/").at(-1) };
  }
  export default function apiRequest(path, options) { return upload(path, JSON.parse(options.body)); }
  export function createCalendarEvent(guest, payload) { return upload("/api/events", payload); }
  export function createStudySession(guest, payload) { return upload("/api/study-sessions", payload); }
  export function restoreDecks(guest, decks) { return upload("/api/flashcards", decks); }
`);
const dependencies = {
  "../firebase": moduleText('export const auth = globalThis[Symbol.for("studyos-test-guest-migration-counts")].auth;'),
  "./localDb": storage,
  "./flashcards": network,
  "./api": network,
  "./calendarData": network,
  "./studySessionData": network,
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((context.parentURL?.endsWith("/guestMigration.js") || context.parentURL?.endsWith("/guestMigrationData.js")) && dependencies[specifier]) {
      return { url: dependencies[specifier], shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
let getGuestDataCount, hasGuestData, getGuestDataSnapshot, clearGuestData, migrateGuestDataToAccount;
try {
  ({ getGuestDataCount, hasGuestData, getGuestDataSnapshot, clearGuestData, migrateGuestDataToAccount } =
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
  assert.deepEqual(fixture.calls, [["snapshot"]]);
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


const alice = { uid: "alice" };
const bob = { uid: "bob" };
const originalWindow = globalThis.window;
test.after(() => {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
});
const uploadPaths = ["/api/subjects", "/api/notes", "/api/events", "/api/tasks",
  "/api/tasks/cloud-tasks", "/api/study-sessions", "/api/flashcards"];

function migrationFixture() {
  globalThis.window = { dispatchEvent() {} };
  fixture.auth.currentUser = alice;
  fixture.records = {
    subjects: [{ _id: "local-subject", name: "Math" }],
    notes: [{ _id: "local-note", subjectId: "local-subject", title: "Private notes", content: "Lecture" }],
    events: [{ _id: "local-event", title: "Exam", date: "2026-12-03" }],
    tasks: [{ _id: "local-task", title: "Practice", subjectId: "local-subject", completed: true }],
    studySessions: [{ _id: "local-session", subjectId: "local-subject", durationSeconds: 120 }],
    flashcardDecks: [{ _id: "local-deck", cards: [{ front: "Question", back: "Answer" }] }],
  };
  fixture.calls = [];
  fixture.afterRead = fixture.afterUpload = fixture.beforeCleanup = null;
}
const uploads = () => fixture.calls.filter(([type]) => type === "upload");
const cleanupCount = () => fixture.calls.filter(([type]) => type === "conditionalClear").length;

test("migration rejects a stale approval before reading or uploading any guest records", async () => {
  migrationFixture();
  fixture.auth.currentUser = bob;
  await assert.rejects(migrateGuestDataToAccount({ user: alice }), /sign-in changed/);
  assert.deepEqual(fixture.calls, []);
});

test("migration stops before the first upload if sign-in changes during the local snapshot", async () => {
  migrationFixture();
  fixture.afterRead = () => { fixture.auth.currentUser = bob; };
  await assert.rejects(migrateGuestDataToAccount({ user: alice }), /sign-in changed/);
  assert.equal(uploads().length, 0);
  assert.equal(cleanupCount(), 0);
});

test("migration never crosses into another account between any upload stages or starts cleanup after a switch", async () => {
  for (const switchedUser of [bob, null, { uid: "alice" }]) {
    for (const [index, boundary] of uploadPaths.entries()) {
      migrationFixture();
      fixture.afterUpload = path => {
        if (path === boundary) fixture.auth.currentUser = switchedUser;
      };
      const error = await migrateGuestDataToAccount({ user: alice }).then(() => null, error => error);
      assert.deepEqual(uploads().map(([, path]) => path), uploadPaths.slice(0, index + 1), boundary);
      assert.match(error?.message || "", /sign-in changed/, boundary);
      assert.ok(uploads().every(([, , user]) => user === alice));
      assert.equal(cleanupCount(), 0, "Keep the entire local library on interruption");
    }
  }
});

test("unchanged account migrates all collections, preserves links and clears only after final success", async () => {
  migrationFixture();
  const oldWindow = globalThis.window;
  const events = [];
  globalThis.window = { dispatchEvent: event => events.push(event.type) };
  try {
    const result = await migrateGuestDataToAccount({ user: alice });
    assert.deepEqual(result, { migrated: true, guestDataRetained: false, totalItems: 6,
      counts: { tasks: 1, subjects: 1, notes: 1, events: 1, studySessions: 1, flashcardDecks: 1 } });
    assert.deepEqual(uploads().map(([, path]) => path), uploadPaths);
    assert.ok(uploads().every(([, , user]) => user === alice));
    for (const path of ["/api/notes", "/api/tasks", "/api/study-sessions"]) {
      assert.equal(uploads().find(([, p]) => p === path)[3].subjectId, "cloud-subjects");
    }
    assert.equal(cleanupCount(), 1);
    assert.equal(fixture.calls.at(-1)[0], "conditionalClear");
    assert.equal(fixture.calls.at(-1)[1].notes[0].content, "Lecture");
    assert.equal(events.length, 5);
  } finally {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
  }
});

test("migration reports a completed cloud copy with retained guest data if the source changed", async () => {
  migrationFixture();
  fixture.afterUpload = path => {
    if (path === "/api/notes") fixture.records.notes[0].content = "Edited in another tab";
  };
  const result = await migrateGuestDataToAccount({ user: alice });
  assert.equal(result.migrated, true);
  assert.equal(result.guestDataRetained, true);
  assert.equal(cleanupCount(), 1);
  assert.equal(fixture.records.notes[0].content, "Edited in another tab");
  assert.equal(fixture.calls.at(-1)[1].notes[0].content, "Lecture");
  assert.equal(uploads().find(([, path]) => path === "/api/notes")[3].content, "Lecture");
});

test("a sign-in switch during cleanup prevents deletion after all uploads", async () => {
  migrationFixture();
  fixture.beforeCleanup = () => { fixture.auth.currentUser = bob; };
  await assert.rejects(migrateGuestDataToAccount({ user: alice }), /sign-in changed/);
  assert.equal(uploads().length, uploadPaths.length);
  assert.equal(fixture.records.notes[0].content, "Lecture");
});

test("copy-only migration does not attempt cleanup", async () => {
  migrationFixture();
  const original = structuredClone(fixture.records);
  const result = await migrateGuestDataToAccount({ user: alice, clearAfterSuccess: false });
  assert.equal(result.migrated, true);
  assert.equal(result.guestDataRetained, false);
  assert.equal(cleanupCount(), 0);
  assert.deepEqual(fixture.records, original);
});

test("concurrent calls in one tab cannot begin a second snapshot or upload", async () => {
  migrationFixture();
  const first = migrateGuestDataToAccount({ user: alice });
  await assert.rejects(migrateGuestDataToAccount({ user: alice }), /already being moved/);
  assert.equal((await first).migrated, true);
  assert.equal(fixture.calls.filter(([type]) => type === "snapshot").length, 1);
  assert.deepEqual(uploads().map(([, path]) => path), uploadPaths);
});

test("a failed migration releases the same-tab transfer guard", async () => {
  migrationFixture();
  fixture.afterUpload = () => { throw new Error("Synthetic upload failure"); };
  await assert.rejects(migrateGuestDataToAccount({ user: alice }), /Synthetic upload failure/);
  assert.equal(cleanupCount(), 0);
  fixture.afterUpload = null;
  assert.equal((await migrateGuestDataToAccount({ user: alice })).migrated, true);
});
