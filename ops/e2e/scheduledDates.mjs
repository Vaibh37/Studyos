import assert from "node:assert/strict";

// Exercise the real Dashboard and Tasks from the same isolated IndexedDB
// fixture. Tasks use UTC-midnight serialization in guest and account mode;
// calendar events also include the date-only format used by guest writes.
export async function scheduledDatesJourney({ newPage, WEB }) {
  const { context, page } = await newPage(false, { timezoneId: "America/Los_Angeles", locale: "en-US" });
  const visible = locator => locator.waitFor({ state: "visible" });
  try {
    await page.clock.install({ time: new Date("2026-12-02T20:00:00Z") });
    await page.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    await page.goto(WEB + "/app/dashboard", { waitUntil: "domcontentloaded" });
    await visible(page.getByText("You're all caught up", { exact: true }));
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["tasks", "events"], "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          const tasks = tx.objectStore("tasks");
          for (const [id, title, dueDate] of [
            ["past", "Yesterday task", "2026-12-01T00:00:00.000Z"],
            ["today", "Today task", "2026-12-02T00:00:00.000Z"],
            ["tomorrow", "Tomorrow task", "2026-12-03T00:00:00.000Z"],
          ]) tasks.put({ _id: id, title, dueDate, completed: false, priority: "medium", createdAt: "2026-11-30T20:00:00Z" });
          const events = tx.objectStore("events");
          events.put({ _id: "iso", title: "ISO event today", date: "2026-12-02T00:00:00.000Z", type: "exam" });
          events.put({ _id: "date", title: "Guest event today", date: "2026-12-02", type: "study" });
        });
      } finally { db.close(); }
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const rows = page.locator(".ds-task-row");
    const today = rows.filter({ hasText: "Today task" });
    await visible(today.locator(".ds-today"));
    await visible(rows.filter({ hasText: "Yesterday task" }).locator(".ds-overdue"));
    assert.equal(await rows.count(), 2);
    assert.equal(await rows.filter({ hasText: "Tomorrow task" }).count(), 0);
    await visible(page.getByText("1 upcoming tasks", { exact: true }));

    const events = page.locator(".ds-event-row");
    for (const title of ["ISO event today", "Guest event today", "Today task"]) {
      const row = events.filter({ hasText: title });
      await visible(row.getByText("2 Dec", { exact: true }));
      await visible(row.locator(".ds-today"));
    }
    const tomorrowEvent = events.filter({ hasText: "Tomorrow task" });
    await visible(tomorrowEvent.getByText("3 Dec", { exact: true }));
    assert.equal(await tomorrowEvent.locator(".ds-today").count(), 0);

    await page.goto(WEB + "/app/tasks", { waitUntil: "domcontentloaded" });
    for (const [title, label] of [["Yesterday task", "Overdue · Dec 1"], ["Today task", "Today · Dec 2"], ["Tomorrow task", "Dec 3"]]) {
      const row = page.locator("article.task-v2").filter({ has: page.getByText(title, { exact: true }) });
      await visible(row.locator(".task-due-chip"));
      assert.equal((await row.locator(".task-due-chip").innerText()).trim(), label);
    }
    console.log("PASS date-only tasks and events agree across Dashboard and Tasks in America/Los_Angeles");
  } finally { await context.close(); }
}
