// Store only the library metadata and numeric review schedule. Card text stays
// in the original deck store; calculate time-dependent statistics at read time.
export function buildGuestDeckSummary(deck) {
  if (!deck || typeof deck !== "object") return null;
  const { cards, ...meta } = deck;
  // Records produced by flashcardCore have finite numeric due dates. Retain
  // the legacy full-deck path for unusual imported records instead of changing
  // their existing summary/error semantics or preventing their recovery.
  if (!Array.isArray(cards)) return null;
  const staticStats = { total: cards.length, new: 0, learned: 0, studied: 0 };
  const dueTimes = [];
  for (const card of cards) {
    if (!card || typeof card !== "object") return null;
    if (card.stage === "new") staticStats.new++;
    else {
      if (!Number.isFinite(card.dueAt)) return null;
      staticStats.studied++;
      if (card.stage === "review") staticStats.learned++;
      dueTimes.push(card.dueAt);
    }
  }
  return { _id: deck._id, meta, staticStats, dueTimes };
}

export function readGuestDeckSummary({ meta, staticStats, dueTimes }, now) {
  const stats = { ...staticStats, due: 0, nextDue: null };
  for (const dueAt of dueTimes) {
    if (dueAt <= now) stats.due++;
    else if (stats.nextDue === null || dueAt < stats.nextDue) stats.nextDue = dueAt;
  }
  return { ...meta, stats };
}
