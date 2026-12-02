import assert from "node:assert/strict";

// The automatic library refresh should never dismiss or steal input from a
// new-deck dialog. Defer it while the dialog is open, then catch up once.
export async function flashcardLibraryDraftJourney({ newPage, WEB }) {
  const { context, page } = await newPage(false);
  const visible = locator => locator.waitFor({ state: "visible" });
  try {
    await page.clock.install({ time: new Date("2026-12-02T12:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__deckSummaryReads = 0;
      const getAll = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function (...args) {
        if (this.name === "flashcardDeckSummaries") window.__deckSummaryReads++;
        return getAll.apply(this, args);
      };
    });
    await page.goto(WEB + "/app/flashcards", { waitUntil: "domcontentloaded" });
    await visible(page.getByText("Your first deck awaits", { exact: true }));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const now = Date.now();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("flashcardDecks", "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          tx.objectStore("flashcardDecks").put({
            _id: "due-fixture", name: "Scheduled fixture", language: "", revision: 0,
            createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
            cards: [60_000, 120_000].map((interval, index) => ({
              id: String(index), front: "Prompt " + index, back: "Answer " + index,
              reading: "", example: "", stage: "learning", dueAt: now + interval,
              interval, reviews: 1, lapses: 0, lastReviewedAt: now,
            })),
          });
        });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const row = page.locator(".fc-deck-row").filter({ hasText: "Scheduled fixture" });
    const due = row.locator(".fc-deck-stats strong").first();
    await visible(row);
    assert.equal(await due.textContent(), "0");
    const reads = () => page.evaluate(() => window.__deckSummaryReads);
    const initialReads = await reads();
    assert(initialReads > 0, "Instrument the actual compact library reads");
    const dialog = page.getByRole("dialog", { name: "New deck", exact: true });
    const name = dialog.getByRole("textbox", { name: "Deck name", exact: true });
    const japanese = dialog.getByRole("checkbox", { name: /Japanese deck/ });
    const open = () => page.getByRole("button", { name: "New deck", exact: true }).click();
    await open();
    await name.fill("Unsaved name");
    await japanese.check();
    await page.clock.fastForward(61_000);
    await page.clock.runFor(500);
    assert.equal(await dialog.isVisible(), true, "Automatic refresh closed the New deck dialog");
    assert.equal(await reads(), initialReads, "Do not start an automatic library refresh while editing");
    assert.equal(await name.inputValue(), "Unsaved name");
    assert.equal(await japanese.isChecked(), true);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".fc-deck-stats strong")?.textContent === "1");
    assert.equal(await reads(), initialReads + 1, "Catch up once after dismissing the dialog");

    await open();
    await name.fill("Saved deck");
    await japanese.check();
    await page.clock.fastForward(61_000);
    await page.clock.runFor(500);
    assert.equal(await reads(), initialReads + 1);
    assert.equal(await name.inputValue(), "Saved deck");
    assert.equal(await japanese.isChecked(), true);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await visible(page.getByRole("heading", { name: "Saved deck", exact: true }));
    await page.getByRole("button", { name: "All decks", exact: true }).click();
    await visible(row);
    assert.equal(await due.textContent(), "2");
    const created = page.locator(".fc-deck-row").filter({ hasText: "Saved deck" });
    await visible(created.getByText("0 cards · Japanese", { exact: true }));
    console.log("PASS automatic flashcard library refresh preserves new-deck drafts and catches up after cancel/save");
  } finally { await context.close(); }
}
