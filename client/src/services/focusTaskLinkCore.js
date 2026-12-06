import { validFocusTaskId } from "./studyPlan.js";

export function createFocusTaskLink({ getUser, readAccountTasks, getGuestTask, updateGuestTask, updateAccountTask, notify }) {
  function assertOwner(guest, user) {
    if (guest ? Boolean(getUser()) : !user || getUser() !== user) {
      throw new Error("Your sign-in changed. Open Focus again.");
    }
  }

  // The intent and timer contain only an ID, never the private title. Always
  // resolve from the currently owned task library before displaying or writing.
  async function readFocusTask(guest, user, id, { fresh = false } = {}) {
    if (!validFocusTaskId(id)) return null;
    assertOwner(guest, user);
    const task = guest ? await getGuestTask(id) :
      (await readAccountTasks({ fresh })).find(row => String(row._id) === id);
    assertOwner(guest, user);
    return task && String(task._id || task.id) === id ? task : null;
  }

  async function completeFocusTask(guest, user, id) {
    const current = await readFocusTask(guest, user, id, { fresh: true });
    if (!current) return { missing: true };
    if (current.completed) return { completed: true };
    assertOwner(guest, user);
    const saved = guest ? await updateGuestTask(id, { completed: true }) :
      await updateAccountTask(id, { completed: true });
    assertOwner(guest, user);
    if (String(saved?._id || saved?.id) !== id || !saved.completed) throw new Error("Couldn't verify the task was completed.");
    notify();
    return { completed: true };
  }
  return { readFocusTask, completeFocusTask };
}
