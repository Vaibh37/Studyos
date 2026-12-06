// Isolated guest browser performance regression; requires the local E2E frontend.
// Run alongside STUDYOS_E2E=isolated-local-only node client/e2e/frontend.mjs.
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
    const context = await browser.newContext({ viewport, reducedMotion: "no-preference" });
    await context.route("**/*", route => new URL(route.request().url()).origin === WEB
      ? route.continue() : route.abort("blockedbyclient"));
    await context.routeWebSocket("**/*", ws => ws.close());
    await context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__zenStyleReads = 0;
      const original = window.getComputedStyle;
      window.getComputedStyle = function (element, ...args) {
        if (element?.classList?.contains("v2f-time")) window.__zenStyleReads++;
        return original.call(this, element, ...args);
      };
    });
    const page = await context.newPage();
    await page.goto(WEB + "/app/focus");
    const enter = page.getByRole("button", { name: "Enter Zen mode" });
    const dialog = page.getByRole("dialog", { name: "Zen focus mode" });
    const exit = dialog.getByRole("button", { name: /Exit Zen/ });
    const reads = () => page.evaluate(() => window.__zenStyleReads);
    async function open() {
      await enter.waitFor();
      await page.locator(".v2f-time").waitFor();
      await page.evaluate(() => { window.__zenStyleReads = 0; });
      await enter.click();
      await exit.waitFor({ state: "visible" });
      await page.waitForFunction(() => document.querySelector(".studyos-zen-ui")?.dataset.ready === "true");
    }
    async function close() {
      await exit.click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await enter.evaluate(element => document.activeElement === element), true, "Exit restores focus");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }

    await open();
    const enterReads = await reads();
    assert(enterReads <= 2 && enterReads >= 1, "Entry must not measure the underlying timer each frame");
    await page.setViewportSize({ width: viewport.width - 20, height: viewport.height - 10 });
    await page.waitForFunction(previous => window.__zenStyleReads > previous, enterReads);
    const afterResize = await reads();
    assert(afterResize - enterReads <= 2, "Resize must refresh the cached responsive size");
    await close();
    const exitReads = await reads() - afterResize;
    assert(exitReads <= 1, "Unchanged timer class must not be measured during exit");

    await open();
    const beforeClassChange = await reads();
    // Simulate the timer crossing its duration-class threshold while Zen is
    // open. The parent normally toggles this when remainingSeconds crosses 3600.
    await page.locator(".v2f-time").evaluate(element => element.classList.toggle("is-long"));
    await close();
    const classChangeReads = await reads() - beforeClassChange;
    assert(classChangeReads >= 1 && classChangeReads <= 2, "A changed duration class must invalidate the cached font size");
    console.log(JSON.stringify({ viewport: viewport.width, enterReads, resizeReads: afterResize - enterReads,
      exitReads, classChangeReads }));
    await context.close();
  }
} finally { await browser.close(); }
