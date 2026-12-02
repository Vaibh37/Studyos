import assert from "node:assert/strict";

// Guest Subjects forms in independent tabs share IndexedDB. Compare committed
// data across all four stores rather than relying on either tab's cached UI.
export async function guestSubjectConflictsJourney({ newPage, WEB }) {
  const { context, page: first } = await newPage();
  const second = await context.newPage();
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const name = page => page.getByPlaceholder("e.g. Mathematics");
  const error = page => page.locator(".v2s-form-error");
  const read = page => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("studyos_guest_db");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const stores = ["subjects", "tasks", "notes", "studySessions"];
        const tx = db.transaction(stores);
        const requests = stores.map(store => tx.objectStore(store).get("guest-subject-conflict"));
        tx.oncomplete = () => resolve(requests.map(request => request.result ?? null));
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  });
  const edit = (page, title) => button(page, "Edit " + title).click();
  const save = async (page, title) => {
    await name(page).fill(title);
    await button(page, "Save changes").click();
    await name(page).waitFor({ state: "hidden" });
  };
  const rejectedSave = async (page, draft) => {
    await name(page).fill(draft);
    await button(page, "Save changes").click();
    // Both old (incorrect success) and fixed paths settle deterministically.
    await error(page).or(button(page, "Edit " + draft)).first().waitFor();
  };
  try {
    await context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    await first.goto(WEB + "/app/subjects");
    await first.getByText("No subjects yet", { exact: true }).waitFor();
    await first.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("studyos_guest_db");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["subjects", "tasks", "notes", "studySessions"], "readwrite");
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          const _id = "guest-subject-conflict";
          // Older guest subjects may have no version or timestamp metadata.
          tx.objectStore("subjects").add({ _id, name: "Original subject", code: "OLD", description: "Description", color: "#2563eb" });
          const linked = { _id, subjectId: _id, subjectName: "Original subject", updatedAt: "2026-11-01T12:00:00Z" };
          tx.objectStore("tasks").add({ ...linked, title: "Linked task", completed: false });
          tx.objectStore("notes").add({ ...linked, title: "Linked note", content: "Preserve me" });
          tx.objectStore("studySessions").add({ ...linked, plannedMinutes: 25, durationSeconds: 1200,
            startedAt: "2026-11-01T12:00:00Z", endedAt: "2026-11-01T12:20:00Z" });
        });
      } finally { db.close(); }
    });
    await first.reload();
    await second.goto(WEB + "/app/subjects");
    for (const page of [first, second]) await edit(page, "Original subject");
    await second.getByPlaceholder("e.g. MATH101").fill("WIN");
    await save(second, "Winning rename");
    const winning = await read(second);
    assert.equal(winning[0].name, "Winning rename");
    assert.equal(winning[0].code, "WIN");
    for (const record of winning.slice(1)) {
      assert.equal(record.subjectName, "Winning rename");
      assert.equal(record.updatedAt, "2026-11-01T12:00:00Z");
    }
    await rejectedSave(first, "Stale renamed subject");
    assert.deepEqual(await read(second), winning, "Stale form must not revert the subject and every linked record");
    await first.getByText(/changed in another tab/).waitFor();
    assert.equal(await name(first).inputValue(), "Stale renamed subject");
    await button(first, "Cancel").click();
    await button(first, "Refresh subjects").click();
    await edit(first, "Winning rename");

    // A failed transaction after a linked write succeeded must roll back
    // both the subject and all propagated names, leaving the draft for retry.
    await first.evaluate(() => {
      const original = IDBCursor.prototype.update;
      window.restoreSubjectUpdate = () => { IDBCursor.prototype.update = original; };
      IDBCursor.prototype.update = function (value) {
        const request = original.call(this, value);
        if (this.source.name === "notes" && value._id === "guest-subject-conflict") {
          const tx = this.source.transaction;
          request.addEventListener("success", () => tx.abort(), { once: true });
        }
        return request;
      };
    });
    await rejectedSave(first, "Retried rename");
    assert.deepEqual(await read(second), winning);
    assert.equal(await name(first).inputValue(), "Retried rename");
    await first.evaluate(() => window.restoreSubjectUpdate());
    await save(first, "Retried rename");
    const resolved = await read(first);
    assert.equal(resolved[0].code, "WIN");
    for (const record of resolved.slice(1)) assert.equal(record.subjectName, "Retried rename");

    await button(second, "Refresh subjects").click();
    await edit(first, "Retried rename");
    await button(second, "Delete Retried rename").click();
    await button(second.getByRole("dialog", { name: "Delete subject?" }), "Delete subject").click();
    await button(second, "Edit Retried rename").waitFor({ state: "hidden" });
    const deleted = await read(second);
    assert.equal(deleted[0], null);
    for (const record of deleted.slice(1)) assert.equal(record.subjectId, null);
    assert.equal(deleted[1].subjectName, "");
    assert.equal(deleted[2].subjectName, "");
    assert.equal(deleted[3].subjectName, "Retried rename");
    await rejectedSave(first, "Resurrected subject");
    assert.deepEqual(await read(second), deleted, "Stale edits must never recreate a deleted subject or relink records");
    await first.getByText(/deleted in another tab/).waitFor();
    assert.equal(await name(first).inputValue(), "Resurrected subject");
    console.log("PASS guest subject conflicts preserve linked records, rollback/retry, drafts and deletion");
  } finally { await context.close(); }
}
