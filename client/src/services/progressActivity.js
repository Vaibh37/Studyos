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
