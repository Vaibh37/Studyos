// Build one numeric timestamp per record, rather than parsing the same date
// for every sort comparison. Keep the old native stable-sort semantics:
// ties retain input order, and invalid dates still compare as NaN (equal).
function sortByTimestamp(rows, dateOf, descending = false) {
  if (rows.length < 2) return [...rows];
  const entries = Array.from(rows, row =>
    row === undefined ? undefined : { row, timestamp: new Date(dateOf(row)).getTime() });
  entries.sort(descending
    ? (a, b) => b.timestamp - a.timestamp
    : (a, b) => a.timestamp - b.timestamp);
  return entries.map(entry => entry?.row);
}

// Calendar's merged event/task list sorts the original instant, not a
// normalized calendar-day key. Date-only, offset and equal dates are retained.
export const sortCalendarEvents = events => sortByTimestamp(events, event => event.date);

// Calendar and the general guest study history have different legacy fallback
// rules. Do not unify them or reorder the authenticated session response.
export const sortCalendarGuestSessions = sessions =>
  sortByTimestamp(sessions, session => session.startedAt, true);

export const sortGuestStudySessions = sessions =>
  sortByTimestamp(sessions, session => session.startedAt || session.endedAt || session.createdAt || 0, true);
