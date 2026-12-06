import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Real IndexedDB and migration code in two independent tabs; only account
// requests are synthetic, allowing a deterministic edit during an upload.
export async function guestMigrationSnapshotJourney({ newPage, WEB, root }) {
  const { context, page: first } = await newPage();
  const prefix = WEB + "/__guest_migration_fixture/";
  const stores = ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks"];
  try {
    const modules = new Map(await Promise.all(
      ["localDb.js", "guestDeckSummary.js", "flashcardCore.mjs", "guestMigration.js", "guestMigrationData.js"].map(async name =>
        ["services/" + name, await readFile(join(root, "client/src/services", name), "utf8")])
    ));
    modules.set("firebase", "export const auth = { currentUser: { uid: 'synthetic-user' } };");
    const network = `
      async function upload(payload) {
        window.uploads.push(structuredClone(payload));
        if (window.failNextUpload) {
          window.failNextUpload = false;
          throw Error("Synthetic upload failed before commit");
        }
        if (window.uploadGate) {
          window.uploadPaused = true;
          await window.uploadGate;
          window.uploadGate = null;
        }
        return { _id: "cloud-record" };
      }
      export default (path, options) => upload(JSON.parse(options.body));
      export const createCalendarEvent = (guest, payload) => upload(payload);
      export const createStudySession = createCalendarEvent;
      export const restoreDecks = createCalendarEvent;
    `;
    for (const name of ["api", "calendarData", "studySessionData", "flashcards"]) {
      modules.set("services/" + name, network);
    }
    await context.route(prefix + "**", route => {
      const name = route.request().url().slice(prefix.length);
      const source = modules.get(name) ?? modules.get(name + ".js");
      if (source !== undefined) return route.fulfill({ contentType: "text/javascript", body: source });
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Migration fixture</title>" });
    });
    const second = await context.newPage();
    for (const tab of [first, second]) {
      await tab.goto(prefix + "index.html");
      await tab.evaluate(async () => {
        window.db = (await import("./services/localDb.js")).localDb;
        window.migration = await import("./services/guestMigration.js");
        window.auth = (await import("./firebase")).auth;
        window.uploads = [];
      });
    }

    const seed = async () => first.evaluate(async stores => {
      await window.db.clearStudyData();
      for (const store of stores) {
        await window.db.put(store, {
          _id: store, title: "Original " + store, name: "Original " + store,
          ...(store === "notes" ? { content: "Original text" } : {}),
          ...(store === "flashcardDecks" ? { cards: [{ id: "c", front: "Prompt", back: "Original answer" }] } : {}),
        });
      }
      return window.migration.getGuestDataSnapshot();
    }, stores);

    // Two dialogs can approve the same origin's guest snapshot before either
    // clears it. Pause the first upload and verify the other tab never sends
    // a duplicate request (not merely that its cleanup is rejected).
    const sharedSnapshot = await seed();
    await first.evaluate(() => {
      window.uploads = [];
      window.uploadPaused = false;
      window.uploadGate = new Promise(resolve => { window.resumeUpload = resolve; });
      window.attempt = window.migration.migrateGuestDataToAccount({ user: window.auth.currentUser });
    });
    await first.waitForFunction(() => window.uploadPaused);
    let firstOutcome;
    try {
      const duplicate = await second.evaluate(async () => {
        window.uploads = [];
        try {
          await window.migration.migrateGuestDataToAccount({ user: window.auth.currentUser });
          return { error: null, uploads: window.uploads.length };
        } catch (error) { return { error: error.message, uploads: window.uploads.length }; }
      });
      assert.equal(duplicate.uploads, 0, "A competing tab must not send any uploads");
      assert.match(duplicate.error || "", /already being moved/);
      assert.deepEqual(await second.evaluate(() => window.migration.getGuestDataSnapshot()), sharedSnapshot);
    } finally {
      await first.evaluate(() => window.resumeUpload());
      firstOutcome = await first.evaluate(() => window.attempt);
    }
    assert.equal(firstOutcome.migrated, true);
    assert.equal(firstOutcome.guestDataRetained, false);
    const later = await second.evaluate(() => window.migration.migrateGuestDataToAccount({ user: window.auth.currentUser }));
    assert.equal(later.migrated, false, "The lock releases and the next tab reads the empty source");
    assert.equal(await second.evaluate(() => window.uploads.length), 0);

    // An upload failure also releases the origin lock without clearing data.
    const beforeFailedUpload = await seed();
    const failure = await first.evaluate(async () => {
      window.failNextUpload = true;
      try { await window.migration.migrateGuestDataToAccount({ user: window.auth.currentUser }); }
      catch (error) { return error.message; }
    });
    assert.match(failure, /Synthetic upload failed/);
    assert.deepEqual(await second.evaluate(() => window.migration.getGuestDataSnapshot()), beforeFailedUpload);
    const retried = await second.evaluate(() => window.migration.migrateGuestDataToAccount({ user: window.auth.currentUser }));
    assert.equal(retried.migrated, true);
    assert.equal(retried.guestDataRetained, false);

    // A same-count edit, a new record paired with deletion, and a nested card
    // edit must all be detectable, not just a changed collection count.
    for (const change of ["note", "replacement", "card", "new"]) {
      const before = await seed();
      await first.evaluate(() => {
        window.uploadPaused = false;
        window.uploadGate = new Promise(resolve => { window.resumeUpload = resolve; });
        window.attempt = window.migration.migrateGuestDataToAccount({ user: window.auth.currentUser });
      });
      await first.waitForFunction(() => window.uploadPaused);
      const changed = await second.evaluate(async change => {
        const db = window.db;
        if (change === "note") {
          await db.put("notes", { ...await db.getOne("notes", "notes"), content: "New draft" });
        } else if (change === "replacement") {
          await db.remove("tasks", "tasks");
          await db.put("tasks", { _id: "replacement", title: "Replacement task" });
        } else if (change === "card") {
          const deck = await db.getOne("flashcardDecks", "flashcardDecks");
          deck.cards[0].back = "New answer";
          await db.put("flashcardDecks", deck);
        } else {
          await db.put("events", { _id: "new-event", title: "New event" });
        }
        return window.migration.getGuestDataSnapshot();
      }, change);
      await first.evaluate(() => window.resumeUpload());
      const outcome = await first.evaluate(() => window.attempt);
      const after = await second.evaluate(() => window.migration.getGuestDataSnapshot());
      assert.notDeepEqual(changed, before);
      assert.deepEqual(after, changed, "A concurrent " + change + " must preserve the complete local workspace");
      assert.equal(outcome.migrated, true);
      assert.equal(outcome.guestDataRetained, true);
      assert.equal(outcome.totalItems, 6);
      assert.equal((await second.evaluate(() => window.db.getFlashcardDeckSummaries())).length, 1);
    }

    const before = await seed();
    const readTransactions = await first.evaluate(async () => {
      const original = IDBDatabase.prototype.transaction;
      const reads = [];
      IDBDatabase.prototype.transaction = function (names, mode, ...rest) {
        reads.push([typeof names === "string" ? [names] : [...names], mode]);
        return original.call(this, names, mode, ...rest);
      };
      try { await window.migration.getGuestDataSnapshot(); }
      finally { IDBDatabase.prototype.transaction = original; }
      return reads;
    });
    assert.deepEqual(readTransactions, [[stores, "readonly"]]);

    // A sign-in change while the cleanup's reads are pending must prevent clear.
    const guard = await first.evaluate(async () => {
      const snapshot = await window.migration.getGuestDataSnapshot();
      let checks = 0;
      let rejected = false;
      try {
        await window.db.clearStudyDataIfUnchanged(snapshot, () => {
          checks++;
          throw Error("Sign-in changed");
        });
      } catch (error) { rejected = error.message === "Sign-in changed"; }
      return { checks, rejected };
    });
    assert.deepEqual(guard, { checks: 1, rejected: true });
    assert.deepEqual(await second.evaluate(() => window.migration.getGuestDataSnapshot()), before);

    // A late abort during a clear rolls back the sources AND derived summaries.
    const rollback = await first.evaluate(async () => {
      const original = IDBObjectStore.prototype.clear;
      let injected = false;
      let rejected = false;
      IDBObjectStore.prototype.clear = function (...args) {
        const request = original.apply(this, args);
        if (this.name === "notes") {
          const tx = this.transaction;
          request.addEventListener("success", () => { injected = true; tx.abort(); }, { once: true });
        }
        return request;
      };
      try { await window.db.clearStudyDataIfUnchanged(await window.migration.getGuestDataSnapshot()); }
      catch { rejected = true; }
      finally { IDBObjectStore.prototype.clear = original; }
      return { injected, rejected };
    });
    assert.deepEqual(rollback, { injected: true, rejected: true });
    assert.deepEqual(await second.evaluate(() => window.migration.getGuestDataSnapshot()), before);
    assert.equal((await second.evaluate(() => window.db.getFlashcardDeckSummaries())).length, 1);

    const outcome = await first.evaluate(() => window.migration.migrateGuestDataToAccount({ user: window.auth.currentUser }));
    assert.equal(outcome.migrated, true);
    assert.notEqual(outcome.guestDataRetained, true);
    assert.deepEqual(await second.evaluate(() => window.migration.getGuestDataSnapshot()), Object.fromEntries(stores.map(store => [store, []])));
    assert.deepEqual(await second.evaluate(() => window.db.getFlashcardDeckSummaries()), []);
    console.log("PASS guest migration rejects overlapping uploads, releases locks, preserves concurrent edits, and atomically clears unchanged snapshots");
  } finally { await context.close(); }
}
