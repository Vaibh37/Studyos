import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Run the actual storage modules in isolated Chromium, not an IndexedDB mock.
// Two pages share the same database to exercise real cross-tab transactions.
export async function guestDeckStorageJourney({ newPage, WEB, root }) {
  const { context, page } = await newPage();
  const prefix = WEB + "/__guest_storage_fixture/";
  try {
    const modules = new Map(await Promise.all(
      ["localDb.js", "guestDeckSummary.js", "flashcardCore.mjs"].map(async name =>
        [name, await readFile(join(root, "client/src/services", name), "utf8")])
    ));
    await context.route(prefix + "**", route => {
      const name = route.request().url().slice(prefix.length);
      if (modules.has(name)) return route.fulfill({ contentType: "text/javascript", body: modules.get(name) });
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Storage fixture</title>" });
    });
    const second = await context.newPage();
    for (const tab of [page, second]) {
      await tab.goto(prefix + "index.html");
      await tab.evaluate(async () => {
        window.fixtureDb = (await import("./localDb.js")).localDb;
        window.fixtureCore = await import("./flashcardCore.mjs");
      });
    }
    const seeded = await page.evaluate(async () => {
      const db = window.fixtureDb, core = window.fixtureCore;
      const input = { _id: "a", name: "Original", cards: [{ id: "one", front: "Private prompt", back: "Private answer" }] };
      const a = core.makeDeck(input);
      await db.put("flashcardDecks", a);
      const b = await db.mutateFlashcardDeck("b", (existing, count) => {
        if (existing || count !== 1) throw Error("Incorrect creation count");
        return core.makeDeck({ ...input, _id: "b" });
      });
      return {
        actual: await db.getFlashcardDeckSummaries(),
        expected: [a, b].map(deck => core.summarizeDeck(deck)),
      };
    });
    assert.deepEqual(seeded.actual, seeded.expected);
    const review = tab => tab.evaluate(async () => {
      try {
        await window.fixtureDb.mutateFlashcardDeck("a", (current, count) => {
          if (count !== undefined) throw Error("Existing deck unnecessarily counted the whole library");
          return window.fixtureCore.applyDeckAction(current, { action: "review", cardId: "one", rating: "easy", revision: 0 });
        });
        return "success";
      } catch (error) { return error.status; }
    });
    assert.deepEqual((await Promise.all([review(page), review(second)])).sort(), [409, "success"].sort());
    const atomic = await second.evaluate(async () => {
      const db = window.fixtureDb, core = window.fixtureCore;
      const original = await db.getOne("flashcardDecks", "a");
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "flashcardDeckSummaries") throw Error("Injected summary write failure");
        return put.apply(this, args);
      };
      let rejected = false;
      try {
        await db.mutateFlashcardDeck("a", current => core.applyDeckAction(current, {
          action: "rename", name: "Not committed", revision: current.revision,
        }));
      } catch { rejected = true; }
      finally { IDBObjectStore.prototype.put = put; }
      const after = await db.getOne("flashcardDecks", "a");
      const actual = await db.getFlashcardDeckSummaries();
      return { rejected, original, after, actual: actual[0], expected: core.summarizeDeck(after) };
    });
    assert(atomic.rejected);
    assert.deepEqual(atomic.original, atomic.after, "Failed summary write must roll back the source write");
    assert.equal(atomic.after.revision, 1);
    assert.deepEqual(atomic.actual, atomic.expected);
    const restored = await page.evaluate(async () => {
      const db = window.fixtureDb, core = window.fixtureCore;
      const a = await db.mutateFlashcardDeck("a", current => core.applyDeckAction(current, {
        action: "restore", revision: current.revision, cards: [{
          id: "past", front: "Past", back: "Review", stage: "review", dueAt: 1, interval: 60_000,
          reviews: 2, lapses: 0, lastReviewedAt: 1,
        }],
      }));
      return core.summarizeDeck(a);
    });
    assert.deepEqual((await second.evaluate(() => window.fixtureDb.getFlashcardDeckSummaries()))[0], restored);
    const removal = await page.evaluate(async () => {
      const db = window.fixtureDb;
      await db.remove("flashcardDecks", "a");
      const keysAfterDelete = (await db.getFlashcardDeckSummaries()).map(deck => deck._id);
      const countAfterDelete = await db.getCounts(["flashcardDecks", "flashcardDeckSummaries"]);
      await db.clear("flashcardDecks");
      const finalCounts = await db.getCounts(["flashcardDecks", "flashcardDeckSummaries"]);
      return { keysAfterDelete, countAfterDelete, finalCounts };
    });
    assert.deepEqual(removal, { keysAfterDelete: ["b"],
      countAfterDelete: { flashcardDecks: 1, flashcardDeckSummaries: 1 },
      finalCounts: { flashcardDecks: 0, flashcardDeckSummaries: 0 } });
    assert.deepEqual(await second.evaluate(() => window.fixtureDb.getFlashcardDeckSummaries()), []);
    console.log("PASS guest deck summary transactions, two-tab review CAS, rollback, restore, delete and clear");
    const conditionalDelete = await page.evaluate(async () => {
      const db = window.fixtureDb, core = window.fixtureCore;
      const original = core.makeDeck({ _id: "reusable", name: "Original" }, 1000);
      const replacement = core.makeDeck({ _id: "reusable", name: "Replacement" }, 2000);
      await db.put("flashcardDecks", original);
      await db.deleteFlashcardDeckIfUnchanged(original);
      const missing = await db.deleteFlashcardDeckIfUnchanged(original).catch(error => error.status);
      await db.put("flashcardDecks", replacement);
      const conflict = await db.deleteFlashcardDeckIfUnchanged(original).catch(error => error.status);
      // Abort after both delete requests have been queued. The source and
      // its summary must both survive, and a fresh retry can commit.
      const remove = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (...args) {
        const request = remove.apply(this, args);
        if (this.name === "flashcardDeckSummaries") {
          request.addEventListener("success", () => this.transaction.abort(), { once: true });
        }
        return request;
      };
      let rolledBack = false;
      try { await db.deleteFlashcardDeckIfUnchanged(replacement); }
      catch { rolledBack = true; }
      finally { IDBObjectStore.prototype.delete = remove; }
      const saved = await db.getOne("flashcardDecks", replacement._id);
      const summaries = await db.getFlashcardDeckSummaries();
      await db.deleteFlashcardDeckIfUnchanged(replacement);
      return { missing, conflict, rolledBack, saved, replacement, summaries,
        counts: await db.getCounts(["flashcardDecks", "flashcardDeckSummaries"]) };
    });
    assert.equal(conditionalDelete.missing, 404);
    assert.equal(conditionalDelete.conflict, 409);
    assert(conditionalDelete.rolledBack);
    assert.deepEqual(conditionalDelete.saved, conditionalDelete.replacement);
    assert.equal(conditionalDelete.summaries[0].name, "Replacement");
    assert.deepEqual(conditionalDelete.counts, { flashcardDecks: 0, flashcardDeckSummaries: 0 });
    console.log("PASS guest conditional deck deletion protects replacement IDs and rolls back both stores");

    // Workspace resets and post-migration cleanup must clear all primary
    // stores plus the derived summary in one actual IndexedDB transaction.
    const seededWorkspace = await page.evaluate(async () => {
      const db = window.fixtureDb, core = window.fixtureCore;
      const stores = ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks", "flashcardDeckSummaries"];
      for (const name of stores.slice(0, 5)) await db.put(name, { _id: name, content: "Keep me on failure" });
      await db.put("flashcardDecks", core.makeDeck({
        _id: "reset", name: "Reset fixture", cards: [{ id: "one", front: "Question", back: "Answer" }],
      }));
      return db.getCounts(stores);
    });
    assert(Object.values(seededWorkspace).every(count => count === 1));
    for (const mode of ["throw", "abort"]) {
      const failed = await second.evaluate(async mode => {
        const db = window.fixtureDb;
        const original = IDBObjectStore.prototype.clear;
        const transactions = new Set();
        IDBObjectStore.prototype.clear = function (...args) {
          transactions.add(this.transaction);
          if (mode === "throw" && this.name === "notes") throw Error("Injected clear failure");
          const request = original.apply(this, args);
          if (mode === "abort" && this.name === "flashcardDeckSummaries") {
            request.addEventListener("success", () => this.transaction.abort(), { once: true });
          }
          return request;
        };
        let rejected = false;
        try { await db.clearStudyData(); }
        catch { rejected = true; }
        finally { IDBObjectStore.prototype.clear = original; }
        return { rejected, transactions: transactions.size };
      }, mode);
      assert.deepEqual(failed, { rejected: true, transactions: 1 });
      assert.deepEqual(await page.evaluate(() => window.fixtureDb.getCounts(
        ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks", "flashcardDeckSummaries"]
      )), seededWorkspace, "A failed reset must retain all seven stores, including the derived summary");
      assert.equal((await page.evaluate(() => window.fixtureDb.getOne("notes", "notes"))).content, "Keep me on failure");
    }
    const success = await page.evaluate(async () => {
      const db = window.fixtureDb;
      const original = IDBObjectStore.prototype.clear;
      const transactions = new Set(), stores = [];
      IDBObjectStore.prototype.clear = function (...args) {
        transactions.add(this.transaction);
        stores.push(this.name);
        return original.apply(this, args);
      };
      try { await db.clearStudyData(); }
      finally { IDBObjectStore.prototype.clear = original; }
      return { transactions: transactions.size, stores: stores.sort() };
    });
    assert.deepEqual(success, { transactions: 1, stores: Object.keys(seededWorkspace).sort() });
    assert.deepEqual(await second.evaluate(() => window.fixtureDb.getCounts(
      ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks", "flashcardDeckSummaries"]
    )), Object.fromEntries(Object.keys(seededWorkspace).map(name => [name, 0])));
    console.log("PASS atomic guest workspace clear, synchronous failure and async transaction rollback, cross-tab visibility");
    // Exercise the actual Settings confirmation as a guest, not only the
    // storage helper. The second tab observes the same persisted state.
    await second.evaluate(async () => {
      await window.fixtureDb.put("tasks", { _id: "ui-task", title: "Preserve on failed reset", completed: false });
      await window.fixtureDb.put("notes", { _id: "ui-note", title: "Preserve note", content: "Private contents" });
    });
    await page.evaluate(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    await page.goto(WEB + "/app/settings?section=danger", { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Danger Zone", exact: true }).waitFor();
    await page.getByRole("button", { name: "Delete everything", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete all StudyOS data?" });
    const confirm = dialog.getByRole("button", { name: "Delete all data", exact: true });
    assert(await confirm.isDisabled());
    await dialog.getByPlaceholder("DELETE").fill("DELETE");
    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.clear;
      window.__restoreGuestClear = () => { IDBObjectStore.prototype.clear = original; };
      IDBObjectStore.prototype.clear = function (...args) {
        if (this.name === "notes") throw Error("Injected UI clear failure");
        return original.apply(this, args);
      };
    });
    await confirm.click();
    await page.getByText("Couldn't delete all data. Some records may still remain.", { exact: true }).waitFor();
    await dialog.waitFor({ state: "visible" });
    assert.equal((await second.evaluate(() => window.fixtureDb.getOne("tasks", "ui-task"))).title, "Preserve on failed reset");
    assert.equal((await second.evaluate(() => window.fixtureDb.getOne("notes", "ui-note"))).content, "Private contents");
    await page.evaluate(() => window.__restoreGuestClear());
    await confirm.click();
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("All guest StudyOS data deleted", { exact: true }).waitFor();
    assert.deepEqual(await second.evaluate(() => window.fixtureDb.getCounts(["tasks", "notes"])), { tasks: 0, notes: 0 });
    console.log("PASS guest Settings confirmation, failure keeps data, and explicit retry clears it");


  } finally { await context.close(); }
}
