import { addDays, createComebackPlan, duration, localDate, MAX_DAYS, planToText } from "./comeback-plan.js";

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

function resetResult() {
  currentPlan = null;
  $("result").hidden = true;
  $("empty-state").hidden = false;
  $("result-tag").textContent = "AWAITING INPUT";
  $("feedback").textContent = "";
  $("form-error").hidden = true;
}
form.addEventListener("input", resetResult);
$("sample").addEventListener("click", () => {
  date.value = addDays(refreshDateBounds(), 14);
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
  $("plan-note").textContent = "Starting today, " + duration(plan.dailyMinutes) + " of focused study per day. Exam day is excluded. Adjust for topic difficulty and take breaks.";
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
  $("result-tag").textContent = "PLAN READY";
  $("form-error").hidden = true;
  $("feedback").textContent = "Your plan is ready.";
  $("result-heading").focus({ preventScroll: true });
  if (window.matchMedia("(max-width: 760px)").matches) $("result-heading").scrollIntoView({ block: "start" });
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
  ctx.fillStyle = "#101113";
  ctx.fillRect(0, 0, 1080, 1080);
  ctx.strokeStyle = "#36383c";
  ctx.lineWidth = 2;
  ctx.strokeRect(50, 50, 980, 980);
  ctx.fillStyle = "#c7ed91";
  ctx.fillRect(94, 101, 16, 16);
  ctx.font = "600 25px system-ui, sans-serif";
  ctx.fillText("STUDYOS  /  ACADEMIC COMEBACK", 128, 119);
  ctx.fillStyle = "#f2f2f2";
  ctx.font = "700 86px system-ui, sans-serif";
  ctx.fillText("My academic", 94, 282);
  ctx.fillText("comeback", 94, 382);
  ctx.fillStyle = "#c7ed91";
  ctx.fillText("starts today.", 94, 482);
  const metrics = [[String(plan.days), "STUDY DAYS"], [duration(plan.totalMinutes), "FOCUS TIME PLANNED"]];
  metrics.forEach(([value, label], i) => {
    const x = 94 + i * 454;
    ctx.fillStyle = "#1b1c20";
    ctx.fillRect(x, 570, 438, 228);
    ctx.fillStyle = "#a5a7ad";
    ctx.font = "600 24px system-ui, sans-serif";
    ctx.fillText(label, x + 24, 618);
    ctx.fillStyle = "#f2f2f2";
    ctx.font = "700 72px system-ui, sans-serif";
    ctx.fillText(value, x + 24, 742, 390);
  });
  ctx.fillStyle = "#a5a7ad";
  ctx.font = "500 29px system-ui, sans-serif";
  ctx.fillText("Free exam planner • No signup required", 94, 915);
  ctx.fillStyle = "#f2f2f2";
  ctx.font = "600 28px system-ui, sans-serif";
  ctx.fillText("studyos37.space/comeback", 94, 960);
  canvas.toBlob(blob => {
    if (!blob) {
      $("feedback").textContent = "Card export failed. Try again.";
      return;
    }
    download(blob, "my-studyos-comeback.png");
    $("feedback").textContent = "Share card downloaded.";
  }, "image/png");
});
