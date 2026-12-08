import { buildExamItems, dayNumber, scheduleExam } from "../client/src/services/examPlan.mjs";

const info = Object.freeze({
  product: "StudyOS",
  website: "https://studyos37.space",
  examPlanner: "https://studyos37.space/comeback",
  help: "https://studyos37.space/help",
  accountAccess: false,
  capabilities: ["Tasks", "Subjects", "Notes", "Calendar", "Flashcards", "Focus", "Study rooms", "Progress"],
  scope: "Public information and unsaved study plan calculation only. No account data access or writes."
});
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const emptySchema = { type: "object", properties: {}, additionalProperties: false };
export const toolDefinitions = [
  { name: "studyos_info", title: "About StudyOS", description: "Get public StudyOS features and official links. This does not read a user's account.", inputSchema: emptySchema, annotations },
  { name: "plan_exam", title: "Plan an exam", description: "Calculate an unsaved StudyOS study plan from user-provided dates, topics and time budget. Ask for missing dates and budget. Never claim the plan has been saved. Dates are local calendar dates; the exam day is excluded. Every topic has learning and recall work.", inputSchema: {
    type: "object", additionalProperties: false,
    required: ["name", "today", "examDate", "dailyMinutes", "topics"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 100 },
      today: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      examDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      dailyMinutes: { type: "integer", minimum: 20, maximum: 240 },
      topics: { type: "array", minItems: 1, maxItems: 30, items: { type: "object", additionalProperties: false, required: ["name", "minutes"], properties: {
        name: { type: "string", minLength: 1, maxLength: 150 },
        minutes: { type: "integer", minimum: 10, maximum: 120 }
      } } }
    }
  }, annotations }
];
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (obj, keys) => plain(obj) && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
const str = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v);
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
function plan(args) {
  if (!exactKeys(args, ["name","today","examDate","dailyMinutes","topics"]) ||
      !str(args.name,100) || !Number.isFinite(dayNumber(args.today)) ||
      !Number.isFinite(dayNumber(args.examDate)) || !integer(args.dailyMinutes,20,240) ||
      !Array.isArray(args.topics) || args.topics.length < 1 || args.topics.length > 30 ||
      args.topics.some(t => !exactKeys(t,["name","minutes"]) || !str(t.name,150) || !integer(t.minutes,10,120))) {
    throw new Error("Provide valid dates, a daily budget of 20–240 minutes and 1–30 topics of 10–120 minutes each.");
  }
  const topics = args.topics.map(t => ({name:t.name.trim(),minutes:t.minutes}));
  if (new Set(topics.map(t=>t.name.toLowerCase())).size !== topics.length) throw new Error("Topic names must be unique.");
  const metadata = { planId: "mcp-unsaved-plan", name: args.name.trim(), examDate: args.examDate, dailyMinutes: args.dailyMinutes };
  const result = scheduleExam(buildExamItems(topics,metadata),{today:args.today,examDate:args.examDate,dailyMinutes:args.dailyMinutes});
  const item = row => ({ title:row.title, kind:row.examPlan.kind, minutes:row.examPlan.minutes });
  return {
    name: metadata.name, examDate: args.examDate, daysRemaining: result.daysRemaining,
    dailyMinutes: args.dailyMinutes, totalMinutes: result.totalMinutes,
    availableMinutes: result.availableMinutes, sameDayReviews: result.sameDayReviews,
    scheduledCount: result.scheduled.length, unscheduledCount: result.unscheduled.length,
    days: result.days.map(d=>({date:d.date,minutes:d.minutes,items:d.items.map(item)})),
    unscheduled: result.unscheduled.map(item), saved: false,
    warning: "This is a planning estimate, not a grade prediction or a saved StudyOS task list.",
    openInStudyOS: info.examPlanner
  };
}
export function callTool(name, args = {}) {
  try {
    let data;
    if (name === "studyos_info" && exactKeys(args, [])) data = info;
    else if (name === "plan_exam") data = plan(args);
    else throw new Error("Unknown tool or invalid arguments.");
    return { content: [{type:"text",text:JSON.stringify(data)}], structuredContent: data };
  } catch(error) {
    // Only bounded, controlled validation messages may leave this module.
    const safe = new Set([
      "Provide valid dates, a daily budget of 20–240 minutes and 1–30 topics of 10–120 minutes each.",
      "Topic names must be unique.", "Unknown tool or invalid arguments.",
      "Choose an exam from tomorrow through the next 90 days.",
      "Choose 20–240 minutes per day for this exam."
    ]);
    return { isError: true, content:[{type:"text",text:safe.has(error.message)?error.message:"StudyOS could not calculate the plan."}] };
  }
}
