import { auth } from "../firebase";
import apiRequest, { readStudyData } from "./api";
import { localDb } from "./localDb";
import { createFocusTaskLink } from "./focusTaskLinkCore";

export const { readFocusTask, completeFocusTask } = createFocusTaskLink({
  getUser: () => auth.currentUser,
  readAccountTasks: options => readStudyData("/api/tasks", options),
  getGuestTask: id => localDb.getOne("tasks", id),
  updateGuestTask: (id, changes) => localDb.updateTask(id, changes),
  updateAccountTask: (id, changes) => apiRequest("/api/tasks/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(changes) }),
  notify: () => window.dispatchEvent(new Event("studyos-tasks-updated")),
});
