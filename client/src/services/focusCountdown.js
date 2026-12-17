// A running timer's source of truth is its absolute deadline, not the last
// displayed second. Reevaluate on visibility/resume and stop at completion.
export const focusRemainingSeconds = (deadline, now = Date.now()) =>
  Math.max(0, Math.ceil((deadline - now) / 1000));

export function watchFocusCountdown(deadline, onTick, {
  win = window, doc = document, now = Date.now,
} = {}) {
  if (!Number.isFinite(deadline)) return () => {};
  let timeout = null;
  let stopped = false;
  let previous;
  const stopTimer = () => {
    if (timeout !== null) win.clearTimeout(timeout);
    timeout = null;
  };
  const cleanup = () => {
    stopped = true;
    stopTimer();
    doc.removeEventListener("visibilitychange", tick);
    win.removeEventListener("pageshow", tick);
    win.removeEventListener("focus", tick);
  };
  function tick() {
    if (stopped) return;
    stopTimer();
    const remainingMs = deadline - now();
    const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
    if (seconds !== previous) {
      previous = seconds;
      onTick(seconds);
    }
    if (seconds === 0) {
      cleanup();
      return;
    }
    // A synchronous tick callback may trigger another visibility/focus event.
    // Keep the newer tick's scheduled wake instead of creating a second one.
    if (!stopped && timeout === null) {
      // Recompute from the original deadline after every wake, so a delayed
      // callback never adds drift and the last wake is the actual completion.
      const boundary = remainingMs - (seconds - 1) * 1000;
      timeout = win.setTimeout(tick, Math.max(16, Math.min(1000, boundary)));
    }
  }
  doc.addEventListener("visibilitychange", tick);
  win.addEventListener("pageshow", tick);
  win.addEventListener("focus", tick);
  tick();
  return cleanup;
}
