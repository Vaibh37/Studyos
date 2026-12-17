import { DAY, MINUTE, formatInterval } from "./flashcardCore.mjs";

export function cardDisplayLabel(card, now) {
  return card.stage === "new" ? "New"
    : card.dueAt <= now ? "Due" : `In ${formatInterval(card.dueAt - now)}`;
}

// The displayed interval rounds up and switches units at 60 minutes / 24
// hours. Find the next instant at which that label (or Due) actually changes.
export function nextCardDisplayChange(card, now) {
  if (card.stage === "new" || !Number.isFinite(card.dueAt) || card.dueAt <= now) return null;
  const remaining = card.dueAt - now;
  const unit = remaining >= DAY ? DAY : remaining >= 60 * MINUTE ? 60 * MINUTE : MINUTE;
  const roundedBoundary = card.dueAt - (Math.ceil(remaining / unit) - 1) * unit;
  return unit === MINUTE ? roundedBoundary : Math.min(roundedBoundary, card.dueAt - unit + 1);
}

export function nextDeckDisplayChange(cards, now) {
  let next = null;
  for (const card of cards) {
    const change = nextCardDisplayChange(card, now);
    if (change !== null && (next === null || change < next)) next = change;
  }
  return next;
}

export function nextLibraryDue(decks) {
  let next = null;
  for (const deck of decks || []) {
    const due = deck?.stats?.nextDue;
    if (Number.isFinite(due) && (next === null || due < next)) next = due;
  }
  return next;
}

// Re-evaluate deadlines on resume/focus instead of running a fixed interval.
// A bounded resample also handles wall-clock changes during a long wait.
// No timeout is created when there is nothing scheduled.
const MAX_CLOCK_CHECK_MS = 5 * MINUTE;
export function watchFlashcardClock(getNextWake, onSample, {
  win = window, doc = document, now = Date.now,
} = {}) {
  let timeout = null;
  let stopped = false;
  let sampling = false;
  function sample() {
    if (stopped || sampling) return;
    if (timeout !== null) win.clearTimeout(timeout);
    timeout = null;
    const time = now();
    sampling = true;
    try { onSample(time); } finally { sampling = false; }
    if (stopped) return;
    const next = getNextWake(time);
    if (Number.isFinite(next)) {
      timeout = win.setTimeout(sample, Math.max(1, Math.min(MAX_CLOCK_CHECK_MS, next - time)));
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

// One automatic library reload per watcher, with the existing 15-second
// retry floor if a failed/clock-skewed fetch returns an already-due summary.
export function watchLibraryDue(dueAt, lastRefresh, onRefresh, options) {
  if (!Number.isFinite(dueAt)) return () => {};
  const refreshAt = Math.max(dueAt, lastRefresh + 15_000);
  let requested = false;
  return watchFlashcardClock(() => requested ? null : refreshAt, time => {
    if (requested || time < refreshAt) return;
    requested = true;
    onRefresh(time);
  }, options);
}

// Precompute normalized fields only when the card table is visible and the
// card array changes, rather than for every search character or dialog edit.
export function indexFlashcardSearch(cards) {
  return cards.map(card => ({
    card,
    fields: [card.front, card.back, card.reading, card.example].map(field => typeof field === "string" ? field.toLowerCase() : ""),
  }));
}

export function searchFlashcards(index, search) {
  const query = search.toLowerCase().trim();
  return (query ? index.filter(entry => entry.fields.some(field => field.includes(query))) : index)
    .map(entry => entry.card);
}
