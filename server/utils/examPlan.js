const { createHash } = require("node:crypto");

function validDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value;
}
const int = (n, a, b) => Number.isInteger(n) && n >= a && n <= b;
const validPlanId = id => typeof id === "string" && /^[a-zA-Z0-9-]{16,80}$/.test(id);
function parseExamPlan(value) {
  if (!value || typeof value !== "object" || !validPlanId(value.planId) ||
      typeof value.name !== "string" || !value.name.trim() || value.name.length > 100 ||
      !validDay(value.examDate) || !int(value.dailyMinutes,20,240) ||
      !int(value.topic,0,29) || !int(value.item,0,59) ||
      !["learn","review"].includes(value.kind) || !int(value.minutes,10,120) ||
      value.item !== value.topic * 2 + (value.kind === "review" ? 1 : 0) ||
      (value.kind === "review" && value.minutes !== 10)) return null;
  const { planId, name, examDate, dailyMinutes, topic, item, kind, minutes } = value;
  return { planId, name: name.trim(), examDate, dailyMinutes, topic, item, kind, minutes };
}
function parseExamBatch(body) {
  if (!Array.isArray(body?.items) || body.items.length < 2 || body.items.length > 60) return null;
  const items = [], seen = new Set(), topics = new Map(), dayMinutes = new Map();
  let first;
  for (const row of body.items) {
    const plan = parseExamPlan(row?.examPlan);
    if (!plan || typeof row.title !== "string" || !row.title.trim() || row.title.length > 200 ||
        !validDay(row.dueDate) || row.dueDate >= plan.examDate || seen.has(plan.item)) return null;
    first ||= plan;
    if (["planId","name","examDate","dailyMinutes"].some(k => plan[k] !== first[k])) return null;
    seen.add(plan.item);
    const days = topics.get(plan.topic) || {};
    days[plan.kind] = row.dueDate;
    topics.set(plan.topic, days);
    dayMinutes.set(row.dueDate, (dayMinutes.get(row.dueDate) || 0) + plan.minutes);
    items.push({ title: row.title.trim(), dueDate: row.dueDate, examPlan: plan });
  }
  if ([...topics.values()].some(t => !t.learn || !t.review || t.learn > t.review) ||
      [...dayMinutes.values()].some(n => n > first.dailyMinutes)) return null;
  return items;
}
const examTaskId = (uid, planId, item) =>
  createHash("sha256").update(JSON.stringify([uid,planId,item])).digest("hex").slice(0,24);
module.exports = { validDay, validPlanId, parseExamPlan, parseExamBatch, examTaskId };
