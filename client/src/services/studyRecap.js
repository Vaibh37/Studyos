// Only aggregate counts and calendar labels are passed to the export.
const safe = value => Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
const shortDate = date => date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export function buildStudyRecap(weekActivity) {
  if (!Array.isArray(weekActivity) || weekActivity.length !== 7) throw Error("Seven study days are required.");
  const days = weekActivity.map(day => ({
    label: day.date.toLocaleDateString("en-IN", { weekday: "short" }),
    seconds: safe(day.focusSeconds),
    tasks: safe(day.tasks),
  }));
  return {
    days,
    range: `${shortDate(weekActivity[0].date)}${weekActivity[0].date.getFullYear() !== weekActivity[6].date.getFullYear() ? " " + weekActivity[0].date.getFullYear() : ""} – ${shortDate(weekActivity[6].date)} ${weekActivity[6].date.getFullYear()}`,
    totalSeconds: days.reduce((sum, day) => sum + day.seconds, 0),
    activeDays: days.filter(day => day.seconds > 0).length,
    completed: days.reduce((sum, day) => sum + day.tasks, 0),
  };
}

export function recapDuration(seconds) {
  const minutes = Math.floor(safe(seconds) / 60);
  if (!minutes && Number.isFinite(seconds) && seconds > 0) return "<1m";
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}

export function drawStudyRecap(canvas, recap) {
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Image generation is unavailable in this browser.");
  const font = "system-ui, sans-serif";
  const fill = (color, x, y, w, h, radius = 0) => {
    ctx.fillStyle = color;
    if (!radius) { ctx.fillRect(x, y, w, h); return; }
    ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); ctx.fill();
  };
  const text = (value, x, y, size, weight = 500, color = "#e9f0ed", align = "left", maxWidth) => {
    ctx.font = `${weight} ${size}px ${font}`; ctx.fillStyle = color; ctx.textAlign = align;
    if (maxWidth) ctx.fillText(String(value), x, y, maxWidth);
    else ctx.fillText(String(value), x, y);
  };
  fill("#101713", 0, 0, 1080, 1080);
  fill("#d1f1df", 66, 66, 60, 60, 13);
  text("S", 96, 110, 40, 800, "#101713", "center");
  text("StudyOS", 142, 110, 36, 700);
  text("WEEKLY RECAP", 1014, 108, 24, 650, "#a0b7ac", "right");
  text(recap.range, 66, 172, 31, 500, "#a0b7ac");
  text("Progress, not perfection.", 66, 242, 52, 750, "#eff9f3", "left", 948);
  text(recapDuration(recap.totalSeconds), 66, 400, 124, 760, "#d1f1df", "left", 948);
  text("FOCUSED OVER THE LAST 7 DAYS", 72, 447, 26, 650, "#a0b7ac");
  // Metrics use two equal columns, independent of any private subject names.
  fill("#1b2821", 66, 488, 462, 132, 16);
  fill("#1b2821", 546, 488, 468, 132, 16);
  text(recap.activeDays + "/7", 92, 549, 47, 720);
  text("Days with focus", 92, 588, 27, 500, "#a0b7ac");
  text(recap.completed, 572, 549, 47, 720, "#e9f0ed", "left", 400);
  text("Tasks completed", 572, 588, 27, 500, "#a0b7ac");
  text("YOUR STUDY WEEK", 66, 678, 25, 650, "#a0b7ac");
  const max = Math.max(1, ...recap.days.map(day => day.seconds));
  for (const [i, day] of recap.days.entries()) {
    const x = 75 + 136 * i;
    const h = day.seconds ? Math.max(8, 187 * day.seconds / max) : 0;
    fill("#27352d", x, 710, 102, 187, 10);
    if (h) fill("#86d3ae", x, 897 - h, 102, h, Math.min(10, h / 2));
    text(day.label, x + 51, 938, 26, 650, "#a0b7ac", "center");
  }
  fill("#334139", 66, 980, 948, 2);
  text("Plan. Focus. Study together.", 66, 1031, 27, 500, "#a0b7ac");
  text("studyos37.space", 1014, 1031, 28, 700, "#d1f1df", "right");
}
