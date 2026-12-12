const Task = require("../models/Task");

const projection = { _id: 0, dueDate: 1, completed: 1 };

async function readTaskCounts(userId) {
  // The same owner-scoped, index-coverable projection as the original
  // hydrated read. Normal BSON dates/booleans need no Mongoose document.
  const rows = await Task.find({ userId }).select(projection).lean();
  let pendingDeadlines = 0;
  for (const raw of rows) {
    const dateIsNative = raw.dueDate == null || raw.dueDate instanceof Date;
    const flagIsNative = raw.completed == null || typeof raw.completed === "boolean";
    // Legacy BSON values can require schema casting, including strings,
    // numbers and invalid values. Preserve the original init/default
    // behavior for these rows rather than using JavaScript truthiness
    // on raw strings or applying a different date parser.
    const task = dateIsNative && flagIsNative ? raw : Task.hydrate(raw, projection);
    if (!task.completed && task.dueDate instanceof Date && Number.isFinite(task.dueDate.getTime())) {
      pendingDeadlines++;
    }
  }
  return { tasks: rows.length, pendingDeadlines };
}

module.exports = { readTaskCounts };
