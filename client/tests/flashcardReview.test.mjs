import test from "node:test";
import assert from "node:assert/strict";
import { applyDeckAction, makeDeck } from "../src/services/flashcardCore.mjs";
import { mergeReviewResponse } from "../src/services/flashcardReview.js";

const now = Date.parse("2026-11-30T12:00:00Z");
const deck = makeDeck({ _id: "deck", name: "Japanese", language: "ja", cards: [
  { id: "first", front: "あ", back: "a" },
  { id: "second", front: "い", back: "i", example: "example" },
  { id: "third", front: "う", back: "u" },
]}, now);
Object.freeze(deck.cards);
deck.cards.forEach(Object.freeze);
Object.freeze(deck);
const response = (next, cardId) => ({
  view: "review", _id: next._id, revision: next.revision, updatedAt: next.updatedAt,
  card: next.cards.find(card => card.id === cardId),
});
test("compact reviews reconstruct the authoritative full deck without changing other cards", () => {
  for (const rating of ["again", "hard", "good", "easy"]) {
    const updated = applyDeckAction(deck, { action: "review", revision: 0, cardId: "second", rating }, now + 1);
    const merged = mergeReviewResponse(deck, "second", response(updated, "second"));
    assert.deepEqual(merged, updated);
    assert.equal(merged.cards[0], deck.cards[0]);
    assert.equal(merged.cards[2], deck.cards[2]);
    assert.notEqual(merged.cards, deck.cards);
    assert.equal(deck.revision, 0);
    assert.equal(deck.cards[1].stage, "new");
    assert.equal(mergeReviewResponse(deck, "second", updated), updated, "older full-deck response remains supported");
  }
});
test("malformed, wrong-deck, wrong-card and stale review responses require a refresh", () => {
  const updated = applyDeckAction(deck, { action:"review",revision:0,cardId:"second",rating:"good" }, now+1);
  const correct = response(updated, "second");
  for (const invalid of [
    null, {}, { ...correct, revision: 0 }, { ...correct, revision: 2 },
    { ...correct, _id: "another" }, { ...correct, card: null },
    { ...correct, card: { ...correct.card, id: "first" } },
    { ...correct, card: { ...correct.card, dueAt: "yesterday" } },
    { ...correct, card: { ...correct.card, reviews: -1 } },
    { ...correct, card: { ...correct.card, stage: "new" } },
    { ...correct, updatedAt: "invalid" },
    { ...updated, cards: null }, { ...updated, revision: 0 },
  ]) assert.throws(() => mergeReviewResponse(deck,"second",invalid), error => error.uncertain === true);
  assert.equal(deck.revision,0);
});

test("compact review numeric fields must be safe nonnegative integers and text must remain text", () => {
  const updated = applyDeckAction(deck, { action: "review", revision: 0, cardId: "second", rating: "good" }, now + 1);
  const correct = response(updated, "second");
  for (const [field, value] of [["dueAt", Infinity], ["interval", 0.5], ["reviews", Number.MAX_SAFE_INTEGER + 1],
    ["lapses", -1], ["lastReviewedAt", NaN], ["front", null], ["reading", []]]) {
    assert.throws(() => mergeReviewResponse(deck, "second", { ...correct, card: { ...correct.card, [field]: value } }),
      error => error.uncertain === true);
  }
  assert.equal(deck.revision, 0);
});

test("reject legacy review responses missing the reviewed card", async () => {
  const updated = applyDeckAction(deck, { action: "review",revision:0,cardId:"second",rating:"good" }, now+1);
  const incomplete = { ...updated, cards: updated.cards.filter(c=>c.id!=="second") };
  assert.throws(()=>mergeReviewResponse(deck,"second",incomplete), { uncertain:true });
  assert.equal(mergeReviewResponse(deck,"second",updated),updated);
});

test("keep compact review errors explicitly uncertain after malformed timestamps", async () => {
  const next=applyDeckAction(deck,{action:"review",revision:0,cardId:"second",rating:"again"},now+1);
  assert.throws(()=>mergeReviewResponse(deck,"second",{...response(next,"second"),updatedAt:"invalid"}),{uncertain:true});
  assert.equal(deck.revision,0);
});
