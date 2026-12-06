import assert from "node:assert/strict";
import { refinedWorkspaceJourney } from "./refinedWorkspace.mjs";

// Independent tabs, actual guest Notes UI, shared IndexedDB; no cloud account.
export async function guestNoteConflictsJourney({ newPage, WEB }) {
  const { context, page: first } = await newPage();
  const second = await context.newPage();
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const editor = page => page.getByRole("textbox", { name: "Note content" });
  const tile = (page, title) => page.locator(".n3-tile").filter({ has: page.getByText(title, { exact: true }) });
  const recovery = page => page.locator(".n3-recovered-draft");
  const read = (page, id) => page.evaluate(async id => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("studyos_guest_db");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("notes");
        const request = tx.objectStore("notes").get(id);
        tx.oncomplete = () => resolve(request.result ?? null);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }, id);
  const save = async (page, text) => {
    await editor(page).fill(text);
    await button(page, "Save note").click();
    await page.getByText("Saved", { exact: true }).first().waitFor();
  };
  const discard = async page => {
    await button(recovery(page), "Discard draft").click();
    await button(page.getByRole("alertdialog", { name: "Discard unsaved draft?" }), "Discard draft").click();
    await recovery(page).waitFor({ state: "hidden" });
  };
  try {
    await context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    await first.goto(WEB + "/app/notes");
    await first.getByRole("heading", { name: "Notes", exact: true }).waitFor();
    await first.waitForFunction(() => !document.querySelector(".n3-new")?.disabled);
    // Include legacy guest notes without version metadata. No migration should
    // be necessary to protect them.
    await first.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["notes", "subjects"], "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          tx.objectStore("subjects").add({ _id: "guest-note-subject", name: "Original subject", color: "#737373" });
          for (const [id, title] of [["guest-conflict", "Guest conflict note"], ["guest-deleted", "Guest deletion note"], ["guest-linked", "Guest linked note"]]) {
            tx.objectStore("notes").add({
              _id: id, title, content: "Original saved text", pinned: false,
              subjectId: id === "guest-linked" ? "guest-note-subject" : null,
              subjectName: id === "guest-linked" ? "Original subject" : "",
              createdAt: "2026-11-01T12:00:00Z", updatedAt: "2026-11-01T12:00:00Z",
            });
          }
        });
      } finally { db.close(); }
    });
    await first.reload();
    await second.goto(WEB + "/app/notes");
    for (const page of [first, second]) {
      await tile(page, "Guest conflict note").click();
      await editor(page).getByText("Original saved text", { exact: true }).waitFor();
    }
    await save(second, "Saved in the other tab");
    await editor(first).fill("My competing draft");
    await button(first, "Save note").click();
    await recovery(first).or(first.getByText("Saved", { exact: true })).first().waitFor();
    assert.equal((await read(second, "guest-conflict")).content.trim(), "Saved in the other tab", "A stale save must not overwrite a winning guest note");
    await recovery(first).getByText(/changed since you last edited/).waitFor();
    await editor(first).getByText("My competing draft", { exact: true }).waitFor();
    await discard(first);
    await editor(first).getByText("Saved in the other tab", { exact: true }).waitFor();

    // Autosave must detect the next competing change, stop, and retain the
    // draft until the user intentionally saves over the latest version.
    await save(second, "Second winning revision");
    await editor(first).fill("Explicit resolution");
    await recovery(first).getByText(/changed since you last edited/).waitFor();
    await editor(first).getByText("Explicit resolution", { exact: true }).waitFor();
    assert.equal((await read(second, "guest-conflict")).content.trim(), "Second winning revision");
    await button(first, "Save note").click();
    await recovery(first).waitFor({ state: "hidden" });
    assert.equal((await read(second, "guest-conflict")).content.trim(), "Explicit resolution");

    // A write request can succeed and still roll back before commit. Keep
    // the draft and allow a deliberate retry in that case too.
    await first.evaluate(() => {
      const original = IDBObjectStore.prototype.put;
      window.restoreNotePut = () => { IDBObjectStore.prototype.put = original; };
      IDBObjectStore.prototype.put = function (value, ...args) {
        const request = original.call(this, value, ...args);
        if (this.name === "notes" && value._id === "guest-conflict") {
          const tx = this.transaction;
          request.addEventListener("success", () => tx.abort(), { once: true });
        }
        return request;
      };
    });
    await editor(first).fill("Draft after failed write");
    await button(first, "Save note").click();
    await first.locator(".n3-error").getByText("Guest storage transaction was cancelled. Try again.", { exact: true }).waitFor();
    await editor(first).getByText("Draft after failed write", { exact: true }).waitFor();
    assert.equal((await read(second, "guest-conflict")).content.trim(), "Explicit resolution");
    await first.evaluate(() => window.restoreNotePut());
    await button(first, "Save note").click();
    await recovery(first).waitFor({ state: "hidden" });
    assert.equal((await read(second, "guest-conflict")).content.trim(), "Draft after failed write");

    // A subject rename updates the cached name but not the editor's fields.
    // Saving an otherwise unchanged baseline must retain the current name.
    await tile(first, "Guest linked note").click();
    await editor(first).getByText("Original saved text", { exact: true }).waitFor();
    await second.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["notes", "subjects"], "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          tx.objectStore("subjects").put({ _id: "guest-note-subject", name: "Renamed subject", color: "#737373" });
          const store = tx.objectStore("notes");
          const request = store.get("guest-linked");
          request.onsuccess = () => store.put({ ...request.result, subjectName: "Renamed subject" });
        });
      } finally { db.close(); }
    });
    await save(first, "Subject-linked note edit");
    assert.equal((await read(second, "guest-linked")).subjectName, "Renamed subject");

    // A stale note editor must also never recreate a deleted record. Keep
    // the unsaved content visible, and permit an intentional discard.
    for (const page of [first, second]) {
      await tile(page, "Guest deletion note").click();
      await editor(page).getByText("Original saved text", { exact: true }).waitFor();
    }
    await button(second, "Delete note").click();
    await button(second.getByRole("alertdialog", { name: "Delete this note?" }), "Delete note").click();
    await tile(second, "Guest deletion note").waitFor({ state: "hidden" });
    await editor(first).fill("Draft from a deleted note");
    await recovery(first).getByText(/deleted in another tab/).waitFor();
    await editor(first).getByText("Draft from a deleted note", { exact: true }).waitFor();
    assert.equal(await button(first, "Save note").isDisabled(), true);
    assert.equal(await read(second, "guest-deleted"), null);
    await discard(first);
    await tile(first, "Guest deletion note").waitFor({ state: "hidden" });
    assert.equal(await read(second, "guest-deleted"), null);
    console.log("PASS guest note conflicts preserve drafts, explicit resolution, rollback/retry, current subject names and deletion");
  } finally { await context.close(); }
  await refinedWorkspaceJourney({ newPage, WEB });
  await refinedWorkspaceJourney({ newPage, WEB, mobile: true });
}
