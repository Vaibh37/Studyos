// Local calendar days, matching the dashboard's existing date grouping.
const keyFor = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
// Numeric calendar keys avoid per-record string allocation and remain exact
// across offset changes, including transitions at midnight.
const dayNumber = date => date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

export function getDashboardFocusSummary(sessions, referenceDate = new Date()) {
  const reference = new Date(referenceDate);
  const todayKey = keyFor(reference);
  const todayNumber = dayNumber(reference);

  const monday = new Date(reference);
  monday.setHours(12, 0, 0, 0);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const lookup = new Map();
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setDate(date.getDate() + index);
    const day = { key: keyFor(date), label: date.toLocaleDateString("en-IN", { weekday: "long" }), shortLabel: date.toLocaleDateString("en-IN", { weekday: "short" }).slice(0, 1), seconds: 0 };
    lookup.set(dayNumber(date), day);
    return day;
  });
  let focusedSeconds = 0;
  for (const session of sessions) {
    const rawDate = session.startedAt || session.endedAt || session.createdAt;
    const date = new Date(rawDate);
    const number = dayNumber(date);
    const day = Number.isNaN(number) ? undefined : lookup.get(number);
    // The old today filter accepted literal YYYY-MM-DD as a local day key,
    // while the weekly chart parsed it as a timestamp (UTC for date-only ISO).
    // Keep that distinction, and the old falsy-date handling, for legacy data.
    const isToday = typeof rawDate === "string" && rawDate.length === 10 && dateOnly.test(rawDate)
      ? rawDate === todayKey
      : Boolean(rawDate) && number === todayNumber;
    if (!isToday && !day) continue;

    const seconds = Number(session.durationSeconds);
    // Preserve separate duration rules: today's total historically accepted
    // negative and infinite numbers, while the chart accepts finite positive
    // values only. Sum in source order in both cases.
    if (isToday) focusedSeconds += seconds || 0;
    if (day && Number.isFinite(seconds) && seconds > 0) day.seconds += seconds;
  }
  const peak = Math.max(...days.map(day => day.seconds));
  return { focusedSeconds, week: { days, axisHours: Math.max(2, Math.ceil(peak / 7200) * 2) } };
}

export function getDashboardWeek(sessions, referenceDate = new Date()) {
  return getDashboardFocusSummary(sessions, referenceDate).week;
}
