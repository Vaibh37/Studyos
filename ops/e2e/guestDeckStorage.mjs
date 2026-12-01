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
  } finally { await context.close(); }
}
