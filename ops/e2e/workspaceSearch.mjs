// Isolated synthetic guest data only. No external requests or production writes.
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
    page.setDefaultTimeout(10000);
    const visible = locator => locator.waitFor({ state: "visible" });
    const button = name => page.getByRole("button", { name, exact: true });
    await page.goto(WEB + "/app/dashboard");
    await visible(page.getByRole("heading", { name: "Your next move" }));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const now = new Date().toISOString();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["tasks", "subjects", "notes", "flashcardDecks"], "readwrite");
          tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
          tx.objectStore("tasks").put({ _id: "search-task", title: "Organic chemistry worksheet", priority: "high", completed: false, createdAt: now });
          tx.objectStore("subjects").put({ _id: "search-subject", name: "Organic chemistry", color: "#67c8a0", createdAt: now });
          tx.objectStore("notes").put({ _id: "search-note", title: "Organic chemistry reactions", content: "secret-body-marker", pinned: false, createdAt: now, updatedAt: now });
          tx.objectStore("flashcardDecks").put({ _id: "search-deck", name: "Organic chemistry recall", language: "", revision: 0, createdAt: now, updatedAt: now, cards: [] });
        });
      } finally { db.close(); }
    });
    async function openSearch() {
      if (viewport.width < 900) {
        await button("More navigation").click();
        await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Search workspace" }).click();
      } else await button("Search workspace").click();
      const dialog = page.getByRole("dialog", { name: "Find anything" });
      await visible(dialog);
      const input = dialog.getByRole("combobox", { name: "Search workspace" });
      await visible(input);
      assert.equal(await input.evaluate(element => document.activeElement === element), true, "search input receives focus");
      return { dialog, input };
    }
    let { dialog, input } = await openSearch();
    await visible(dialog.getByRole("option", { name: /Dashboard/ }));
    assert.equal(await dialog.getByRole("option", { name: /Organic chemistry/ }).count(), 0);
    await input.fill("organic chemistry");
    await visible(dialog.getByRole("option", { name: /Organic chemistry recall/ }));
    assert.equal(await dialog.getByRole("option").count(), 4);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.AGENDA_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.AGENDA_SCREENSHOT_DIR, "search-" + viewport.width + ".png") });
    await input.fill("secret-body-marker");
    await visible(dialog.getByText("No matches yet.", { exact: false }));
    await input.fill("organic chemistry reactions");
    await visible(dialog.getByRole("option", { name: /Organic chemistry reactions/ }));
    if (viewport.width > 900) await input.press("Enter");
    else await dialog.getByRole("option", { name: /Organic chemistry reactions/ }).click();
    await dialog.waitFor({ state: "hidden" });
    const note = page.getByRole("textbox", { name: "Note title" });
    await visible(note);
    assert.equal(await note.inputValue(), "Organic chemistry reactions");
    assert.equal(new URL(page.url()).search, "");
    if (viewport.width < 900) await button("Back to notes").click();
    ({ dialog, input } = await openSearch());
    await input.fill("organic chemistry worksheet");
    await dialog.getByRole("option", { name: /Organic chemistry worksheet/ }).click();
    const tasks = page.getByLabel("Search tasks");
    await visible(tasks);
    await page.waitForFunction(() => document.querySelector('[aria-label="Search tasks"]').value === "Organic chemistry worksheet");
    ({ dialog, input } = await openSearch());
    await input.fill("organic chemistry subject");
    await dialog.getByRole("option", { name: /Organic chemistry Subject/ }).click();
    const subjects = page.getByLabel("Search subjects");
    await visible(subjects);
    await page.waitForFunction(() => document.querySelector('[aria-label="Search subjects"]').value === "Organic chemistry");
    ({ dialog, input } = await openSearch());
    await input.fill("organic chemistry recall");
    await dialog.getByRole("option", { name: /Organic chemistry recall/ }).click();
    await visible(page.getByRole("heading", { name: "Organic chemistry recall", exact: true }));
    await visible(page.getByRole("button", { name: "Delete deck" }));
    if (viewport.width > 900) {
      await page.keyboard.press("Control+k");
      await visible(dialog);
      await page.keyboard.press("ArrowDown");
      assert.equal(await dialog.getByRole("option", { name: /Tasks/ }).getAttribute("aria-selected"), "true");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    } else {
      ({ dialog, input } = await openSearch());
      await dialog.getByRole("button", { name: "Close search" }).click();
      await dialog.waitFor({ state: "hidden" });
    }
    console.log("PASS workspace search, every library, direct open, private body exclusion, mobile/keyboard access, width " + viewport.width);
    await context.close();
  }
} finally { await browser.close(); }
