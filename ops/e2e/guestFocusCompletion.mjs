import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Exercise the actual session and IndexedDB services across independent tabs.
// The synthetic fixture serves modules locally; an account API call is an error.
export async function guestFocusCompletionJourney({ newPage, WEB, root }) {
  const { context, page: first } = await newPage();
  const prefix = WEB + "/__guest_focus_completion_fixture/";
  try {
    const modules = new Map(await Promise.all(
      ["localDb.js", "guestDeckSummary.js", "flashcardCore.mjs", "historyOrder.js", "studySessionData.js"].map(async name =>
        [name, await readFile(join(root, "client/src/services", name), "utf8")])
    ));
    modules.set("api", 'export default async function apiRequest() { throw Error("Unexpected account API request"); } export const readStudyData = apiRequest;');
    await context.route(prefix + "**", route => {
      const name = route.request().url().slice(prefix.length);
      const source = modules.get(name) ?? modules.get(name + ".js");
      if (source !== undefined) return route.fulfill({ contentType: "text/javascript", body: source });
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Focus fixture</title>" });
    });
    const second = await context.newPage();
    for (const tab of [first, second]) {
      await tab.goto(prefix + "index.html");
      await tab.evaluate(async () => {
        window.fixtureDb = (await import("./localDb.js")).localDb;
        window.fixtureCreate = (await import("./studySessionData.js")).createStudySession;
        // On the old implementation, hold both separate reads after they have
        // observed an absent record. The replacement uses its own transaction,
        // so it never hits this old getOne path and can finish without the gate.
        const original = window.fixtureDb.getOne;
        const gate = new Promise(resolve => { window.releaseOldRead = resolve; });
        window.fixtureDb.getOne = async (...args) => {
          const record = await original(...args);
          if (args[0] === "studySessions" && args[1] === "focus:shared-run") {
            window.oldReadReady = true;
            await gate;
          }
          return record;
        };
      });
    }
    const start = (tab, seconds) => tab.evaluate(durationSeconds => {
      window.attempt = window.fixtureCreate(true, {
        runId: "shared-run", plannedMinutes: 5, durationSeconds,
        subjectName: "Synthetic Focus", startedAt: "2026-12-02T12:00:00.000Z",
        endedAt: new Date(Date.parse("2026-12-02T12:00:00Z") + durationSeconds * 1000).toISOString(),
      }).then(value => {
        window.attemptDone = true;
        return value;
      }, error => {
        window.attemptDone = true;
        throw error;
      });
    }, seconds);
    await Promise.all([start(first, 60), start(second, 120)]);
    for (const tab of [first, second]) {
      await tab.waitForFunction(() => window.oldReadReady || window.attemptDone);
    }
    await first.evaluate(() => window.releaseOldRead());
    const a = await first.evaluate(() => window.attempt);
    await second.evaluate(() => window.releaseOldRead());
    const b = await second.evaluate(() => window.attempt);
    assert.deepEqual(a, b, "Both tabs must receive the same committed session, not overwrite it");
    assert([60, 120].includes(a.durationSeconds));
    const sessions = await second.evaluate(() => window.fixtureDb.getAll("studySessions"));
    assert.deepEqual(sessions, [a]);
    const retry = await second.evaluate(() => window.fixtureCreate(true, {
      runId: "shared-run", durationSeconds: 180, subjectName: "Different retry",
    }));
    assert.deepEqual(retry, a);

    // Even an abort after the insert request succeeds must reject the save.
    // The subsequent retry can safely commit the same run exactly once.
    const rollback = await first.evaluate(async () => {
      const original = IDBObjectStore.prototype.add;
      let injected = false;
      IDBObjectStore.prototype.add = function (value, ...args) {
        const request = original.call(this, value, ...args);
        if (this.name === "studySessions" && value._id === "focus:aborted-run") {
          const tx = this.transaction;
          request.addEventListener("success", () => { injected = true; tx.abort(); }, { once: true });
        }
        return request;
      };
      let rejected = false;
      try {
        await window.fixtureCreate(true, { runId: "aborted-run", durationSeconds: 30 });
      } catch { rejected = true; }
      finally { IDBObjectStore.prototype.add = original; }
      const untouched = await window.fixtureDb.getOne("studySessions", "focus:aborted-run");
      const saved = await window.fixtureCreate(true, { runId: "aborted-run", durationSeconds: 45 });
      return { injected, rejected, untouched, saved };
    });
    assert.equal(rollback.injected, true);
    assert.equal(rollback.rejected, true);
    assert.equal(rollback.untouched, null);
    assert.equal(rollback.saved.durationSeconds, 45);
    assert.equal(await second.evaluate(async () => (await window.fixtureDb.getOne("studySessions", "focus:aborted-run")).durationSeconds), 45);

    const independent = await second.evaluate(async () => {
      const results = await Promise.all([
        window.fixtureCreate(true, { durationSeconds: 15 }),
        window.fixtureCreate(true, { durationSeconds: 25 }),
      ]);
      return { ids: results.map(row => row._id), total: (await window.fixtureDb.getAll("studySessions")).length };
    });
    assert.equal(new Set(independent.ids).size, 2);
    assert.equal(independent.total, 4);
    console.log("PASS guest Focus completion is atomic across tabs, abort-safe, and idempotent on retry");
  } finally { await context.close(); }
}
