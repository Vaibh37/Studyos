// Isolated browser route probe; fixture writes only synthetic local data.
// No production origins or credentials.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import net from "node:net";
import { cpus, arch } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, devices } from "../ci-tools/node_modules/playwright/index.mjs";

assert.equal(process.env.STUDYOS_E2E, "isolated-local-only");
assert.equal(process.argv.length, 2, "No target URL or command-line arguments accepted");
assert.equal(process.versions.node.split(".")[0], "24", "Use the locked Node 24 environment");
const profile = process.env.STUDYOS_PROFILE_DEVICE || "desktop";
assert(["desktop", "mobile"].includes(profile));
const suite = process.env.STUDYOS_PROFILE_SUITE || "full";
assert(["full", "startup", "history"].includes(suite));
const historySize = process.env.STUDYOS_HISTORY_SIZE || "medium";
assert(["small","medium","large"].includes(historySize));
let historyCounts = null, backendChild;
const trials = Number(process.env.STUDYOS_PROFILE_TRIALS || 3);
assert(Number.isInteger(trials) && trials >= 3 && trials <= 10);
const root = fileURLToPath(new URL("../../", import.meta.url));
const WEB = "http://127.0.0.1:5174", API = "http://127.0.0.1:5500";
const AUTH = "http://127.0.0.1:9099", STORE = "http://127.0.0.1:5560";
const allowed = new Set([WEB, API, AUTH, STORE]);
const children = [];
const safeEnv = Object.fromEntries(["PATH","HOME","TMPDIR","TEMP","SystemRoot"].filter(k => process.env[k]).map(k => [k,process.env[k]]));
const routes = [
  ["dashboard", null], ["tasks", "Tasks"], ["subjects", "Subjects"],
  ["notes", "Notes"], ["flashcards", "Flashcards"], ["calendar", "Calendar"],
  ["focus", "Focus"], ["progress", "Progress"], ["leaderboard", "Leaderboard"],
  ["study-rooms", "Study Rooms"], ["groups", "Study Groups"], ["chats", "Chats"],
  ["settings", "Settings"]
];
const historyRoute = process.env.STUDYOS_HISTORY_ROUTE || "all";
assert(historyRoute === "all" || (suite === "history" && ["tasks", "notes", "focus", "calendar"].includes(historyRoute)));
const measuredRoutes = historyRoute !== "all" ? routes.filter(([route]) => route === historyRoute) : suite === "startup"
  ? routes.filter(([route]) => ["dashboard", "subjects", "progress"].includes(route))
  : suite === "history" ? routes.filter(([route]) => ["dashboard","tasks","subjects","notes","progress","settings"].includes(route))
  : routes;
let browser;
const emit = value => console.log("STUDYOS_PROFILE " + JSON.stringify(value));
const round = n => typeof n === "number" && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;

async function portFree(port) {
  const server = net.createServer();
  await new Promise((resolve,reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => server.close(error => error ? reject(error) : resolve()));
  });
}
function start(file) {
  const child = spawn(process.execPath, [file], {
    cwd: root, env: { ...safeEnv, STUDYOS_E2E: "isolated-local-only",
      ...(suite === "history" && file === "server/tests/e2e/start.cjs" ? { STUDYOS_HISTORY_PROFILE:"isolated-local-only" } : {}) },
    stdio: file === "client/e2e/frontend.mjs" || (suite === "history" && file === "server/tests/e2e/start.cjs")
      ? ["ignore","inherit","inherit","ipc"] : "inherit"
  });
  children.push(child);
  return child;
}
async function ready(url, validate) {
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    assert(children.every(c => c.exitCode === null && c.signalCode === null), "Fixture process exited");
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(2000) });
      if (response.ok && (!validate || await validate(response))) return;
    } catch { /* Only retry readiness. */ }
    await delay(500);
  }
  throw Error("Isolated fixture did not become ready");
}
async function stop(child) {
  const fixture = child.spawnargs[1];
  if (child.exitCode !== null || child.signalCode !== null) {
    assert.equal(child.exitCode, 0, fixture + " exited unsuccessfully (" + child.signalCode + ")");
    return;
  }
  const done = once(child, "exit");
  if (fixture === "client/e2e/frontend.mjs" && child.connected) {
    child.send({action:"shutdown-isolated-frontend"}, error => {
      if (error) console.error("Frontend IPC shutdown request failed");
    });
  } else child.kill("SIGTERM");
  const result = await Promise.race([done, delay(8000, null, { ref: false })]);
  if (!result) {
    child.kill("SIGKILL");
    await done;
    throw Error(fixture + " cleanup timed out");
  }
  assert.equal(result[0], 0, fixture + " cleanup failed (signal: " + result[1] + ")");
}
async function json(origin, path, body, token) {
  assert(origin === AUTH || origin === API);
  assert(path.startsWith("/") && !path.startsWith("//"));
  const response = await fetch(origin + path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body)
  });
  assert.equal(response.status, origin === API ? 201 : 200, "Synthetic fixture creation failed");
  return response.json();
}
async function contextFor(mode, state) {
  const options = profile === "mobile" ? devices["Pixel 7"] : { viewport: { width: 1440, height: 1000 } };
  const context = await browser.newContext({
    ...options, reducedMotion: "reduce", serviceWorkers: "block",
    ...(state ? { storageState: state } : {})
  });
  // Routing disables HTTP cache. Every measured route uses a fresh context;
  // this is a cold document, not a repeat-visit or service-worker benchmark.
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return allowed.has(url.origin) || ["data:", "blob:"].includes(url.protocol)
      ? route.continue() : route.abort("blockedbyclient");
  });
  await context.routeWebSocket("**/*", socket => {
    const url = new URL(socket.url());
    if (url.protocol === "ws:" && url.hostname === "127.0.0.1" && url.port === "5500") socket.connectToServer();
    else socket.close({ code: 1008, reason: "Isolated fixture" });
  });
  if (mode === "guest") await context.addInitScript(() => {
    if (location.origin !== "http://127.0.0.1:5174") return;
    localStorage.setItem("studyos_guest_mode", "true");
    localStorage.setItem("studyos_onboarding_v1:guest", "completed");
  });
  await context.addInitScript(() => {
    window.__studyosProfileLongTasks = null;
    if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
      const sample = { count: 0, totalMs: 0 };
      window.__studyosProfileLongTasks = sample;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) { sample.count++; sample.totalMs += entry.duration; }
      }).observe({ type: "longtask", buffered: true });
    }
  });
  return context;
}
async function seedHistory(userId) {
  const id = randomUUID();
  const reply = await new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>{ cleanup(); reject(Error("Synthetic history seed timed out")); },60_000);
    const receive = message => { if (message?.id===id) {cleanup(); resolve(message);} };
    const cleanup = () => {clearTimeout(timer); backendChild.off("message",receive);};
    backendChild.on("message",receive);
    backendChild.send({id,action:"seed-synthetic-history",userId,size:historySize},error=>{
      if(error){cleanup(); reject(error);}
    });
  });
  assert.equal(reply.ok,true,"Isolated history seed failed");
  const expected = {
    small:{tasks:12,subjects:2,notes:4,sessions:0,events:2},
    medium:{tasks:1000,subjects:12,notes:250,sessions:1000,events:250},
    large:{tasks:10000,subjects:50,notes:1000,sessions:10000,events:2000}
  }[historySize];
  assert.deepEqual(reply.counts,expected);
  historyCounts=expected;
}

async function seedAccount() {
  const email = "perf-" + randomUUID() + "@example.invalid", password = randomUUID();
  const user = await json(AUTH, "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=local-profile",
    { email, password, returnSecureToken: true });
  assert(typeof user.idToken === "string" && typeof user.localId === "string");
  async function create(path, body) {
    const data = await json(API, path, body, user.idToken);
    assert.equal(data.userId, user.localId);
  }
  if (suite !== "history") {
    if (suite === "startup") await create("/api/subjects", { name: "Synthetic subject", color: "#6366f1" });
    for (let i=0; i<12; i++) await create("/api/tasks", { title: "Synthetic task " + i, priority: "medium" });
    for (let i=0; i<4; i++) await create("/api/notes", { title: "Synthetic note " + i, content: "Study material. ".repeat(96) });
    for (let i=0; i<2; i++) await create("/api/events", { title: "Synthetic event " + i, date: "2027-01-15", type: "study" });
  }
  const context = await contextFor("account");
  try {
    const page = await context.newPage();
    await page.goto(WEB + "/get-started", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Continue with Email", exact: true }).click();
    await page.getByPlaceholder("you@example.com").fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.waitForURL(/\/app\//, { timeout: 30_000 });
    await page.locator("#workspace-main").waitFor({ state: "visible" });
    const state = await context.storageState({ indexedDB: true });
    if (suite === "history") await seedHistory(user.localId);
    return state;
  } finally { await context.close(); }
}
async function probe(mode, route, heading, trial, state) {
  const context = await contextFor(mode, state);
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  let apiStarted = 0, apiFinished = 0, apiFailed = 0, apiRejected = 0, socketHttpStarted = 0, socketConnections = 0, outside = 0, pageErrors = 0;
  const finished = [], bodySizes = [], bundleTimings = [], historyReads = [];
  if (suite === "startup") {
    // Record the first animation-frame observation of real fixture content
    // in the browser; do not include Playwright locator polling/IPC delay.
    // This is a DOM readiness boundary, not a paint or LCP measurement.
    await page.addInitScript(route => {
      if (location.pathname !== "/app/" + route) return;
      window.__studyosContentReady = null;
      const visible = el => Boolean(el?.getClientRects().length);
      const check = () => {
        const main = document.querySelector("#workspace-main");
        if (main && ![...main.querySelectorAll('.ws-skeleton,[aria-busy="true"]')].some(visible)) {
          let marker;
          if (route === "dashboard") {
            marker = [...main.querySelectorAll('.ds-clean[aria-busy="false"] .ds-list strong')]
              .find(el => el.textContent.startsWith("Synthetic task "));
          } else if (route === "subjects") {
            marker = [...main.querySelectorAll(".sl-name-copy strong")]
              .find(el => el.textContent.trim() === "Synthetic subject");
          } else if (route === "progress") {
            const panel = [...main.querySelectorAll(".sp-summary-panel")]
              .find(el => el.querySelector("h2")?.textContent.trim() === "Notes");
            marker = [...(panel?.querySelectorAll(".sp-metric") || [])]
              .find(el => el.querySelector(".sp-metric-label")?.textContent.trim() === "Total" &&
                el.querySelector("strong")?.textContent.trim() === "4");
          }
          if (visible(marker)) { window.__studyosContentReady = performance.now(); return; }
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, route);
  }
  if (suite === "history") {
    await page.addInitScript(({ route, counts }) => {
      if (location.pathname !== "/app/"+route) return;
      window.__studyosContentReady = null;
      const visible = el => Boolean(el?.getClientRects().length);
      const number = el => Number(el?.textContent.trim().replaceAll(",",""));
      const countMetric = (main,heading) => {
        const panel=[...main.querySelectorAll(".sp-summary-panel")].find(el=>el.querySelector("h2")?.textContent.trim()===heading);
        const metric=[...(panel?.querySelectorAll(".sp-metric")||[])].find(el=>el.querySelector(".sp-metric-label")?.textContent.trim()==="Total");
        return number(metric?.querySelector("strong"));
      };
      const check = () => {
        const main=document.querySelector("#workspace-main");
        if (main && ![...main.querySelectorAll('.ws-skeleton,[aria-busy="true"]')].some(visible) &&
            ![...main.querySelectorAll('[role="alert"]')].some(visible)) {
          let complete=false;
          if(route==="dashboard") complete=number(main.querySelector("#ds-task-heading .ds-count"))===counts.tasks-Math.ceil(counts.tasks/3) &&
            visible(main.querySelector(".ds-task-row"));
          if(route==="tasks") complete=[...main.querySelectorAll(".td-group-count")].reduce((n,el)=>n+number(el),0)===counts.tasks &&
            main.querySelectorAll(".task-v2").length + [...main.querySelectorAll("[data-task-remaining]")]
              .reduce((n,el)=>n+Number(el.dataset.taskRemaining),0)===counts.tasks &&
            visible(main.querySelector(".task-v2"));
          if(route==="notes") complete=number(main.querySelector(".n3-library-heading span"))===counts.notes &&
            main.querySelectorAll(".n3-tile").length===counts.notes &&
            visible(main.querySelector(".n3-tile"));
          if(route==="subjects") complete=main.querySelectorAll(".sl-item").length===counts.subjects &&
            visible(main.querySelector(".sl-name-copy strong"));
          if(route==="progress") complete=countMetric(main,"Tasks")===counts.tasks && countMetric(main,"Notes")===counts.notes;
          if (route === "focus") {
            const desktopCount = main.querySelector(".v2f-history-count");
            complete = (visible(desktopCount) && number(desktopCount) === counts.sessions) ||
              visible(main.querySelector('button[aria-label="Focus history"]:not(:disabled)'));
          }
          if (route === "calendar") {
            const summary = main.querySelector(".v2c-day-summary");
            complete = visible(main.querySelector(".v2c-grid")) && Boolean(main.querySelector(".v2c-grid .v2c-day-count")) &&
              Boolean(summary?.textContent.includes("scheduled") && !summary.textContent.includes("—"));
          }
          if(route==="settings") {
            // Settings readiness is measured separately at the observed
            // heading/no-skeleton boundary; require its API result below.
            complete=false;
          }
          if(complete){window.__studyosContentReady=performance.now();return;}
        }
        requestAnimationFrame(check);
      };
      if(route!=="settings")requestAnimationFrame(check);
    }, {route,counts:historyCounts});
  }
  const isApi = request => { const u = new URL(request.url()); return u.origin === API && u.pathname.startsWith('/api/'); };
  page.on("request", request => {
    const url = new URL(request.url());
    if (isApi(request)) apiStarted++;
    if (url.origin === API && url.pathname.startsWith('/socket.io/')) socketHttpStarted++;
    if (!allowed.has(url.origin) && !["data:", "blob:"].includes(url.protocol)) outside++;
  });
  page.on("response", response => { if (isApi(response.request()) && response.status() >= 400) apiRejected++; });
  page.on("requestfailed", request => { if (isApi(request)) apiFailed++; });
  page.on("requestfinished", request => {
    if (!isApi(request)) return;
    apiFinished++;
    const timing = request.timing();
    if (timing.responseEnd >= 0) finished.push(timing.responseEnd);
    if(suite==="history" && request.method()==="GET") {
      const pathname=new URL(request.url()).pathname;
      // Only fixed API labels, never private identifiers, query strings or bodies.
      if(["/api/dashboard","/api/dashboard/overview","/api/dashboard/counts","/api/tasks","/api/notes","/api/subjects","/api/study-sessions","/api/events"].includes(pathname))
        historyReads.push({path:pathname,start:timing.startTime,elapsed:timing.responseEnd});
    }
    if (suite === "startup") {
      const endpoint = route === "dashboard" ? "/api/dashboard" : "/api/dashboard/overview";
      if (new URL(request.url()).pathname === endpoint && request.method() === "GET") {
        bundleTimings.push({start: timing.startTime, elapsed: timing.responseEnd});
      }
    }
    bodySizes.push(request.sizes().then(s => s.responseBodySize).catch(() => null));
  });
  page.on("pageerror", () => pageErrors++);
  page.on("websocket", socket => { const u = new URL(socket.url()); if (u.hostname === "127.0.0.1" && u.port === "5500") socketConnections++; });
  try {
    await session.send("Performance.enable");
    if (profile === "mobile") await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const prior = Object.fromEntries((await session.send("Performance.getMetrics")).metrics.map(m => [m.name,m.value]));
    const path = route === "landing" ? "/" : "/app/" + route;
    const response = await page.goto(WEB + path, { waitUntil: "domcontentloaded", timeout: 30_000 });
    assert(response?.ok(), "Navigation failed");
    if (suite === "startup" || (suite === "history" && route !== "settings")) {
      await page.waitForFunction(() => Number.isFinite(window.__studyosContentReady), null, { timeout: suite === "history" ? 90_000 : 30_000 });
    } else if (route === "landing") {
      await page.getByRole("heading", { name: "Your study workspace.", exact: true }).waitFor({ state: "visible" });
    } else {
      const main = page.locator("#workspace-main");
      await main.waitFor({ state: "visible" });
      if (route === "dashboard") await main.locator('.ds-clean[aria-busy="false"]').waitFor({ state: "visible" });
      else await main.getByRole("heading", { name: mode === "guest" && route === "chats" ? "Sign in to use Chats" : heading, exact: true }).waitFor({ state: "visible" });
      await page.waitForFunction(() => {
        const main = document.querySelector("#workspace-main");
        if (!main) return false;
        return ![...main.querySelectorAll('.ws-skeleton,[aria-busy="true"]')].some(node => node.getClientRects().length > 0);
      }, null, { timeout: 30_000 });
      if (mode === "account" && route === "tasks")
        await main.getByText("Synthetic task 0", { exact: true }).first().waitFor({ state: "visible" });
      if (mode === "account" && route === "notes")
        await main.getByText("Synthetic note 0", { exact: true }).first().waitFor({ state: "visible" });
    }
    assert.equal(new URL(page.url()).pathname, path, "Unexpected redirect");
    // These are observed route/visible-content boundaries, not exact paints.
    const observed = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const resources = performance.getEntriesByType("resource");
      const js = resources.filter(r => new URL(r.name).origin === location.origin && /\.js$/.test(new URL(r.name).pathname));
      return {
        routeObservedMs: performance.now(),
        routeReadyMs: window.__studyosContentReady ?? null,
        timeOrigin: performance.timeOrigin, htmlTtfbMs: nav?.responseStart ?? null,
        firstContentfulPaintMs: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
        jsRequests: js.length, jsEncodedBytes: js.reduce((n,r) => n+r.encodedBodySize, 0),
        resourceEntries: resources.length, domElements: document.getElementsByTagName("*").length,
        taskRowsRendered: document.querySelectorAll("#workspace-main .task-v2").length,
        taskRowsRemaining: [...document.querySelectorAll("#workspace-main [data-task-remaining]")]
          .reduce((sum,el)=>sum+Number(el.dataset.taskRemaining),0),
        longTaskCount: window.__studyosProfileLongTasks?.count ?? null,
        longTaskMs: window.__studyosProfileLongTasks?.totalMs ?? null
      };
    });
    const after = Object.fromEntries((await session.send("Performance.getMetrics")).metrics.map(m => [m.name,m.value]));
    const deltaMs = key => typeof prior[key] === "number" && typeof after[key] === "number" ? round((after[key]-prior[key])*1000) : null;
    // Count background requests for the same additional observation window,
    // without adding that window to the measured route-ready time.
    await delay(1000);
    const sizes = await Promise.all(bodySizes);
    assert.equal(apiRejected, 0, "Isolated API rejected a request");
    assert.equal(pageErrors, 0, "Unexpected browser JavaScript exception");
    const { timeOrigin, ...publicObserved } = observed;
    if (suite === "startup") {
      assert.equal(apiFailed, 0, "Startup API request failed");
      assert.equal(bundleTimings.length, 1, "Expected exactly one authoritative bundle request");
      assert(bundleTimings[0].elapsed >= 0, "Incomplete bundle timing");
      assert(Number.isFinite(observed.routeReadyMs), "Missing browser readiness mark");
    }
    if(suite==="history"){
      assert.equal(apiFailed,0,"History API request failed");
      const required={dashboard:["/api/dashboard"],tasks:["/api/tasks","/api/subjects"],notes:["/api/notes","/api/subjects"],
        subjects:["/api/dashboard/overview"],progress:["/api/dashboard/overview"],settings:["/api/dashboard/counts"],
        focus:["/api/study-sessions","/api/subjects"],calendar:["/api/events","/api/tasks","/api/study-sessions"]}[route];
      assert(required.every(path=>historyReads.some(row=>row.path===path && row.elapsed>=0)),"Missing authoritative history read");
    }
    const data = bundleTimings[0];
    emit({
      event: "route", mode, route, trial, ...(suite==="history"?{historySize,historyReads:historyReads.map(row=>({path:row.path,startMs:round(row.start-timeOrigin),elapsedMs:round(row.elapsed)}))}:{}), ...Object.fromEntries(Object.entries(publicObserved).map(([k,v]) => [k,round(v)])),
      beforeBundleMs: data ? round(data.start - timeOrigin) : null,
      bundleMs: data ? round(data.elapsed) : null,
      afterBundleMs: data ? round(observed.routeReadyMs - (data.start - timeOrigin + data.elapsed)) : null,
      scriptMs: deltaMs("ScriptDuration"), layoutMs: deltaMs("LayoutDuration"), taskMs: deltaMs("TaskDuration"),
      apiStarted, apiFinished, apiFailed, apiRejected, apiPendingAtWindowEnd: apiStarted-apiFinished-apiFailed,
      socketHttpStarted, socketConnections, apiLatencyMs: finished.map(round),
      apiResponseBodyBytes: sizes.includes(null) ? null : sizes.reduce((sum,n) => sum+n, 0),
      blockedExternalAttempts: outside, pageErrors
    });
    if (suite === "history" && route === "focus" && historyCounts.sessions > 3) {
      await profileFocusExpansion(page, session, trial, historyCounts.sessions);
    }
  } finally { await context.close(); }
}


async function profileFocusExpansion(page, session, trial, expectedSessions) {
  if (profile === "mobile") {
    await page.getByRole("button", { name: "Focus history", exact: true }).click();
  }
  const history = page.getByRole("region", { name: "Study history", exact: true });
  await history.locator(".v2f-history-count").getByText(String(expectedSessions), { exact: true }).waitFor();
  assert.equal(await history.locator(".v2f-history-item").count(), 3);
  await page.evaluate(expected => {
    document.addEventListener("click", event => {
      if (!event.target.closest?.(".v2f-view-all")) return;
      const start = performance.now();
      const measure = () => {
        const rows = document.querySelectorAll(".v2f-history-item");
        if (rows.length === expected && rows[0].getClientRects().length) {
          window.__studyosHistoryExpansion = performance.now() - start;
        } else {
          requestAnimationFrame(measure);
        }
      };
      requestAnimationFrame(measure);
    }, { capture: true, once: true });
  }, expectedSessions);

  const metrics = async () => Object.fromEntries(
    (await session.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value])
  );
  const initial = await metrics();
  await history.getByRole("button", { name: "View all", exact: true }).click({ timeout: 90_000 });
  await page.waitForFunction(() => Number.isFinite(window.__studyosHistoryExpansion), null, { timeout: 90_000 });
  const expansion = await page.evaluate(() => ({
    readyMs: window.__studyosHistoryExpansion,
    domElements: document.getElementsByTagName("*").length,
  }));
  const expanded = await metrics();
  const elapsed = key => round((expanded[key] - initial[key]) * 1000);
  emit({
    event: "focus-expansion", trial, profile, readyMs: round(expansion.readyMs),
    domElements: expansion.domElements, scriptMs: elapsed("ScriptDuration"),
    layoutMs: elapsed("LayoutDuration"), taskMs: elapsed("TaskDuration"),
  });
  if (profile === "mobile") {
    const actions = history.getByRole("button", { name: "Session actions", exact: true });
    assert.equal(await actions.count(), expectedSessions);
    const previous = actions.nth(expectedSessions - 2);
    const last = actions.last();
    await previous.focus();
    assert(await previous.evaluate(element => element === document.activeElement));
    const started = performance.now();
    await page.keyboard.press("Tab");
    const dispatchMs = performance.now() - started;
    assert(await last.evaluate(element => element === document.activeElement), "Tail action is not keyboard reachable");
    await page.keyboard.press("Enter");
    await history.locator(".v2f-history-item").last().getByRole("button", { name: "Delete session", exact: true }).waitFor();
    emit({event: "focus-tail-tab", trial, profile, dispatchMs: round(dispatchMs)});
  }
}

try {
  for (const port of [5174,5500,5560]) await portFree(port);
  await ready(AUTH + "/emulator/v1/projects/demo-studyos-e2e/config");
  backendChild = start("server/tests/e2e/start.cjs");
  start("client/e2e/frontend.mjs");
  await Promise.all([
    ready(API + "/api/health/ready", async r => (await r.json()).status === "ok"),
    ready(WEB + "/app/tasks", async r => (await r.text()).includes('id="root"'))
  ]);
  browser = await chromium.launch({ headless: true });
  emit({ event:"metadata", schema:2, profile, suite, trials, node:process.version, chromium:browser.version(),
    architecture:arch(), logicalCpus:cpus().length, cpuThrottle:profile === "mobile" ? 4 : 1,
    historyRoute,
    fixture:suite === "history" ? "synthetic-history_"+historySize : suite === "startup" ? "account_1-subject_12-tasks_4-notes_2-events_no-history" : "empty-guest_12-tasks_4-notes_2-events_no-history",
    transport:"local-emulators_no-http-cache_no-service-worker",
    commit:process.env.STUDYOS_PROFILE_REVISION || process.env.GITHUB_SHA || null });
  const state = await seedAccount();
  if(suite==="history")emit({event:"history-fixture",size:historySize,counts:historyCounts});
  // Interleave guest/account per route; alternate route order to reduce drift.
  for (let trial=1; trial<=trials; trial++) {
    if (suite === "full") await probe("public", "landing", null, trial);
    const order = trial % 2 ? measuredRoutes : [...measuredRoutes].reverse();
    for (const [route, heading] of order) {
      for (const mode of suite !== "full" ? ["account"] : trial % 2 ? ["guest","account"] : ["account","guest"]) {
        try { await probe(mode, route, heading, trial, mode === "account" ? state : undefined); }
        catch (error) {
          emit({event:"failed", mode, route, trial, type:error?.name || "Error"});
          throw error;
        }
      }
    }
  }
} finally {
  await browser?.close();
  // Report the actual failing child while still failing closed.
  const cleanup = await Promise.allSettled([...children].reverse().map(stop));
  for (const result of cleanup) {
    if (result.status === "rejected") console.error("Fixture cleanup:", result.reason?.message || "unknown failure");
  }
  assert(cleanup.every(result => result.status === "fulfilled"), "Isolated fixture cleanup failed");
}
emit({event:"complete",expected:trials * (suite !== "full" ? measuredRoutes.length : 1 + measuredRoutes.length * 2)});
