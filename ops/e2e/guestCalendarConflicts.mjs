import assert from "node:assert/strict";

// Real calendar UI and shared IndexedDB, no account or network mock.
export async function guestCalendarConflictsJourney({ newPage, WEB }) {
  const { context, page: first } = await newPage(false, { timezoneId: "UTC" });
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const title = page => page.getByRole("textbox", { name: "Event title", exact: true });
  const error = page => page.locator(".v2c-message.is-error");
  const read = (page, id) => page.evaluate(id => new Promise((resolve, reject) => {
    const open = indexedDB.open("studyos_guest_db");
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("events", "readonly");
      const get = tx.objectStore("events").get(id);
      get.onsuccess = () => resolve(get.result || null);
      get.onerror = () => reject(get.error);
      tx.oncomplete = () => db.close();
    };
    open.onerror = () => reject(open.error);
  }), id);
  try {
    await context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    const second = await context.newPage();
    for (const tab of [first, second]) await tab.clock.install({ time: new Date("2026-11-15T12:00:00Z") });
    await first.goto(WEB + "/app/calendar");
    await first.getByText("Nothing scheduled", { exact: true }).waitFor();
    await first.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("events", "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          for (const [id, title] of [["conflict", "Original exam"], ["deleted", "Deleted exam"],
            ["changed-date", "Moving exam"], ["changed-type", "Retyped exam"]]) {
            tx.objectStore("events").put({ _id: id, title, date: "2026-11-15", type: "exam" });
          }
        });
      } finally { db.close(); }
    });
    await first.reload();
    await second.goto(WEB + "/app/calendar");
    for (const page of [first, second]) await button(page, "Edit Original exam").click();
    await title(first).fill("Unsaved competing title");
    await title(second).fill("Winning exam");
    await button(second, "Save changes").click();
    await button(second, "Edit Winning exam").waitFor();
    // Refreshing the list must NOT silently change the baseline of the form.
    await button(first, "Refresh calendar").click();
    await button(first, "Edit Winning exam").waitFor();
    assert.equal(await title(first).inputValue(), "Unsaved competing title");
    await button(first, "Save changes").click();
    await error(first).or(button(first, "Edit Unsaved competing title")).first().waitFor();
    assert.equal((await read(second, "conflict")).title, "Winning exam",
      "A stale edit must not overwrite the newly committed title, even after a list refresh");
    await error(first).getByText(/changed in another tab or device/).waitFor();
    assert.equal(await title(first).inputValue(), "Unsaved competing title");
    await button(first, "Cancel").click();
    await button(first, "Edit Winning exam").click();
    await title(first).fill("Reviewed and saved");
    await button(first, "Save changes").click();
    await button(first, "Edit Reviewed and saved").waitFor();
    assert.equal((await read(second, "conflict")).title, "Reviewed and saved");

    // A successful IndexedDB request is not a committed transaction.
    // Abort after the put, preserve the draft, then allow an explicit retry.
    await button(first, "Edit Reviewed and saved").click();
    await first.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      window.restoreEventPut = () => { IDBObjectStore.prototype.put = put; };
      IDBObjectStore.prototype.put = function (value, ...args) {
        const request = put.call(this, value, ...args);
        if (this.name === "events" && value._id === "conflict") {
          const tx = this.transaction;
          request.addEventListener("success", () => tx.abort(), { once: true });
        }
        return request;
      };
    });
    await title(first).fill("Draft after rollback");
    await button(first, "Save changes").click();
    await error(first).getByText(/transaction was cancelled/).waitFor();
    assert.equal((await read(second, "conflict")).title, "Reviewed and saved");
    assert.equal(await title(first).inputValue(), "Draft after rollback");
    await first.evaluate(() => window.restoreEventPut());
    await button(first, "Save changes").click();
    await button(first, "Edit Draft after rollback").waitFor();
    assert.equal((await read(second, "conflict")).title, "Draft after rollback");

    // Legacy guest records have no revision. Compare all form fields, not
    // just the title or metadata: a different date/type must also conflict.
    for (const [id, name, change] of [
      ["changed-date", "Moving exam", { date: "2026-11-16" }],
      ["changed-type", "Retyped exam", { type: "project" }],
    ]) {
      await button(first, "Edit " + name).click();
      await title(first).fill("Competing edit to " + name);
      await second.evaluate(async ({ id, change }) => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("studyos_guest_db");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction("events", "readwrite");
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
            const store = tx.objectStore("events");
            const get = store.get(id);
            get.onsuccess = () => store.put({ ...get.result, ...change });
          });
        } finally { db.close(); }
      }, { id, change });
      await button(first, "Save changes").click();
      await error(first).getByText(/changed in another tab or device/).waitFor();
      const current = await read(second, id);
      assert.equal(current.title, name);
      for (const [field, value] of Object.entries(change)) assert.equal(current[field], value);
      assert.equal(await title(first).inputValue(), "Competing edit to " + name);
      await button(first, "Cancel").click();
    }

    // Deletion between opening and saving is never an invitation to upsert.
    await button(first, "Edit Deleted exam").click();
    await title(first).fill("Unsaved deleted exam draft");
    await button(second, "Delete Deleted exam").click();
    await button(second.getByRole("dialog", { name: "Delete event?" }), "Delete event").click();
    await button(second, "Edit Deleted exam").waitFor({ state: "hidden" });
    await button(first, "Save changes").click();
    await error(first).getByText(/no longer exists/).waitFor();
    assert.equal((await read(second, "deleted")), null);
    assert.equal(await title(first).inputValue(), "Unsaved deleted exam draft");
    await button(first, "Cancel").click();
    await button(first, "Refresh calendar").click();
    await button(first, "Edit Deleted exam").waitFor({ state: "hidden" });
    console.log("PASS guest calendar rejects stale/deleted event edits and preserves the open form");
  } finally { await context.close(); }
}
