import assert from "node:assert/strict";
import test from "node:test";
import { dashboardDateKey, dashboardEventDateKey, getDashboardTaskPreview, getDashboardEventPreview } from "../src/services/dashboardPreview.js";
import { buildTaskLibrary, getTaskStats, formatTaskDueDate } from "../src/services/taskLibrary.js";

test("date-only schedules match across UTC offsets while completion timestamps remain local", () => {
  const previousTimezone = process.env.TZ;
  try {
    for (const timezone of ["America/Los_Angeles", "Pacific/Honolulu", "UTC", "Asia/Kolkata", "Pacific/Kiritimati"]) {
      process.env.TZ = timezone;
      const today = "2026-12-02";
      const tasks = [
        { id: "yesterday", dueDate: "2026-12-01T00:00:00.000Z", completed: false },
        { id: "today", dueDate: "2026-12-02T00:00:00.000Z", completed: false },
        { id: "tomorrow", dueDate: "2026-12-03T00:00:00.000Z", completed: false },
        { id: "completed", completed: true, completedAt: new Date(2026, 11, 2, 23, 30).toISOString() },
        { id: "previous-completed", completed: true, completedAt: new Date(2026, 11, 1, 23, 30).toISOString() },
      ];
      const events = [
        { id: "past", date: "2026-12-01T00:00:00.000Z" },
        { id: "account", date: "2026-12-02T00:00:00.000Z" },
        { id: "guest", date: today },
        { id: "task", date: "2026-12-03T00:00:00.000Z" },
      ];
      const preview = getDashboardTaskPreview(tasks, today);
      assert.deepEqual(preview.items.map(task => task.id), ["yesterday", "today"], timezone);
      assert.equal(preview.count, 2, timezone);
      assert.equal(preview.completedToday, 1, timezone);
      const taskStats = getTaskStats(buildTaskLibrary(tasks), today);
      assert.equal(taskStats.dueToday + taskStats.overdue, preview.count, timezone);
      assert.deepEqual(getDashboardEventPreview(events, today).items.map(event => event.id), ["guest", "account", "task"], timezone);
      assert.equal(dashboardDateKey(new Date(2026, 11, 2, 23, 59)), today, timezone);
      assert.equal(dashboardEventDateKey("2026-12-02T00:00:00+14:00"), today, timezone);
      assert.equal(formatTaskDueDate(tasks[1].dueDate, "en-US"), "Dec 2", timezone);
      assert.equal(formatTaskDueDate(tasks[2].dueDate, "en-US"), "Dec 3", timezone);
      assert.equal(formatTaskDueDate("invalid", "en-US"), "", timezone);
    }
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});
