import assert from "node:assert/strict";

// Two real application tabs share the same guest IndexedDB. Change persisted
// data from one while the other still displays its original task snapshot.
export async function guestTaskUpdatesJourney({ newPage, WEB }) {
  const { context, page: tasks } = await newPage();
  const dashboard = await context.newPage();
  const button = (page, label) => page.getByRole("button", { name: label, exact: true });
  const title = id => "Guest task " + id;
  const complete = (page, id) => button(page, "Mark " + title(id) + " as complete");
  const incomplete = (page, id) => button(page, "Mark " + title(id) + " as incomplete");
  const storage = (page, operation, records) => page.evaluate(async ({ operation, records }) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("studyos_guest_db");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const withSubject = operation === "renameSubject" || (operation === "seed" && records.includes("e-edit"));
        const tx = db.transaction(withSubject ? ["tasks", "subjects"] : "tasks", operation === "read" ? "readonly" : "readwrite");
        const store = tx.objectStore("tasks");
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
        if (operation === "seed") {
          if (withSubject) tx.objectStore("subjects").add({ _id: "task-subject", name: "Original subject", color: "#737373" });
          for (const id of records) store.add({
            _id: id, title: "Guest task " + id,
            subjectId: id === "e-edit" ? "task-subject" : null,
            subjectName: id === "e-edit" ? "Original subject" : "",
            priority: "medium", dueDate: null, dueTime: "", completed: false, completedAt: null,
            createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
          });
        } else if (operation === "patch") {
          for (const [id, patch] of records) {
            const request = store.get(id);
            request.onsuccess = () => store.put({ ...request.result, ...patch });
          }
        } else if (operation === "delete") {
          for (const id of records) store.delete(id);
        } else if (operation === "renameSubject") {
          tx.objectStore("subjects").put({ _id: "task-subject", name: "Renamed subject", color: "#737373" });
          const request = store.get("e-edit");
          request.onsuccess = () => store.put({ ...request.result, subjectName: "Renamed subject" });
        } else {
          const request = store.getAll();
          request.onsuccess = () => { result = Object.fromEntries(request.result.map(item => [item._id, item])); };
        }
      });
    } finally { db.close(); }
  }, { operation, records });
  try {
    await context.addInitScript(() => {
      localStorage.setItem("studyos_guest_mode", "true");
      localStorage.setItem("studyos_onboarding_v1:guest", "completed");
    });
    await tasks.goto(WEB + "/app/tasks");
    await tasks.getByRole("heading", { name: "Tasks", exact: true }).waitFor();
    // Wait for the guest DB to exist and the task page to finish loading.
    await tasks.getByRole("textbox", { name: "Task title" }).waitFor();
    await storage(tasks, "seed", ["a-dashboard", "b-deleted-dashboard", "c-list", "d-deleted-list", "e-edit"]);
    await tasks.reload();
    await dashboard.goto(WEB + "/app/dashboard");
    await complete(tasks, "c-list").waitFor();
    await complete(dashboard, "a-dashboard").waitFor();

    // Both snapshots were loaded before the newer edit and deletion.
    const newer = { title: "Updated in another tab", priority: "high", dueDate: "2026-11-28T00:00:00.000Z", dueTime: "17:15" };
    await storage(tasks, "patch", [["a-dashboard", newer]]);
    await storage(tasks, "delete", ["b-deleted-dashboard"]);
    await complete(dashboard, "a-dashboard").click();
    await complete(dashboard, "a-dashboard").waitFor({ state: "hidden" });
    let rows = await storage(tasks, "read");
    for (const [key, value] of Object.entries(newer)) assert.equal(rows["a-dashboard"][key], value, "Dashboard completion must preserve the current task " + key);
    assert.equal(rows["a-dashboard"].completed, true);
    // Dashboard refreshes after a successful save, so refresh the scenario
    // using a separate stale row on the Tasks page instead of relying on the
    // Dashboard's now-refreshed view of the deleted row.
    assert.equal(rows["b-deleted-dashboard"], undefined);

    await storage(dashboard, "patch", [["c-list", { ...newer, title: "List task changed", completed: true, completedAt: "2026-11-30T12:00:00.000Z" }]]);
    await storage(dashboard, "delete", ["d-deleted-list"]);
    await complete(tasks, "c-list").click();
    await button(tasks, "Mark List task changed as incomplete").waitFor();
    rows = await storage(dashboard, "read");
    assert.equal(rows["c-list"].title, "List task changed");
    assert.equal(rows["c-list"].dueTime, "17:15");
    assert.equal(rows["c-list"].completedAt, "2026-11-30T12:00:00.000Z");
    await complete(tasks, "d-deleted-list").click();
    await tasks.getByText("This task no longer exists.", { exact: true }).waitFor();
    rows = await storage(dashboard, "read");
    assert.equal(rows["d-deleted-list"], undefined, "A stale completion must never recreate a deleted task");
    await complete(tasks, "d-deleted-list").waitFor({ state: "hidden" });

    // A task form loaded before another tab completed the task must preserve
    // that completion when it saves its editable fields.
    await button(tasks, "Edit " + title("e-edit")).click();
    await tasks.getByRole("textbox", { name: "Task", exact: true }).fill("Edited without undoing completion");
    await storage(dashboard, "patch", [["e-edit", { completed: true, completedAt: "2026-11-30T13:00:00.000Z" }]]);
    await storage(dashboard, "renameSubject");
    await button(tasks, "Save").click();
    await button(tasks, "Mark Edited without undoing completion as incomplete").waitFor();
    rows = await storage(dashboard, "read");
    assert.equal(rows["e-edit"].completedAt, "2026-11-30T13:00:00.000Z");
    assert.equal(rows["e-edit"].subjectId, "task-subject");
    assert.equal(rows["e-edit"].subjectName, "Renamed subject");

    // A separate fresh Dashboard snapshot of a row deleted in another tab
    // must report the missing task without inserting it back into storage.
    await storage(tasks, "seed", ["f-delete-from-dashboard"]);
    await dashboard.reload();
    await complete(dashboard, "f-delete-from-dashboard").waitFor();
    await storage(tasks, "delete", ["f-delete-from-dashboard"]);
    await complete(dashboard, "f-delete-from-dashboard").click();
    await dashboard.getByText("This task no longer exists.", { exact: true }).waitFor();
    await complete(dashboard, "f-delete-from-dashboard").waitFor({ state: "hidden" });
    assert.equal((await storage(tasks, "read"))["f-delete-from-dashboard"], undefined);

    // A request's success event is not a commit. Force a late transaction
    // abort and verify that the optimistic UI rolls back and can retry.
    await storage(dashboard, "seed", ["g-abort"]);
    await tasks.reload();
    await complete(tasks, "g-abort").waitFor();
    await tasks.evaluate(() => {
      const original = IDBObjectStore.prototype.put;
      window.restoreTaskPut = () => { IDBObjectStore.prototype.put = original; };
      IDBObjectStore.prototype.put = function (value, ...args) {
        const request = original.call(this, value, ...args);
        if (this.name === "tasks" && value._id === "g-abort") {
          const tx = this.transaction;
          request.addEventListener("success", () => tx.abort(), { once: true });
        }
        return request;
      };
    });
    await complete(tasks, "g-abort").click();
    await tasks.getByText("Guest storage transaction was cancelled. Try again.", { exact: true }).waitFor();
    assert.equal((await storage(dashboard, "read"))["g-abort"].completed, false);
    await tasks.evaluate(() => window.restoreTaskPut());
    await complete(tasks, "g-abort").click();
    await incomplete(tasks, "g-abort").waitFor();
    // Wait for the pending-toggle lock to release, not just the optimistic label.
    await tasks.waitForFunction(() => document.querySelector('button[aria-label="Mark Guest task g-abort as incomplete"]')?.disabled === false);
    assert.equal((await storage(dashboard, "read"))["g-abort"].completed, true);
    console.log("PASS guest task completion/edit preserve current rows, subject names, timestamps, prevent resurrection and roll back failed writes");
  } finally { await context.close(); }
}
