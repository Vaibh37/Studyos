// Isolated Chromium test of the actual downloaded PNG, using guest fixtures.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
if (process.env.STUDYOS_E2E !== "isolated-local-only") throw Error("Isolated E2E opt-in required");
const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const WEB = "http://127.0.0.1:5174";
const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
});
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, timezoneId: "UTC", acceptDownloads: true, reducedMotion: "reduce" });
    await context.route("**/*", route => new URL(route.request().url()).origin === WEB
      ? route.continue() : route.abort("blockedbyclient"));
    await context.routeWebSocket("**/*", ws => ws.close());
    await context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    const page = await context.newPage();
    await page.clock.install({ time: new Date("2026-12-05T12:00:00Z") });
    await page.goto(WEB + "/app/dashboard");
    await page.getByRole("button", { name: "Add task" }).waitFor();
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["tasks", "studySessions"], "readwrite");
          tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
          const sessions = tx.objectStore("studySessions");
          const row = (id, date, durationSeconds) => sessions.put({ _id: id, subjectName: "Private subject title", startedAt: date, endedAt: date, durationSeconds });
          row("recap-1", "2026-12-01T10:00:00Z", 3600);
          row("recap-2", "2026-12-05T09:00:00Z", 5400);
          row("outside", "2026-11-10T09:00:00Z", 7200);
          tx.objectStore("tasks").put({ _id: "recap-task", title: "Private task title", completed: true, completedAt: "2026-12-04T09:00:00Z", createdAt: "2026-12-03T10:00:00Z" });
        });
      } finally { db.close(); }
    });
    await page.goto(WEB + "/app/progress");
    await page.getByRole("button", { name: "Weekly recap" }).click();
    const dialog = page.getByRole("dialog", { name: "Your weekly recap" });
    await dialog.waitFor();
    const canvas = dialog.locator("canvas");
    assert.match(await canvas.getAttribute("aria-label"), /2h 30m focus, 2 active days, 1 completed task/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const pending = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download PNG" }).click();
    const download = await pending;
    assert.equal(download.suggestedFilename(), "studyos-weekly-recap.png");
    const file = await readFile(await download.path());
    assert.equal(file.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(file.readUInt32BE(16), 1080);
    assert.equal(file.readUInt32BE(20), 1080);
    assert(file.length > 10_000);
    if (process.env.AGENDA_SCREENSHOT_DIR) {
      await download.saveAs(resolve(process.env.AGENDA_SCREENSHOT_DIR, "recap-" + viewport.width + ".png"));
      await page.screenshot({ path: resolve(process.env.AGENDA_SCREENSHOT_DIR, "recap-ui-" + viewport.width + ".png") });
    }
    await dialog.getByRole("button", { name: "Close recap" }).click();
    await dialog.waitFor({ state: "hidden" });
    console.log("PASS correctly scoped weekly metrics, real 1080px PNG download and responsive recap, width " + viewport.width);
    await context.close();
  }
} finally { await browser.close(); }
