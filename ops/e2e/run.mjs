import assert from "node:assert/strict";
import { chaosJourneys } from "./chaos.mjs";
import { suitePlan } from "./suite-plan.mjs";
import { guestDeckStorageJourney } from "./guestDeckStorage.mjs";
import { scheduledDatesJourney } from "./scheduledDates.mjs";
import { flashcardLibraryDraftJourney } from "./flashcardLibraryDraft.mjs";
import { flashcardDeckDeletionJourney } from "./flashcardDeckDeletion.mjs";
import { guestMigrationSnapshotJourney } from "./guestMigrationSnapshot.mjs";
import { guestFocusCompletionJourney } from "./guestFocusCompletion.mjs";
import { guestTaskUpdatesJourney } from "./guestTaskUpdates.mjs";
import { boundedTaskRenderingJourney } from "./boundedTaskRendering.mjs";
import { guestCalendarConflictsJourney } from "./guestCalendarConflicts.mjs";
import { offlineWorkspaceJourney } from "./offlineWorkspaceJourney.mjs";
import { documentStudyJourney } from "./documentStudyJourney.mjs";
import { examPlanJourney } from "./examPlanJourney.mjs";
import { guestNoteConflictsJourney } from "./guestNoteConflicts.mjs";
import { guestSubjectConflictsJourney } from "./guestSubjectConflicts.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.env.STUDYOS_E2E !== "isolated-local-only") throw Error("Isolated E2E opt-in required");
// Local/manual runs still exercise every journey by default. CI gives each
// suite its own Firebase emulator, MongoDB, backend, and Chromium process.
const suite = process.env.STUDYOS_E2E_SUITE ?? "all";
const selectedGroups = new Set(suitePlan(suite));
const enabled = group => selectedGroups.has(group);
if (!process.env.PLAYWRIGHT_MODULE) throw Error("Set PLAYWRIGHT_MODULE to the installed Playwright index.mjs");
const { chromium, devices } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const root = fileURLToPath(new URL("../../", import.meta.url));
const WEB = "http://127.0.0.1:5174";
const API = "http://127.0.0.1:5500";
const AUTH = "http://127.0.0.1:9099";
const STORE = "http://127.0.0.1:5560";
const ALLOWED = new Set([WEB, API, AUTH, STORE]);
const runId = randomUUID().slice(0, 8);
const secret = randomUUID();
const label = name => name + " " + runId;
const outputs = process.env.E2E_ARTIFACT_DIR;
const children = [];
const contexts = [];
let browser;

function start(script, ipc = false) {
  const child = spawn(process.execPath, [join(root, script)], {
    cwd: root, env: process.env, stdio: ipc ? ["ignore", "inherit", "inherit", "ipc"] : "inherit",
  });
  children.push(child);
  return child;
}
async function waitReady(url, validate = () => true) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (children.some(child => child.exitCode !== null)) throw Error("Isolated application process exited");
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000), redirect: "error" });
      if (response.ok && await validate(response)) return;
    } catch { /* start-up retry */ }
    await delay(500);
  }
  throw Error("Local test service never became ready: " + url);
}
async function stop(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  await Promise.race([exited, delay(8000, undefined, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}
const exact = (page, role, name) => page.getByRole(role, { name, exact: true });
const button = (page, name) => exact(page, "button", name);
async function visible(locator, timeout = 20_000) {
  await locator.waitFor({ state: "visible", timeout });
}
async function absent(locator) {
  await locator.waitFor({ state: "hidden", timeout: 20_000 });
}
async function responseFor(page, method, path, action, timeout = 25_000) {
  const waiting = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === API && response.request().method() === method && path.test(url.pathname);
  }, { timeout });
  const [response] = await Promise.all([waiting, action()]);
  assert(response.ok(), method + " " + path + " returned " + response.status());
  return response;
}
async function go(page, path, heading) {
  await page.goto(WEB + path, { waitUntil: "domcontentloaded" });
  await visible(page.getByRole("heading", { name: heading, exact: true }));
}
async function newPage(mobile = false, options = {}) {
  const context = await browser.newContext({
    ...(mobile ? devices["Pixel 7"] : { viewport: { width: 1440, height: 1000 } }),
    reducedMotion: "reduce", acceptDownloads: true, serviceWorkers: "block",
    ...options,
  });
  contexts.push(context);
  // Enforced independently from the test bundle's hardcoded endpoint settings.
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return ALLOWED.has(url.origin) || ["blob:", "data:"].includes(url.protocol)
      ? route.continue() : route.abort("blockedbyclient");
  });
  await context.routeWebSocket("**/*", ws => {
    const url = new URL(ws.url());
    if (url.protocol === "ws:" && url.hostname === "127.0.0.1" && url.port === "5500") ws.connectToServer();
    else ws.close({ code: 1008, reason: "Isolated E2E: external WebSocket blocked" });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  return { context, page };
}
const credentials = name => ({ name: label(name), email: name.toLowerCase() + "." + runId + "@example.invalid", secret });
async function openEmailForm(page, register) {
  await page.goto(WEB + "/get-started", { waitUntil: "domcontentloaded" });
  await visible(button(page, "Continue with Email"));
  await button(page, "Continue with Email").click();
  if (register) {
    await button(page, "Create account").click();
  }
}
async function fillEmailForm(page, account, register) {
  if (register) await page.getByPlaceholder("Your name").fill(account.name);
  await page.getByPlaceholder("you@example.com").fill(account.email);
  await page.locator('input[type="password"]').fill(account.secret);
}
async function emailForm(page, account, register) {
  await openEmailForm(page, register);
  await fillEmailForm(page, account, register);
  await button(page, register ? "Create Account" : "Sign In").click();
  await page.waitForURL(/\/app\//, { timeout: 30_000 });
  if (register) {
    const tour = page.getByRole("dialog", { name: "Welcome to StudyOS" });
    await visible(tour);
    await button(tour, "Skip tour").click();
    await absent(tour);
  }
  await visible(page.getByRole("main"));
}
async function signOut(page) {
  await go(page, "/app/settings", "Settings");
  await button(page, "Sign out").click();
  await visible(button(page, "Continue with Email"));
}
async function saveNote(page, title, body) {
  const editor = page.locator('[contenteditable="true"][aria-label="Note content"]');
  await visible(editor);
  // Wait for the real successful server save instead of only an optimistic label.
  const saved = responseFor(page, "PUT", /^\/api\/notes\/[^/]+$/, async () => {
    await page.getByRole("textbox", { name: "Note title" }).fill(title);
    await editor.fill(body);
    await button(page, "Save note").click();
  });
  await saved;
  await visible(page.getByText("Saved", { exact: true }).first());
}
async function focusStyle(locator) {
  return locator.evaluate(node => {
    const style = getComputedStyle(node);
    return { outline: style.outlineStyle, width: style.outlineWidth,
      offset: style.outlineOffset, shadow: style.boxShadow, border: style.borderColor };
  });
}
async function assertCleanTaskFocus(page, mobile = false) {
  const title = page.getByRole("textbox", { name: "Task title", exact: true });
  const field = page.locator(".add-task-title-field");
  const before = await focusStyle(field);
  if (mobile) await title.tap();
  else await title.click();
  for (const control of [title, field]) {
    const style = await focusStyle(control);
    assert.equal(style.outline, "none", "Text entry must not have an outline");
    assert.equal(style.shadow, "none", "Text entry must not have a focus glow");
  }
  assert.notEqual((await focusStyle(field)).border, before.border, "Focused field must retain a visible border");
  if (!mobile) {
    await page.keyboard.press("Tab");
    const current = page.locator(":focus");
    assert.equal(await current.getAttribute("aria-label"), "Toggle task details");
    const style = await focusStyle(current);
    assert.equal(style.outline, "solid");
    assert.equal(style.width, "1px");
    assert.equal(style.offset, "-1px", "Keyboard indicator stays within the button");
    await page.emulateMedia({ forcedColors: "active" });
    assert.equal((await focusStyle(current)).width, "2px", "High contrast mode retains a clear indicator");
    await page.emulateMedia({ forcedColors: "none" });
  }
}
async function assertNoOverflow(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    "Page has horizontal viewport overflow");
}
async function screenshotFailures() {
  if (!outputs) return;
  await mkdir(outputs, { recursive: true });
  for (const [i, context] of contexts.entries()) {
    for (const [j, page] of context.pages().entries()) {
      if (!page.isClosed()) await page.screenshot({ path: join(outputs, "failure-" + i + "-" + j + ".png"), timeout: 5000 }).catch(() => {});
    }
  }
}

async function landingJourney() {
  for (const mobile of [false, true]) {
    const { context, page } = await newPage(mobile);
    await go(page, "/", "Your study workspace.");
    const controls = page.getByRole("group", { name: "Choose a study workflow step" });
    const preview = page.locator("#study-workflow-preview");
    const steps = [
      ["Plan", "StudyOS Tasks page with priorities, subjects and deadlines"],
      ["Focus", "StudyOS Focus page with the study timer and session controls"],
      ["Review", "StudyOS Progress page with focus trends and study analytics"],
      ["Compete", "StudyOS Leaderboard showing weekly student rankings"],
    ];
    assert.equal(await button(controls, "Plan").getAttribute("aria-pressed"), "true");
    for (const [name, alt] of steps) {
      const control = button(controls, name);
      if (mobile) await control.tap();
      else {
        await control.focus();
        await control.press("Enter");
      }
      assert.equal(await control.getAttribute("aria-pressed"), "true");
      assert.equal(await controls.locator('[aria-pressed="true"]').count(), 1);
      const image = preview.getByRole("img", { name: alt, exact: true });
      await visible(image);
      await image.evaluate(img => img.decode());
      assert(await image.evaluate(img => img.naturalWidth > 0), "Workflow screenshot failed to load");
      await assertNoOverflow(page);
    }
    assert.equal(await page.locator(".marketing-home .marketing-kicker, .marketing-home .marketing-eyebrow, .marketing-hero-orbit").count(), 0);
    await button(page, "Use light theme").click();
    assert(await page.locator("html").evaluate(node => node.classList.contains("light-theme")));
    await assertNoOverflow(page);
    await button(page, "Use dark theme").click();
    assert(!(await page.locator("html").evaluate(node => node.classList.contains("light-theme"))));
    assert.equal(await page.getByRole("link", { name: "Privacy Policy", exact: true }).getAttribute("href"), "/privacy");
    assert.equal(await page.getByRole("link", { name: "Terms & Conditions", exact: true }).getAttribute("href"), "/terms");
    assert.equal(await page.getByRole("link", { name: /Free exam planner/ }).getAttribute("href"), "/comeback");
    await exact(page, "link", "Explore features").click();
    await page.waitForURL(/#features$/);
    await visible(exact(page, "heading", "Tools for everyday study."));
    const footer = page.locator("footer.marketing-footer");
    assert.equal(await footer.getByRole("link", { name: "Study Rooms", exact: true }).getAttribute("href"), "/help#study-rooms");
    assert.equal(await footer.getByRole("link", { name: "Cookie & Analytics Preferences", exact: true }).getAttribute("href"), "/privacy#analytics-preferences");
    assert.equal(await footer.getByRole("link", { name: "System Status", exact: true }).getAttribute("href"), "/status");
    const featureRequest = footer.getByRole("link", { name: "Request a Feature", exact: true });
    const featureURL = new URL(await featureRequest.getAttribute("href"));
    assert.equal(featureURL.origin + featureURL.pathname, "https://github.com/Vaibh37/Studyos/issues/new");
    assert.equal(featureURL.searchParams.get("title"), "Feature request: ");
    assert.equal(await featureRequest.getAttribute("target"), "_blank");
    assert(!(await footer.innerText()).includes("All systems operational"));
    await exact(footer, "link", "Study Rooms").click();
    await visible(exact(page, "heading", "Help Center"));
    await visible(page.locator("#study-rooms"));
    await assertNoOverflow(page);
    await exact(page.locator("footer"), "link", "Cookie & Analytics Preferences").click();
    await visible(exact(page, "heading", "Privacy Policy"));
    await visible(exact(page, "button", "Enable analytics"));
    await exact(page.locator("footer"), "link", "Changelog").click();
    await visible(exact(page, "heading", "Changelog"));
    await visible(exact(page, "heading", "Study Rooms V2"));
    await assertNoOverflow(page);
    await exact(page.locator("footer"), "link", "System Status").click();
    await visible(exact(page, "heading", "System Status"));
    await visible(exact(page, "heading", "Service checks"));
    await visible(exact(page, "button", "Load history"));
    await assertNoOverflow(page);
    await context.close();
  }
  console.log("PASS public landing walkthrough, screenshot loading, theme, links and responsive layout");
}

async function comebackJourney() {
  for (const mobile of [false, true]) {
    const { context, page } = await newPage(mobile, mobile ? {} : { viewport: { width: 1280, height: 720 } });
    const requests = [];
    page.on("request", request => requests.push(request.url()));
    try {
      await page.goto(WEB + "/comeback?utm_source=example", { waitUntil: "domcontentloaded" });
      await visible(page.getByRole("heading", { name: "Academic comeback." }));
      await page.evaluate(() => document.fonts.ready);
      const assertDesktopFit = async () => {
        if (!mobile) assert(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1),
          "Comeback calculator must fit a laptop viewport without page scrolling");
      };
      await assertDesktopFit();
      const dateTrigger = page.locator("#date-trigger");
      const calendar = page.getByRole("dialog", { name: "Choose exam date" });
      await dateTrigger.click();
      await visible(calendar);
      const firstDate = page.locator("#date-calendar button[data-date][tabindex='0']");
      await firstDate.press("ArrowRight");
      await page.keyboard.press("Enter");
      await absent(calendar);
      assert.equal(await dateTrigger.getAttribute("aria-expanded"), "false");
      await dateTrigger.click();
      await visible(calendar);
      await page.keyboard.press("Escape");
      await absent(calendar);
      await assertDesktopFit();
      await button(page, "Try an example").click();
      await visible(page.locator("#result"));
      assert.equal(await page.locator("#days").innerText(), "14");
      assert.equal(await page.locator("#coverage").innerText(), "6/6");
      assert.equal(await page.locator("#hours").innerText(), "28h");
      assert.equal(await page.locator("#schedule > li").count(), 14);
      await assertDesktopFit();
      if (!mobile) assert(await page.locator("#schedule").evaluate(node => node.scrollHeight > node.clientHeight),
        "Long plans must scroll inside the schedule");
      await assertNoOverflow(page);
      const planDownload = page.waitForEvent("download");
      await button(page, "Download plan").click();
      const planPath = await (await planDownload).path();
      assert.match(await readFile(planPath, "utf8"), /Algebra/);
      const cardDownload = page.waitForEvent("download");
      await button(page, "Download share card").click();
      const cardPath = await (await cardDownload).path();
      assert.equal((await readFile(cardPath)).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      const exam = page.locator("#exam-date");
      await dateTrigger.click();
      await visible(calendar);
      await button(page, "Tomorrow").click();
      await absent(calendar);
      assert.equal(await exam.inputValue(), await exam.getAttribute("min"));
      await page.locator("#daily-hours").fill("0.25");
      await page.locator("#topics").fill("A\nB\n<img src=x onerror=alert(1)>");
      await absent(page.locator("#result"));
      await button(page, "Generate my comeback plan").click();
      await visible(page.locator("#warning"));
      assert.equal(await page.locator("#coverage").innerText(), "1/3");
      assert.match(await page.locator("#warning").innerText(), /<img src=x onerror=alert\(1\)>/);
      assert.equal(await page.locator("#warning img").count(), 0);
      assert.equal(await page.getByRole("link", { name: /Start studying with StudyOS/ }).getAttribute("href"), "/get-started");
      assert(requests.every(url => url.startsWith(WEB + "/") || url.startsWith("blob:")), "Calculator must not send inputs to any service");
      await assertNoOverflow(page);
    } finally { await context.close(); }
  }
  console.log("PASS public comeback calculator, capacity warnings, local-only content and exports");
}

async function onboardingJourney() {
  for (const mobile of [false, true]) {
    const { context, page } = await newPage(mobile);
    await page.addInitScript(() => {
      window.__worldBackdropGradients = 0;
      const linear = CanvasRenderingContext2D.prototype.createLinearGradient;
      CanvasRenderingContext2D.prototype.createLinearGradient = function (x0, y0, x1, y1) {
        // The opaque vertical backdrop's geometry is unique to its fixed layer.
        if (this.canvas.classList.contains("journey-world") &&
            x0 === 0 && y0 === 0 && x1 === 0 && y1 === this.canvas.clientHeight) {
          window.__worldBackdropGradients++;
        }
        return linear.call(this, x0, y0, x1, y1);
      };
    });
    await page.goto(WEB + "/get-started", { waitUntil: "domcontentloaded" });
    await button(page, "Continue as Guest").click();
    const tour = page.locator(".workspace-tour");
    await visible(tour.getByRole("heading", { name: "Welcome to StudyOS" }));
    await visible(tour.getByText("Practice environment · Nothing is saved to your study records"));
    const world = tour.locator("canvas.journey-world");
    await visible(world);
    assert.equal(await world.getAttribute("aria-hidden"), "true", "Motion scenery must be decorative");
    const scenery = await world.evaluateHandle(node => node);
    // Reduced motion must retain a real, stationary illustration, not a blank
    // stage. Read a small sample rather than an expensive full canvas export.
    const worldSample = () => world.evaluate(node => {
      const ctx = node.getContext("2d");
      return Array.from(ctx.getImageData(Math.floor(node.width / 3), Math.floor(node.height / 3), 16, 16).data);
    });
    await page.waitForFunction(() => {
      const node = document.querySelector("canvas.journey-world");
      return node && node.getContext("2d")?.getImageData(Math.floor(node.width / 3), Math.floor(node.height / 3), 1, 1).data[0] > 0;
    });
    const still = await worldSample();
    assert(still.some((value, i) => i % 4 !== 3 && value > 0), "Cinematic stage must render");
    await delay(200);
    assert.deepEqual(await worldSample(), still, "Reduced-motion scenery must remain stationary");
    const backdropCount = await page.evaluate(() => window.__worldBackdropGradients);
    assert(backdropCount > 0, "Initial fixed backdrop gradient must be created");
    assert(await page.locator(".app-shell-v2").evaluate(node => node.inert), "Tour must make the workspace inert");
    assert.equal(await page.locator(".sf2-stage").count(), 0, "Streak celebration must not cover the tour");
    await assertNoOverflow(page);
    await button(tour, "Review one topic To do").click();
    assert.equal(await button(tour, "Review one topic Done").getAttribute("aria-pressed"), "true");
    await tour.getByRole("textbox", { name: "Practice task title" }).fill("Practice test");
    await button(tour, "Add practice task").click();
    await button(tour, "Practice test To do").click();
    await visible(tour.getByText("2 tasks checked off. That's progress."));
    assert.equal(await page.evaluate(() => window.__worldBackdropGradients), backdropCount,
      "Task practice redraws must reuse fixed gradients");
    await button(tour, "Continue").click();
    await visible(tour.getByRole("heading", { name: "Find your focus" }));
    await visible(tour.getByText("Sign in to join live rooms.", { exact: false }));
    assert(await world.evaluate((node, previous) => node === previous, scenery), "Scene cuts must preserve the continuous world canvas");
    await button(tour, "Start practice").click();
    await delay(1250);
    await button(tour, "Pause").click();
    await visible(tour.getByText("Paused", { exact: true }));
    const remaining = await tour.getByRole("timer").textContent();
    await delay(600);
    assert.equal(await tour.getByRole("timer").textContent(), remaining, "Paused timer must not advance");
    await button(tour, "Resume").click();
    await visible(tour.getByText("Session complete", { exact: true }), 7000);
    assert.equal(await page.evaluate(() => window.__worldBackdropGradients), backdropCount,
      "Timer updates must reuse fixed gradients");
    await button(tour, "Back").click();
    await visible(tour.getByRole("heading", { name: "Welcome to StudyOS" }));
    await visible(tour.getByText("2 tasks checked off. That's progress."));
    await button(tour, "Continue").click();
    await visible(tour.getByText("Session complete", { exact: true }));
    await button(tour, "Continue").click();
    await visible(tour.getByRole("heading", { name: "See how far you've come" }));
    assert.equal(await tour.getByRole("progressbar", { name: "Tour progress" }).getAttribute("aria-valuenow"), "3");
    assert.equal(await tour.locator(".journey-result-face strong").textContent(), "2/2");
    assert(await world.evaluate((node, previous) => node === previous, scenery), "Recap must reuse the same visual world");
    await scenery.dispose();
    await button(tour, "Focus 5s").click();
    assert.equal(await tour.locator(".journey-result-face strong").textContent(), "5s");
    await visible(tour.getByText("Your guest study data stays in this browser.", { exact: false }));
    if (!mobile) {
      const previous = await world.evaluate(node => ({ width: node.width, height: node.height }));
      await page.setViewportSize({ width: 1120, height: 860 });
      await page.waitForFunction(({ previous, backdropCount }) => {
        const node = document.querySelector("canvas.journey-world");
        return node && (node.width !== previous.width || node.height !== previous.height) &&
          window.__worldBackdropGradients > backdropCount;
      }, { previous, backdropCount });
      assert((await worldSample()).some((value, i) => i % 4 !== 3 && value > 0),
        "Resized scenery must rebuild the fixed lights and remain visible");
    }
    await assertNoOverflow(page);
    await button(tour, "Done").click();
    await absent(tour);
    assert.equal(await page.evaluate(() => localStorage.getItem("studyos_onboarding_v1:guest")), "completed");
    const practiceCounts = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      });
      try {
        return await Promise.all(["tasks", "studySessions"].map(name => new Promise((resolve, reject) => {
          const request = db.transaction(name).objectStore(name).count();
          request.onsuccess = () => resolve(request.result);
          request.onerror = reject;
        })));
      } finally { db.close(); }
    });
    assert.deepEqual(practiceCounts, [0, 0], "Practice activity must never be saved as real study data");
    await page.reload({ waitUntil: "domcontentloaded" });
    await visible(page.getByRole("main"));
    await absent(tour);
    await page.goto(WEB + "/app/settings?section=general", { waitUntil: "domcontentloaded" });
    await button(page, "Replay tour").click();
    await visible(tour);
    if (mobile) await button(tour, "Skip tour").tap();
    else await page.keyboard.press("Escape");
    await absent(tour);
    await visible(button(page, "Replay tour"));
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Replay tour");
    await context.close();
  }
  console.log("PASS interactive guest first-run tour, task practice, live timer, recap, isolated practice data, dismissal, replay and completion");
}

async function existingGuestOnboardingJourney() {
  const { context, page } = await newPage();
  try {
    const stores = ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks"];
    await page.addInitScript(names => {
      window.__guestEligibilityReads = [];
      for (const operation of ["getAll", "get", "openCursor", "count"]) {
        const original = IDBObjectStore.prototype[operation];
        IDBObjectStore.prototype[operation] = function (...args) {
          if (names.includes(this.name) || this.name === "flashcardDeckSummaries") {
            window.__guestEligibilityReads.push([operation, this.name]);
          }
          return original.apply(this, args);
        };
      }
    }, stores);
    const fixture = WEB + "/__guest_onboarding_fixture";
    await page.route(fixture, route => route.fulfill({
      contentType: "text/html", body: "<!doctype html><title>Guest data fixture</title>",
    }));
    await page.goto(fixture);
    // Simulate a guest who returns with IndexedDB intact but onboarding
    // localStorage missing (for example, after clearing site preferences).
    await page.evaluate(async names => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db", 2);
        request.onupgradeneeded = () => {
          for (const name of names) request.result.createObjectStore(name, { keyPath: "_id" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const timestamp = new Date().toISOString();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["notes", "flashcardDecks"], "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          for (let i = 0; i < 30; i++) {
            tx.objectStore("notes").put({
              _id: "note-" + i, title: "Existing note " + i,
              content: "Study material ".repeat(10_000), createdAt: timestamp, updatedAt: timestamp,
            });
            tx.objectStore("flashcardDecks").put({
              _id: "deck-" + i, name: "Existing deck " + i, createdAt: timestamp, updatedAt: timestamp,
              revision: 0,
              cards: Array.from({ length: 100 }, (_, j) => ({
                id: "card-" + j, front: "Question ".repeat(100), back: "Answer ".repeat(100),
                stage: "new", dueAt: 0, reviews: 0, lapses: 0,
              })),
            });
          }
        });
      } finally { db.close(); }
    }, stores);
    await page.goto(WEB + "/get-started", { waitUntil: "domcontentloaded" });
    await button(page, "Continue as Guest").click();
    await page.waitForFunction(() => localStorage.getItem("studyos_onboarding_v1:guest") === "dismissed");
    await visible(page.getByRole("heading", { name: "Today's focus", exact: true }));
    await absent(page.locator(".workspace-tour"));
    const reads = await page.evaluate(() => window.__guestEligibilityReads);
    assert.deepEqual(reads.filter(([operation]) => operation === "count").map(([, name]) => name).sort(),
      [...stores].sort(), "Eligibility must count each primary store exactly once");
    assert.deepEqual(reads.filter(([operation, name]) => operation !== "count" &&
      ["notes", "subjects", "flashcardDecks", "flashcardDeckSummaries"].includes(name)), [],
    "Existing private note and card contents must not be read to check tour eligibility");
    assert.deepEqual(reads.filter(([operation, name]) => operation === "getAll" &&
      ["tasks", "events", "studySessions"].includes(name)).map(([, name]) => name).sort(),
      ["events", "studySessions", "tasks"], "Only Dashboard's own three full reads should remain");
    // Check the source records are still present and the legacy decks were not
    // backfilled or rewritten just for the first-run eligibility check.
    const contents = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const tx = db.transaction(["notes", "flashcardDecks", "flashcardDeckSummaries"]);
        const read = (name, method, ...args) => new Promise((resolve, reject) => {
          const request = tx.objectStore(name)[method](...args);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const [note, deck, summaries] = await Promise.all([
          read("notes", "get", "note-0"), read("flashcardDecks", "get", "deck-0"),
          read("flashcardDeckSummaries", "count"),
        ]);
        return { note: note.content.length, cards: deck.cards.length, summaries };
      } finally { db.close(); }
    });
    assert.deepEqual(contents, { note: 150_000, cards: 100, summaries: 0 });
    console.log("PASS retained guest libraries suppress onboarding without cloning existing note/card records");
  } finally { await context.close(); }
}

async function privacyJourney() {
  const { context, page } = await newPage(true);
  await go(page, "/privacy", "Privacy Policy");
  const measurement = page.locator("script[data-sdkn]");
  assert.equal(await measurement.count(), 0, "Analytics loaded before consent");
  await visible(page.getByText("Optional public-site analytics are disabled in this browser."));
  await button(page, "Enable analytics").click();
  await visible(page.getByText("Optional public-site analytics are enabled in this browser."));
  await measurement.waitFor({ state: "attached" });
  assert.equal(await page.evaluate(() => localStorage.getItem("studyos_optional_analytics_v1")), "allow");
  await button(page, "Disable analytics").click();
  await visible(page.getByText("Optional public-site analytics are disabled in this browser."));
  await page.reload({ waitUntil: "domcontentloaded" });
  await visible(page.getByText("Optional public-site analytics are disabled in this browser."));
  assert.equal(await measurement.count(), 0, "Analytics loaded after withdrawal");
  await assertNoOverflow(page);
  await go(page, "/nonexistent-privacy-test-page", "Page not found");
  assert.equal(await page.locator('meta[name="robots"]').getAttribute("content"), "noindex, follow");
  await assertNoOverflow(page);
  await page.getByRole("link", { name: "Return to StudyOS" }).click();
  await page.waitForURL(WEB + "/");
  await context.close();
  const privateVisit = await newPage(true);
  try {
    await privateVisit.context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      localStorage.setItem("studyos_optional_analytics_v1", "allow");
    });
    await go(privateVisit.page, "/app/tasks", "Tasks");
    assert.equal(await privateVisit.page.locator("script[data-sdkn]").count(), 0,
      "Public analytics must not load on a private route even with consent");
    const assets = await privateVisit.page.evaluate(() => performance.getEntriesByType("resource").map(entry => entry.name));
    assert(!assets.some(url => /\/assets\/OptionalAnalytics-[^/]+\.js(?:\?|$)/.test(url)),
      "Workspace must not request the public analytics controller");
    await go(privateVisit.page, "/privacy", "Privacy Policy");
    await privateVisit.page.locator("script[data-sdkn]").waitFor({ state: "attached" });
  } finally { await privateVisit.context.close(); }
  console.log("PASS mobile privacy controls, preference persistence, public-only analytics loading and page-not-found recovery");
}

async function flashcardClockJourney() {
  const { context, page } = await newPage();
  try {
    // This synthetic guest clock never touches the authenticated scheduler.
    await page.clock.install({ time: new Date("2026-11-30T12:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__fullDeckReads = [];
      for (const operation of ["get", "getAll", "openCursor"]) {
        const original = IDBObjectStore.prototype[operation];
        IDBObjectStore.prototype[operation] = function (...args) {
          if (this.name === "flashcardDecks") window.__fullDeckReads.push(operation);
          return original.apply(this, args);
        };
      }
    });
    // Seed a real version-2 database before StudyOS opens it. Upgrading should
    // leave all source records untouched and populate summaries lazily.
    await page.route(WEB + "/__guest_flashcard_fixture", route => route.fulfill({
      contentType: "text/html", body: "<!doctype html><title>Guest fixture</title>",
    }));
    await page.goto(WEB + "/__guest_flashcard_fixture");
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db", 2);
        request.onupgradeneeded = () => {
          for (const name of ["tasks", "subjects", "notes", "events", "studySessions", "flashcardDecks"]) {
            request.result.createObjectStore(name, { keyPath: "_id" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const now = Date.now();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("flashcardDecks", "readwrite");
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.objectStore("flashcardDecks").put({
            _id: "clock-fixture", name: "Scheduled fixture", language: "", revision: 0,
            createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
            cards: [
              { id: "one", front: "First", back: "Answer", reading: "alpha", example: "", stage: "learning", dueAt: now + 60_000, interval: 60_000, reviews: 1, lapses: 0, lastReviewedAt: now },
              { id: "two", front: "Second", back: "Another", reading: "beta", example: "", stage: "learning", dueAt: now + 90_000, interval: 90_000, reviews: 1, lapses: 0, lastReviewedAt: now },
            ],
          });
        });
      } finally { db.close(); }
    });
    await go(page, "/app/flashcards", "Flashcards");
    const row = page.locator(".fc-deck-row").filter({ hasText: "Scheduled fixture" });
    await visible(row);
    assert.equal(await row.locator(".fc-deck-stats strong").first().textContent(), "0");
    assert.deepEqual(await page.evaluate(() => window.__fullDeckReads), ["get"], "Version-2 deck was backfilled exactly once");
    await page.reload({ waitUntil: "domcontentloaded" });
    await visible(row);
    assert.deepEqual(await page.evaluate(() => window.__fullDeckReads), [], "Cached library does not clone card bodies");
    await page.clock.fastForward(61_000);
    await page.waitForFunction(() => document.querySelector(".fc-deck-stats strong")?.textContent === "1");
    assert.deepEqual(await page.evaluate(() => window.__fullDeckReads), [], "Due-boundary refresh does not clone card bodies");
    await row.locator(".fc-deck-main").click();
    await visible(page.locator(".fc-card-row").filter({ hasText: "Second" }).getByText("In 1m", { exact: true }));
    await page.getByRole("searchbox", { name: "Search cards" }).fill(" ALPHA ");
    assert.equal(await page.locator(".fc-card-row").count(), 1);
    await visible(page.locator(".fc-card-row").getByText("First", { exact: true }));
    await page.getByRole("searchbox", { name: "Search cards" }).fill("");
    // A clock-driven status change must preserve an active edit draft.
    await button(page, "Edit Second").click();
    const answer = page.getByRole("textbox", { name: "Answer", exact: true });
    await answer.fill("Unsaved answer");
    await page.clock.fastForward(31_000);
    await visible(page.locator(".fc-card-row").filter({ hasText: "Second" }).getByText("Due", { exact: true }));
    await visible(page.getByRole("heading", { name: "2 cards ready", exact: true }));
    assert.equal(await answer.inputValue(), "Unsaved answer");
    await button(page, "Cancel").click();
    await button(page, "Edit Second").click();
    assert.equal(await answer.inputValue(), "Another");
    await answer.fill("Edited answer");
    await button(page, "Save").click();
    await visible(page.locator(".fc-card-row").filter({ hasText: "Second" }).locator(".fc-card-answer").filter({ hasText: "Edited answer" }));
    await button(page, "Edit Second").click();
    assert.equal(await answer.inputValue(), "Edited answer");
    await button(page, "Cancel").click();
    await button(page, "Start review").click();
    await visible(page.locator(".fc-review-front"));
    assert.equal(await page.locator(".fc-review-front").textContent(), "First");
    await page.clock.fastForward(30_000);
    await page.getByRole("button", { name: /^Show answer/ }).click();
    await visible(page.locator(".fc-answer"));
    assert.equal(await page.locator(".fc-answer").textContent(), "Answer");
    // The compact summary must reflect edits and reviews, not just the first read.
    await page.keyboard.press("4");
    await visible(page.locator(".fc-review-front").getByText("Second", { exact: true }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await visible(row);
    assert.equal(await row.locator(".fc-deck-stats strong").first().textContent(), "1");
    assert.deepEqual(await page.evaluate(() => window.__fullDeckReads), [], "Updated summaries persist across reload");
    console.log("PASS version-2 flashcard upgrade, body-free due/library refresh, indexed search and stable active review");
  } finally { await context.close(); }
}

async function focusHistoryJourney() {
  const { context, page } = await newPage(false, { timezoneId: "UTC" });
  try {
    // Use only isolated guest records; never seed server-verified study time.
    await page.clock.install({ time: new Date("2026-11-30T12:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__focusHistoryDateFormats = 0;
      for (const method of ["toLocaleDateString", "toLocaleTimeString"]) {
        const original = Date.prototype[method];
        Date.prototype[method] = function (locale, options) {
          if (locale === "en-IN" && options?.hour === "2-digit" && options?.minute === "2-digit") {
            window.__focusHistoryDateFormats++;
          }
          return original.call(this, locale, options);
        };
      }
      const originalFormat = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format");
      Object.defineProperty(Intl.DateTimeFormat.prototype, "format", {
        ...originalFormat,
        get() {
          const format = originalFormat.get.call(this);
          const { locale, hour, minute } = this.resolvedOptions();
          if (locale !== "en-IN" || hour !== "2-digit" || minute !== "2-digit") return format;
          return (...args) => {
            window.__focusHistoryDateFormats++;
            return format(...args);
          };
        },
      });
    });
    await go(page, "/app/focus", "Focus");
    await visible(page.getByText("No study sessions yet", { exact: true }));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("studySessions", "readwrite");
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          for (let i = 0; i < 60; i++) {
            const endedAt = new Date(Date.now() - (i + 1) * 3_600_000).toISOString();
            tx.objectStore("studySessions").put({
              _id: "focus-history-" + i, subjectName: "History " + i,
              plannedMinutes: 25, durationSeconds: 1200, endedAt,
              startedAt: new Date(Date.parse(endedAt) - 1_200_000).toISOString(),
              createdAt: endedAt, updatedAt: endedAt,
            });
          }
        });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const rows = page.locator(".v2f-history-item");
    await visible(rows.first());
    assert.equal(await rows.count(), 3);
    await button(page, "View all").click();
    assert.equal(await rows.count(), 60);
    assert(await page.evaluate(() => window.__focusHistoryDateFormats) >= 60,
      "The date-format probe must observe the expanded history");
    const first = rows.first();
    await visible(first.getByText("History 0", { exact: true }));
    assert.match(await first.locator(".v2f-history-copy span").textContent(), /^Today · /);
    const historyFixture = await context.storageState({ indexedDB: true });

    // Move the calendar close to midnight before starting a real guest timer.
    await page.clock.setSystemTime(new Date("2026-11-30T23:59:00Z"));
    await page.getByRole("spinbutton", { name: "Custom duration in minutes" }).fill("2");
    await button(page, "Start focus").click();
    await visible(button(page, "Pause"));
    await page.clock.runFor(1100);
    const shown = await page.locator(".v2f-time").textContent();
    await page.evaluate(() => { window.__focusHistoryDateFormats = 0; });
    await page.clock.runFor(8000);
    assert.notEqual(await page.locator(".v2f-time").textContent(), shown, "Countdown did not advance");
    assert.equal(await page.evaluate(() => window.__focusHistoryDateFormats), 0,
      "Unchanged Focus history reformatted dates on countdown ticks");

    await button(first, "Session actions").click();
    await visible(button(first, "Delete session"));
    await page.clock.runFor(1500);
    await visible(button(first, "Delete session"));
    await page.keyboard.press("Escape");
    await absent(button(first, "Delete session"));
    // The memoized list must invalidate at the next local day, not keep
    // yesterday's Today label throughout a running timer.
    await page.clock.runFor(55_000);
    assert.doesNotMatch(await first.locator(".v2f-history-copy span").textContent(), /^Today · /);
    await button(first, "Session actions").click();
    await button(first, "Delete session").click();
    const dialog = page.getByRole("dialog", { name: "Delete session?", exact: true });
    await visible(dialog.getByText("History 0", { exact: true }));
    await button(dialog, "Delete session").click();
    await visible(rows.first().getByText("History 1", { exact: true }));
    assert.equal(await rows.count(), 59);
    await button(page, "Show less").click();
    assert.equal(await rows.count(), 3);
    await visible(button(page, "Pause"));
    console.log("PASS Focus countdown skips unchanged expanded history, refreshes midnight labels, preserves actions and deletes the correct guest session");

    const mobileHistory = await newPage(true, { storageState: historyFixture, timezoneId: "UTC" });
    try {
      const mobilePage = mobileHistory.page;
      await go(mobilePage, "/app/focus", "Focus");
      await button(mobilePage, "Focus history").click();
      const history = mobilePage.getByRole("region", { name: "Study history", exact: true });
      const mobileRows = history.locator(".v2f-history-item");
      await button(history, "View all").click();
      assert.equal(await mobileRows.count(), 60);
      const secondLastAction = button(mobileRows.nth(58), "Session actions");
      const lastAction = button(mobileRows.last(), "Session actions");
      await secondLastAction.focus();
      await mobilePage.keyboard.press("Tab");
      assert(await lastAction.evaluate(element => element === document.activeElement));
      const close = button(mobilePage, "Close Focus panel");
      await mobilePage.keyboard.press("Tab");
      assert(await close.evaluate(element => element === document.activeElement));
      await mobilePage.keyboard.press("Shift+Tab");
      assert(await lastAction.evaluate(element => element === document.activeElement));
      await mobilePage.keyboard.press("Enter");
      await button(mobileRows.last(), "Delete session").click({ trial: true });
      console.log("PASS mobile Focus keeps distant session actions reachable and clickable by keyboard");
    } finally { await mobileHistory.context.close(); }
  } finally { await context.close(); }
}

async function calendarGridJourney() {
  const { context, page } = await newPage(false, { timezoneId: "UTC" });
  try {
    await page.clock.install({ time: new Date("2026-11-15T12:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__calendarDateFormats = 0;
      const isCalendarDate = (locale, options) => locale === "en-IN" && options?.weekday === "long" &&
        options?.month === "long" && options?.year === "numeric" && options?.day === "numeric";
      const original = Date.prototype.toLocaleDateString;
      Date.prototype.toLocaleDateString = function (locale, options) {
        if (isCalendarDate(locale, options)) {
          window.__calendarDateFormats++;
        }
        return original.call(this, locale, options);
      };
      const originalFormat = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format");
      Object.defineProperty(Intl.DateTimeFormat.prototype, "format", {
        ...originalFormat,
        get() {
          const format = originalFormat.get.call(this);
          const options = this.resolvedOptions();
          if (!isCalendarDate(options.locale, options)) return format;
          return (...args) => {
            window.__calendarDateFormats++;
            return format(...args);
          };
        },
      });
    });
    await go(page, "/app/calendar", "Calendar");
    await visible(page.getByText("Nothing scheduled", { exact: true }));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["events", "studySessions"], "readwrite");
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.objectStore("events").put({ _id: "calendar-event", title: "Existing exam", date: "2026-11-16", type: "exam" });
          tx.objectStore("studySessions").put({
            _id: "calendar-session", subjectName: "Math", plannedMinutes: 25, durationSeconds: 1200,
            startedAt: "2026-11-16T12:00:00Z", endedAt: "2026-11-16T12:20:00Z",
          });
        });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const grid = page.locator(".v2c-grid");
    const day = button(grid, "Monday, 16 November 2026, 1 scheduled, 20m focused");
    await visible(day);
    assert.equal(await grid.locator(".v2c-day").count(), 35);
    assert.equal(await day.locator(".v2c-event-dot.is-exam").count(), 1);
    assert(await page.evaluate(() => window.__calendarDateFormats > 0), "Date formatting probe did not observe a rendered grid");
    await button(page.locator(".v2c-header"), "Add event").click();
    const title = page.getByRole("textbox", { name: "Event title", exact: true });
    await visible(title);
    await page.evaluate(() => { window.__calendarDateFormats = 0; });
    for (let i = 1; i <= 12; i++) await title.fill("Quarterly assessment".slice(0, i));
    const formats = await page.evaluate(() => window.__calendarDateFormats);
    // Only the two selected-date/form labels can format during a title edit.
    assert(formats <= 24, "Unchanged calendar grid reformatted dates during typing: " + formats);

    await day.click();
    assert.equal(await day.getAttribute("aria-pressed"), "true");
    assert.equal(await day.getAttribute("tabindex"), "0");
    await page.evaluate(() => { window.__calendarDateFormats = 0; });
    await day.press("ArrowRight");
    const following = button(grid, "Tuesday, 17 November 2026, 0 scheduled, 0m focused");
    assert(await following.evaluate(el => document.activeElement === el));
    assert.equal(await following.getAttribute("tabindex"), "0");
    assert.equal(await following.getAttribute("aria-pressed"), "false");
    assert.equal(await day.getAttribute("aria-pressed"), "true");
    assert(await page.evaluate(() => window.__calendarDateFormats <= 4),
      "Moving keyboard focus reformatted unchanged calendar cells");
    await following.press("Enter");
    assert.equal(await following.getAttribute("aria-pressed"), "true");
    await visible(button(page, "Event date: 17 Nov 2026"));
    await title.fill("New calendar fixture");
    await button(page.locator(".v2c-form"), "Add event").click();
    await visible(page.getByText("New calendar fixture", { exact: true }));
    const savedDay = button(grid, "Tuesday, 17 November 2026, 1 scheduled, 0m focused");
    await visible(savedDay);
    assert.equal(await savedDay.getAttribute("aria-pressed"), "true");

    await button(page, "Edit New calendar fixture").click();
    await day.click();
    await visible(button(page, "Event date: 17 Nov 2026"));
    await title.fill("Edited calendar fixture");
    await button(page.locator(".v2c-form"), "Save changes").click();
    await visible(page.getByText("Edited calendar fixture", { exact: true }));
    assert.equal(await savedDay.getAttribute("aria-pressed"), "true");
    await button(page, "Next month").click();
    await visible(page.getByRole("heading", { name: "December 2026", exact: true }));
    await button(page, "Previous month").click();
    await visible(page.getByRole("heading", { name: "November 2026", exact: true }));
    assert.equal(await savedDay.getAttribute("aria-pressed"), "true");
    console.log("PASS Calendar grid skips title edits and unchanged keyboard cells, preserves counts, add/edit dates and month navigation");
  } finally { await context.close(); }
}

async function noteTileJourney() {
  const { context, page } = await newPage(false, { timezoneId: "UTC" });
  try {
    await page.clock.install({ time: new Date("2026-11-30T12:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__noteTileReads = [];
      window.__noteTileDateFormats = 0;
      const trim = String.prototype.trim;
      String.prototype.trim = function (...args) {
        const match = /^NOTE_CARD_BODY_(\d{3}):/.exec(String(this));
        if (match) window.__noteTileReads.push(match[1]);
        return trim.apply(this, args);
      };
      const isNoteDate = (locale, options) => locale === "en-IN" &&
        options?.day === "numeric" && options?.month === "short" && !options?.year && !options?.weekday;
      const format = Date.prototype.toLocaleDateString;
      Date.prototype.toLocaleDateString = function (locale, options) {
        if (isNoteDate(locale, options)) window.__noteTileDateFormats++;
        return format.call(this, locale, options);
      };
      // The optimized labeler shares Intl.DateTimeFormat. Count format
      // operations, not constructor calls, so both paths retain this guard.
      const originalFormat = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format");
      Object.defineProperty(Intl.DateTimeFormat.prototype, "format", {
        ...originalFormat,
        get() {
          const bound = originalFormat.get.call(this);
          const options = this.resolvedOptions();
          if (!isNoteDate(options.locale, options)) return bound;
          return (...args) => {
            window.__noteTileDateFormats++;
            return bound(...args);
          };
        }
      });
    });
    await go(page, "/app/notes", "Notes");
    await visible(page.getByText("Your ideas start here", { exact: true }));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("notes", "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          for (let i = 0; i < 120; i++) {
            const id = String(i).padStart(3, "0");
            tx.objectStore("notes").put({
              _id: "note-" + id, title: "Fixture note " + id, pinned: false,
              content: "NOTE_CARD_BODY_" + id + ": " + "Study material ".repeat(20),
              createdAt: "2026-11-01T12:00:00Z",
              updatedAt: i === 119 ? "2026-11-30T11:59:55Z" : "2026-11-15T12:00:00Z",
              subjectId: null, subjectName: "",
            });
          }
        });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const tiles = page.locator(".n3-tile");
    const tile = id => tiles.filter({ has: page.getByText("Fixture note " + id, { exact: true }) });
    const title = page.getByRole("textbox", { name: "Note title" });
    const editor = page.getByRole("textbox", { name: "Note content" });
    await visible(tiles.last());
    await visible(editor);
    assert.equal(await tiles.count(), 120);
    assert.equal(await title.inputValue(), "Fixture note 000");
    assert.equal(await page.locator(".nr-note-group[data-defer-layout] .n3-tile-icon").count(), 0);
    await tile("119").scrollIntoViewIfNeeded();
    await visible(tile("119").getByText("Just now", { exact: true }));
    const initial = await page.evaluate(() => ({
      reads: new Set(window.__noteTileReads).size, formats: window.__noteTileDateFormats,
    }));
    assert.equal(initial.reads, 120, "Content probe must see every initial note card");
    assert(initial.formats >= 119, "Date probe must see the initial absolute labels");

    const reset = () => page.evaluate(() => {
      window.__noteTileReads = [];
      window.__noteTileDateFormats = 0;
    });
    const metrics = () => page.evaluate(() => ({
      reads: [...new Set(window.__noteTileReads)].sort(), formats: window.__noteTileDateFormats,
    }));
    await reset();
    await tile("001").click();
    assert.equal(await title.inputValue(), "Fixture note 001");
    assert.equal(await tile("001").getAttribute("aria-current"), "true");
    assert.equal(await tile("000").getAttribute("aria-current"), null);
    const switched = await metrics();
    assert(switched.reads.includes("001"), "Switch must render the new active note card");
    assert(switched.reads.every(id => ["000", "001"].includes(id)),
      "Selecting a note rebuilt unrelated note cards: " + switched.reads.join(","));
    assert(switched.formats <= 3, "Selecting a note reformatted the absolute dates of unchanged cards");

    // A clock boundary must update the affected relative label on the next
    // library interaction; memoized cards must not freeze the displayed age.
    await page.clock.fastForward(60_000);
    await tile("002").click();
    await tile("119").scrollIntoViewIfNeeded();
    await visible(tile("119").getByText("1m ago", { exact: true }));
    await reset();
    await button(page, "Pin note").click();
    await visible(tile("002").locator('[aria-label="Pinned"]'));
    assert.equal(await tile("002").locator("xpath=ancestor::div[contains(@class,'nr-note-group')]")
      .locator(".nr-group-label").textContent(), "Pinned");
    assert((await metrics()).reads.every(id => id === "002"), "Pinning rebuilt unrelated cards");
    await button(page, "Unpin note").click();
    await absent(tile("002").locator('[aria-label="Pinned"]'));
    await title.fill("Edited fixture note");
    await button(page, "Save note").click();
    const revised = tiles.filter({ has: page.getByText("Edited fixture note", { exact: true }) });
    await visible(revised);
    assert.equal(await revised.getAttribute("aria-current"), "true");
    await visible(revised.getByText("Just now", { exact: true }));
    const search = exact(page, "searchbox", "Search notes");
    await search.fill("Fixture note");
    assert.equal(await tiles.count(), 120);
    await search.fill("Fixture note 0");
    assert.equal(await tiles.count(), 99);
    await search.fill("Fixture note 118");
    assert.equal(await tiles.count(), 1);
    assert.equal(await page.locator(".nr-note-group[data-defer-layout]").count(), 0);
    assert.equal(await tiles.first().evaluate(el => getComputedStyle(el).contentVisibility), "visible");
    assert.equal(await tiles.locator(".n3-tile-icon").count(), 0);
    await search.fill("");
    assert.equal(await tiles.count(), 120);
    const offscreen = tile("118");
    await offscreen.press("Enter");
    assert.equal(await title.inputValue(), "Fixture note 118");
    assert.equal(await offscreen.getAttribute("aria-current"), "true");
    console.log("PASS note cards preserve edits, labels, small-group markup, filtering and offscreen keyboard selection");
  } finally { await context.close(); }
}

async function dashboardFocusJourney() {
  const { context, page } = await newPage(false, { timezoneId: "UTC" });
  try {
    await page.clock.install({ time: new Date("2026-12-02T12:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__historicalFocusParses = 0;
      window.Date = new Proxy(window.Date, {
        construct(target, args, newTarget) {
          if (args[0] === "2024-09-15T10:17:00.000Z") window.__historicalFocusParses++;
          return Reflect.construct(target, args, newTarget);
        },
      });
    });
    await go(page, "/app/dashboard", "Today's focus");
    await visible(button(page, "Monday: 0m"));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("studySessions", "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          const put = (_id, startedAt, durationSeconds) =>
            tx.objectStore("studySessions").put({ _id, startedAt, durationSeconds, subjectName: "Guest history" });
          for (let i = 0; i < 1000; i++) put("old-" + i, "2024-09-15T10:17:00.000Z", 60);
          put("last-week", "2026-11-29T09:00:00Z", 900);
          put("monday", "2026-11-30T09:00:00Z", 3600);
          put("today-a", "2026-12-02T09:00:00Z", 1200);
          put("today-b", "2026-12-02T10:00:00Z", 600);
        });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await visible(button(page, "Wednesday: 30m"));
    await visible(page.locator(".ds-focus-value").getByText("30m", { exact: true }));
    await visible(button(page, "Monday: 1h 0m"));
    await visible(button(page, "Sunday: 0m"));
    // Each historical instant is parsed by the guest sort, XP calculation,
    // and combined Dashboard summary, rather than by two separate summaries.
    const parses = await page.evaluate(() => window.__historicalFocusParses);
    assert.equal(parses, 3000, "Dashboard should parse each historical session only three times across the full page");
    await button(page, "Monday: 1h 0m").click();
    await visible(page.locator(".ds-activity-value").getByText("1h 0m", { exact: true }));
    assert.equal(await button(page, "Monday: 1h 0m").getAttribute("aria-pressed"), "true");
    await button(page, "Wednesday: 30m").click();
    await visible(page.locator(".ds-activity-value").getByText("30m", { exact: true }));
    assert.equal(await page.evaluate(() => window.__historicalFocusParses), parses,
      "Changing the selected day should not reprocess history");
    console.log("PASS Dashboard daily total and weekly chart share one history scan, preserve totals and selection");
  } finally { await context.close(); }
}

async function subjectListJourney() {
  const { context, page } = await newPage(false, { timezoneId: "UTC" });
  try {
    await page.clock.install({ time: new Date("2026-11-30T12:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      window.__subjectDateFormats = 0;
      window.__subjectNameCompares = 0;
      const originalDate = Date.prototype.toLocaleDateString;
      Date.prototype.toLocaleDateString = function (locale, options) {
        if (locale === "en-IN" && options?.day === "numeric" && options?.month === "short" &&
            !options?.year && !options?.weekday) window.__subjectDateFormats++;
        return originalDate.call(this, locale, options);
      };
      const originalCompare = String.prototype.localeCompare;
      String.prototype.localeCompare = function (other, ...args) {
        if (String(this).startsWith("Fixture subject ") && String(other).startsWith("Fixture subject ")) {
          window.__subjectNameCompares++;
        }
        return originalCompare.call(this, other, ...args);
      };
    });
    await go(page, "/app/subjects", "Subjects");
    await visible(page.getByText("No subjects yet", { exact: true }));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["subjects", "studySessions", "tasks", "notes"], "readwrite");
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          for (let i = 0; i < 48; i++) {
            const id = "subject-" + String(i).padStart(2, "0");
            const name = "Fixture subject " + String(47 - i).padStart(2, "0");
            tx.objectStore("subjects").put({
              _id: id, name, code: "CODE" + String(i).padStart(2, "0"), description: "Study topic " + i,
              color: "#2563eb", createdAt: "2026-11-01T12:00:00Z",
            });
            tx.objectStore("studySessions").put({
              _id: "session-" + id, subjectId: id, subjectName: name, plannedMinutes: 25, durationSeconds: 1200,
              startedAt: "2026-11-10T12:00:00Z", endedAt: "2026-11-10T12:20:00Z",
            });
            tx.objectStore("tasks").put({ _id: "task-" + id, subjectId: id, title: "Task " + i, completed: i % 2 === 0 });
            tx.objectStore("notes").put({ _id: "note-" + id, subjectId: id, title: "Note " + i, content: "Fixture" });
          }
        });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const rows = page.locator(".sl-item");
    await visible(rows.last());
    assert.equal(await rows.count(), 48);
    assert(await page.evaluate(() => window.__subjectDateFormats >= 48), "Date probe missed initial rows");
    await button(page, "Add subject").click();
    const name = page.getByPlaceholder("e.g. Mathematics");
    await visible(name);
    await page.evaluate(() => { window.__subjectDateFormats = 0; });
    for (let i = 1; i <= 12; i++) await name.fill("Computer science".slice(0, i));
    assert.equal(await page.evaluate(() => window.__subjectDateFormats), 0, "Subject form rerendered unchanged rows");
    await button(page, "Close subject form").click();

    await exact(page, "combobox", "Sort subjects").click();
    await exact(page, "option", "Name").click();
    await visible(rows.first().getByText("Fixture subject 00", { exact: true }));
    assert.equal(await rows.last().locator(".sl-name-copy strong").textContent(), "Fixture subject 47");
    assert(await page.evaluate(() => window.__subjectNameCompares > 0), "Name comparison probe missed initial sort");
    const search = exact(page, "textbox", "Search subjects");
    await page.evaluate(() => { window.__subjectDateFormats = 0; window.__subjectNameCompares = 0; });
    for (let i = 1; i <= 12; i++) await search.fill("Fixture subject".slice(0, i));
    assert.deepEqual(await page.evaluate(() => [window.__subjectDateFormats, window.__subjectNameCompares]), [0, 0],
      "Search refinements re-sorted or formatted unchanged subject rows");
    await search.fill("CODE47");
    await visible(rows.first().getByText("Fixture subject 00", { exact: true }));
    assert.equal(await rows.count(), 1);
    await search.fill("no matching subjects");
    await visible(page.getByText("No matching subjects", { exact: true }));
    await button(page, "Clear search").click();
    await visible(rows.last());
    assert.equal(await rows.count(), 48);

    const first = rows.first();
    const second = rows.nth(1);
    await first.locator(".sl-name-button").click();
    assert.equal(await first.locator(".sl-name-button").getAttribute("aria-expanded"), "true");
    await visible(first.getByText("10 Nov", { exact: true }));
    await visible(first.getByText("0/1 tasks", { exact: true }));
    await page.evaluate(() => { window.__subjectDateFormats = 0; });
    await second.locator(".sl-name-button").click();
    assert.equal(await first.locator(".sl-name-button").getAttribute("aria-expanded"), "false");
    assert.equal(await second.locator(".sl-name-button").getAttribute("aria-expanded"), "true");
    assert(await page.evaluate(() => window.__subjectDateFormats <= 2), "Disclosure toggle rerendered unrelated rows");

    await button(first, "Edit Fixture subject 00").click();
    assert.equal(await name.inputValue(), "Fixture subject 00");
    await name.fill("A revised subject");
    await button(page, "Save changes").click();
    await visible(rows.first().getByText("A revised subject", { exact: true }));
    assert.equal(await rows.count(), 48);
    await rows.first().locator(".sl-name-button").click();
    await visible(rows.first().getByText("10 Nov", { exact: true }));
    await visible(rows.first().getByText("0/1 tasks", { exact: true }));

    await button(page, "Add subject").click();
    await name.fill("Z new subject");
    await button(page, "Create subject").click();
    await visible(rows.last().getByText("Z new subject", { exact: true }));
    assert.equal(await rows.count(), 49);
    await button(rows.last(), "Delete Z new subject").click();
    await visible(exact(page, "dialog", "Delete subject?"));
    await button(page, "Cancel").click();
    assert.equal(await rows.count(), 49);
    await button(rows.last(), "Delete Z new subject").click();
    await button(page, "Delete subject").click();
    await absent(rows.filter({ has: page.getByText("Z new subject", { exact: true }) }));
    assert.equal(await rows.count(), 48);
    // Simulate a system-clock correction while the view is still mounted.
    await page.clock.setSystemTime(new Date("2026-11-10T12:00:00Z"));
    await button(page, "Add subject").click();
    await visible(rows.first().getByText("Today", { exact: true }));
    await page.clock.setSystemTime(new Date("2026-11-11T12:00:00Z"));
    await name.fill("Draft");
    await visible(rows.first().getByText("Yesterday", { exact: true }));
    await button(page, "Close subject form").click();
    console.log("PASS Subjects reuse sorted search view and unchanged rows, preserve metrics, disclosures, add/edit/delete");

    // Settings should count the existing large guest fixture without cloning
    // its note bodies, sessions or subjects into JavaScript.
    await page.addInitScript(() => {
      window.__settingsStorageReads = [];
      for (const method of ["getAll", "count"]) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (...args) {
          window.__settingsStorageReads.push([method, this.name]);
          return original.apply(this, args);
        };
      }
    });
    await go(page, "/app/settings?section=data", "Settings");
    const dataRows = page.locator(".settings-v2-data-item");
    for (const name of ["Tasks", "Subjects", "Notes", "Focus sessions"]) {
      await visible(dataRows.filter({ has: page.getByText(name, { exact: true }) }).getByText("48", { exact: true }));
    }
    const reads = await page.evaluate(() => window.__settingsStorageReads);
    assert.deepEqual(reads.filter(([method]) => method === "getAll"), [["getAll", "tasks"]]);
    assert.deepEqual(reads.filter(([method]) => method === "count").map(([, name]) => name).sort(),
      ["events", "notes", "studySessions", "subjects"]);
    console.log("PASS guest Settings counts avoid full note, subject and session reads");
  } finally { await context.close(); }
}

// Verify the retained-data outcome in the real authenticated application,
// separately from the deterministic storage/migration module fixture.
async function guestMigrationDialogJourney() {
  const { context, page } = await newPage();
  try {
    const second = await context.newPage();
    const fixture = WEB + "/__guest_migration_dialog_fixture";
    await second.route(fixture, route => route.fulfill({
      contentType: "text/html", body: "<!doctype html><title>Guest editor fixture</title>",
    }));
    await second.goto(fixture);
    await second.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db", 3);
        request.onupgradeneeded = () => {
          for (const name of ["tasks", "subjects", "notes", "events", "studySessions",
            "flashcardDecks", "flashcardDeckSummaries"]) {
            request.result.createObjectStore(name, { keyPath: "_id" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      window.editGuestNote = content => new Promise((resolve, reject) => {
        const tx = db.transaction("notes", "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        tx.objectStore("notes").put({
          _id: "migration-note", title: "Migration fixture note", content,
          updatedAt: new Date().toISOString(),
        });
      });
      window.readGuestNote = () => new Promise((resolve, reject) => {
        const request = db.transaction("notes", "readonly").objectStore("notes").get("migration-note");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await window.editGuestNote("Original guest content");
    });

    await openEmailForm(page, true);
    await fillEmailForm(page, credentials("GuestMigration"), true);
    await button(page, "Create Account").click();
    await page.waitForURL(/\/app\//, { timeout: 30_000 });
    const migration = page.getByRole("dialog", { name: "Move your guest data?" });
    await visible(migration);

    // Delay the actual cloud POST until another tab has committed a newer draft.
    let uploads = 0;
    await page.route(API + "/api/notes", async route => {
      if (route.request().method() === "POST") {
        uploads++;
        await second.evaluate(() => window.editGuestNote("Newer guest content"));
      }
      await route.continue();
    });
    const response = await responseFor(page, "POST", /^\/api\/notes$/, () => button(migration, "Move my data").click());
    assert.equal(response.request().postDataJSON().content, "Original guest content");
    const retained = page.getByRole("dialog", { name: "Cloud copy complete" });
    await visible(retained);
    await visible(retained.getByText("Guest data kept in this browser", { exact: true }));
    assert.equal(await button(retained, "Move my data").count(), 0);
    assert.equal((await second.evaluate(() => window.readGuestNote())).content, "Newer guest content");
    await button(retained, "Continue to my account").click();
    await absent(retained);
    assert.equal(uploads, 1);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key =>
      key.startsWith("studyos_guest_migration_skip:") && Boolean(localStorage.getItem(key)))), true);
    console.log("PASS migration dialog reports the cloud copy, preserves the newer guest draft, and prevents immediate duplicate import");
  } finally { await context.close(); }
}

// The authenticated form uses the same open-time baseline, even when
// an independent tab updates MongoDB and a manual refresh replaces the list.
async function accountCalendarConflictsJourney({ context, page: first }) {
  const second = await context.newPage();
  const title = page => exact(page, "textbox", "Event title");
  const original = label("Cloud calendar conflict");
  const winning = label("Cloud calendar winner");
  const draft = label("Unsaved calendar edit");
  try {
    await go(first, "/app/calendar", "Calendar");
    await button(first.locator(".v2c-header"), "Add event").click();
    await title(first).fill(original);
    const created = await responseFor(first, "POST", /^\/api\/events$/, () =>
      button(first.locator(".v2c-form"), "Add event").click());
    const event = await created.json();
    assert.equal(event.__v, 0);
    await visible(button(first, "Edit " + original));
    await go(second, "/app/calendar", "Calendar");
    for (const page of [first, second]) await button(page, "Edit " + original).click();
    await title(first).fill(draft);
    await title(second).fill(winning);
    await responseFor(second, "PUT", /^\/api\/events\/[^/]+$/, () => button(second, "Save changes").click());
    await visible(button(second, "Edit " + winning));
    await button(first, "Refresh calendar").click();
    await visible(button(first, "Edit " + winning));
    assert.equal(await title(first).inputValue(), draft);
    const attempt = first.waitForResponse(response => response.url() === API + "/api/events/" + event._id &&
      response.request().method() === "PUT");
    await button(first, "Save changes").click();
    const conflict = await attempt;
    assert.equal(conflict.status(), 409);
    assert.equal(conflict.request().postDataJSON().expectedRevision, 0);
    await visible(first.locator(".v2c-message.is-error").getByText(/changed in another tab or device/));
    assert.equal(await title(first).inputValue(), draft);
    await button(first, "Cancel").click();
    await button(first, "Edit " + winning).click();
    await title(first).fill("Draft after cloud deletion");
    await button(second, "Delete " + winning).click();
    await responseFor(second, "DELETE", /^\/api\/events\/[^/]+$/, () =>
      button(second.getByRole("dialog", { name: "Delete event?" }), "Delete event").click());
    const retry = first.waitForResponse(response => response.url() === API + "/api/events/" + event._id &&
      response.request().method() === "PUT");
    await button(first, "Save changes").click();
    const missing = await retry;
    assert.equal(missing.status(), 404);
    assert.equal(missing.request().postDataJSON().expectedRevision, 1);
    await visible(first.locator(".v2c-message.is-error").getByText(/no longer exists/));
    assert.equal(await title(first).inputValue(), "Draft after cloud deletion");
    await button(first, "Cancel").click();
    await absent(button(first, "Edit " + winning));
    console.log("PASS signed-in Calendar keeps the form revision across refresh, rejects stale saves and preserves deleted-event drafts");
  } finally { await second.close(); }
}

async function journeys(part = "all") {
  assert(["all", "private", "focus", "social"].includes(part));
  if (part === "all" || part === "private") await privacyJourney();
  const alice = credentials("Alice"), bob = credentials("Bob");
  const { context: aliceContext, page: a } = await newPage();
  await emailForm(a, alice, true);
  if (part === "all" || part === "private") {
    await accountCalendarConflictsJourney({ context: aliceContext, page: a });
    await go(a, "/app/settings", "Settings");
    await visible(a.getByText(alice.email, { exact: true }));
    await a.reload({ waitUntil: "domcontentloaded" });
    await visible(a.getByText(alice.email, { exact: true }));
    console.log("PASS registration and Firebase session restoration");
    await go(a, "/app/flashcards", "Flashcards");
    await visible(button(a, "Browse starter decks"));
    assert.equal(await a.locator(".fc-pack").count(), 0, "Starter decks should not appear without opting in");
    await button(a, "Browse starter decks").click();
    await visible(a.getByRole("heading", { name: "Japanese", exact: true }));
    await button(a, "Close library").click();
    assert.equal(await a.locator(".fc-pack").count(), 0);
    await button(a, "Browse starter decks").click();
    const hiraganaPack = a.locator(".fc-pack").filter({ has: a.getByRole("heading", { name: "Hiragana", exact: true }) });
    await responseFor(a, "POST", /^\/api\/flashcards$/, () => button(hiraganaPack, "Add deck").click());
    await visible(a.locator(".fc-card-row").first());
    assert.equal(await a.locator(".fc-card-row").count(), 46);
    await button(a, "Start review").click();
    await visible(a.locator(".fc-review-front"));
    assert.equal(await a.locator(".fc-review-front").textContent(), "あ");
    await a.keyboard.press("Space");
    await visible(a.locator(".fc-answer"));
    assert.equal(await a.locator(".fc-answer").textContent(), "a");
    const rated = await responseFor(a, "PATCH", /^\/api\/flashcards\/ja-hiragana$/, () => a.keyboard.press("4"));
    assert.equal(new URL(rated.url()).searchParams.get("view"), "review");
    const delta = await rated.json();
    assert.equal(delta.view, "review");
    assert.equal(delta.card.front, "あ");
    assert.equal(delta.card.stage, "review");
    assert.equal(delta.revision, 1);
    assert(!Object.hasOwn(delta, "cards"), "Review should not transfer the entire deck");
    await a.waitForFunction(() => document.querySelector(".fc-review-front")?.textContent === "い");
    await a.reload({ waitUntil: "domcontentloaded" });
    const hiraganaDeck = a.locator(".fc-deck-main").filter({ hasText: "Hiragana" });
    await visible(hiraganaDeck);
    await hiraganaDeck.click();
    await visible(a.locator(".fc-card-row").first().getByText("In 4d", { exact: true }));
    await assertNoOverflow(a);
    console.log("PASS Japanese starter deck, keyboard review, server scheduling, and reload persistence");
    await flashcardDeckDeletionJourney({ context: aliceContext, page: a, WEB });
    await go(a, "/app/settings", "Settings");

    const customGreeting = label("Alice private greeting");
    await button(a.getByLabel("Settings sections"), "General").click();
    await a.getByPlaceholder("Enter your name").fill(customGreeting);
    await button(a, "Save profile").click();
    await visible(a.getByText("Profile saved successfully", { exact: true }));
    const dashboardReads = [];
    const recordDashboardReads = request => {
      const url = new URL(request.url());
      if (url.origin === API && request.method() === "GET" &&
          ["/api/dashboard", "/api/tasks", "/api/events", "/api/study-sessions"].includes(url.pathname)) {
        dashboardReads.push(url.pathname);
      }
    };
    a.on("request", recordDashboardReads);
    try {
      await responseFor(a, "GET", /^\/api\/dashboard$/, () =>
        a.goto(WEB + "/app/dashboard", { waitUntil: "domcontentloaded" }));
      await visible(a.locator(".ds-heading h1").filter({ hasText: customGreeting }));
      await visible(a.locator(".ds-clean[aria-busy=false]"));
      assert.deepEqual(dashboardReads, ["/api/dashboard"]);
    } finally { a.off("request", recordDashboardReads); }
    console.log("PASS cold Dashboard uses one combined private data request");
    await visible(a.locator(".ds-streak-slot .sf2-trigger"));
    await assertNoOverflow(a);
    assert.equal(await a.locator(".ds-chart-day").count(), 7);
    const dashboardTask = label("Dashboard task");
    await button(a, "Add task").click();
    await a.getByRole("textbox", { name: "New task title" }).fill(dashboardTask);
    await responseFor(a, "POST", /^\/api\/tasks$/, () => button(a, "Add").click());
    await visible(button(a, "Mark " + dashboardTask + " as complete"));
    await responseFor(a, "PATCH", /^\/api\/tasks\/[^/]+$/, () => button(a, "Mark " + dashboardTask + " as complete").click());
    await absent(button(a, "Mark " + dashboardTask + " as complete"));
    await go(a, "/app/tasks", "Tasks");
    await visible(button(a, "Mark " + dashboardTask + " as incomplete"));
    await button(a, "Delete " + dashboardTask).click();
    await responseFor(a, "DELETE", /^\/api\/tasks\/[^/]+$/, () => button(a.getByRole("dialog"), "Delete task").click());
    console.log("PASS dashboard inline task creation, completion, persistence, and inline streak");

    const task = label("E2E task"), changedTask = task + " edited";
    await go(a, "/app/tasks", "Tasks");
    await assertCleanTaskFocus(a);
    await responseFor(a, "POST", /^\/api\/tasks$/, async () => {
      await a.getByRole("textbox", { name: "Task title" }).fill(task);
      await button(a, "Add task").click();
    });
    await visible(button(a, "Edit " + task));
    await button(a, "Edit " + task).click();
    await responseFor(a, "PATCH", /^\/api\/tasks\/[^/]+$/, async () => {
      await a.getByRole("textbox", { name: "Task", exact: true }).fill(changedTask);
      await button(a, "Save").click();
    });
    await visible(button(a, "Mark " + changedTask + " as complete"));
    // An unrelated row update must not reset an active draft or leave a
    // memoized row using task data from a previous render.
    const peerTask = label("E2E unrelated task");
    await responseFor(a, "POST", /^\/api\/tasks$/, async () => {
      await a.getByRole("textbox", { name: "Task title" }).fill(peerTask);
      await button(a, "Add task").click();
    });
    await visible(button(a, "Mark " + peerTask + " as complete"));
    await button(a, "Edit " + changedTask).click();
    const taskDraft = a.getByRole("textbox", { name: "Task", exact: true });
    await taskDraft.fill("Unsaved task draft");
    await responseFor(a, "PATCH", /^\/api\/tasks\/[^/]+$/, () => button(a, "Mark " + peerTask + " as complete").click());
    await visible(button(a, "Mark " + peerTask + " as incomplete"));
    assert.equal(await taskDraft.inputValue(), "Unsaved task draft");
    await button(a, "Cancel").click();
    await button(a, "Edit " + changedTask).click();
    assert.equal(await taskDraft.inputValue(), changedTask);
    await button(a, "Cancel").click();
    await responseFor(a, "PATCH", /^\/api\/tasks\/[^/]+$/, () => button(a, "Mark " + changedTask + " as complete").click());
    await responseFor(a, "PATCH", /^\/api\/tasks\/[^/]+$/, () => button(a, "Mark " + changedTask + " as incomplete").click());
    await responseFor(a, "PATCH", /^\/api\/tasks\/[^/]+$/, () => button(a, "Mark " + changedTask + " as complete").click());
    await button(a, "Delete " + peerTask).click();
    await responseFor(a, "DELETE", /^\/api\/tasks\/[^/]+$/, () => button(a.getByRole("dialog"), "Delete task").click());
    await a.reload({ waitUntil: "domcontentloaded" });
    await visible(button(a, "Mark " + changedTask + " as incomplete"));
    console.log("PASS task create, edit draft isolation, repeated completion, deletion and persistence");
    // The portal's own scrolling must not remeasure its trigger. External
    // events still move the menu, and keyboard navigation remains available.
    const prioritySelect = exact(a, "combobox", "Filter by priority");
    await prioritySelect.click();
    const priorityMenu = exact(a, "listbox", "Filter by priority");
    await visible(priorityMenu);
    const positioning = await prioritySelect.evaluate(async trigger => {
      const menu = document.getElementById(trigger.getAttribute("aria-controls"));
      const frame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      await frame(); await frame();
      const measure = trigger.getBoundingClientRect;
      const transform = trigger.style.transform;
      let reads = 0;
      trigger.getBoundingClientRect = function () {
        reads++;
        return measure.call(this);
      };
      try {
        const originalTop = parseFloat(menu.style.top);
        for (let i = 0; i < 60; i++) menu.dispatchEvent(new Event("scroll"));
        await frame(); await frame();
        const menuReads = reads;
        reads = 0;
        trigger.style.transform = "translateY(12px)";
        for (let i = 0; i < 60; i++) window.dispatchEvent(new Event("resize"));
        await frame(); await frame();
        return { menuReads, outsideReads: reads, delta: parseFloat(menu.style.top) - originalTop };
      } finally {
        delete trigger.getBoundingClientRect;
        trigger.style.transform = transform;
        window.dispatchEvent(new Event("resize"));
      }
    });
    assert.equal(positioning.menuReads, 0);
    assert.equal(positioning.outsideReads, 1);
    assert(Math.abs(positioning.delta - 12) < 0.1, "Menu follows the moved trigger");
    await prioritySelect.press("ArrowDown");
    assert(await prioritySelect.getAttribute("aria-activedescendant"));
    await prioritySelect.press("Escape");
    await absent(priorityMenu);
    console.log("PASS shared dropdown skips internal scroll reflows and coalesces viewport placement");


    const note = label("E2E note"), changedNote = note + " revised", body = label("Private note content");
    await go(a, "/app/notes", "Notes");
    await responseFor(a, "POST", /^\/api\/notes$/, () => button(a, "New note").click());
    await saveNote(a, note, body);
    // Count independent copies of the actual freshly parsed response,
    // not unrelated array operations on returned editor/library state.
    // Retain the one-copy-per-reader guard for both clone implementations.
    await a.addInitScript(noteTitle => {
      window.__noteResponseCopies = 0;
      window.__noteNativeClones = 0;
      const canonical = new WeakSet();
      const json = Response.prototype.json;
      Response.prototype.json = async function (...args) {
        const value = await json.apply(this, args);
        if (Array.isArray(value) && value.some(row => row?.title === noteTitle && typeof row.content === "string")) {
          canonical.add(value);
        }
        return value;
      };
      const map = Array.prototype.map;
      Array.prototype.map = function (...args) {
        const result = map.apply(this, args);
        if (canonical.has(this) && result.length === this.length &&
            result.every((row, i) => row !== this[i] && row?._id === this[i]?._id && row?.content === this[i]?.content)) {
          window.__noteResponseCopies++;
        }
        return result;
      };
      const clone = window.structuredClone;
      window.structuredClone = function (value, ...args) {
        if (canonical.has(value)) {
          window.__noteResponseCopies++;
          window.__noteNativeClones++;
        }
        return clone.call(this, value, ...args);
      };
    }, note);
    await a.reload({ waitUntil: "domcontentloaded" });
    await a.getByRole("button", { name: new RegExp(note) }).click();
    await visible(a.locator('[contenteditable="true"][aria-label="Note content"]').getByText(body, { exact: true }));
    assert.deepEqual(await a.evaluate(() => ({
      copies: window.__noteResponseCopies, native: window.__noteNativeClones
    })), { copies: 1, native: 0 },
    "Cold native JSON Notes must make one independent response copy without a full structuredClone");
    await saveNote(a, changedNote, body + " revised");
    // A memoized library click must still see the most recent unsaved draft.
    const secondNote = label("E2E scratch note"), secondBody = label("Temporary note content");
    await responseFor(a, "POST", /^\/api\/notes$/, () => button(a, "New note").click());
    await saveNote(a, secondNote, secondBody);
    const firstTile = a.locator(".n3-tile").filter({ hasText: changedNote });
    const secondTile = a.locator(".n3-tile").filter({ hasText: secondNote });
    const noteEditor = a.locator('[contenteditable="true"][aria-label="Note content"]');
    const noteSearch = exact(a, "searchbox", "Search notes");
    await noteSearch.fill(secondBody.toUpperCase());
    await visible(secondTile);
    await absent(firstTile);
    await noteSearch.fill("saved during switch");
    await absent(firstTile);
    await absent(secondTile);
    await noteSearch.fill("");
    await firstTile.click();
    await visible(noteEditor.getByText(body + " revised", { exact: true }));
    const switchBody = body + " saved during switch";
    const savedOnSwitch = await responseFor(a, "PUT", /^\/api\/notes\/[^/]+$/, async () => {
      await noteEditor.fill(switchBody);
      await secondTile.click();
    });
    assert.equal((await savedOnSwitch.json()).content.trim(), switchBody);
    await visible(noteEditor.getByText(secondBody, { exact: true }));
    const noteCounts = a.locator(".n3-editor-count");
    await visible(noteCounts.getByText(`${secondBody.trim().split(/\s+/).length} words`, { exact: true }));
    await visible(noteCounts.getByText(`${secondBody.length.toLocaleString("en-IN")} characters`, { exact: true }));
    // The library must invalidate derived search text after the server save.
    await noteSearch.fill(switchBody.toUpperCase());
    await visible(firstTile);
    await absent(secondTile);
    await noteSearch.fill("");
    await firstTile.click();
    await visible(noteEditor.getByText(switchBody, { exact: true }));
    await visible(noteCounts.getByText(`${switchBody.trim().split(/\s+/).length} words`, { exact: true }));
    await visible(noteCounts.getByText(`${switchBody.length.toLocaleString("en-IN")} characters`, { exact: true }));
    await secondTile.click();
    await button(a, "Delete note").click();
    await responseFor(a, "DELETE", /^\/api\/notes\/[^/]+$/, () => button(a.getByRole("alertdialog", { name: "Delete this note?" }), "Delete note").click());
    await absent(secondTile);
    console.log("PASS rich note creation, editing, reload and save-before-switch");

    // Two authenticated browser contexts edit the same note. The stale tab's
    // autosave must stop with a 409, keep its unsaved content, and leave the
    // latest server content intact until the user deliberately resolves it.
    await firstTile.click();
    await visible(noteEditor.getByText(switchBody, { exact: true }));
    const peerNote = await newPage();
    try {
      await emailForm(peerNote.page, alice, false);
      await go(peerNote.page, "/app/notes", "Notes");
      const peerTile = peerNote.page.locator(".n3-tile").filter({ hasText: changedNote });
      await peerTile.click();
      const peerEditor = peerNote.page.locator('[contenteditable="true"][aria-label="Note content"]');
      await visible(peerEditor.getByText(switchBody, { exact: true }));

      const peerBody = label("Saved in another tab");
      await saveNote(peerNote.page, changedNote, peerBody);
      let conflict = a.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === API && /^\/api\/notes\/[^/]+$/.test(url.pathname) &&
          response.request().method() === "PUT" && response.status() === 409;
      });
      const localDraft = label("Unsaved competing draft");
      await noteEditor.fill(localDraft);
      await conflict;
      const recovery = a.locator(".n3-recovered-draft");
      await visible(recovery.getByText(/changed since you last edited/));
      await visible(noteEditor.getByText(localDraft, { exact: true }));
      await visible(peerEditor.getByText(peerBody, { exact: true }));
      // Discard must restore the fetched winning revision, not the original
      // stale baseline. It must not send another write.
      await button(recovery, "Discard draft").click();
      await button(a.getByRole("alertdialog", { name: "Discard unsaved draft?" }), "Discard draft").click();
      await visible(noteEditor.getByText(peerBody, { exact: true }));
      await absent(recovery);

      const nextPeerBody = label("Second tab latest revision");
      await saveNote(peerNote.page, changedNote, nextPeerBody);
      conflict = a.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === API && /^\/api\/notes\/[^/]+$/.test(url.pathname) &&
          response.request().method() === "PUT" && response.status() === 409;
      });
      const resolvedDraft = label("Explicitly resolved draft");
      // If the conflict's recovery GET also fails, the draft stays visible
      // and the destructive discard/overwrite controls wait for a fresh read.
      const noteDetailRoute = API + "/api/notes/*";
      const blockLatest = route => route.request().method() === "GET"
        ? route.abort("internetdisconnected") : route.fallback();
      await a.route(noteDetailRoute, blockLatest);
      try {
        await noteEditor.fill(resolvedDraft);
        await conflict;
        await visible(button(recovery, "Reload saved version"));
        assert.equal(await button(a, "Save note").isDisabled(), true);
        await visible(noteEditor.getByText(resolvedDraft, { exact: true }));
      } finally {
        await a.unroute(noteDetailRoute, blockLatest);
      }
      await button(recovery, "Reload saved version").click();
      await visible(recovery.getByText(/changed since you last edited/));
      await visible(noteEditor.getByText(resolvedDraft, { exact: true }));
      const resolution = await responseFor(a, "PUT", /^\/api\/notes\/[^/]+$/, () => button(a, "Save note").click());
      assert.equal((await resolution.json()).content.trim(), resolvedDraft);
      await absent(recovery);
      await peerNote.page.reload({ waitUntil: "domcontentloaded" });
      await visible(peerEditor.getByText(resolvedDraft, { exact: true }));
      console.log("PASS multi-tab note conflicts preserve drafts, discard to latest, and allow explicit revisioned save");
    } finally {
      await peerNote.context.close();
    }


    // Cold documents use one combined read, preserving note metadata only.
    for (const [path, heading] of [["/app/progress", "Progress"], ["/app/subjects", "Subjects"]]) {
      const reads = [];
      const record = request => {
        const url = new URL(request.url());
        if (url.origin === API && request.method() === "GET" &&
          ["/api/dashboard/overview", "/api/tasks", "/api/subjects", "/api/study-sessions", "/api/notes"].includes(url.pathname)) reads.push(url.pathname);
      };
      a.on("request", record);
      try {
        const summary = await responseFor(a, "GET", /^\/api\/dashboard\/overview$/, () => go(a, path, heading));
        const rows = (await summary.json()).notes;
        assert.equal(rows.length, 1);
        assert(rows.every(row => !Object.hasOwn(row, "content") && !Object.hasOwn(row, "title")));
        await a.locator("#workspace-main .ws-skeleton").first().waitFor({state:"hidden"});
        if (heading === "Progress") {
          const notesPanel = a.locator(".sp-summary-panel").filter({ has: exact(a, "heading", "Notes") });
          await visible(notesPanel.locator(".sp-metric").filter({ hasText: "Total" }).getByText("1", { exact: true }));
        }
        assert.deepEqual(reads, ["/api/dashboard/overview"]);
      } finally { a.off("request", record); }
    }
    console.log("PASS cold Progress and Subjects use one private-data request and only note metadata");

    const settingsReads = [];
    const recordSettings = request => {
      const url = new URL(request.url());
      if (url.origin === API && request.method() === "GET" &&
          ["/api/dashboard/counts", "/api/tasks", "/api/subjects", "/api/notes", "/api/events", "/api/study-sessions"].includes(url.pathname)) {
        settingsReads.push(url.pathname);
      }
    };
    a.on("request", recordSettings);
    try {
      const response = await responseFor(a, "GET", /^\/api\/dashboard\/counts$/, () => go(a, "/app/settings?section=data", "Settings"));
      const counts = await response.json();
      assert.equal(counts.notes, 1);
      assert.equal(counts.tasks, 1);
      await visible(a.locator(".settings-v2-data-item").filter({ has: a.getByText("Notes", { exact: true }) }).getByText("1", { exact: true }));
      assert.deepEqual(settingsReads, ["/api/dashboard/counts"]);
    } finally { a.off("request", recordSettings); }
    console.log("PASS authenticated Settings uses one count-only data request");

    await signOut(a);
    await a.goto(WEB + "/app/tasks", { waitUntil: "domcontentloaded" });
    await visible(button(a, "Continue with Email"));
    await emailForm(a, bob, true);
    await a.goto(WEB + "/app/dashboard", { waitUntil: "domcontentloaded" });
    await visible(a.locator(".ds-heading h1").filter({ hasText: bob.name }));
    assert.equal(await a.locator(".ds-heading h1").filter({ hasText: customGreeting }).count(), 0,
      "Previous account's private greeting leaked across sign-in");
    await go(a, "/app/tasks", "Tasks");
    await visible(a.getByText("No tasks yet", { exact: true }));
    assert.equal(await button(a, "Edit " + changedTask).count(), 0);
    await go(a, "/app/notes", "Notes");
    await visible(a.getByText("Your ideas start here", { exact: true }));
    assert.equal(await a.getByRole("button", { name: new RegExp(changedNote) }).count(), 0);
    await signOut(a);
    await emailForm(a, alice, false);
    await a.goto(WEB + "/app/dashboard", { waitUntil: "domcontentloaded" });
    await visible(a.locator(".ds-heading h1").filter({ hasText: customGreeting }));
    await go(a, "/app/tasks", "Tasks");
    await visible(button(a, "Mark " + changedTask + " as incomplete"));
    await button(a, "Delete " + changedTask).click();
    await responseFor(a, "DELETE", /^\/api\/tasks\/[^/]+$/, () => button(a.getByRole("dialog"), "Delete task").click());
    await a.reload({ waitUntil: "domcontentloaded" });
    await visible(a.getByText("No tasks yet", { exact: true }));
    await go(a, "/app/notes", "Notes");
    await a.getByRole("button", { name: new RegExp(changedNote) }).click();
    await button(a, "Delete note").click();
    await responseFor(a, "DELETE", /^\/api\/notes\/[^/]+$/, () => button(a.getByRole("alertdialog", { name: "Delete this note?" }), "Delete note").click());
    await a.reload({ waitUntil: "domcontentloaded" });
    await visible(a.getByText("Your ideas start here", { exact: true }));
    console.log("PASS sign-out, sign-in, account-scoped greeting, private data isolation and persisted deletions");
  }
  if (part === "private") return;

  if (part === "all" || part === "focus") {
    await go(a, "/app/settings", "Settings");
    await button(a.getByLabel("Settings sections"), "Leaderboard").click();
    await a.getByPlaceholder("Enter leaderboard name").fill(alice.name);
    const toggle = a.getByRole("switch", { name: "Join global leaderboard" });
    if (await toggle.getAttribute("aria-checked") !== "true") await toggle.click();
    await responseFor(a, "PATCH", /^\/api\/leaderboard\/me$/, () => button(a, "Save leaderboard settings").click());
    await go(a, "/app/focus", "Focus");
    const durationUnit = a.getByRole("group", { name: "Custom duration unit" });
    const minutesUnit = button(durationUnit, "Minutes");
    const hoursUnit = button(durationUnit, "Hours");
    await hoursUnit.click();
    assert.equal(await hoursUnit.getAttribute("aria-pressed"), "true");
    const hoursInput = a.getByRole("spinbutton", { name: "Custom duration in hours" });
    await hoursInput.fill("1.5");
    await visible(a.getByText("1:30:00", { exact: true }));
    await visible(a.getByText("1 hr 30 min session", { exact: true }));
    await minutesUnit.click();
    assert.equal(await minutesUnit.getAttribute("aria-pressed"), "true");
    assert.equal(await a.getByRole("spinbutton", { name: "Custom duration in minutes" }).inputValue(), "90");
    await hoursUnit.click();
    await hoursInput.fill("13");
    await button(a, "Start focus").click();
    await visible(a.getByText("Choose a duration between 1 minute and 12 hours.", { exact: true }));
    await button(a, "Reset timer").click();
    await a.getByRole("spinbutton", { name: "Custom duration in minutes" }).fill("1");
    await responseFor(a, "POST", /^\/api\/study-sessions\/start$/, () => button(a, "Start focus").click());
    await visible(button(a, "Pause"));
    await a.waitForFunction(() => /^00:[0-5][0-9]$/.test(document.querySelector(".v2f-time")?.textContent || ""), undefined, { timeout: 10000 });
    const timerKey = await a.evaluate(() => Object.keys(localStorage).find(key => key.startsWith("studyos_active_focus_timer:account:")));
    assert(timerKey, "Running timer must have a persistent snapshot");
    const runningSnapshot = await a.evaluate(key => localStorage.getItem(key), timerKey);
    const displayed = Number((await a.locator(".v2f-time").textContent()).split(":").at(-1));
    await a.waitForFunction(before => {
      const current = document.querySelector(".v2f-time")?.textContent;
      return /^00:[0-5][0-9]$/.test(current || "") && Number(current.split(":").at(-1)) <= before - 2;
    }, displayed, { timeout: 10000 });
    assert.equal(await a.evaluate(key => localStorage.getItem(key), timerKey), runningSnapshot,
      "Ordinary countdown ticks should not rewrite the stored timer");
    assert.match(await a.title(), /^00:[0-5][0-9] — StudyOS$/);
    await button(a, "Pause").click();
    await visible(button(a, "Resume"));
    await a.waitForFunction(key => {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      const shown = document.querySelector(".v2f-time")?.textContent;
      return saved?.status === "paused" && saved?.targetEndAt === null &&
        saved.remainingSeconds === Number(shown?.split(":").at(-1));
    }, timerKey);
    await a.reload({ waitUntil: "domcontentloaded" });
    await visible(button(a, "Resume"));
    // A real server-measured minute, not a forged client clock or seeded score.
    await responseFor(a, "POST", /^\/api\/study-sessions$/, () => button(a, "Resume").click(), 85_000);
    await visible(button(a, "Start focus"));
    await visible(a.getByLabel("Study history").getByText("General Study", { exact: true }));
    await go(a, "/app/leaderboard", "Leaderboard");
    await visible(a.getByLabel("Your weekly statistics").getByText("1 XP", { exact: true }));
    await visible(a.getByRole("row").filter({ hasText: alice.name }));
    console.log("PASS real Focus elapsed time, pause/resume restoration and leaderboard XP");
  }
  if (part === "focus") return;
  if (part === "social") {
    // The original account-switching journey signs Alice back in before
    // group creation. Firebase's signup token can predate updateProfile(),
    // while group membership snapshots the verified token's display name.
    // Reproduce the same real UI sign-out/sign-in on this isolated shard.
    await signOut(a);
    await emailForm(a, alice, false);
    // The full local journey already created Bob during account switching.
    // On the independent social shard, register him through the same UI.
    // Keep the subsequent separate-browser sign-in and every social assertion.
    const { context, page } = await newPage();
    try { await emailForm(page, bob, true); await signOut(page); }
    finally { await context.close(); }
  }

  // A second simultaneous browser has a separate Firebase session and socket.
  const { page: b } = await newPage();
  await emailForm(b, bob, false);
  const group = label("E2E study group");
  await go(a, "/app/groups", "Study Groups");
  await button(a, "Create group").click();
  const dialog = a.getByRole("dialog");
  await dialog.getByLabel("Group name").fill(group);
  const create = await responseFor(a, "POST", /^\/api\/groups$/, () => button(dialog, "Create group").click());
  const created = (await create.json()).group;
  assert.match(created.inviteCode, /^[A-F0-9]{8}$/);
  await visible(exact(a, "link", "Open chat"));
  await go(b, "/app/groups", "Study Groups");
  await button(b, "Join group").click();
  await b.getByRole("dialog").getByLabel("Your invite code").fill(created.inviteCode);
  await responseFor(b, "POST", /^\/api\/groups\/join$/, () => button(b.getByRole("dialog"), "Join group").click());
  await visible(exact(b, "link", "Open chat"));
  // Exercise the real group live clock without mocking the socket or API.
  await go(b, "/app/focus", "Focus");
  await b.getByRole("combobox", { name: "Choose live sharing group" }).click();
  await b.getByRole("option", { name: new RegExp(group) }).click();
  await responseFor(b, "POST", /^\/api\/study-sessions\/start$/, () => button(b, "Start focus").click());
  const bobLive = a.locator(".v2g-live-user").filter({ hasText: bob.name });
  const elapsed = bobLive.locator(".v2g-live-time");
  await visible(elapsed);
  const firstElapsed = await elapsed.textContent();
  assert.match(firstElapsed, /^\d+s$/);
  await a.waitForFunction(previous => {
    const clock = document.querySelector(".v2g-live-user .v2g-live-time");
    return clock && clock.textContent !== previous;
  }, firstElapsed, { timeout: 10_000 });
  await responseFor(b, "POST", /^\/api\/study-sessions$/, () => button(b, "Finish").click());
  await absent(bobLive);
  await visible(a.getByText("Nobody is studying right now", { exact: true }));
  await go(b, "/app/groups", "Study Groups");
  await visible(exact(b, "link", "Open chat"));
  console.log("PASS group live-sharing clock advances and clears on finish");
  const composer = page => page.getByRole("textbox", { name: "Message " + group });
  async function openBundledChat(page) {
    // The Groups page loads its own membership list independently of the
    // Open chat link. Finish that legitimate read before measuring Chat
    // entry, rather than attributing delayed auth/token work to Chat.
    await visible(page.locator(".v2g-member-list").getByText("You", { exact: true }));
    const reads = [];
    const messagesPath = "/api/groups/" + created._id + "/messages";
    const membersPath = "/api/groups/" + created._id + "/members";
    const record = request => {
      const url = new URL(request.url());
      if (url.origin === API && request.method() === "GET" &&
          [messagesPath, membersPath].includes(url.pathname)) {
        reads.push(url.pathname + url.search);
      }
    };
    page.on("request", record);
    try {
      const response = await responseFor(page, "GET", /^\/api\/groups\/[^/]+\/messages$/,
        () => exact(page, "link", "Open chat").click());
      const data = await response.json();
      assert(Array.isArray(data.messages) && Array.isArray(data.receiptMembers));
      await visible(composer(page));
      await visible(page.locator(".chats-message-viewport").getByText("No messages yet", { exact: true }));
      assert.deepEqual(reads, [messagesPath + "?include=receipts"]);
    } finally {
      page.off("request", record);
    }
  }
  await Promise.all([openBundledChat(a), openBundledChat(b)]);
  console.log("PASS chat opening bundles history and receipt reads on both authenticated browsers");
  // Bob sends first; Alice receiving proves she has joined the socket room.
  const first = label("Bob live message");
  await composer(b).fill(first);
  await button(b, "Send message").click();
  await visible(a.locator(".chats-message-viewport").getByText(first, { exact: true }));
  // A typing burst is transient: empty input, idle, and blur must clear it.
  const aliceTyping = b.getByText(alice.name + " is typing", { exact: true });
  await composer(a).fill("Typing test");
  await visible(aliceTyping);
  await composer(a).fill("");
  await absent(aliceTyping);
  await composer(a).fill("Typing until idle");
  await visible(aliceTyping);
  await absent(aliceTyping);
  await composer(a).fill("Typing until blur");
  await visible(aliceTyping);
  await composer(a).blur();
  await absent(aliceTyping);
  await composer(a).fill("");
  console.log("PASS real two-user typing indicator clears on empty input, idle and blur");
  // Count formatting work on the actual rendered chat, not a time-based
  // assertion. Typing must not re-render already-loaded message rows.
  await a.evaluate(() => {
    const original = Date.prototype.toLocaleTimeString;
    const probe = { calls: 0, restore: () => { Date.prototype.toLocaleTimeString = original; } };
    window.__studyosChatFormatProbe = probe;
    Date.prototype.toLocaleTimeString = function (locale, options) {
      if (options?.hour === "2-digit" && options?.minute === "2-digit") probe.calls++;
      return original.call(this, locale, options);
    };
  });
  try {
    const draft = "Memoized chat draft";
    await composer(a).pressSequentially(draft);
    assert.equal(await composer(a).inputValue(), draft);
    const calls = await a.evaluate(() => window.__studyosChatFormatProbe.calls);
    assert(calls <= 2, "Unchanged messages were reformatted during typing: " + calls);
    console.log("PASS chat composer updates preserve rendered messages; " + calls + " timestamp formats for " + draft.length + " characters");
  } finally {
    await a.evaluate(() => {
      window.__studyosChatFormatProbe.restore();
      delete window.__studyosChatFormatProbe;
    });
    await composer(a).fill("");
  }

  const sourceRow = a.locator(".chats-message-block").filter({ hasText: first });
  const sourceId = await sourceRow.getAttribute("data-message-id");
  const source = page => page.locator(`[data-message-id="${sourceId}"]`);
  const options = button(source(a), "Message options");
  await options.click();
  await visible(button(a, "React with 👍"));
  assert.equal(await options.getAttribute("aria-expanded"), "true");
  await options.click();
  await absent(button(a, "React with 👍"));
  assert.equal(await options.getAttribute("aria-expanded"), "false");
  await options.click();
  await button(a, "React with 👍").click();
  await visible(button(source(a), "👍 reaction, 1"));
  await visible(button(source(b), "👍 reaction, 1"));
  await button(source(a), "👍 reaction, 1").click();
  await absent(button(source(a), "👍 reaction, 1"));
  await absent(button(source(b), "👍 reaction, 1"));

  await options.click();
  await button(a, "Reply").click();
  const second = label("Alice live reply");
  await composer(a).fill(second);
  await button(a, "Send message").click();
  await visible(b.locator(".chats-message-viewport").getByText(second, { exact: true }));
  const reply = b.locator(".chats-message-block").filter({ hasText: second });
  await visible(reply.locator(".chats-message-reply-quote").getByText(first, { exact: true }));
  await reply.locator(".chats-message-reply-quote").click();
  await b.waitForFunction(id => document.querySelector(`[data-message-id="${id}"]`)?.classList.contains("is-reply-target"), sourceId);
  console.log("PASS two-user live Socket.IO chat, message menu, reaction toggles and reply navigation");

  // Hold an actual authenticated API snapshot while the other browser mutates
  // the room. Live events must survive the late response, including an unsend
  // of a quoted message and a reaction on a message already in the snapshot.
  const historyUrl = API + "/api/groups/" + created._id + "/messages?include=receipts";
  const capturedHistory = Promise.withResolvers();
  const releaseHistory = Promise.withResolvers();
  const holdHistory = async route => {
    try {
      const snapshot = await route.fetch();
      assert(snapshot.ok());
      const data = await snapshot.json();
      assert(data.messages.some(message => message._id === sourceId && message.message === first));
      capturedHistory.resolve();
      await releaseHistory.promise;
      await route.fulfill({ response: snapshot });
    } catch (error) {
      capturedHistory.reject(error);
      throw error;
    }
  };
  await a.route(historyUrl, holdHistory);
  try {
    await button(a, "Refresh chats").click();
    await Promise.race([capturedHistory.promise, delay(20_000).then(() => { throw Error("History snapshot was not captured"); })]);

    await button(reply, "Message options").click();
    await button(b, "React with 👍").click();
    await visible(button(reply, "👍 reaction, 1"));

    await button(source(b), "Message options").click();
    await button(b, "Unsend").click();
    await button(b.getByRole("dialog", { name: "Unsend message?" }), "Unsend").click();
    await visible(source(b).getByText("This message was unsent", { exact: true }));

    const duringRefresh = label("Message during delayed history");
    await composer(b).fill(duringRefresh);
    await button(b, "Send message").click();
    // The sidebar preview is rendered even while the history skeleton is
    // visible. This is an observable barrier for Alice's real socket delivery.
    await visible(a.locator(".chats-room-item.is-active").getByText(duringRefresh, { exact: true }));

    releaseHistory.resolve();
    const viewport = a.locator(".chats-message-viewport");
    await visible(viewport.getByText(duringRefresh, { exact: true }));
    assert.equal(await viewport.getByText(duringRefresh, { exact: true }).count(), 1);
    await visible(source(a).getByText("This message was unsent", { exact: true }));
    const aliceReply = a.locator(".chats-message-block").filter({ hasText: second });
    await visible(aliceReply.locator(".chats-message-reply-quote").getByText("Message unavailable", { exact: true }));
    await visible(button(aliceReply, "👍 reaction, 1"));
    await absent(viewport.getByText(first, { exact: true }));
    console.log("PASS delayed chat history preserves live delivery, reactions, unsend and reply redaction");
  } finally {
    releaseHistory.resolve();
    await a.unroute(historyUrl, holdHistory);
  }

  const bytes = Buffer.from(label("StudyOS local file bytes") + "\n");
  const file = "studyos-e2e.txt";
  await a.locator('input[type="file"]').setInputFiles({ name: file, mimeType: "text/plain", buffer: bytes });
  // Cut the exact real signed storage PUT after the API has issued its grant.
  // Never fake success or send any traffic outside the loopback fixture.
  let interruptedPuts = 0;
  const storageRoute = STORE + "/**";
  const interruptUpload = async route => {
    if (route.request().method() !== "PUT") return route.fallback();
    interruptedPuts++;
    await route.abort("internetdisconnected");
  };
  await a.route(storageRoute, interruptUpload);
  try {
    await button(a, "Send message").click();
    await visible(a.getByText("Upload failed", { exact: true }));
    assert.equal(interruptedPuts, 1, "Expected one interrupted real storage PUT");
    assert.equal(await button(b, "Download " + file).count(), 0, "Failed upload reached the receiver");
  } finally {
    await a.unroute(storageRoute, interruptUpload);
  }
  // The file stays staged. A manual retry uses a fresh grant and sends it once.
  const finalized = await responseFor(a, "POST", /^\/api\/groups\/[^/]+\/attachments\/finalize$/, () => button(a, "Send message").click());
  const storedAttachment = (await finalized.json()).message.attachments[0];
  assert.equal(storedAttachment.fileName, file);
  assert.equal(storedAttachment.size, bytes.length);
  await visible(button(a, "Download " + file));
  await visible(button(b, "Download " + file));
  const downloadPromise = b.waitForEvent("download", { timeout: 25_000 });
  await button(b, "Download " + file).click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), file);
  assert.deepEqual(await readFile(await download.path()), bytes);
  await b.reload({ waitUntil: "domcontentloaded" });
  await visible(b.locator(".chats-message-viewport").getByText(second, { exact: true }));
  await visible(button(b, "Download " + file));
  assert.equal(await button(b, "Download " + file).count(), 1, "Retry created duplicate attachments");
  console.log("PASS interrupted signed upload, retained file, manual retry, one delivery, byte-for-byte download and persisted chat history");

  // Real image signing and lazy preview loading through the private chat
  // scrollport, including keyboard-friendly lightbox dismissal.
  const imageFile = "studyos-e2e-image.png";
  // A one-pixel PNG can collapse the auto-sized image bubble to an
  // unclickable dot; use a real preview-sized PNG for this interaction.
  const imageBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAPAAAACgCAIAAAC9uXYyAAABRElEQVR42u3SQREAMAjAsDEvKEM+JlDBh0sk9BpZ/eCKLwGGBkODocHQGBoMDYYGQ4OhMTQYGgwNhgZDY2gwNBgaDA2GxtBgaDA0GBoMjaHB0GBoMDQYGkODocHQYGgwNIYGQ4OhwdAYGgwNhgZDg6ExNBgaDA2GBkNjaDA0GBoMDYbG0GBoMDQYGgyNocHQYGgwNBgaQ4OhwdBgaDA0hgZDg6HB0GBoDA2GBkODoTE0GBoMDYYGQ2NoMDQYGgwNhsbQYGgwNBgaDI2hwdBgaDA0GBpDg6HB0GBoMDSGBkODocHQYGgMDYYGQ4OhMTQYGgwNhgZDY2gwNBgaDA2GxtBgaDA0GBoMjaHB0GBoMDQYGkODocHQYGgwNIYGQ4OhwdBgaAwNhgZDg6HB0BgaDA2GBkNjaDA0GBoMDYbG0GBoMDTsGKesArPx9QTYAAAAAElFTkSuQmCC", "base64");
  await a.locator('input[type="file"]').setInputFiles({ name: imageFile, mimeType: "image/png", buffer: imageBytes });
  const imageFinalized = await responseFor(a, "POST", /^\/api\/groups\/[^/]+\/attachments\/finalize$/, () => button(a, "Send message").click());
  const imageMessage = (await imageFinalized.json()).message;
  assert.equal(imageMessage.attachments[0].fileName, imageFile);
  assert.equal(imageMessage.attachments[0].mimeType, "image/png");
  const imageRow = b.locator(`[data-message-id="${imageMessage._id}"]`);
  // Reload to exercise preview signing from persisted chat history, not a
  // socket subscription that may still be reconnecting after the text test.
  const signedPreview = await responseFor(b, "GET", new RegExp(`/api/groups/[^/]+/messages/${imageMessage._id}/attachments/download-url$`), async () => {
    await b.reload({ waitUntil: "domcontentloaded" });
    await visible(imageRow);
    console.log("PASS image finalized and present in receiver's persisted history");
    await imageRow.scrollIntoViewIfNeeded();
  });
  assert.equal(new URL((await signedPreview.json()).downloadUrl).origin, STORE);
  console.log("PASS receiver authorized the persisted image preview");
  const imagePreview = button(imageRow, "Open " + imageFile + " preview");
  await visible(imagePreview);
  await imagePreview.scrollIntoViewIfNeeded();
  await b.waitForFunction(name => {
    const image = [...document.querySelectorAll(".chats-attachment-preview img")].find(el => el.alt === name);
    return image?.complete && image.naturalWidth === 240 && image.naturalHeight === 160;
  }, imageFile);
  await imagePreview.focus();
  await imagePreview.press("Enter");
  const imageDialog = exact(b, "dialog", imageFile);
  await visible(imageDialog);
  await visible(imageDialog.getByRole("img", { name: imageFile, exact: true }));
  await b.keyboard.press("Escape");
  await absent(imageDialog);
  assert.equal(await imagePreview.evaluate(el => document.activeElement === el), true, "Lightbox restores preview focus");
  console.log("PASS near-viewport signed image preview, keyboard lightbox and Escape focus restoration");


  // Study Rooms use the real verified Focus run and authenticated socket.
  await Promise.all([go(a, "/app/study-rooms", "Study Rooms"), go(b, "/app/study-rooms", "Study Rooms")]);
  const directoryGroup = page => page.getByRole("button", { name: new RegExp(group) });
  await visible(directoryGroup(b).getByText("0 studying · 0 in room", { exact: true }));
  await directoryGroup(a).click();
  await visible(directoryGroup(b).getByText("0 studying · 1 in room", { exact: true }));
  await responseFor(a, "POST", /^\/api\/study-sessions\/start$/, () => button(a, "Start focus").click());
  await visible(directoryGroup(b).getByText("1 studying · 1 in room", { exact: true }));
  await button(a, "Invite").click();
  const privateInviteURL = await a.getByRole("textbox", { name: "Room invitation link" }).inputValue();
  assert.equal(new URL(privateInviteURL).origin, WEB);
  await button(a, "Close invitation").click();
  await b.goto(privateInviteURL, { waitUntil: "domcontentloaded" });
  const invite = b.getByLabel("Room invitation", { exact: true });
  await visible(invite.getByText(`Join ${group}?`, { exact: true }));
  await visible(a.getByText("· 1 in room", { exact: true }));
  await absent(b.locator(".room-timer"));
  await button(invite, "Join room").click();
  await Promise.all([
    visible(a.getByText("· 2 in room", { exact: true })),
    visible(b.getByText("· 2 in room", { exact: true })),
  ]);
  // Each account can customize its live desk; only opted-in desks can be
  // encouraged, and a reaction appears only on its intended recipient.
  await button(b, "Customize desk").click();
  const studio = b.getByLabel("Customize your desk", { exact: true });
  await visible(studio);
  await studio.getByRole("combobox", { name: "Study activity" }).click();
  await b.getByRole("option", { name: "Typing", exact: true }).click();
  await studio.getByRole("combobox", { name: "Desk lamp" }).click();
  await b.getByRole("option", { name: "Round", exact: true }).click();
  await visible(studio.locator('.room-desk--running[data-activity=typing][data-lamp=round]'));
  await button(studio, "Break").click();
  await visible(studio.locator('.room-desk--paused[data-activity=typing][data-lamp=round] .room-desk-steam'));
  await button(studio, "Study").click();
  await visible(studio.locator('.room-desk--running .room-desk-typing'));
  await studio.getByRole("combobox", { name: "Desk accessory" }).click();
  assert.equal(await b.getByRole("option", { name: "Plant · Locked", exact: true }).getAttribute("aria-disabled"), "true");
  await b.keyboard.press("Escape");
  await studio.getByLabel("Share session milestones and receive silent encouragement").check();
  await button(studio, "Save desk").click();
  await absent(studio);
  const bobDesk = a.locator(".room-participant").filter({ hasText: bob.name });
  await visible(bobDesk.locator('.room-desk[data-activity=typing][data-lamp=round]'));
  await button(bobDesk, "Wave to " + bob.name).click();
  await visible(b.locator(".room-participant").filter({ hasText: alice.name }).getByText("Encouragement received", { exact: true }));
  assert.equal(await a.locator(".desk-event").count(), 0);
  await b.reload({ waitUntil: "domcontentloaded" });
  await visible(b.locator(".room-participant.is-self .room-desk[data-activity=typing][data-lamp=round]"));
  await a.getByRole("combobox", { name: "Choose room scenery" }).click();
  await a.getByRole("option", { name: "Auto · local time", exact: true }).click();
  await visible(a.locator('.room-atmosphere[data-phase]:not([data-phase=fixed])'));
  await a.getByRole("combobox", { name: "Choose room scenery" }).click();
  await a.getByRole("option", { name: "Snowfall", exact: true }).click();
  await visible(a.locator('.room-atmosphere[data-scene=snow] .atmosphere-layer[data-scene=snow]'));
  await a.getByRole("combobox", { name: "Choose room scenery" }).click();
  await a.getByRole("option", { name: "Rain", exact: true }).click();
  await a.getByRole("combobox", { name: "Ambient sound" }).click();
  await a.getByRole("option", { name: "Ocean waves", exact: true }).click();
  await a.reload({ waitUntil: "domcontentloaded" });
  await visible(button(a, "Pause focus"));
  await visible(a.locator(".room-timer.room-environment--rain"));
  await visible(a.getByRole("combobox", { name: "Ambient sound" }).getByText("Ocean waves", { exact: true }));
  await visible(button(a, "Play sound"));
  await visible(b.locator(".room-participant.is-running").filter({ hasText: alice.name }));
  await a.getByLabel("Share my subject").check();
  await visible(b.locator(".room-participant.is-running").getByText("General Study", { exact: true }));
  // SPA navigation must not cause a disconnect, lose the room timer or
  // duplicate the Focus controller/run. Sound stays playing until muted/left.
  // Observe the actual Web Audio graph, not merely the mixer controls.
  await a.evaluate(() => {
    const audio = (window.AudioContext || window.webkitAudioContext).prototype;
    const createSource = audio.createBufferSource;
    const createBuffer = audio.createBuffer;
    const probe = window.__roomAudioGraph = { sources: 0, buffers: 0, ended: 0 };
    audio.createBufferSource = function (...args) {
      const source = createSource.apply(this, args);
      probe.sources++;
      source.addEventListener("ended", () => { probe.ended++; }, { once: true });
      return source;
    };
    audio.createBuffer = function (...args) {
      probe.buffers++;
      return createBuffer.apply(this, args);
    };
    window.__restoreRoomAudioGraph = () => {
      audio.createBufferSource = createSource;
      audio.createBuffer = createBuffer;
    };
  });
  await button(a, "Play sound").click();
  await visible(button(a, "Mute sound"));
  await button(a, "Sound mixer").click();
  const mixer = a.getByLabel("Ambient sound mixer", { exact: true });
  await visible(mixer);
  assert.equal(await mixer.getByLabel("Ocean waves layer volume").inputValue(), "100");
  await mixer.getByLabel("Brown noise layer volume").press("End");
  assert.equal(await mixer.getByLabel("Brown noise layer volume").inputValue(), "100");
  assert.equal(await mixer.getByLabel("Ocean waves layer volume").inputValue(), "100");
  await visible(a.getByRole("combobox", { name: "Ambient sound" }).getByText("Custom mix", { exact: true }));
  assert.deepEqual(await a.evaluate(() => window.__roomAudioGraph), { sources: 2, buffers: 2, ended: 0 });
  await mixer.getByLabel("Brown noise layer volume").press("Home");
  await a.waitForFunction(() => window.__roomAudioGraph.ended === 1);
  await visible(button(a, "Mute sound"));
  assert.deepEqual(await a.evaluate(() => window.__roomAudioGraph), { sources: 2, buffers: 2, ended: 1 });
  await mixer.getByLabel("Brown noise layer volume").press("End");
  assert.deepEqual(await a.evaluate(() => window.__roomAudioGraph), { sources: 3, buffers: 2, ended: 1 });
  await a.evaluate(() => window.__restoreRoomAudioGraph());
  console.log("PASS muted ambient layer releases its native audio source and reuses its PCM buffer");
  await button(mixer, "Close sound mixer").click();
  await visible(button(a, "Mute sound"));
  const readRun = page => page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("studyos_active_focus_timer:account:"));
    return JSON.parse(localStorage.getItem(key))?.runId;
  });
  const runId = await readRun(a);
  assert(runId, "Missing verified Focus run");
  await button(a, "Zen").click();
  const sharedZen = a.getByRole("dialog", { name: "Shared Zen mode" });
  await visible(sharedZen);
  await visible(button(sharedZen, "Pause"));
  await visible(sharedZen.locator(".studyos-zen-scene.room-environment--rain[data-ready=true]"));
  const weatherStage = sharedZen.locator(".room-atmosphere--zen");
  assert.equal(await weatherStage.getAttribute("data-motion"), "false", "Respect reduced motion by default");
  await button(sharedZen, "Motion off").click();
  await visible(weatherStage.locator(".atmosphere-rain i").first());
  await a.waitForFunction(() => document.querySelector(".room-atmosphere--zen")?.getAttribute("data-active") === "true");
  const drop = weatherStage.locator(".atmosphere-rain i").first();
  const firstTransform = await drop.evaluate(el => getComputedStyle(el).transform);
  assert.equal(await drop.evaluate(el => getComputedStyle(el).animationPlayState), "running");
  assert.equal(await drop.evaluate(el => getComputedStyle(el).animationIterationCount), "infinite");
  assert(await drop.evaluate(el => parseFloat(getComputedStyle(el).animationDuration) >= 2), "Rain animation must not be shortened by global reduced-motion CSS");
  await a.waitForFunction(previous => {
    const el = document.querySelector(".room-atmosphere--zen .atmosphere-rain i");
    return el && getComputedStyle(el).transform !== "none" && getComputedStyle(el).transform !== previous;
  }, firstTransform, { timeout: 5000 });
  await button(sharedZen, "Motion on").click();
  await absent(weatherStage.locator(".atmosphere-rain"));

  await visible(sharedZen.locator(".zen-room-grid .room-participant").filter({ hasText: bob.name }));
  await visible(button(sharedZen, "Mute sound"));
  await button(sharedZen, "Pause").click();
  await visible(b.locator(".room-participant.is-paused").filter({ hasText: alice.name }));
  await visible(b.locator(".room-participant.is-paused").filter({ hasText: alice.name }).locator(".room-desk--paused .room-desk-steam"));
  await button(sharedZen, "Resume").click();
  await visible(b.locator(".room-participant.is-running").filter({ hasText: alice.name }));
  await visible(b.locator(".room-participant.is-running").filter({ hasText: alice.name }).locator(".room-desk--running .room-desk-light"));
  await button(b, "Leave").click();
  await visible(sharedZen.getByText("1 left", { exact: true }));
  await directoryGroup(b).click();
  await visible(sharedZen.getByText("1 joined", { exact: true }));
  await visible(sharedZen.locator(".zen-room-grid .room-participant").filter({ hasText: bob.name }));
  await sharedZen.getByRole("button", { name: /Exit Zen/ }).click();
  await absent(sharedZen);
  assert.equal(await readRun(a), runId);
  await visible(button(a, "Mute sound"));
  const readRoomTime = page => page.locator(".room-participant.is-self .room-participant-time").textContent();
  const initialRoomTime = await readRoomTime(a);
  await exact(a, "link", "Notes").click();
  await visible(exact(a, "heading", "Notes"));
  const dock = a.getByLabel("Active study room");
  await visible(dock.getByText(group, { exact: true }));
  await visible(button(dock, "Mute sound"));
  await visible(b.getByText("· 2 in room", { exact: true }));
  await visible(b.locator(".room-participant.is-running").getByText("General Study", { exact: true }));
  await button(dock, "Pause room focus").click();
  await visible(b.locator(".room-participant.is-paused").filter({ hasText: alice.name }));
  await button(dock, "Resume room focus").click();
  await visible(b.locator(".room-participant.is-running").filter({ hasText: alice.name }));
  await exact(a, "link", "Focus").click();
  await visible(exact(a, "heading", "Focus"));
  await visible(button(a, "Pause"));
  await visible(button(dock, "Mute sound"));
  await dock.getByRole("link").click();
  await visible(exact(a, "heading", "Study Rooms"));
  await visible(button(a, "Mute sound"));
  await visible(a.locator(".room-timer.room-environment--rain"));
  assert.equal(await readRun(a), runId, "Navigating replaced the Focus run");
  assert((await readRoomTime(a)) >= initialRoomTime, "Navigating reset room time");
  assert.equal(await a.getByLabel("Share my subject").isChecked(), true);
  await delay(1200);
  await responseFor(a, "POST", /^\/api\/study-sessions$/, () => button(a, "Finish & save").click());
  await visible(b.locator(".room-participant.is-idle").filter({ hasText: alice.name }));
  await exact(b, "link", "Tasks").click();
  await visible(exact(b, "heading", "Tasks"));
  const bobDock = b.getByLabel("Active study room");
  await visible(bobDock);
  await button(bobDock, "Leave study room").click();
  await absent(bobDock);
  await visible(a.getByText("· 1 in room", { exact: true }));
  await button(a, "Continue").click();

  // Simulate a second device starting Focus for this authenticated account.
  // This uses the isolated test API and really revokes the active run.
  const recoveryStart = await responseFor(a, "POST", /^\/api\/study-sessions\/start$/, () => button(a, "Start focus").click());
  const authHeader = (await recoveryStart.request().allHeaders()).authorization;
  assert(authHeader, "Focus start did not include its test account token");
  await delay(1500);
  const replacementRun = await a.request.post(API + "/api/study-sessions/start", {
    headers: { Authorization: authHeader },
  });
  assert.equal(replacementRun.status(), 201);
  const [rejectedFinish] = await Promise.all([
    a.waitForResponse(response => response.url() === API + "/api/study-sessions" && response.request().method() === "POST"),
    button(a, "Finish & save").click(),
  ]);
  assert.equal(rejectedFinish.status(), 409);
  await visible(button(a, "Save privately"));
  assert(await button(a, "Save privately").isEnabled());
  await button(a, "Zen").click();
  await visible(sharedZen);
  await visible(button(sharedZen, "Save privately"));
  assert(await button(sharedZen, "Save privately").isEnabled());
  await sharedZen.getByRole("button", { name: /Exit Zen/ }).click();
  await absent(sharedZen);
  await exact(a, "link", "Focus").click();
  await visible(button(a, "Save privately"));
  await exact(a, "link", "Study Rooms").click();
  await visible(button(a, "Save privately"));
  const recovered = await responseFor(a, "POST", /^\/api\/study-sessions$/, () => button(a, "Save privately").click());
  assert.equal((await recovered.json()).verified, false);
  await button(a, "Continue").click();
  await absent(button(a, "Save privately"));
  console.log("PASS revoked Focus recovery across Study Rooms, shared Zen and Focus; personal history only");

  await button(a, "Leave").click();
  console.log("PASS Study Rooms with authorized invitations, shared Zen live desks and timer, remembered atmosphere, persistent presence/audio, shared verified Focus controller and explicit departure");

  // Responsive app shell on a touch-sized Chromium device, using a third
  // authenticated account and the actual mobile settings navigation.
  const { page: m } = await newPage(true);
  const mobile = credentials("Mobile");
  await m.goto(privateInviteURL, { waitUntil: "domcontentloaded" });
  await m.waitForURL(/get-started\?room=/);
  await button(m, "Continue with Email").click();
  await button(m, "Create account").click();
  await fillEmailForm(m, mobile, true);
  await button(m, "Create Account").click();
  await m.waitForURL(/app\/study-rooms\?room=/, { timeout: 30_000 });
  const denied = m.getByLabel("Room invitation", { exact: true });
  await visible(denied.getByText("Room unavailable", { exact: true }));
  assert(!(await denied.innerText()).includes(group), "Private room name was disclosed");
  assert.equal(await button(denied, "Join room").count(), 0);
  await button(denied, "Dismiss").click();
  const nav = m.getByRole("navigation", { name: "Mobile navigation" });
  await visible(nav);
  await exact(nav, "link", "Tasks").click();
  await visible(exact(m, "heading", "Tasks"));
  await assertNoOverflow(m);
  const mobileTask = label("Mobile task");
  await assertCleanTaskFocus(m, true);
  await responseFor(m, "POST", /^\/api\/tasks$/, async () => {
    await m.getByRole("textbox", { name: "Task title" }).fill(mobileTask);
    await button(m, "Add task").click();
  });
  await visible(button(m, "Edit " + mobileTask));
  await button(nav, "More navigation").click();
  await exact(m.getByRole("dialog"), "link", "Settings").click();
  await visible(exact(m, "heading", "Settings"));
  await button(m.getByLabel("Settings sections"), "Account").click();
  await visible(exact(m, "heading", "Account"));
  await visible(m.getByText(mobile.email, { exact: true }));
  await assertNoOverflow(m);
  await button(m, "Back to Settings").click();
  await visible(exact(m, "heading", "Settings"));
  await button(m.getByLabel("Settings sections"), "Appearance").click();
  await m.getByRole("button", { name: /^Coffee Warm cream and espresso tones/ }).click();
  await m.waitForFunction(() => document.body.classList.contains("coffee-theme"));
  await assertNoOverflow(m);
  await m.goto(WEB + "/app/study-rooms?room=public%3Aquiet", { waitUntil: "domcontentloaded" });
  await visible(exact(m, "heading", "Study Rooms"));
  const publicInvite = m.getByLabel("Room invitation", { exact: true });
  await visible(publicInvite.getByText("Join Quiet Room?", { exact: true }));
  await button(publicInvite, "Join room").click();
  await visible(m.locator(".room-participant.is-self"));
  assert.equal((await m.locator(".room-participant-grid").evaluate(el => getComputedStyle(el).gridTemplateColumns)).split(" ").length, 4);
  await assertNoOverflow(m);
  await button(m, "Customize desk").click();
  const mobileStudio = m.getByLabel("Customize your desk", { exact: true });
  await visible(mobileStudio);
  await assertNoOverflow(m);
  await button(mobileStudio, "Close desk customization").click();
  await button(m, "Sound mixer").click();
  const mobileMixer = m.getByLabel("Ambient sound mixer", { exact: true });
  await visible(mobileMixer);
  await assertNoOverflow(m);
  await button(mobileMixer, "Close sound mixer").click();
  await button(m, "Zen").click();
  const mobileZen = m.getByRole("dialog", { name: "Shared Zen mode" });
  await visible(button(mobileZen, "Start focus"));
  await visible(mobileZen.locator(".zen-room-grid .room-participant.is-self"));
  await assertNoOverflow(m);
  await mobileZen.getByRole("button", { name: /Exit Zen/ }).click();
  await absent(mobileZen);
  await exact(nav, "link", "Tasks").click();
  const mobileDock = m.getByLabel("Active study room");
  await visible(mobileDock.getByText("Quiet Room", { exact: true }));
  await assertNoOverflow(m);
  await button(mobileDock, "Leave study room").click();
  await absent(mobileDock);

  await exact(nav, "link", "Home").click();
  await visible(m.locator(".ds-clean[aria-busy=false]"));
  await visible(m.locator(".ds-streak-slot .sf2-trigger"));
  await assertNoOverflow(m);
  assert.equal(await m.locator(".ds-streak-slot .sf2-trigger").evaluate(el => getComputedStyle(el).position), "static");
  await visible(button(m, "Mark " + mobileTask + " as complete"));
  await responseFor(m, "PATCH", /^\/api\/tasks\/[^/]+$/, () => button(m, "Mark " + mobileTask + " as complete").click());
  await absent(button(m, "Mark " + mobileTask + " as complete"));
  const chartDay = m.locator(".ds-chart-day:not(:disabled)").first();
  await chartDay.click();
  assert.equal(await chartDay.getAttribute("aria-pressed"), "true");
  await assertNoOverflow(m);
  await exact(nav, "link", "Focus").click();
  await visible(exact(m, "heading", "Focus"));
  await button(m, "Custom").click();
  await visible(m.getByRole("dialog", { name: "Custom duration", exact: true }));
  const mobileUnit = m.getByRole("group", { name: "Custom duration unit" });
  await visible(button(mobileUnit, "Minutes"));
  await visible(button(mobileUnit, "Hours"));
  await button(mobileUnit, "Hours").click();
  assert.equal(await button(mobileUnit, "Hours").getAttribute("aria-pressed"), "true");
  await m.getByRole("spinbutton", { name: "Custom duration in hours" }).fill("2");
  await button(m, "Done").click();
  await visible(m.getByText("2:00:00", { exact: true }));
  await assertNoOverflow(m);
  assert.equal(await m.getByLabel("Focus statistics", { exact: true }).count(), 0);
  await button(m, "Focus settings").click();
  const focusSettings = m.getByRole("dialog", { name: "Focus settings", exact: true });
  await visible(focusSettings);
  await visible(focusSettings.getByRole("combobox", { name: "Choose live sharing group" }));
  await button(focusSettings, "Reset timer").click();
  await absent(focusSettings);
  console.log("PASS mobile task flow, native settings navigation, custom Focus hours and viewport checks");

  // Synthetic mobile account only: ensure the confirmed Settings reset uses
  // the single bulk endpoint, not whole-library GETs and per-record deletes.
  await go(m, "/app/settings?section=danger", "Danger Zone");
  await visible(button(m, "Delete everything"));
  await button(m, "Delete everything").click();
  const resetDialog = m.getByRole("dialog", { name: "Delete all StudyOS data?" });
  await visible(resetDialog);
  assert(await button(resetDialog, "Delete all data").isDisabled());
  await resetDialog.getByPlaceholder("DELETE").fill("DELETE");
  const resetRequests = [];
  const recordReset = request => {
    const url = new URL(request.url());
    if (url.origin === API && (request.method() === "DELETE" ||
        (request.method() === "GET" && /^\/api\/(tasks|subjects|notes|events|study-sessions|flashcards)(\/|$)/.test(url.pathname)))) {
      resetRequests.push([request.method(), url.pathname]);
    }
  };
  m.on("request", recordReset);
  try {
    const reset = await responseFor(m, "DELETE", /^\/api\/account\/study-data$/, () => button(resetDialog, "Delete all data").click());
    const receipt = await reset.json();
    assert.equal(receipt.deleted, true);
    assert.equal(receipt.deletedCounts.tasks, 1);
    assert.deepEqual(reset.request().postDataJSON(), { confirmation: "DELETE" });
    await absent(resetDialog);
    await visible(m.getByText("All account StudyOS data deleted", { exact: true }));
    assert.deepEqual(resetRequests, [["DELETE", "/api/account/study-data"]]);
  } finally { m.off("request", recordReset); }
  await go(m, "/app/tasks", "Tasks");
  await visible(m.getByText("No tasks yet", { exact: true }));
  console.log("PASS confirmed Settings study-data reset uses one account-scoped DELETE and no list downloads");
}

try {
  // Firebase CLI starts its Auth Emulator using the local demo project.
  await waitReady(AUTH + "/emulator/v1/projects/demo-studyos-e2e/config");
  const backend = start("server/tests/e2e/start.cjs", true);
  start("client/e2e/frontend.mjs");
  await Promise.all([
    waitReady(API + "/api/health/ready", async response => (await response.json()).status === "ok"),
    waitReady(WEB + "/app/tasks", async response => (await response.text()).includes('id="root"')),
  ]);
  browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
  if (enabled("guest-ui")) {
    await landingJourney();
    await comebackJourney();
    await onboardingJourney();
    await existingGuestOnboardingJourney();
    await flashcardClockJourney();
    await flashcardLibraryDraftJourney({ newPage, WEB });
    {
      const { context, page } = await newPage(false);
      try {
        await context.addInitScript(() => {
          localStorage.setItem("studyos_guest_mode", "true");
          localStorage.setItem("studyos_onboarding_v1:guest", "completed");
        });
        await flashcardDeckDeletionJourney({ context, page, WEB, guest: true });
      } finally { await context.close(); }
    }
  }
  if (enabled("guest-study-start")) {
    await guestDeckStorageJourney({ newPage, WEB, root });
    await guestFocusCompletionJourney({ newPage, WEB, root });
    await guestMigrationSnapshotJourney({ newPage, WEB, root });
    await guestTaskUpdatesJourney({ newPage, WEB });
    await boundedTaskRenderingJourney({newPage,WEB});
    await guestNoteConflictsJourney({ newPage, WEB });
  }
  if (enabled("guest-documents")) {
    await documentStudyJourney({newPage,WEB,API,guest:true});
    await examPlanJourney({newPage,WEB,API,guest:true});
  }
  if (enabled("guest-study-end")) {
    await guestSubjectConflictsJourney({ newPage, WEB });
    await guestCalendarConflictsJourney({ newPage, WEB });
    await focusHistoryJourney();
    await calendarGridJourney();
    await subjectListJourney();
    await noteTileJourney();
    await dashboardFocusJourney();
    await scheduledDatesJourney({ newPage, WEB });
    await guestMigrationDialogJourney();
  }
  if (enabled("auth-extra")) {
    await offlineWorkspaceJourney({newPage,WEB,API,emailForm,credentials,go,button,visible,responseFor});
    await documentStudyJourney({newPage,WEB,API,emailForm,credentials,guest:false});
    await examPlanJourney({newPage,WEB,API,emailForm,credentials,guest:false});
  }
  if (enabled("auth-private") && enabled("auth-focus") && enabled("auth-social")) {
    await journeys(); // Preserve the original shared-account sequence for local full runs.
  } else {
    if (enabled("auth-private")) await journeys("private");
    if (enabled("auth-focus")) await journeys("focus");
    if (enabled("auth-social")) await journeys("social");
  }
  if (enabled("chaos")) {
    // Release the happy-path clients and their sockets before running the
    // adversarial cases (all clients share a loopback IP rate-limit bucket).
    await Promise.all(contexts.map(context => context.close()));
    await chaosJourneys({
      API, WEB, AUTH, backend, newPage, openEmailForm, fillEmailForm, emailForm, signOut,
      go, visible, button, exact, responseFor, assertNoOverflow, credentials, label
    });
  }
  console.log(suite === "all" ? "All StudyOS browser and chaos journeys passed." : "StudyOS browser suite passed: " + suite);
} catch (error) {
  await screenshotFailures();
  throw error;
} finally {
  await browser?.close();
  await Promise.all(children.map(stop));
}
