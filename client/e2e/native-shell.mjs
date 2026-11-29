// Isolated native-mode UI regression. Uses guest IndexedDB only; no Firebase
// or production API requests are allowed. Run from client with:
// STUDYOS_E2E=isolated-local-only PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node e2e/native-shell.mjs
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "vite";

if (process.env.STUDYOS_E2E !== "isolated-local-only") throw Error("Isolated E2E opt-in required");
if (!process.env.PLAYWRIGHT_MODULE) throw Error("Set PLAYWRIGHT_MODULE to an installed Playwright module");
process.env.VITE_ANDROID_CLOUD_AUTH_ENABLED = "false";
const playwright = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const chromium = playwright.chromium ?? playwright.default.chromium;
const origin = "http://127.0.0.1:4178";
const server = await createServer({ mode: "android", server: { host: "127.0.0.1", port: 4178, strictPort: true } });
let browser;

try {
  await server.listen();
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === origin || ["blob:", "data:"].includes(url.protocol) ? route.continue() : route.abort("blockedbyclient");
  });
  await context.addInitScript(() => localStorage.setItem("studyos_theme", "cloud"));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await page.getByRole("button", { name: "Skip tour" }).click();
  await page.waitForURL(origin + "/app/dashboard");
  await page.locator(".ds-clean").waitFor();
  // First-run daily check-in is intentionally independent of route loading.
  await page.waitForTimeout(1200);
  const streak = page.locator(".sf2-close");
  if (await streak.isVisible()) await streak.click();
  const nav = page.getByRole("navigation", { name: "Mobile navigation" });
  function geometry() {
    return page.evaluate(() => {
      const header = document.querySelector(".native-workspace-bar").getBoundingClientRect();
      const bar = document.querySelector(".mobile-bottom-nav");
      const footer = bar.getBoundingClientRect();
      const main = document.getElementById("workspace-main");
      const viewport = main.getBoundingClientRect();
      return {
        height: innerHeight, windowScroll: scrollY, docHeight: document.scrollingElement.scrollHeight,
        header: [header.top, header.bottom], footer: [footer.top, footer.bottom, footer.height],
        main: [viewport.top, viewport.bottom, main.clientHeight, main.scrollHeight, main.scrollTop],
        background: getComputedStyle(bar).backgroundColor,
        inactive: getComputedStyle(bar.querySelector(".mobile-bottom-nav-item:not(.is-active)")).color,
        pill: getComputedStyle(bar.querySelector(".mobile-bottom-nav-item.is-active .mobile-bottom-nav-icon")).backgroundColor,
      };
    });
  }
  const first = await geometry();
  assert.equal(first.docHeight, first.height);
  assert.equal(first.header[0], 0);
  assert.equal(first.footer[1], first.height);
  assert(first.footer[2] <= 50 && first.footer[2] >= 48);
  assert.deepEqual(first.main.slice(0, 2), [first.header[1], first.footer[0]]);
  assert.notEqual(first.background, first.inactive);
  assert.equal(first.pill, "rgba(0, 0, 0, 0)");
  await page.mouse.move(200, 500);
  await page.mouse.wheel(0, 750);
  await page.waitForFunction(() => document.getElementById("workspace-main").scrollTop > 0);
  const scrolled = await geometry();
  assert.deepEqual(scrolled.header, first.header);
  assert.deepEqual(scrolled.footer, first.footer);
  assert.equal(scrolled.windowScroll, 0);
  await nav.getByRole("link", { name: "Tasks" }).click();
  await page.waitForURL(origin + "/app/tasks");
  await page.locator(".v2t-page").waitFor();
  assert.equal((await geometry()).main[4], 0);
  await nav.getByRole("link", { name: "Notes" }).click();
  await page.waitForURL(origin + "/app/notes");
  await page.locator(".n3-page").waitFor();
  await nav.getByRole("button", { name: "More navigation" }).click();
  await page.locator("dialog[open]").waitFor();
  const back = () => page.evaluate(() => window.dispatchEvent(new Event("studyos:native-back")));
  await back();
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  await back();
  await page.waitForURL(origin + "/app/tasks");
  await back();
  await page.waitForURL(origin + "/app/dashboard");
  await page.locator(".ds-clean").waitFor();
  await page.waitForFunction(() => document.getElementById("workspace-main").scrollTop > 0);
  assert.equal((await geometry()).windowScroll, 0);
  await back();
  assert.equal(page.url(), origin + "/app/dashboard");
  // Apply each palette without contacting the account or changing user data.
  for (const theme of ["dark", "light", "cloud", "rain", "stargaze", "ronin", "identity", "coffee"]) {
    await page.evaluate(async theme => (await import("/src/services/theme.js")).saveTheme(theme), theme);
    const g = await geometry();
    assert(g.footer[2] <= 50, theme);
    assert.notEqual(g.background, g.inactive, theme);
    assert.equal(g.windowScroll, 0, theme);
  }
  assert.deepEqual(errors, []);
  console.log("PASS: stationary native chrome, 49px navigation, theme colors, isolated scroll, Back and More");
} finally {
  await browser?.close();
  await server.close();
}
