// Run against the isolated frontend (client/e2e/frontend.mjs). Uses only guest
// IndexedDB with synthetic data, blocks all remote network access.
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
    const context = await browser.newContext({ viewport, timezoneId: "UTC", reducedMotion: "reduce" });
    await context.route("**/*", route => new URL(route.request().url()).origin === WEB
      ? route.continue() : route.abort("blockedbyclient"));
    await context.routeWebSocket("**/*", ws => ws.close());
    await context.addInitScript(theme => {
      localStorage.setItem("studyos_theme", theme);
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      localStorage.setItem("studyos_study_goal", "2");
    }, viewport.width > 1000 ? "light" : "dark");
    const page = await context.newPage();
    const visible = async locator => locator.waitFor({ state: "visible" });
    const button = name => page.getByRole("button", { name, exact: true });
    await page.goto(WEB + "/app/dashboard");
    await visible(page.getByRole("heading", { name: "Your next move" }));
    assert.equal(await page.getByRole("group", { name: "Available study time" }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Start focus", exact: true }).count(), 1);
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["tasks", "subjects"], "readwrite");
          tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
          const tasks = tx.objectStore("tasks");
          tasks.put({ _id: "agenda-math", title: "Finish calculus exercises", subjectId: "math", subjectName: "Mathematics", priority: "high", dueDate: "2020-01-01", completed: false });
          tasks.put({ _id: "agenda-bio", title: "Review cell biology", priority: "medium", dueDate: new Date().toISOString().slice(0, 10), completed: false });
          tx.objectStore("subjects").put({ _id: "math", name: "Mathematics", color: "#67c8a0" });
        });
      } finally { db.close(); }
    });
    await page.reload();
    const agenda = page.getByRole("region", { name: "Your next move" });
    await visible(agenda.getByText("Finish calculus exercises", { exact: true }));
    await button("60m").click();
    await button("View full plan").click();
    await visible(agenda.getByText("Review cell biology", { exact: true }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no horizontal overflow");
    await button("Hide plan").click();
    if (process.env.AGENDA_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.AGENDA_SCREENSHOT_DIR, "agenda-" + viewport.width + ".png"), fullPage: true });
    await button("15m").click();
    await agenda.getByRole("link", { name: "Open focus 15m" }).click();
    await visible(page.getByText("Agenda session is ready. Start Focus when you're ready."));
    await visible(page.locator(".v2f-time").getByText("15:00", { exact: true }));
    assert.match(await page.getByRole("combobox", { name: "Choose Focus subject" }).textContent(), /Mathematics/);
    await visible(page.locator(".v2f-linked-task").getByText("Finish calculus exercises", { exact: true }));
    await visible(button("Start focus"));
    assert.equal(await page.evaluate(() => localStorage.getItem("studyos_active_focus_timer:guest")), null, "opening agenda must not start a timer");
    await button("Start focus").click();
    await visible(button("Pause"));
    await page.waitForTimeout(1400);
    await button("Pause").click();
    await visible(button("Resume"));
    const timer = await page.evaluate(() => JSON.parse(localStorage.getItem("studyos_active_focus_timer:guest")));
    assert.equal(timer.plannedMinutes, 15);
    assert.equal(timer.taskId, "agenda-math");
    assert(!JSON.stringify(timer).includes("Finish calculus exercises"));
    await page.goto(WEB + "/app/dashboard");
    await visible(agenda.getByText("Finish calculus exercises", { exact: true }));
    await visible(agenda.getByText("Focus paused"));
    assert.equal(await agenda.getByRole("timer").textContent(), `${String(Math.floor(timer.remainingSeconds / 60)).padStart(2, "0")}:${String(timer.remainingSeconds % 60).padStart(2, "0")}`);
    // A different task cannot overwrite an active timer.
    await page.getByRole("link", { name: "Focus on Review cell biology", exact: true }).click();
    await visible(page.getByText("Your existing Focus session was preserved."));
    await visible(button("Resume"));
    const restored = await page.evaluate(() => JSON.parse(localStorage.getItem("studyos_active_focus_timer:guest")));
    assert.equal(restored.plannedMinutes, timer.plannedMinutes);
    assert.equal(restored.remainingSeconds, timer.remainingSeconds);
    assert.equal(restored.taskId, "agenda-math");
    await visible(page.locator(".v2f-linked-task").getByText("Finish calculus exercises", { exact: true }));
    await button("Finish").click();
    const mark = button("Mark task complete");
    await visible(mark);
    assert.equal(await page.evaluate(async () => {
      const db = await new Promise(resolve => { const r = indexedDB.open("studyos_guest_db"); r.onsuccess = () => resolve(r.result); });
      try { return await new Promise(resolve => { const r = db.transaction("tasks").objectStore("tasks").get("agenda-math"); r.onsuccess = () => resolve(r.result.completed); }); }
      finally { db.close(); }
    }), false, "Focus must not complete the task automatically");
    if (process.env.AGENDA_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.AGENDA_SCREENSHOT_DIR, "receipt-" + viewport.width + ".png") });
    await mark.click();
    await visible(page.getByText("Task completed", { exact: true }));
    await button("Continue").click();
    await page.goto(WEB + "/app/dashboard");
    await visible(agenda.getByText("Review cell biology", { exact: true }));
    assert.equal(await page.getByRole("button", { name: "Mark Finish calculus exercises as complete" }).count(), 0);
    await page.getByRole("link", { name: "All tasks", exact: true }).click();
    await page.getByRole("link", { name: "Focus on Review cell biology", exact: true }).click();
    await visible(page.locator(".v2f-linked-task").getByText("Review cell biology", { exact: true }));
    await visible(page.locator(".v2f-time").getByText("25:00", { exact: true }));
    console.log("PASS unified dashboard, task-aware focus, active timer protection, explicit task completion, width " + viewport.width);
    await context.close();
  }
} finally { await browser.close(); }
