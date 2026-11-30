export const getDateKey = date => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const parseEventDate = value => {
  if (!value) return null;
  if (typeof value === "string") {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
};

const getSessionDate = session => {
  const value = session.startedAt || session.endedAt;
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// Group by local calendar day, not UTC. All event dates are normalized to
// midnight by parseEventDate; within a day the old stable sort kept input order.
export const calendarMonthKey = date => `${date.getFullYear()}-${date.getMonth()}`;

export const emptyCalendarDay = Object.freeze({ events: Object.freeze([]), sessions: Object.freeze([]), seconds: 0 });

export function indexCalendarEvents(events) {
  const days = new Map();
  const months = new Map();
  for (const event of events) {
    const date = parseEventDate(event.date);
    if (!date) continue;
    const key = getDateKey(date);
    const month = calendarMonthKey(date);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(event);
    months.set(month, (months.get(month) ?? 0) + 1);
  }
  return { days, months };
}

export function indexCalendarSessions(sessions) {
  const days = new Map();
  const months = new Map();
  for (const session of sessions) {
    const date = getSessionDate(session);
    if (!date) continue;
    const key = getDateKey(date);
    const month = calendarMonthKey(date);
    const seconds = Number(session.durationSeconds || 0);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push({ session, timestamp: date.getTime(), seconds });
    // Month totals used source order, while day totals used newest-first order.
    months.set(month, (months.get(month) ?? 0) + seconds);
  }
  for (const [key, entries] of days) {
    entries.sort((a, b) => b.timestamp - a.timestamp);
    days.set(key, {
      sessions: entries.map(entry => entry.session),
      seconds: entries.reduce((total, entry) => total + entry.seconds, 0),
    });
  }
  return { days, months };
}
