export const getInitial = value => Array.from(String(value || "S").trim())[0]?.toUpperCase() || "S";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export function formatGroupElapsed(start, now) {
  if (!Number.isFinite(start)) return "0m";
  const total = Math.max(0, Math.floor((now - start) / SECOND));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

// Once a session reaches an hour the UI omits seconds. Wake only when some
// label can change. Round up to the shared wall-clock second so a group with
// staggered millisecond starts never creates more than one scheduled wake per
// second (the old display resolution), rather than one timer per member.
export function nextGroupClockWake(starts, now) {
  let next = Infinity;
  for (const start of starts) {
    if (!Number.isFinite(start)) continue;
    const elapsed = Math.max(0, now - start);
    const unit = elapsed >= HOUR ? MINUTE : SECOND;
    const boundary = start + (Math.floor(elapsed / unit) + 1) * unit;
    next = Math.min(next, boundary);
  }
  return Number.isFinite(next) ? Math.ceil(next / SECOND) * SECOND : null;
}

export function watchGroupLiveClock(starts, onSample, { win = window, doc = document, now = Date.now } = {}) {
  let timeout = null;
  let stopped = false;
  let sampling = false;
  function sample() {
    if (stopped || sampling) return;
    if (timeout !== null) win.clearTimeout(timeout);
    timeout = null;
    // No invisible page work; immediately resample after suspension/resume.
    if (doc.hidden) return;
    const time = now();
    sampling = true;
    try { onSample(time); } finally { sampling = false; }
    if (stopped || doc.hidden) return;
    const next = nextGroupClockWake(starts, time);
    if (next !== null) {
      // Bound future-date/clock-change resampling to a minute.
      timeout = win.setTimeout(sample, Math.max(1, Math.min(MINUTE, next - time)));
    }
  }
  doc.addEventListener("visibilitychange", sample);
  win.addEventListener("pageshow", sample);
  win.addEventListener("focus", sample);
  sample();
  return () => {
    stopped = true;
    if (timeout !== null) win.clearTimeout(timeout);
    doc.removeEventListener("visibilitychange", sample);
    win.removeEventListener("pageshow", sample);
    win.removeEventListener("focus", sample);
  };
}
