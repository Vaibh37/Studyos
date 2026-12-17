// Merge only an authoritative, next-revision review response. Never compute
// the schedule on the client: the server's clock and scheduler decide it.
// An invalid response could follow a successful write, so require a refresh
// instead of silently retrying against the previous revision.
export function mergeReviewResponse(deck, cardId, result) {
  function uncertain() {
    throw Object.assign(new Error("Review response was incomplete. Refresh and try again."), { uncertain: true });
  }
  if (!result || result._id !== deck._id || result.revision !== deck.revision + 1) uncertain();
  // Compatibility with a backend that has not deployed compact reviews yet.
  if (result.view !== "review") {
    if (!Array.isArray(result.cards) || result.cards.length !== deck.cards.length ||
        result.cards.filter(item => item?.id === cardId).length !== 1) uncertain();
    return result;
  }
  const card = result.card;
  const index = deck.cards.findIndex(item => item.id === cardId);
  if (index < 0 || !card || card.id !== cardId ||
      !["learning", "review"].includes(card.stage) ||
      !["front", "back", "reading", "example"].every(key => typeof card[key] === "string") ||
      !["dueAt", "interval", "reviews", "lapses", "lastReviewedAt"].every(key => Number.isSafeInteger(card[key]) && card[key] >= 0) ||
      typeof result.updatedAt !== "string" || !Number.isFinite(Date.parse(result.updatedAt))) uncertain();
  const cards = deck.cards.slice();
  cards[index] = card;
  return { ...deck, cards, revision: result.revision, updatedAt: result.updatedAt };
}
