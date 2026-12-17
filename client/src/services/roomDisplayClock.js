import { resolveRoomScene } from "./roomScenery.js";

// The room display clock is separate from the Focus session timer and server
// presence. Idle/paused desks have fixed elapsed time. Only moving desks need
// second-level samples; automatic scenery changes at local minute boundaries.
export function watchRoomDisplayClock({ running, automatic }, onSample, {
  win = window, doc = document, now = Date.now,
} = {}) {
  let timeout = null;
  let stopped = false;
  let sampling = false;
  let previousPhase;
  const clear = () => {
    if (timeout !== null) win.clearTimeout(timeout);
    timeout = null;
  };
  function sample() {
    if (sampling) return;
    clear();
    if (stopped || doc.hidden) return;
    const time = now();
    const phase = automatic ? resolveRoomScene("auto", new Date(time)).phase : null;
    if (running || phase !== previousPhase) {
      previousPhase = phase;
      sampling = true;
      try { onSample(time); } finally { sampling = false; }
    }
    if (stopped || doc.hidden) return;
    if (running) {
      // Preserve the previous one-second resolution, with at most one shared
      // timer irrespective of the number of participants or roster views.
      timeout = win.setTimeout(sample, 1000);
    } else if (automatic) {
      // Resample each local minute to notice time-zone/clock changes as well as
      // normal phase transitions, but notify React only when the phase changes.
      const date = new Date(time);
      timeout = win.setTimeout(sample, 60_000 - date.getSeconds() * 1000 - date.getMilliseconds());
    }
  }

  if (running || automatic) {
    doc.addEventListener("visibilitychange", sample);
    win.addEventListener("focus", sample);
    win.addEventListener("pageshow", sample);
    sample();
  }

  return () => {
    stopped = true;
    clear();
    doc.removeEventListener("visibilitychange", sample);
    win.removeEventListener("focus", sample);
    win.removeEventListener("pageshow", sample);
  };
}
