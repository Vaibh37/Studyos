// Keep these in local calendar time, not UTC or fixed 24-hour offsets.
export function startOfDay(value = new Date()) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function addDays(value, amount) {
  const date = new Date(value);
  date.setDate(date.getDate() + amount);
  return startOfDay(date);
}

export function dateKey(value) {
  const date = startOfDay(value);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function getProgressPeriods(todayTimestamp) {
  const today = startOfDay(todayTimestamp);
  return {
    today,
    currentWeekStart: addDays(today, -6),
    previousWeekStart: addDays(today, -13),
    previousWeekEnd: addDays(today, -7),
    thirtyDayStart: addDays(today, -29),
  };
}

// Every valid focus session already contributes to focusByDay.
export function getCurrentStreak(focusByDay, today) {
  if (!focusByDay.size) return 0;
  let cursor = focusByDay.has(dateKey(today)) ? today : addDays(today, -1);
  let streak = 0;
  while (focusByDay.has(dateKey(cursor))) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

const RECENT_LIMIT = 8;

// Inputs already contain valid Dates. Select only the newest eight records
// before constructing display items. Equal timestamps preserve the original
// stable session-first, then task-input order.
export function getRecentActivity(validSessions, completedTimestamped, formatStudyTime) {
  const newest = [];

  const consider = (items, type) => {
    for (const item of items) {
      const timestamp = item._date.getTime();
      if (newest.length === RECENT_LIMIT &&
          timestamp <= newest[RECENT_LIMIT - 1].timestamp) {
        continue;
      }

      let index = newest.length;
      // Reuse the displaced slot when the list is full. Even an oldest-first
      // history, where every record is eligible, allocates at most eight slots.
      const slot = index === RECENT_LIMIT ? newest[--index] : {};
      while (index > 0 && timestamp > newest[index - 1].timestamp) {
        newest[index] = newest[index - 1];
        index--;
      }
      slot.item = item;
      slot.type = type;
      slot.timestamp = timestamp;
      newest[index] = slot;
    }
  };

  consider(validSessions, "session");
  consider(completedTimestamped, "task");

  return newest.map(({ item, type, timestamp }) => type === "session"
    ? {
        id: `session-${item._id || item.id || timestamp}`,
        type,
        date: item._date,
        title: item.subjectName || "Focus session",
        meta: formatStudyTime(item._duration),
      }
    : {
        id: `task-${item._id || item.id}`,
        type,
        date: item._date,
        title: item.title || "Completed task",
        meta: "Completed",
      });
}

// The existing focus-day index already holds the same valid sessions grouped
// by local calendar day. Walk calendar days (not fixed 24-hour intervals).
export function sumFocusDays(focusByDay, start, end) {
  let seconds = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    seconds += focusByDay.get(dateKey(day)) || 0;
  }
  return seconds;
}

export function getSubjectId(value) {
  if (!value) return "";
  if (typeof value === "object") return String(value._id || value.id || "");
  return String(value);
}

const normalizeSubjectName = value => value.trim().toLowerCase();

function subjectEntry(id, name, color = "#64748b") {
  return { id, name, color, focusSeconds: 0, sessions: 0, tasks: 0, completedTasks: 0, notes: 0 };
}

// Progress intentionally differs from the Subjects page: historical sessions
// and notes can fall back after a stale ID, and only the FIRST name match
// receives their activity. Tasks use explicit IDs only.
export function buildProgressSubjectBreakdown(subjects, validSessions, tasks, notes) {
  const byId = new Map();
  const firstIdByName = new Map();
  for (const subject of subjects) {
    const id = String(subject._id);
    const { name, color } = subject;
    byId.set(id, subjectEntry(id, name, color || "#64748b"));
    if (typeof name === "string") {
      const normalized = normalizeSubjectName(name);
      if (!firstIdByName.has(normalized)) firstIdByName.set(normalized, id);
    }
  }

  function resolve(item) {
    const id = getSubjectId(item.subjectId);
    const entry = id ? byId.get(id) : undefined;
    if (entry) return entry;
    if (typeof item.subjectName === "string" && item.subjectName) {
      return byId.get(firstIdByName.get(normalizeSubjectName(item.subjectName)));
    }
  }

  const general = subjectEntry("general", "General Study");
  for (const session of validSessions) {
    const entry = resolve(session) || general;
    entry.focusSeconds += session._duration;
    entry.sessions++;
  }
  for (const task of tasks) {
    const id = getSubjectId(task.subjectId);
    const entry = id ? byId.get(id) : undefined;
    if (!entry) continue;
    entry.tasks++;
    if (task.completed) entry.completedTasks++;
  }
  for (const note of notes) {
    const entry = resolve(note);
    if (entry) entry.notes++;
  }
  const result = Array.from(byId.values());
  if (general.focusSeconds > 0) result.push(general);
  return result.sort((first, second) => second.focusSeconds - first.focusSeconds);
}
