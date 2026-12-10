const express = require("express");
const firebaseAuth = require("../middleware/firebaseAuth");
const { dashboardReadLimiter } = require("../middleware/rateLimiters");
const { logError } = require("../utils/safeLogger");
const Task = require("../models/Task");
const Event = require("../models/Event");
const StudySession = require("../models/StudySession");
const Subject = require("../models/Subject");
const Note = require("../models/Note");

const router = express.Router();

// Fixed, read-only bundle. The normal IP ban, App Check, revocation check,
// account limiter and a stricter per-account bundle limiter all apply.
// Never accept an owner or arbitrary collection name from the browser.
router.get("/", firebaseAuth, dashboardReadLimiter, async (req, res) => {
  try {
    const filter = { userId: req.user.uid };
    const [tasks, sessions, events] = await Promise.all([
      Task.find(filter).sort({ completed: 1, dueDate: 1, createdAt: -1 }),
      StudySession.find(filter).sort({ endedAt: -1 }),
      Event.find(filter).sort({ date: 1 }),
    ]);
    res.set("Cache-Control", "no-store");
    res.json({ tasks, sessions, events });
  } catch (error) {
    logError("Dashboard data read failed:", error);
    res.status(500).json({ message: "Failed to fetch dashboard data" });
  }
});

// Cold Subjects and Progress need the same four owner-scoped lists.
// Retain the existing authenticated and dashboard read limits, no-store
// responses, and the standalone summary's projection and schema defaults.
router.get("/overview", firebaseAuth, dashboardReadLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const filter = { userId: req.user.uid };
    const [tasks, subjects, sessions, notes] = await Promise.all([
      Task.find(filter).sort({ completed: 1, dueDate: 1, createdAt: -1 }),
      Subject.find(filter).sort({ createdAt: -1 }),
      StudySession.find(filter).sort({ endedAt: -1 }),
      Note.find(filter).sort({ pinned: -1, updatedAt: -1 })
        .select("_id subjectId subjectName pinned createdAt updatedAt"),
    ]);
    res.json({ tasks, subjects, sessions, notes });
  } catch (error) {
    logError("Study overview data read failed:", error);
    res.status(500).json({ message: "Failed to fetch study overview data" });
  }
});

// Settings needs counts, not private document bodies or sorted histories.
// Keep calendar totals compatible with the existing pending-deadline merge.
router.get("/counts", firebaseAuth, dashboardReadLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const filter = { userId: req.user.uid };
    const [tasks, subjects, notes, events, sessions] = await Promise.all([
      // Hydrate only the two fields needed to preserve the existing task
      // endpoint's schema casting/defaults for legacy due dates/completion.
      Task.find(filter).select({ _id: 0, dueDate: 1, completed: 1 }),
      Subject.countDocuments(filter),
      Note.countDocuments(filter),
      Event.countDocuments(filter),
      StudySession.countDocuments(filter),
    ]);
    let pendingDeadlines = 0;
    for (const task of tasks) {
      if (!task.completed && task.dueDate instanceof Date && Number.isFinite(task.dueDate.getTime())) {
        pendingDeadlines++;
      }
    }
    res.json({ tasks: tasks.length, subjects, notes, events: events + pendingDeadlines, sessions });
  } catch (error) {
    logError("Study data counts failed:", error);
    res.status(500).json({ message: "Failed to fetch study data counts" });
  }
});

module.exports = router;
