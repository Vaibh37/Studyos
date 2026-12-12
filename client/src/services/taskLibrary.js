const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };

export const normalizeTaskPriority = priority =>
  priority === "high" || priority === "low" ? priority : "medium";

export const getTaskSubjectId = value => {
  if (!value) return "";
  return typeof value === "object" ? String(value._id || value.id || "") : String(value);
};

// Dates in the existing task view are UTC date-only keys; today is the
// caller's local calendar day. Keep that behavior for stored legacy dates.
export const getTaskDateKey = value => {
  if (!value) return "";
  try {
    return new Date(value).toISOString().slice(0, 10);
  } catch {
    return "";
  }
};

// Date-only deadlines are stored as UTC dates; formatting must not shift
// them to yesterday (or tomorrow) in the viewer’s local time zone.
let taskDateLocale, taskDateFormatter;
export function formatTaskDueDate(value, locale) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const options = { timeZone: "UTC", day: "numeric", month: "short" };
  if (typeof locale !== "string") return date.toLocaleDateString(locale, options);
  if (!taskDateFormatter || taskDateLocale !== locale) {
    taskDateFormatter = new Intl.DateTimeFormat(locale, options);
    taskDateLocale = locale;
  }
  return taskDateFormatter.format(date);
}

function compareEntries(first, second) {
  if (first.completed !== second.completed) return first.completed ? 1 : -1;
  if (first.dueDateKey && !second.dueDateKey) return -1;
  if (!first.dueDateKey && second.dueDateKey) return 1;
  if (first.dueDateKey && second.dueDateKey && first.dueDateKey !== second.dueDateKey) {
    return first.dueDateKey.localeCompare(second.dueDateKey);
  }
  const priorityDifference = PRIORITY_ORDER[first.priority] - PRIORITY_ORDER[second.priority];
  return priorityDifference || second.createdAt - first.createdAt;
}

export function buildTaskLibrary(tasks) {
  let canReuseSortedOrder = true;
  const entries = [];
  tasks.forEach(task => {
    const dueDate = task.dueDate;
    const createdAt = new Date(task.createdAt || 0).getTime();
    const completed = task.completed;
    // For legacy malformed records the old comparator can return NaN or
    // compare differently in a subset. Preserve its filter-then-sort order.
    if (typeof completed !== "boolean" || !Number.isFinite(createdAt)) {
      canReuseSortedOrder = false;
    }
    entries.push({
      task,
      completed,
      dueDateKey: getTaskDateKey(dueDate),
      hasDueDate: Boolean(dueDate),
      createdAt,
      priority: normalizeTaskPriority(task.priority),
      subjectId: getTaskSubjectId(task.subjectId),
      title: String(task.title || "").toLowerCase(),
    });
  });
  return {
    entries,
    total: tasks.length,
    sortedEntries: canReuseSortedOrder ? [...entries].sort(compareEntries) : null,
  };
}

export function getTaskStats(library, todayKey) {
  let completed = 0, dueToday = 0, overdue = 0;
  for (const entry of library.entries) {
    if (entry.completed) {
      completed++;
      continue;
    }
    if (entry.dueDateKey === todayKey) dueToday++;
    if (entry.dueDateKey && entry.dueDateKey < todayKey) overdue++;
  }
  return { total: library.total, pending: library.total - completed, completed, dueToday, overdue };
}

export function filterTaskLibrary(library, { searchQuery, priorityFilter, subjectFilter, activeView, todayKey }) {
  const query = searchQuery.trim().toLowerCase();
  const subjectId = String(subjectFilter);
  const filtered = (library.sortedEntries || library.entries).filter(entry => {
    if (query && !entry.title.includes(query)) return false;
    if (priorityFilter !== "all" && entry.priority !== priorityFilter) return false;
    if (subjectFilter !== "all" && entry.subjectId !== subjectId) return false;
    if (activeView === "today") return !entry.completed && entry.dueDateKey === todayKey;
    if (activeView === "upcoming") return !entry.completed && Boolean(entry.dueDateKey) && entry.dueDateKey > todayKey;
    if (activeView === "completed") return Boolean(entry.completed);
    return true;
  });
  if (!library.sortedEntries) filtered.sort(compareEntries);
  return filtered.map(entry => entry.task);
}

export function buildTaskSubjectData(subjects) {
  const subjectsById = new Map();
  const subjectOptions = [{ value: "", label: "No subject", description: "Keep this task unassigned" }];
  for (const subject of subjects) {
    const value = subject._id;
    const id = String(value);
    // The previous row lookup used find(), so the first duplicate wins.
    if (!subjectsById.has(id)) subjectsById.set(id, subject);
    subjectOptions.push({
      value,
      label: subject.name,
      description: subject.code || "Subject",
      color: subject.color || "#6366f1",
    });
  }
  return { subjectsById, subjectOptions };
}

// Group references, not copies: row identity and drafts remain intact when
// another task moves between deadline sections. Preserve the library ordering.
export function groupTasksByDeadline(tasks, todayKey) {
  const groups = [
    { id: "overdue", label: "Overdue", tasks: [] },
    { id: "today", label: "Today", tasks: [] },
    { id: "upcoming", label: "Upcoming", tasks: [] },
    { id: "anytime", label: "No deadline", tasks: [] },
    { id: "completed", label: "Completed", tasks: [] },
  ];
  for (const task of tasks) {
    const date = getTaskDateKey(task.dueDate);
    const index = task.completed ? 4 : !date ? 3 : date < todayKey ? 0 : date === todayKey ? 1 : 2;
    groups[index].tasks.push(task);
  }
  return groups.filter(group => group.tasks.length);
}


// Render a prefix of each already-filtered, ordered group. Explicitly retained
// rows keep their original identity and sorted position even if a mutation
// moves them outside the prefix. Never truncate the underlying task library.
export const TASK_RENDER_BATCH = 100;
export function visibleTaskRows(tasks, limit = TASK_RENDER_BATCH, retained = new Set()) {
  if (tasks.length <= limit) return tasks;
  if (!retained.size) return tasks.slice(0, limit);
  return tasks.filter((task, index) => index < limit || retained.has(String(task._id)));
}
