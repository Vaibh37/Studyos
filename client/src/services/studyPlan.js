import { getTaskDateKey, getTaskSubjectId, normalizeTaskPriority } from "./taskLibrary.js";

export const PLAN_BUDGETS = [15, 30, 60, 90];
const PRIORITY = { high: 0, medium: 1, low: 2 };
const MAX_BLOCKS = 3;
const BREAK_MINUTES = 5;
const MAX_FOCUS = 40;

function dayDistance(from, to) {
  if (!to) return Infinity;
  const difference = (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000;
  return Number.isFinite(difference) ? difference : Infinity;
}

function rank(task, today) {
  const due = getTaskDateKey(task.dueDate);
  const days = dayDistance(today, due);
  const priority = normalizeTaskPriority(task.priority);
  // Prioritize deadlines in the next 48 hours, then important unscheduled
  // work, then more distant deadlines. Earlier deadlines break ties.
  const urgency = days < 0 ? 0 : days === 0 ? 1 : days <= 2 ? 2
    : priority === "high" ? 3 : days <= 7 ? 4 : !due ? 5 : 6;
  const reason = days < 0 ? "Overdue" : days === 0 ? "Due today"
    : days === 1 ? "Due tomorrow" : days === 2 ? "Due in 2 days"
      : priority === "high" ? "High priority" : due ? "Upcoming deadline" : "No deadline";
  return { task, id: String(task._id || task.id || ""), due, days, priority, urgency, reason };
}

function compare(a, b) {
  return a.urgency - b.urgency || a.days - b.days ||
    PRIORITY[a.priority] - PRIORITY[b.priority] || a.id.localeCompare(b.id);
}

export function defaultPlanBudget(remainingMinutes) {
  if (!Number.isFinite(remainingMinutes) || remainingMinutes <= 0) return 0;
  return Math.min(90, Math.max(1, Math.floor(remainingMinutes)));
}

// Build a bounded, deterministic suggestion from the already-loaded dashboard
// data. Durations are session suggestions, not estimates of task completion.
export function buildStudyPlan(tasks, today, availableMinutes) {
  const budget = defaultPlanBudget(availableMinutes);
  if (!budget) return { blocks: [], focusMinutes: 0, breakMinutes: 0, unusedMinutes: 0 };
  const top = [];
  const seen = new Set();
  for (const task of tasks) {
    if (!task || task.completed || typeof task.title !== "string" || !task.title.trim()) continue;
    const entry = rank(task, today);
    if (!entry.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const insertion = top.findIndex(other => compare(entry, other) < 0);
    if (insertion >= 0) top.splice(insertion, 0, entry);
    else if (top.length < MAX_BLOCKS) top.push(entry);
    if (top.length > MAX_BLOCKS) top.pop();
  }

  // Use no more than three distinct tasks. Small budgets remain a single
  // focus block; longer ones get breaks only between meaningful blocks.
  const desiredBlocks = budget < 35 ? 1 : budget < 65 ? 2 : 3;
  const count = Math.max(1, Math.min(desiredBlocks, top.length));
  const breakMinutes = (count - 1) * BREAK_MINUTES;
  const focusBudget = Math.min(budget - breakMinutes, count * MAX_FOCUS);
  const blocks = Array.from({ length: count }, (_, index) => {
    const entry = top[index];
    return {
      id: entry?.id || "general",
      title: entry?.task.title || "Open study session",
      subjectId: getTaskSubjectId(entry?.task.subjectId),
      subjectName: entry?.task.subjectName || "General study",
      reason: entry?.reason || "Choose your own topic",
      minutes: Math.floor(focusBudget / count) + (index < focusBudget % count ? 1 : 0),
      breakBefore: index ? BREAK_MINUTES : 0,
    };
  });
  return { blocks, focusMinutes: focusBudget, breakMinutes, unusedMinutes: budget - focusBudget - breakMinutes };
}

// Route state is only a suggestion, never a timer start or a trusted identity.
// Bind it to the originating workspace and verify the subject against the
// destination's own loaded subject list before applying it.
export function validFocusTaskId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : null;
}

export function makePlanFocusIntent(block, owner) {
  const taskId = block.id !== "general" && validFocusTaskId(block.id);
  return { studyPlan: { owner, minutes: block.minutes, subjectId: block.subjectId, ...(taskId ? { taskId } : {}) } };
}

export function makeTaskFocusIntent(task, owner) {
  return makePlanFocusIntent({ id: String(task._id || task.id || ""), minutes: 25, subjectId: getTaskSubjectId(task.subjectId) }, owner);
}

export function resolvePlanFocusIntent(state, owner, subjects) {
  const plan = state?.studyPlan;
  if (!owner || plan?.owner !== owner || !Number.isInteger(plan.minutes) ||
      plan.minutes < 1 || plan.minutes > MAX_FOCUS || typeof plan.subjectId !== "string") return null;
  const subjectId = subjects.some(subject => String(subject._id) === plan.subjectId) ? plan.subjectId : "";
  return { minutes: plan.minutes, subjectId, subjectMissing: Boolean(plan.subjectId && !subjectId), taskId: validFocusTaskId(plan.taskId) };
}
