import { getDateKey, parseEventDate } from "./calendarIndex.js";
import { getTaskDateKey } from "./taskLibrary.js";

export const dashboardDateKey = (input) => {
  if (!input) return "";

  if (
    typeof input === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(input)
  ) {
    return input;
  }

  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return "";

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

// Calendar events are scheduled days, not instants. Use the same day as the
// Calendar page (including its legacy ISO-prefix interpretation).
export function dashboardEventDateKey(value) {
  const date = parseEventDate(value);
  return date && !Number.isNaN(date.getTime()) ? getDateKey(date) : "";
}

const priorityOrder = {
  __proto__: null,
  high: 0,
  medium: 1,
  low: 2,
};

// Keep only the visible prefix, including input order for equal ranks.
// A displaced slot can be reused; no full-sized sorted copy is retained.
function offer(top, limit, item, key, priority, compare) {
  let index = top.length;
  if (index === limit && !(compare(key, priority, top[index - 1]) < 0)) return;
  const slot = index === limit ? top[--index] : {};
  while (index > 0 && compare(key, priority, top[index - 1]) < 0) {
    top[index] = top[index - 1];
    index--;
  }
  Object.assign(slot, { item, key, priority });
  top[index] = slot;
}

function compareTask(key, priority, other) {
  if (key && other.key && key !== other.key) return key.localeCompare(other.key);
  if (key !== other.key) return key ? -1 : 1;
  return priority - other.priority;
}

function compareEvent(key, _priority, other) {
  return key.localeCompare(other.key);
}

export function getDashboardTaskPreview(tasks, today) {
  let pendingCount = 0, count = 0, completedToday = 0;
  const top = [];
  for (const task of tasks) {
    if (task.completed) {
      if (dashboardDateKey(task.completedAt) === today) completedToday++;
      continue;
    }
    pendingCount++;
    const dueDate = task.dueDate;
    const key = getTaskDateKey(dueDate);
    if (dueDate && key > today) continue;
    count++;
    offer(top, 5, task, key, priorityOrder[task.priority] ?? 1, compareTask);
  }
  return { items: top.map(slot => slot.item), count, pendingCount, completedToday };
}

export function getDashboardEventPreview(events, today) {
  let count = 0;
  const top = [];
  for (const event of events) {
    const date = event.date;
    if (dashboardEventDateKey(date) < today) continue;
    count++;
    // Preserve the former raw-string ordering for equal local dates.
    offer(top, 4, event, String(date), 0, compareEvent);
  }
  return { items: top.map(slot => slot.item), count };
}
