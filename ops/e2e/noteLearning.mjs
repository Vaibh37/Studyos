// Run directly against the isolated frontend, or through the CI guest journey.
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { extractConcepts } from "../../client/src/services/noteLearningCore.mjs";

const NOTE = "# Gradient descent\n\nLearning rate: controls the size of each parameter update.\n\nQ: Why subtract the gradient?\nA: The gradient points in the direction of increasing loss.\n\n# Backpropagation\nThe chain rule propagates gradients from the loss to earlier layers.";
const noteId = "learning-note", otherId = "learning-note-other";

async function storeOperation(page, id, change = null) {
  return page.evaluate(async ({ id, change }) => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open("studyos_guest_db"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("notes", change ? "readwrite" : "readonly");
        const store = tx.objectStore("notes");
        let result;
        tx.oncomplete = () => resolve(result); tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error);
        const r = store.get(id);
        r.onsuccess = () => { result = r.result; if (change) { result = { ...result, ...change }; store.put(result); } };
      });
    } finally { db.close(); }
  }, { id, change });
}
export async function noteLearningJourney({ newPage, WEB, mobile = false, screenshots = null }) {
  const { context, page } = await newPage(mobile);
  try {
    await context.addInitScript(theme => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      localStorage.setItem("studyos_theme", theme);
      // No browser-model download in CI. Test the real non-AI study flow.
      Object.defineProperty(globalThis, "LanguageModel", { value: undefined, configurable: true });
    }, mobile ? "dark" : "light");
    await page.goto(WEB + "/app/notes");
    await page.getByRole("button", { name: "New note" }).waitFor();
    await page.waitForFunction(() => document.querySelector(".n3-new") && !document.querySelector(".n3-new").disabled);
    const original = {
      _id: noteId, title: "Gradient descent and backpropagation", content: NOTE, pinned: false, subjectId: null,
      createdAt: "2026-10-01T12:00:00.000Z", updatedAt: "2026-10-01T12:00:00.000Z",
    };
    await storeOperation(page, noteId, original);
    await storeOperation(page, otherId, { ...original, _id: otherId, title: "Unrelated note", content: "Other concept: A different source with no study progress." });
    await page.reload();
    await page.locator(".n3-tile").filter({ hasText: original.title }).click();
    await page.getByRole("button", { name: "Study this note" }).click();
    const dialog = page.getByRole("dialog", { name: "Study mode" });
    await dialog.getByRole("heading", { name: "Explain Learning rate." }).waitFor();
    assert.equal(await dialog.getByText("controls the size of each parameter update.", { exact: true }).count(), 0, "do not reveal source before recall");
    await dialog.getByRole("textbox", { name: "Explain it without looking at the note." }).fill("It determines how big each step is.");
    if (screenshots) await page.screenshot({ path: resolve(screenshots, `study-question-${mobile ? "mobile" : "desktop"}.png`) });
    await dialog.getByRole("button", { name: "Compare with note" }).click();
    await dialog.getByText("controls the size of each parameter update.", { exact: true }).waitFor();
    assert.equal((await storeOperation(page, noteId)).learning, undefined, "revealing does not record progress");
    if (screenshots) await page.screenshot({ path: resolve(screenshots, `study-feedback-${mobile ? "mobile" : "desktop"}.png`) });
    if (!mobile) {
      // Block public asset downloads, proving a failed AI load cannot block practice.
      await context.route("https://huggingface.co/**", route => route.abort("blockedbyclient"));
      await dialog.getByRole("button", { name: "Check meaning" }).click();
      await dialog.getByText(/Local semantic feedback (isn't available|could not start)/).waitFor();
    }
    await dialog.getByRole("button", { name: /^Not yet/ }).click();
    await dialog.getByRole("heading", { name: "Why subtract the gradient?" }).waitFor();
    const first = await storeOperation(page, noteId);
    assert.equal(first.learning.revision, 1);
    assert.equal(first.learning.concepts[0].lastGrade, "forgot");
    assert.equal(first.updatedAt, original.updatedAt, "studying must not reorder or modify notes");
    assert(!JSON.stringify(first.learning).includes("It determines how big each step is."));
    await dialog.getByRole("textbox").fill("It points uphill, so subtracting moves downhill.");
    await dialog.getByRole("button", { name: "Compare with note" }).click();
    await dialog.getByRole("button", { name: /^Recalled/ }).click();
    await dialog.getByRole("heading", { name: /^Explain Backpropagation/ }).waitFor();
    await dialog.getByRole("button", { name: "Skip concept" }).click();
    await dialog.getByRole("heading", { name: "Explain Learning rate." }).waitFor();
    await dialog.getByRole("button", { name: "Can't recall" }).click();
    await dialog.getByRole("button", { name: /^Partly/ }).click();
    await dialog.getByRole("heading", { name: "Study session complete" }).waitFor();
    assert.equal(await dialog.getByText(/2 distinct concepts reviewed/).count(), 1);
    const saved = await storeOperation(page, noteId);
    assert.equal(saved.learning.revision, 3);
    assert.equal(saved.learning.concepts.length, 2);
    assert.equal(saved.learning.concepts.find(c => c.id === extractConcepts(NOTE).concepts[0].id).attempts, 2);
    assert.equal((await storeOperation(page, otherId)).learning, undefined);
    if (screenshots) await page.screenshot({ path: resolve(screenshots,`study-complete-${mobile ? "mobile" : "desktop"}.png`) });
    await dialog.getByRole("button", { name: "Back to notes", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    // Synthetic time shift in the disposable fixture to test the next-day due
    // review without sleeping or changing real user/device clocks.
    const past = Date.now() - 86_400_000;
    const learned = { ...saved.learning, concepts: saved.learning.concepts.map(c => ({ ...c, lastReviewedAt: past, dueAt: past + 60000 })) };
    await storeOperation(page, noteId, { learning: learned });
    await page.reload();
    const due = page.getByRole("button", { name: /Review notes.*2/ });
    await due.waitFor();
    await due.click();
    await dialog.getByRole("heading", { name: "Explain Learning rate." }).waitFor();
    assert.equal(await dialog.getByText(/Last recall: Partly/).count(), 1);
    // Another tab's note edit must prevent recording the stale concept.
    await storeOperation(page, noteId, { content: "Completely changed source content." });
    await dialog.getByRole("button", { name: "Can't recall" }).click();
    await dialog.getByRole("button", { name: /^Recalled/ }).click();
    await dialog.getByRole("alert").getByText(/part of the note changed/i).waitFor();
    assert.equal((await storeOperation(page, noteId)).learning.revision, 3);
    await dialog.getByRole("button", { name: "Close study mode" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    console.log("PASS adaptive note learning, evidence, interleaving, persistence, due review and concurrent edits ·", mobile ? "mobile" : "desktop");
  } finally { await context.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.STUDYOS_E2E !== "isolated-local-only") throw Error("Isolated E2E opt-in required");
  const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
  const WEB = "http://127.0.0.1:5174";
  const browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
  try {
    const newPage = async mobile => {
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, reducedMotion: "reduce" });
      await context.route("**/*", route => new URL(route.request().url()).origin === WEB ? route.continue() : route.abort("blockedbyclient"));
      await context.routeWebSocket("**/*", ws => ws.close());
      return { context, page: await context.newPage() };
    };
    for (const mobile of [false, true]) await noteLearningJourney({ newPage, WEB, mobile, screenshots: process.env.LEARNING_SCREENSHOT_DIR });
  } finally { await browser.close(); }
}
