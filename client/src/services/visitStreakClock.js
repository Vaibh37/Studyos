const RETRY_MS = 120_000;
const MAX_HINT_MS = 48 * 60 * 60 * 1000;

// Older servers do not send a hint. Keep the existing two-minute retry
// cadence in that case or after failure; a malformed hint cannot silence it.
export function streakCheckInDelay(result) {
  const hint = result?.checkInAfterMs;
  return Number.isFinite(hint) && hint >= 0 && hint <= MAX_HINT_MS
    ? Math.max(1000, hint) : RETRY_MS;
}

export function guestStreakCheckInDelay(now = new Date()) {
  if (!Number.isFinite(Number(now))) return RETRY_MS;
  // Keep the old local recheck cadence (including device date/zone changes),
  // but allow a prompt guest check-in at the next local midnight.
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return Math.max(1000, Math.min(RETRY_MS, midnight - now));
}

// One account-scoped, in-memory scheduler. A successful server response is
// authoritative about when its pinned calendar day ends, even if the device
// is in a different zone or has a skewed wall clock. No persisted hint/cache.
export function watchVisitStreak({ checkIn, onSuccess, onError, getDelay = streakCheckInDelay }, {
  win = window, doc = document, now = Date.now, monotonic = () => performance.now(),
} = {}) {
  let stopped = false, inFlight = false, timeout = null;
  let wallDeadline = 0, monotonicDeadline = 0;
  function clearTimer() {
    if (timeout !== null) win.clearTimeout(timeout);
    timeout = null;
  }
  function setDeadline(delay) {
    wallDeadline = now() + delay;
    monotonicDeadline = monotonic() + delay;
  }
  function sample() {
    clearTimer();
    if (stopped || inFlight || doc.hidden) return;
    // A suspended monotonic clock or a backwards wall-clock adjustment alone
    // must not postpone a due check-in. An early check is safe and idempotent.
    const remaining = Math.min(wallDeadline - now(), monotonicDeadline - monotonic());
    if (remaining <= 0) void attempt(false);
    else timeout = win.setTimeout(sample, Math.max(1, Math.ceil(remaining)));
  }
  async function attempt(showCelebration) {
    if (stopped || inFlight) return;
    clearTimer();
    inFlight = true;
    try {
      const result = await checkIn();
      if (stopped) return;
      setDeadline(getDelay(result));
      onSuccess(result, showCelebration);
    } catch (error) {
      if (stopped) return;
      setDeadline(RETRY_MS);
      onError(error, showCelebration);
    } finally {
      inFlight = false;
      sample();
    }
  }
  const retry = () => { void attempt(true); };
  doc.addEventListener("visibilitychange", sample);
  win.addEventListener("focus", sample);
  win.addEventListener("pageshow", sample);
  win.addEventListener("studyos-streak-retry", retry);
  retry();
  return () => {
    stopped = true;
    clearTimer();
    doc.removeEventListener("visibilitychange", sample);
    win.removeEventListener("focus", sample);
    win.removeEventListener("pageshow", sample);
    win.removeEventListener("studyos-streak-retry", retry);
  };
}
