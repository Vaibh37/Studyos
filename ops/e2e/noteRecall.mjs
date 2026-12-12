// Isolated browser journey for the note-to-flashcard workflow.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
if (process.env.STUDYOS_E2E !== "isolated-local-only") throw Error("Isolated E2E opt-in required");
const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const WEB = "http://127.0.0.1:5174";
const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
});
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    await context.route("**/*", route => new URL(route.request().url()).origin === WEB
      ? route.continue() : route.abort("blockedbyclient"));
    await context.routeWebSocket("**/*", ws => ws.close());
    await context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    const page = await context.newPage();
    const visible = locator => locator.waitFor({ state: "visible" });
    await page.goto(WEB + "/app/notes");
    await visible(page.getByRole("heading", { name: "Notes", exact: true }));
    // Opening the dashboard first ensures guest IndexedDB is fully initialized.
    await page.goto(WEB + "/app/dashboard");
    await visible(page.getByRole("heading", { name: "Today's focus" }));
    await visible(page.getByRole("button", { name: "Add task" }));
    const content = "# Biology\n\nMitochondria: produce ATP\n\nRibosomes: synthesize proteins";
    await page.evaluate(async content => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("notes", "readwrite");
          tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
          tx.objectStore("notes").put({ _id: "recall-note", title: "Cell biology", content, subjectId: null, pinned: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        });
      } finally { db.close(); }
    }, content);
    await page.goto(WEB + "/app/notes");
    await page.locator(".n3-tile").filter({ hasText: "Cell biology" }).click();
    const trigger = page.getByRole("button", { name: "Create flashcards from note" });
    if (viewport.width < 900) await page.getByRole("button", { name: "More note actions" }).click();
    await visible(trigger);
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Turn notes into flashcards" });
    await visible(dialog);
    if (viewport.width < 900) {
      // The responsive note editor ceases to be modal on a wide viewport,
      // but the Recall dialog remains open. Its background must stay inert.
      const sidebar = page.locator(".study-sidebar");
      assert.equal(await sidebar.evaluate(el => !!el.closest("[inert]")), true);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => !document.querySelector('.n3-editor[aria-modal="true"]'));
      assert.equal(await sidebar.evaluate(el => !!el.closest("[inert]")), true);
      assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
      await page.setViewportSize(viewport);
      await page.waitForFunction(() => matchMedia("(max-width: 900px)").matches);
      assert.equal(await dialog.evaluate(el => !el.closest("[inert]") && el.contains(document.activeElement)), true);
      assert.equal(await sidebar.evaluate(el => !!el.closest("[inert]")), true);
      // Return to desktop for the close; the editor will remain accessible.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => !document.querySelector('.n3-editor[aria-modal="true"]'));
    }
    assert.equal(await dialog.getByRole("textbox", { name: "Question 1", exact: true }).inputValue(), "Explain: Mitochondria");
    await dialog.getByRole("button", { name: "Edit card 2" }).click();
    assert.equal(await dialog.getByRole("textbox", { name: "Answer 2", exact: true }).inputValue(), "synthesize proteins");
    const readStore = name => page.evaluate(async name => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try { return await new Promise((resolve, reject) => {
        const request = db.transaction(name).objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      }); } finally { db.close(); }
    }, name);
    assert.equal((await readStore("flashcardDecks")).length, 0, "drafting must not save a deck");
    await dialog.getByRole("button", { name: "Close recall builder" }).click();
    await dialog.waitFor({ state: "hidden" });
    if (viewport.width < 900) {
      assert.equal(await page.locator(".study-sidebar").evaluate(el => !!el.closest("[inert]")), false);
      // Reopen the mobile editor so the rest of the original mobile journey
      // still exercises the narrow viewport.
      await page.setViewportSize(viewport);
      await page.locator(".n3-tile").filter({ hasText: "Cell biology" }).click();
      await page.getByRole("button", { name: "More note actions" }).click();
      await visible(trigger);
    }
    assert.equal((await readStore("flashcardDecks")).length, 0);
    await trigger.click();
    await visible(dialog);
    await dialog.getByRole("textbox", { name: "Deck name" }).fill("Biology recall");
    await dialog.getByRole("textbox", { name: "Answer 1", exact: true }).fill("Generate ATP");
    await dialog.getByRole("checkbox", { name: "Include card 2" }).uncheck();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.AGENDA_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.AGENDA_SCREENSHOT_DIR, "recall-" + viewport.width + ".png"), fullPage: false });
    await dialog.getByRole("button", { name: "Create deck", exact: true }).click();
    await visible(dialog.getByRole("heading", { name: "Deck created" }));
    const decks = await readStore("flashcardDecks");
    assert.equal(decks.length, 1);
    assert.equal(decks[0].name, "Biology recall");
    assert.deepEqual(decks[0].cards.map(card => [card.front, card.back, card.stage]), [["Explain: Mitochondria", "Generate ATP", "new"]]);
    assert.equal((await readStore("notes"))[0].content, content);
    await dialog.getByRole("link", { name: "Open Flashcards" }).click();
    await visible(page.getByText("Biology recall", { exact: true }));
    console.log("PASS note recall suggestions, editing, excluding, cancellation, saved deck and unchanged note, width " + viewport.width);
    await context.close();
  }
} finally { await browser.close(); }
