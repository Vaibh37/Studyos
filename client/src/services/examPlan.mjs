// Dates are calendar keys, not elapsed local milliseconds (DST-safe).
export const dateKey = date => {
  const d = new Date(date);
  return Number.isNaN(+d) ? "" : [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
};
export const dayNumber = key => {
  if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
  const time = Date.parse(key + "T00:00:00.000Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === key ? time / 86400000 : NaN;
};
const keyFromDay = day => new Date(day * 86400000).toISOString().slice(0, 10);
export const taskDay = value => typeof value === "string" && Number.isFinite(dayNumber(value.slice(0, 10))) ? value.slice(0, 10) : "";
const int = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;

export function parseTopics(text, defaultMinutes = 40) {
  if (!int(defaultMinutes, 10, 120)) throw Error("Choose 10–120 minutes per topic.");
  const topics = [], seen = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, "");
    if (!line) continue;
    const parts = line.split("|");
    const name = parts[0].trim();
    const minutes = parts.length === 2 ? Number(parts[1].trim()) : defaultMinutes;
    if (parts.length > 2 || !name || name.length > 150 || !int(minutes, 10, 120))
      throw Error("Use one topic per line (up to 150 characters), optionally followed by | minutes (10–120).");
    if (seen.has(name.toLocaleLowerCase())) throw Error("Duplicate topic: " + name);
    seen.add(name.toLocaleLowerCase());
    topics.push({ name, minutes });
  }
  if (!topics.length || topics.length > 30) throw Error("Enter between 1 and 30 topics.");
  return topics;
}

export function buildExamItems(topics, plan) {
  return topics.flatMap(({ name, minutes }, topic) => [
    { title: "Study: " + name + " · " + minutes + "m", examPlan: { ...plan, topic, item: topic * 2, kind: "learn", minutes } },
    { title: "Recall: " + name + " · 10m", examPlan: { ...plan, topic, item: topic * 2 + 1, kind: "review", minutes: 10 } },
  ]);
}

// Prefer eligible reviews, then first-pass learning. Reserve today's already
// completed planned time when recovering. Reviews must follow learning on a
// later day wherever possible; on the final day allow same-day recall.
export function scheduleExam(items, { today, examDate, dailyMinutes }) {
  const start = dayNumber(today), end = dayNumber(examDate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 90)
    throw Error("Choose an exam from tomorrow through the next 90 days.");
  if (!int(dailyMinutes, 20, 240)) throw Error("Choose 20–240 minutes per day for this exam.");
  const preferred = scheduleExamPass(items, start, end, dailyMinutes, false);
  if (!preferred.unscheduled.length) return preferred;
  // A late recall can occupy space needed by a different learning session.
  // Retry with same-day recall available on all days before declaring that
  // the heuristic could not fit the work. Keep the spaced attempt on ties.
  const compact = scheduleExamPass(items, start, end, dailyMinutes, true);
  return compact.unscheduled.length < preferred.unscheduled.length ? compact : preferred;
}

function scheduleExamPass(items, start, end, dailyMinutes, allowSameDay) {
  const pending = items.filter(row => !row.completed).sort((a,b) => a.examPlan.item - b.examPlan.item);
  const completed = items.filter(row => row.completed);
  const learnDays = new Map(), learningExists = new Set(items.filter(row => row.examPlan.kind === "learn").map(row => row.examPlan.topic));
  let usedToday = 0;
  for (const row of completed) {
    const when = dayNumber(dateKey(row.completedAt || row.updatedAt));
    if (when === start) usedToday += row.examPlan.minutes;
    if (row.examPlan.kind === "learn") learnDays.set(row.examPlan.topic, Number.isFinite(when) ? when : start);
  }
  const scheduled = [], days = [];
  for (let d = start; d < end && pending.length; d++) {
    let remaining = dailyMinutes - (d === start ? usedToday : 0);
    const rows = [];
    while (remaining >= 10) {
      const ready = row => row.examPlan.minutes <= remaining && (row.examPlan.kind === "learn" ||
        !learningExists.has(row.examPlan.topic) ||
        (learnDays.has(row.examPlan.topic) && (learnDays.get(row.examPlan.topic) < d ||
          ((allowSameDay || d === end - 1) && learnDays.get(row.examPlan.topic) === d))));
      // Aim for two days of spacing, but allow next-day recall when the
      // deadline is close. Don't consume room needed by older reviews.
      const index = pending.findIndex(row => row.examPlan.kind === "review" && ready(row) &&
        (!learningExists.has(row.examPlan.topic) || learnDays.get(row.examPlan.topic) <= d - 2 || d === end - 1));
      const fallback = index < 0 ? pending.findIndex(row => row.examPlan.kind === "learn" && ready(row)) : index;
      const i = fallback < 0 ? pending.findIndex(ready) : fallback;
      if (i < 0) break;
      const [row] = pending.splice(i, 1);
      const item = { ...row, dueDate: keyFromDay(d) };
      if (row.examPlan.kind === "learn") learnDays.set(row.examPlan.topic, d);
      remaining -= row.examPlan.minutes;
      rows.push(item); scheduled.push(item);
    }
    if (rows.length) days.push({ date: keyFromDay(d), minutes: rows.reduce((s,r) => s + r.examPlan.minutes, 0), items: rows });
  }
  const sameDayReviews = scheduled.filter(row => row.examPlan.kind === "review" &&
    learnDays.get(row.examPlan.topic) === dayNumber(row.dueDate)).length;
  return { scheduled, days, unscheduled: pending, sameDayReviews, totalMinutes: items.filter(r => !r.completed).reduce((s,r) => s+r.examPlan.minutes,0),
    availableMinutes: (end-start-1)*dailyMinutes + Math.max(0, dailyMinutes - usedToday), daysRemaining: end-start };
}

export function groupExamPlans(tasks) {
  const grouped = new Map();
  for (const task of tasks) {
    const p = task.examPlan;
    if (!p?.planId || !Number.isFinite(dayNumber(p.examDate)) || !int(p.minutes, 10, 120) ||
      !int(p.dailyMinutes, 20, 240) || !int(p.topic, 0, 29) || !int(p.item, 0, 59) ||
      !["learn","review"].includes(p.kind)) continue;
    if (!grouped.has(p.planId)) grouped.set(p.planId, { ...p, tasks: [] });
    grouped.get(p.planId).tasks.push(task);
  }
  return [...grouped.values()].sort((a,b) => a.examDate.localeCompare(b.examDate));
}
