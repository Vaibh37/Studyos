import { addDays, createComebackPlan, duration, localDate, MAX_DAYS, planToText } from "./comeback-plan.js";

import { enhanceExamDate } from "./comeback-calendar.js";

const $ = id => document.getElementById(id);
const form = $("plan-form");
const date = $("exam-date");
const hours = $("daily-hours");
const topics = $("topics");
let currentPlan = null;

function refreshDateBounds() {
  const today = localDate();
  date.min = addDays(today, 1);
  date.max = addDays(today, MAX_DAYS);
  return today;
}
refreshDateBounds();
const datePicker = enhanceExamDate(date, refreshDateBounds);

function resetResult() {
  currentPlan = null;
  $("result").hidden = true;
  $("empty-state").hidden = false;
  $("result-tag").textContent = "EXAMPLE";
  $("feedback").textContent = "";
  $("form-error").hidden = true;
}
form.addEventListener("input", resetResult);
$("sample").addEventListener("click", () => {
  date.value = addDays(refreshDateBounds(), 14);
  datePicker.sync();
  hours.value = "2";
  topics.value = "Algebra\nTrigonometry\nProbability\nStatistics\nCalculus\nPractice problems";
  resetResult();
  form.requestSubmit();
});

const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function render(plan) {
  $("days").textContent = plan.days;
  $("hours").textContent = duration(plan.totalMinutes);
  $("coverage").textContent = plan.coveredCount + "/" + plan.topicCount;
  $("review").textContent = duration(plan.reviewMinutes);
  $("plan-note").textContent = "Starting today · " + duration(plan.dailyMinutes) + "/day · Exam day excluded. Take breaks and adjust for topic difficulty.";
  $("warning").hidden = !plan.uncovered.length;
  $("warning").textContent = plan.uncovered.length ? "Not enough time for every topic. Not scheduled: " + plan.uncovered.join(", ") + ". Prioritize essential topics or adjust your available time." : "";
  const fragment = document.createDocumentFragment();
  plan.schedule.forEach(({ date, sessions }, i) => {
    const li = element("li");
    const title = element("div", undefined, "day-title");
    title.append(element("b", "Day " + (i + 1)), element("span", dateFormat.format(new Date(date + "T00:00:00Z"))));
    const list = element("ul");
    for (const { kind, topic, minutes } of sessions) {
      const session = element("li");
      session.append(element("span", (kind === "review" ? "Review · " : "") + topic), element("span", duration(minutes)));
      list.append(session);
    }
    li.append(title, list);
    fragment.append(li);
  });
  $("schedule").replaceChildren(fragment);
  $("empty-state").hidden = true;
  $("result").hidden = false;
  $("result-tag").textContent = "YOUR PLAN";
  $("form-error").hidden = true;
  $("feedback").textContent = "Your plan is ready.";
  $("result-heading").focus({ preventScroll: true });
  if (window.matchMedia("(max-width: 800px)").matches) $("result-heading").scrollIntoView({ block: "start" });
}

form.addEventListener("submit", event => {
  event.preventDefault();
  resetResult();
  try {
    currentPlan = createComebackPlan({ today: refreshDateBounds(), examDate: date.value, dailyHours: hours.value, topicsText: topics.value });
    render(currentPlan);
  } catch (error) {
    $("form-error").textContent = error.message;
    $("form-error").hidden = false;
    if (!date.value || date.value < date.min || date.value > date.max) datePicker.focusInvalid();
  }
});

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("download-plan").addEventListener("click", () => {
  if (!currentPlan) return;
  download(new Blob([planToText(currentPlan)], { type: "text/plain;charset=utf-8" }), "studyos-comeback-plan.txt");
  $("feedback").textContent = "Plan downloaded.";
});
$("copy-plan").addEventListener("click", async () => {
  if (!currentPlan) return;
  try {
    await navigator.clipboard.writeText(planToText(currentPlan));
    $("feedback").textContent = "Plan copied.";
  } catch {
    $("feedback").textContent = "Clipboard unavailable. Use Download plan instead.";
  }
});
$("share-tool").addEventListener("click", async () => {
  const link = "https://studyos37.space/comeback";
  if (navigator.share) {
    try {
      await navigator.share({ title: "Academic Comeback Calculator", text: "Make your free exam study plan.", url: link });
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    $("feedback").textContent = "Tool link copied. Share it with a friend!";
  } catch {
    $("feedback").textContent = "Share this link: " + link;
  }
});

$("download-card").addEventListener("click", () => {
  if (!currentPlan) return;
  const plan = currentPlan;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    $("feedback").textContent = "Card export unavailable on this device.";
    return;
  }
  // Match the paper timetable with a restrained black-and-white study receipt.
  ctx.fillStyle = "#f3f3f3";
  ctx.fillRect(0, 0, 1080, 1080);
  ctx.fillStyle = "#181818";
  ctx.fillRect(0, 0, 1080, 100);
  ctx.fillStyle = "#f3f3f3";
  ctx.fillRect(58, 35, 30, 30);
  ctx.fillStyle = "#181818";
  ctx.font = "700 19px system-ui, sans-serif";
  ctx.fillText("S", 67, 57);
  ctx.fillStyle = "#f3f3f3";
  ctx.font = "600 25px system-ui, sans-serif";
  ctx.fillText("StudyOS", 103, 59);
  ctx.textAlign = "right";
  ctx.font = "500 19px system-ui, sans-serif";
  ctx.fillText("EXAM PLANNER", 1022, 57);
  ctx.textAlign = "left";

  ctx.fillStyle = "#737373";
  ctx.font = "600 25px system-ui, sans-serif";
  ctx.fillText("MY STUDY SCHEDULE", 68, 193);
  ctx.fillStyle = "#181818";
  ctx.font = "700 82px system-ui, sans-serif";
  ctx.fillText("Academic", 64, 306);
  ctx.fillText("comeback.", 64, 402);
  ctx.fillStyle = "#555555";
  ctx.font = "400 29px system-ui, sans-serif";
  ctx.fillText("A plan for the days that count.", 68, 472);

  ctx.strokeStyle = "#c4c4c4";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(68, 530); ctx.lineTo(1012, 530);
  ctx.moveTo(68, 820); ctx.lineTo(1012, 820);
  ctx.moveTo(540, 558); ctx.lineTo(540, 792);
  ctx.stroke();
  const metrics = [[String(plan.days), "STUDY DAYS"], [duration(plan.totalMinutes), "FOCUS TIME PLANNED"]];
  metrics.forEach(([value, label], i) => {
    const x = 68 + i * 510;
    ctx.fillStyle = "#626262";
    ctx.font = "600 23px system-ui, sans-serif";
    ctx.fillText(label, x, 598);
    ctx.fillStyle = "#181818";
    ctx.font = "700 94px system-ui, sans-serif";
    ctx.fillText(value, x, 752, 420);
  });
  ctx.fillStyle = "#555555";
  ctx.font = "400 27px system-ui, sans-serif";
  ctx.fillText("Build your free study plan. No sign-up required.", 68, 901);
  ctx.fillStyle = "#181818";
  ctx.font = "600 29px system-ui, sans-serif";
  ctx.fillText("studyos37.space/comeback", 68, 967);
  canvas.toBlob(blob => {
    if (!blob) {
      $("feedback").textContent = "Card export failed. Try again.";
      return;
    }
    download(blob, "my-studyos-comeback.png");
    $("feedback").textContent = "Share card downloaded.";
  }, "image/png");
});
