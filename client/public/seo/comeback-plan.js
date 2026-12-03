// Pure, local-only planning logic. Exam day is excluded; today is included.
const DAY_MS = 86_400_000;
const BLOCK_MINUTES = 15;
export const MAX_DAYS = 365;
export const MAX_TOPICS = 40;

function dayNumber(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return NaN;
  return date.getTime() / DAY_MS;
}

export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function addDays(value, days) {
  return new Date((dayNumber(value) + days) * DAY_MS).toISOString().slice(0, 10);
}

export function createComebackPlan({ today, examDate, dailyHours, topicsText }) {
  const days = dayNumber(examDate) - dayNumber(today);
  const dailyBlocks = Number(dailyHours) * 60 / BLOCK_MINUTES;
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    throw new Error("Choose an exam date between tomorrow and one year from today.");
  }
  if (!Number.isInteger(dailyBlocks) || dailyBlocks < 1 || dailyBlocks > 48) {
    throw new Error("Choose between 15 minutes and 12 hours per day, in 15-minute increments.");
  }
  const topics = [...new Set(String(topicsText ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
  if (!topics.length || topics.length > MAX_TOPICS || topics.some(topic => topic.length > 120)) {
    throw new Error("Enter 1–40 topics, each on a separate line (up to 120 characters).");
  }

  const totalBlocks = days * dailyBlocks;
  // Reserve retrieval practice when possible while prioritizing a first pass
  // through every topic. Each topic is treated as an equal-sized chunk.
  const reviewBlocks = Math.min(Math.floor(totalBlocks / 5), Math.max(0, totalBlocks - topics.length));
  const studyBlocks = totalBlocks - reviewBlocks;
  const coveredCount = Math.min(studyBlocks, topics.length);
  const covered = topics.slice(0, coveredCount);
  const uncovered = topics.slice(coveredCount);
  const blocks = [];
  const each = Math.floor(studyBlocks / coveredCount);
  const extra = studyBlocks % coveredCount;
  for (let i = 0; i < covered.length; i++) {
    const count = each + (i < extra ? 1 : 0);
    for (let j = 0; j < count; j++) blocks.push({ kind: "study", topic: covered[i] });
  }
  // Spread review across covered topics; when time is tight, cycle the whole
  // syllabus in short blocks rather than implying all topics were mastered.
  for (let i = 0; i < reviewBlocks; i++) {
    blocks.push({ kind: "review", topic: reviewBlocks >= coveredCount ? covered[i % coveredCount] : "Mixed recall and practice questions" });
  }
  const schedule = [];
  for (let i = 0; i < days; i++) {
    const sessions = [];
    for (const block of blocks.slice(i * dailyBlocks, (i + 1) * dailyBlocks)) {
      const last = sessions.at(-1);
      if (last?.topic === block.topic && last.kind === block.kind) last.minutes += BLOCK_MINUTES;
      else sessions.push({ ...block, minutes: BLOCK_MINUTES });
    }
    schedule.push({ date: addDays(today, i), sessions });
  }
  return {
    examDate, days, dailyMinutes: dailyBlocks * BLOCK_MINUTES,
    totalMinutes: totalBlocks * BLOCK_MINUTES, reviewMinutes: reviewBlocks * BLOCK_MINUTES,
    topicCount: topics.length, coveredCount, uncovered, schedule,
  };
}

export function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? hours + "h" : "", rest ? rest + "m" : ""].filter(Boolean).join(" ") || "0m";
}

export function planToText(plan) {
  const header = [
    "My academic comeback plan",
    `Exam: ${plan.examDate} | ${plan.days} study days | ${duration(plan.totalMinutes)} planned`,
    `${plan.coveredCount}/${plan.topicCount} topics scheduled`,
    ...(plan.uncovered.length ? ["Not scheduled: " + plan.uncovered.join(", ")] : []),
    "This is a starting plan, not a prediction of exam performance. Take breaks and adjust as needed.", "",
  ];
  const lines = plan.schedule.flatMap(({ date, sessions }) => [
    date,
    ...sessions.map(({ kind, topic, minutes }) => `  ${kind === "review" ? "Review" : "Study"}: ${topic} — ${duration(minutes)}`),
    "",
  ]);
  return [...header, ...lines, "Make your own plan: https://studyos37.space/comeback"].join("\n");
}
