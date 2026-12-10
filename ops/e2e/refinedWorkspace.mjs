import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Disposable guest data only. Real focus controller, not synthetic timer UI.
export async function refinedWorkspaceJourney({ newPage, WEB, mobile = false, screenshots = null }) {
  const { context, page } = await newPage(mobile);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const nav = page.getByRole("navigation", { name: mobile ? "Mobile navigation" : "Main navigation" });
  const link = name => nav.getByRole("link", { name, exact: true });
  const focusIndicator = mobile ? link("Focus").locator(".mobile-focus-time") : link("Focus").locator(".ss-focus-time");
  try {
    await context.addInitScript(theme => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
      localStorage.setItem("studyos_theme", theme);
    }, mobile ? "light" : "dark");
    await page.clock.install();
    await page.goto(WEB + "/app/tasks");
    await button("Add task").waitFor();
    await page.getByText("No tasks yet", { exact: true }).waitFor();
    await page.evaluate(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open("studyos_guest_db"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const tx = db.transaction(["tasks", "subjects"], "readwrite");
      const day = n => { const d = new Date(); d.setDate(d.getDate()+n); return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"); };
      tx.objectStore("subjects").put({ _id: "fixture-subject", name: "Machine learning", color: "#9883ff" });
      ["Review gradient descent","Solve tensor exercises","Read backpropagation notes","Finish decision tree article","Prepare tomorrow's interview","Read about optimizers","Set up study environment"].forEach((title,i) => {
        tx.objectStore("tasks").put({ _id: "fixture-task-"+i, title, completed: i===6, dueDate: i<4?day(i===0?-1:0):i===4?day(2):"", priority: i===0||i===1?"high":"medium", subjectId:"fixture-subject", createdAt:new Date().toISOString(), updatedAt:new Date().toISOString() });
      });
      await new Promise((res,rej) => { tx.oncomplete=res;tx.onerror=rej; }); db.close();
    });
    await page.reload();
    await button("Mark Review gradient descent as complete").waitFor();
    assert.deepEqual(await page.locator(".td-group-title > span:first-child").allTextContents(), ["Overdue","Today","Upcoming","No deadline","Completed"]);
    if (screenshots) await page.screenshot({ path: resolve(screenshots, "refined-tasks-"+(mobile?"mobile":"desktop")+".png"), fullPage: true });
    await button("Edit Solve tensor exercises").click();
    const draft = page.getByRole("textbox", { name: "Task", exact: true });
    await draft.fill("Unsaved answer");
    await button("Mark Review gradient descent as complete").click();
    await button("Mark Review gradient descent as incomplete").waitFor();
    assert.equal(await draft.inputValue(), "Unsaved answer", "moving an unrelated row must not reset active edit");
    await button("Cancel").click();
    assert.equal(await page.locator(".td-group-overdue").count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), true);
    if (mobile) {
      await link("Notes").click();
      await page.getByRole("button", { name: "New note", exact: true }).waitFor();
      await button("More navigation").click();
      await page.getByRole("dialog").getByRole("link", {name:"Leaderboard",exact:true}).waitFor();
      await page.keyboard.press("Escape");
    }
    await link("Focus").click();
    await button("Start focus").waitFor();
    if (mobile) {
      assert.equal(await page.getByLabel("Focus statistics", {exact:true}).count(), 0);
      assert.equal(await page.getByLabel("Study history", {exact:true}).count(), 0);
      assert.equal(await button("Reset timer").count(), 0);
      // Test the usable viewport, not merely whether a control exists in the
      // DOM. A fixed footer can be clipped even when Playwright says visible.
      const originalFocusViewport = page.viewportSize();
      const assertFocusViewport = async viewport => {
        await page.setViewportSize(viewport);
        await page.clock.runFor(100);
        await page.waitForFunction(() => {
          const box = selector => document.querySelector(selector)?.getBoundingClientRect();
          const nav = box(".mobile-bottom-nav"), timer = box(".v2f-time");
          const subject = box(".v2f-config"), presets = box(".v2f-duration-row");
          const start = box(".v2f-controls .v2f-primary-action");
          const content = document.querySelector(".app-shell-v2-content");
          const height = window.visualViewport?.height ?? innerHeight;
          if (!nav || !timer || !subject || !presets || !start || !content) return false;
          return Math.abs(nav.bottom - height) <= 2 &&
            nav.top >= start.bottom - 1 &&
            [...document.querySelectorAll(".mobile-bottom-nav-label")].every(label => {
              const bounds = label.getBoundingClientRect();
              return bounds.height > 0 && bounds.bottom <= height + 1 && bounds.left >= -1 && bounds.right <= innerWidth + 1;
            }) &&
            subject.bottom <= timer.top && timer.top - subject.bottom <= 80 &&
            timer.bottom <= presets.top && presets.top - timer.bottom <= 110 &&
            start.left >= 12 && start.right <= innerWidth - 12 &&
            document.documentElement.scrollWidth <= innerWidth + 1 &&
            document.documentElement.scrollHeight <= innerHeight + 2 &&
            content.scrollHeight <= content.clientHeight + 2;
        }, null, { polling: 100, timeout: 5000 });
      };
      for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 650 }, { width: 430, height: 900 }, originalFocusViewport]) {
        await assertFocusViewport(viewport);
      }
      // Real browser gestures must not move the timer, footer or page.
      // CDP delivers touch input to the Chromium mobile fixture rather than
      // dispatching synthetic DOM events that cannot cause default scrolling.
      const measureFocus = () => page.evaluate(() => {
        const content = document.querySelector(".app-shell-v2-content");
        const bounds = selector => {
          const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
          return [x, y, width, height].map(n => Math.round(n));
        };
        return {
          window: [scrollX, scrollY], document: [document.scrollingElement.scrollLeft, document.scrollingElement.scrollTop],
          content: [content.scrollLeft, content.scrollTop],
          header: bounds(".v2f-header"), timer: bounds(".v2f-time"), nav: bounds(".mobile-bottom-nav"),
        };
      });
      const initialFocusPosition = await measureFocus();
      assert.deepEqual(initialFocusPosition.window, [0, 0]);
      assert.deepEqual(initialFocusPosition.document, [0, 0]);
      assert.deepEqual(initialFocusPosition.content, [0, 0]);
      await page.evaluate(() => {
        window.scrollTo(100, 100);
        document.scrollingElement.scrollTo(100, 100);
        document.querySelector(".app-shell-v2-content").scrollTo(100, 100);
      });
      const touch = await context.newCDPSession(page);
      try {
        const { width, height } = originalFocusViewport;
        const x = Math.round(width / 2), y = Math.round(height / 2);
        for (const [dx, dy] of [[0, -100], [0, 100], [80, 0], [-80, 0]]) {
          await touch.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x,y}]});
          for (let i = 1; i <= 4; i++) {
            await touch.send("Input.dispatchTouchEvent", {
              type:"touchMove", touchPoints:[{x:x+dx*i/4,y:y+dy*i/4}],
            });
          }
          await touch.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
          await page.clock.runFor(100);
          assert.deepEqual(await measureFocus(), initialFocusPosition, "Focus must remain stationary after each swipe");
        }
      } finally { await touch.detach(); }
      await page.mouse.wheel(100, 200);
      await page.clock.runFor(100);
      assert.deepEqual(await measureFocus(), initialFocusPosition, "Focus must not move after wheel or programmatic scrolling");
      if (screenshots) await page.screenshot({path: resolve(screenshots, "refined-focus-mobile.png")});
      await button("Custom").click();
      await page.getByRole("dialog", {name:"Custom duration", exact:true}).waitFor();
    }
    await page.getByRole("spinbutton", {name:"Custom duration in minutes"}).fill("1");
    if (mobile) await button("Done").click();
    await button("Start focus").click();
    await button("Pause").waitFor();
    await focusIndicator.waitFor();
    await page.clock.runFor(2000);
    await button("Pause").click();
    await focusIndicator.locator("xpath=self::*[contains(@class, 'paused')]").waitFor();
    const paused = await focusIndicator.textContent();
    await link("Notes").click();
    await page.getByRole("button", { name: "New note", exact: true }).waitFor();
    if (mobile) {
      assert.equal(await page.locator(".is-focus-route").count(), 0, "Focus lock must not leak to Notes");
      assert.notEqual(await page.locator(".app-shell-v2").evaluate(el => getComputedStyle(el).position), "fixed");
    }
    await page.clock.runFor(3000);
    assert.equal(await focusIndicator.textContent(), paused, "paused time changed outside Focus");
    await link("Focus").click();
    await button("Resume").waitFor();
    await button("Resume").click();
    await button("Pause").waitFor();
    await page.clock.runFor(1100);
    const before = await focusIndicator.textContent();
    await link("Tasks").click();
    await button("Add task").waitFor();
    await page.clock.runFor(2500);
    assert.notEqual(await focusIndicator.textContent(),before,"Focus timer froze outside the Focus route");
    await link("Notes").click();
    await page.getByRole("button",{name:"New note",exact:true}).waitFor();
    assert.equal(await page.getByRole("button", {name:"New note",exact:true}).count(),1);
    await page.getByText("Your ideas start here", {exact:true}).waitFor();
    assert.equal(await page.getByText("No note selected", {exact:true}).count(),0);
    const noteSearch = page.getByRole("searchbox", {name:"Search notes"});
    assert.equal(await noteSearch.isVisible(), false);
    if (mobile) {
      await button("Read PDF").waitFor();
      await button("Open note search").click();
      await noteSearch.waitFor();
      await noteSearch.fill("unmatched");
      await button("Close note search").click();
      assert.equal(await noteSearch.isVisible(), false);
      assert.equal(await page.locator('input[aria-label="Search notes"]').inputValue(), "");
      await button("Note filters and options").click();
      await button("Refresh").waitFor();
      await button("Note filters and options").click();
      assert.equal(await button("Refresh").isVisible(), false);
      assert.equal(await page.locator(".n3-mobile-fab").evaluate(el => getComputedStyle(el).position), "fixed");
    }
    if (screenshots) await page.screenshot({path:resolve(screenshots,"refined-active-"+(mobile?"mobile":"desktop")+".png")});
    await button("New note").click();
    const editor = page.getByRole("textbox", {name:"Note content",exact:true});
    await editor.waitFor();
    const body = "Gradient descent updates parameters in the direction of decreasing loss.";
    await editor.fill(body);
    if (mobile) {
      await page.getByText(`${body.length} characters`, { exact: true }).waitFor();
      await button("Undo").waitFor();
      await button("Redo").waitFor();
      await button("Text formatting options").click();
      await button("Bold (Ctrl+B)").waitFor();
      await button("Text formatting options").click();
      assert.equal(await button("Bold (Ctrl+B)").isVisible(), false);
      const original = page.viewportSize();
      const assertDock = async viewportSize => {
        await page.setViewportSize(viewportSize);
        // Allow the mocked clock and resize listeners to process a frame.
        await page.clock.runFor(100);
        try {
          await page.waitForFunction(() => {
            const dock = document.querySelector(".n3-mobile-editor-dock");
            const layer = document.querySelector(".n3-editor-layer.is-open");
            const documentScroll = document.querySelector(".n3-editor-scroll");
            const viewport = window.visualViewport;
            if (!dock || !layer || !documentScroll || !viewport) return false;
            const bounds = layer.getBoundingClientRect();
            const toolbar = dock.getBoundingClientRect();
            return Math.abs(bounds.height - viewport.height) <= 2 &&
              Math.abs(bounds.top - viewport.offsetTop) <= 2 &&
              Math.abs(toolbar.bottom - bounds.bottom) <= 2 &&
              documentScroll.getBoundingClientRect().bottom <= toolbar.top + 2;
          }, null, { polling: 100, timeout: 5000 });
        } catch (error) {
          // Synthetic geometry only; do not log note content or user data.
          console.error("Mobile note viewport geometry", await page.evaluate(() => {
            const box = selector => {
              const el = document.querySelector(selector);
              if (!el) return null;
              const { top, bottom, height, width } = el.getBoundingClientRect();
              const css = getComputedStyle(el);
              return { top, bottom, height, width, scrollTop: el.scrollTop, display: css.display, overflow: css.overflow, grid: css.gridTemplateRows };
            };
            return { viewport: { height: visualViewport?.height, top: visualViewport?.offsetTop, width: visualViewport?.width, scale: visualViewport?.scale }, innerHeight, innerWidth,
              layer: box(".n3-editor-layer.is-open"), editor: box(".n3-editor"), body: box(".n3-editor-scroll"), dock: box(".n3-mobile-editor-dock") };
          }));
          throw error;
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      };
      // Height-only changes model a soft keyboard; also exercise a narrower
      // device and restoring the original full viewport.
      await assertDock({ ...original, height: 460 });
      await assertDock({ width: 390, height: 460 });
      await assertDock(original);
      await button("More note actions").click();
      await button("Save note").waitFor();
      if (await button("Save note").isEnabled()) await button("Save note").click();
      await page.waitForFunction(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("studyos_guest_db");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          return await new Promise(resolve => {
            const request = db.transaction("notes").objectStore("notes").getAll();
            request.onsuccess = () => resolve(request.result.some(note => note.content === "Gradient descent updates parameters in the direction of decreasing loss."));
          });
        } finally { db.close(); }
      }, null, { polling: 100 });
    } else await button("Save note").click();
    await page.clock.fastForward(65_000);
    await page.waitForFunction(async()=>{
      const db=await new Promise(res=>{const r=indexedDB.open("studyos_guest_db");r.onsuccess=()=>res(r.result);});
      const result=await new Promise(res=>{const r=db.transaction("studySessions").objectStore("studySessions").getAll();r.onsuccess=()=>res(r.result);});
      db.close();return result.length===1 && result[0].durationSeconds===60;
    });
    await focusIndicator.waitFor({state:"hidden"});
    if (mobile) {
      await button("Done, save and close note").click();
      await page.getByRole("dialog", { name: "Note editor" }).waitFor({ state: "hidden" });
    }
    await link("Focus").click();
    await button("Start focus").waitFor();
    if (mobile) {
      await button("Focus history").click();
      await page.getByRole("dialog", {name:"Focus history", exact:true}).waitFor();
      await page.locator(".v2f-history-item").first().waitFor();
    }
    assert.equal(await page.locator(".v2f-history-item").count(),1,"session should already be saved on the Notes route, exactly once");
    if (mobile) {
      await button("Close Focus panel").click();
      await button("Focus settings").click();
      const settings = page.getByRole("dialog", {name:"Focus settings", exact:true});
      await settings.waitFor();
      assert.equal(await settings.getByRole("combobox", {name:"Choose live sharing group"}).isDisabled(), true);
      await settings.getByRole("button", {name:"Reset timer", exact:true}).click();
      await settings.waitFor({state:"hidden"});
    }
    console.log("PASS deadline groups, draft isolation, accessible navigation and background Focus save ·",mobile?"mobile":"desktop");
  } finally { await context.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.STUDYOS_E2E !== "isolated-local-only") throw Error("isolated E2E opt-in required");
  const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
  const WEB = "http://127.0.0.1:5174";
  const browser=await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}: {}) });
  try {
    const newPage=async mobile=>{
      const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},reducedMotion:"reduce",serviceWorkers:"block"});
      await context.route("**/*",route=>new URL(route.request().url()).origin===WEB?route.continue():route.abort("blockedbyclient"));
      await context.routeWebSocket("**/*",ws=>ws.close());
      const page=await context.newPage();page.setDefaultTimeout(20_000);return {context,page};
    };
    for(const mobile of [false,true]) await refinedWorkspaceJourney({newPage, WEB, mobile, screenshots:process.env.WORKSPACE_SCREENSHOTS});
  } finally {await browser.close();}
}
