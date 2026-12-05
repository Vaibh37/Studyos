// Isolated browser validation: synthetic guest card libraries only.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
if (process.env.STUDYOS_E2E !== "isolated-local-only") throw Error("Isolated E2E opt-in required");
const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const WEB = "http://127.0.0.1:5174";
const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
});
const fixtures = [
  { _id: "bio", name: "Cell biology", pairs: [["Cell powerhouse", "Mitochondrion"], ["Protein production", "Ribosome"], ["Genetic material", "DNA"], ["Cell control center", "Nucleus"]] },
  { _id: "math", name: "Mathematics", pairs: [["Area of a circle", "πr²"], ["Slope of a line", "Gradient"], ["Central tendency average", "Arithmetic mean"], ["Squared distance from mean", "Variance"]] }
];
const key = new Map(fixtures.flatMap(deck => deck.pairs));
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    await context.route("**/*", route => new URL(route.request().url()).origin === WEB
      ? route.continue() : route.abort("blockedbyclient"));
    await context.routeWebSocket("**/*", ws => ws.close());
    await context.addInitScript(({ width }) => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      localStorage.setItem("studyos_theme", width > 900 ? "light" : "dark");
    }, viewport);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const visible = locator => locator.waitFor({ state: "visible" });
    const button = name => page.getByRole("button", { name, exact: true });
    const screenshot = async label => {
      if (process.env.EXAM_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.EXAM_SCREENSHOT_DIR, "exam-" + label + "-" + viewport.width + ".png") });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no horizontal overflow " + label);
    };
    await page.goto(WEB + "/app/dashboard");
    await visible(page.getByRole("heading", { name: "Your next move" }));
    await page.evaluate(async data => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      const now = new Date().toISOString();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("flashcardDecks", "readwrite");
          tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
          for (const deck of data) tx.objectStore("flashcardDecks").put({
            _id: deck._id, name: deck.name, language: "", revision: 0, createdAt: now, updatedAt: now,
            cards: deck.pairs.map(([front, back], i) => ({ id: String(i), front, back, reading: "", example: "", stage: "new", dueAt: 0, interval: 0, reviews: 0, lapses: 0, lastReviewedAt: 0 })),
          });
        });
      } finally { db.close(); }
    }, fixtures);
    const readDecks = () => page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      try { return await new Promise((resolve, reject) => {
        const request = db.transaction("flashcardDecks").objectStore("flashcardDecks").getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      }); } finally { db.close(); }
    });
    const before = await readDecks();
    await page.goto(WEB + "/app/flashcards");
    await visible(page.getByRole("heading", { name: "Flashcards", exact: true }));
    await page.getByRole("button", { name: /Cell biology/ }).click();
    await visible(page.getByRole("heading", { name: "Cell biology", exact: true }));
    await page.getByRole("link", { name: "Exam Lab", exact: true }).last().click();
    await visible(page.getByRole("heading", { name: "Know it. Prove it." }));
    const bio = page.getByRole("checkbox", { name: /Cell biology/ });
    const math = page.getByRole("checkbox", { name: /Mathematics/ });
    await visible(bio);
    assert.equal(await bio.isChecked(), true, "deep link preselects owned deck");
    await math.check();
    await button("5").click();
    await button("5m").click();
    await screenshot("setup");
    await button("Begin exam").click();
    await visible(page.getByRole("heading", { name: "Practice exam" }));
    const question = page.locator(".el-question h2");
    let prompt = await question.textContent();
    const answer = key.get(prompt);
    assert(answer, "source prompt exists");
    await page.getByRole("textbox", { name: "Your answer" }).fill(answer);
    await button("I'm unsure — flag this").click();
    assert.equal(await page.locator(".el-question").getByText("SOURCE ANSWER", { exact: true }).count(), 0);
    await screenshot("question");
    // Route away without destroying the exam or losing a single answer.
    if (viewport.width > 900) await page.getByRole("link", { name: "Dashboard", exact: true }).click();
    else await page.getByRole("link", { name: "Home", exact: true }).click();
    await visible(page.getByRole("heading", { name: "Your next move" }));
    if (viewport.width > 900) await page.getByRole("link", { name: "Exam Lab", exact: true }).click();
    else {
      await button("More navigation").click();
      await page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Exam Lab" }).click();
    }
    await visible(page.getByRole("heading", { name: "Practice exam" }));
    assert.equal(await page.getByRole("textbox", { name: "Your answer" }).inputValue(), answer);
    assert.equal(await button("Flagged for review").getAttribute("aria-pressed"), "true");
    for (let i = 1; i < 5; i++) {
      await button("Next question").click();
      await visible(question);
      prompt = await question.textContent();
      const expected = key.get(prompt);
      assert(expected, "source prompt exists: " + prompt);
      if (i === 4) continue; // Deliberately leave last item unanswered.
      if (i % 2 === 0) await page.getByRole("textbox", { name: "Your answer" }).fill(expected);
      else {
        const options = page.getByRole("group", { name: "Answer choices" }).getByRole("button");
        assert.equal(await options.count(), 4);
        const texts = await options.allTextContents();
        const index = texts.findIndex(text => text.slice(1).trim() === expected);
        assert(index >= 0);
        await options.nth(i === 1 ? (index + 1) % 4 : index).click();
      }
    }
    await page.locator(".el-question-nav").getByRole("button", { name: "Submit exam" }).click();
    const submitDialog = page.getByRole("dialog", { name: "Submit this exam?" });
    await visible(submitDialog);
    await submitDialog.getByRole("button", { name: "Submit anyway" }).click();
    await visible(page.getByRole("heading", { name: "Mark your recall" }));
    await visible(page.getByText("Exact text match.", { exact: false }));
    await button("I got it right").click();
    await button("I got it right").click();
    await visible(page.getByRole("heading", { name: "Your recall report" }));
    const score = page.locator(".el-score-card.main > strong");
    assert.equal(await score.textContent(), "60%");
    await visible(page.getByText("2 incorrect · 1 correct but unsure", { exact: true }));
    await screenshot("result");
    assert.deepEqual(await readDecks(), before, "exam taking and grading never mutate libraries");
    await button("Save as practice deck").click();
    const saveDialog = page.getByRole("dialog", { name: "Save a practice deck" });
    await visible(saveDialog);
    await saveDialog.getByRole("textbox", { name: "Deck name" }).fill("Weak questions practice");
    await saveDialog.getByRole("button", { name: "Create practice deck" }).click();
    const savedLink = page.getByRole("link", { name: "Open saved practice deck" });
    await visible(savedLink);
    const saved = await readDecks();
    const practice = saved.find(deck => deck.name === "Weak questions practice");
    assert.equal(practice.cards.length, 3);
    assert(practice.cards.every(card => card.stage === "new" && card.reviews === 0 && key.get(card.front) === card.back));
    assert.deepEqual(saved.filter(deck => deck.name !== "Weak questions practice"), before);
    await savedLink.click();
    await visible(page.getByRole("heading", { name: "Weak questions practice", exact: true }));
    if (viewport.width > 900) await page.getByRole("link", { name: "Exam Lab", exact: true }).first().click();
    else {
      await button("More navigation").click();
      await page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Exam Lab" }).click();
    }
    await visible(page.getByRole("heading", { name: "Your recall report" }));
    assert.equal(await page.getByRole("link", { name: "Open saved practice deck" }).count(), 1);
    await page.locator(".el-review-row").first().locator("summary").click();
    await visible(page.getByText("SOURCE ANSWER", { exact: true }).first());
    await button("Retry weak questions").click();
    await visible(page.getByRole("heading", { name: "Practice exam" }));
    assert.equal(await page.getByRole("textbox", { name: "Your answer" }).inputValue(), "");
    await visible(page.getByText("Written recall · 1 of 3"));
    await button("Discard attempt").click();
    await page.getByRole("dialog", { name: "Discard this attempt?" }).getByRole("button", { name: "Discard attempt" }).click();
    await visible(page.getByRole("heading", { name: "Know it. Prove it." }));
    await visible(bio);
    const practiceCheckbox = page.getByRole("checkbox", { name: /Weak questions practice/ });
    if (await practiceCheckbox.isChecked()) await practiceCheckbox.uncheck();
    const checked = await bio.isChecked();
    if (!checked) await bio.check();
    if (!await math.isChecked()) await math.check();
    await page.getByRole("button", { name: /Multiple choice Choose from four/ }).click();
    await button("5").click();
    await button("5m").click();
    await button("Begin exam").click();
    await visible(page.getByRole("heading", { name: "Practice exam" }));
    // Simulated wall-clock resume: the deadline is checked on focus, not just ticks.
    await page.clock.setFixedTime(new Date(Date.now() + 301000));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await visible(page.getByRole("heading", { name: "Your recall report" }));
    await visible(page.getByText("Time expired;", { exact: false }));
    assert.equal(await score.textContent(), "0%");
    assert.deepEqual(await readDecks(), saved, "only explicit practice-deck creation writes data");
    console.log("PASS mixed exam, deep link, resume, self-grade, report, save practice deck, retry, timeout, unchanged originals, width " + viewport.width);
    await context.close();
  }
} finally { await browser.close(); }
