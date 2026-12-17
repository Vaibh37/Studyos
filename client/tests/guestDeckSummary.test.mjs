import test from "node:test";
import assert from "node:assert/strict";
import { buildGuestDeckSummary, readGuestDeckSummary } from "../src/services/guestDeckSummary.js";
import { makeDeck, applyDeckAction, summarizeDeck } from "../src/services/flashcardCore.mjs";

const start = Date.parse("2026-11-30T12:00:00Z");
const makeFixture = (size = 500, id = "deck") => {
  const deck = makeDeck({ _id: id, name: "Biology", cards: Array.from({ length: size }, (_, i) => ({
    id: String(i), front: "biology ".repeat(30), back: "answer ".repeat(57),
    reading: "reading ".repeat(15), example: "example ".repeat(50),
  })) }, start);
  for (let i = 0; i < size; i++) {
    if (i % 3 !== 0) Object.assign(deck.cards[i], {
      stage: i % 3 === 1 ? "review" : "learning",
      dueAt: start + (i % 27 - 9) * 60_000,
    });
  }
  return deck;
};

test("derived guest deck summaries preserve every count, due boundary, and backwards clock move", () => {
  const deck = makeFixture();
  const record = buildGuestDeckSummary(deck);
  assert.deepEqual(Object.keys(record).sort(), ["_id", "dueTimes", "meta", "staticStats"]);
  const content = JSON.stringify(record);
  for (const cardText of ["answer answer", "biology biology", "example example", "reading reading"]) {
    assert(!content.includes(cardText), "card bodies must stay in the source store");
  }
  for (let minute = -12; minute <= 24; minute++) {
    const time = start + minute * 60_000;
    for (const boundary of [time - 1, time, time + 1]) {
      assert.deepEqual(readGuestDeckSummary(record, boundary), summarizeDeck(deck, boundary));
    }
  }
  assert.deepEqual(readGuestDeckSummary(record, start - 1), summarizeDeck(deck, start - 1));
  const empty = makeFixture(0);
  assert.deepEqual(readGuestDeckSummary(buildGuestDeckSummary(empty), start), summarizeDeck(empty, start));
});

test("new revisions and restored review histories produce summaries with no stale counts", () => {
  let deck = makeFixture(4);
  const original = buildGuestDeckSummary(deck);
  function change(action) {
    deck = applyDeckAction(deck, { ...action, revision: deck.revision }, start);
    assert.deepEqual(readGuestDeckSummary(buildGuestDeckSummary(deck), start), summarizeDeck(deck, start));
  }
  change({ action: "review", cardId: "0", rating: "good" });
  change({ action: "rename", name: "Updated" });
  change({ action: "edit", cardId: "1", card: { front: "New front", back: "New back" } });
  change({ action: "remove", cardId: "2" });
  change({ action: "restore", cards: [{ id: "restored", front: "Past", back: "Review",
    stage: "review", dueAt: start - 1, interval: 60_000, reviews: 2, lapses: 0, lastReviewedAt: start - 60_000 }] });
  assert.equal(original.meta.revision, 0);
  assert.equal(original.staticStats.total, 4);
});

test("legacy malformed schedules decline the cache instead of changing summary semantics", () => {
  const deck = makeFixture(2);
  for (const dueAt of [null, undefined, NaN, Infinity, "123", new Date(start)]) {
    const invalid = { ...deck, cards: [{ stage: "review", dueAt }] };
    assert.equal(buildGuestDeckSummary(invalid), null);
  }
  assert.equal(buildGuestDeckSummary({ ...deck, cards: null }), null);
  assert.equal(buildGuestDeckSummary({ ...deck, cards: [null] }), null);
  // The due date of a new card is not consulted by the existing scheduler.
  const legacyNew = { ...deck, cards: [{ stage: "new" }] };
  assert.deepEqual(readGuestDeckSummary(buildGuestDeckSummary(legacyNew), start), summarizeDeck(legacyNew, start));
});

test("full-capacity deck library summary records are much smaller than full cards", () => {
  const decks = Array.from({ length: 50 }, (_, i) => makeFixture(500, "deck-" + i));
  const original = Buffer.byteLength(JSON.stringify(decks));
  const projected = Buffer.byteLength(JSON.stringify(decks.map(buildGuestDeckSummary)));
  console.info(`Full guest library fixture (25,000 cards), raw JSON bytes: ${original} -> ${projected}`);
  assert(projected < original / 50, "Avoid at least 98% of serialized fixture data");
});

test("malformed card collections bypass derived guest-deck caching", async () => {
  const { buildGuestDeckSummary } = await import("../src/services/guestDeckSummary.js");
  for(const cards of [null, {}, [null], ["text"], [{stage:"review",dueAt:Infinity}],[{stage:"review",dueAt:"10"}]]) {
    assert.equal(buildGuestDeckSummary({_id:"deck",cards}),null);
  }
  const newCard=buildGuestDeckSummary({_id:"deck",cards:[{stage:"new",dueAt:null}]});
  assert.equal(newCard.staticStats.new,1); assert.deepEqual(newCard.dueTimes,[]);
});

test("fall back for missing or malformed guest deck records", async () => {
  const { buildGuestDeckSummary } = await import("../src/services/guestDeckSummary.js");
  for (const value of [null, undefined, false, 42, "broken"]) assert.equal(buildGuestDeckSummary(value), null);
});

test("recompute due counts at the zero timestamp without exposing card text", async () => {
  const {buildGuestDeckSummary,readGuestDeckSummary}=await import("../src/services/guestDeckSummary.js");
  const deck={_id:"zero",cards:[{stage:"review",dueAt:0,front:"private",back:"answer"},{stage:"learning",dueAt:1000}]};
  const summary=buildGuestDeckSummary(deck);
  assert.equal(readGuestDeckSummary(summary,0).stats.due,1);
  assert.equal(readGuestDeckSummary(summary,0).stats.nextDue,1000);assert(!JSON.stringify(summary).includes("private"));
});

test("give each library render an independent derived stats object", async () => {
  const {buildGuestDeckSummary,readGuestDeckSummary}=await import("../src/services/guestDeckSummary.js");
  const summary=buildGuestDeckSummary({_id:"one",cards:[{stage:"review",dueAt:10}]});
  const first=readGuestDeckSummary(summary,10);first.stats.due=999;
  assert.equal(readGuestDeckSummary(summary,10).stats.due,1);assert.equal(readGuestDeckSummary(summary,0).stats.due,0);
});
