/* Node 24, from repository root, after installing server dependencies in both
 * checkouts. Pass the baseline route from a separate worktree:
 * node server/scripts/benchmarkFlashcardWrites.js /path/to/baseline/server/routes/flashcardRoutes.js
 * Runs the real Express handlers against a synthetic in-process model, not
 * a MongoDB instance. Counts the BSON bytes in the selected record and
 * atomic update document; excludes command overhead and the unchanged HTTP
 * response. The real MongoDB command-monitor test runs in required CI.
 */
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");
const express = require("express");
const { mongo: { BSON } } = require("mongoose");
const { makeDeck, reviewCard } = require("../utils/flashcardCore.mjs");
const currentRoute = require.resolve("../routes/flashcardRoutes");
if (!process.argv[2]) throw new Error("Supply a baseline flashcardRoutes module");
const baselineRoute = path.resolve(process.argv[2]);

async function exercise(filename, payload) {
  const { _id, ...seed } = makeDeck({
    _id: "large", name: "Synthetic deck", cards: Array.from({ length: 500 }, (_, i) => ({
      id: "card-" + i, front: "あ".repeat(230), back: "b".repeat(390),
      reading: "r".repeat(120), example: "e".repeat(400),
    })),
  });
  const deck = { _id: "synthetic-document", userId: "owner", deckId: _id, ...seed };
  const originalCards = structuredClone(deck.cards);
  let readBytes = 0, updateBytes = 0;
  const matching = filter => filter.userId === deck.userId && filter.deckId.$eq === deck.deckId;
  function select(projection) {
    if (!projection) return structuredClone(deck);
    const value = {};
    for (const [key, field] of Object.entries(projection)) {
      if (field === 1) value[key] = deck[key];
      if (field?.$elemMatch) {
        const card = deck.cards.find(card => card.id === field.$elemMatch.id.$eq);
        if (card) value[key] = [card];
      }
    }
    return structuredClone(value);
  }
  const model = {
    findOne(filter) {
      let projection;
      return { select(value) { projection = value; return this; }, async lean() {
        if (!matching(filter)) return null;
        const value = select(projection);
        readBytes += BSON.calculateObjectSize(value);
        return value;
      } };
    },
    findOneAndUpdate(filter, update, options) {
      return { async lean() {
        assert(matching(filter));
        assert.equal(filter.revision, deck.revision);
        assert.equal(options.returnDocument, "after");
        assert.equal(options.runValidators, true);
        updateBytes += BSON.calculateObjectSize(update);
        for (const [key, value] of Object.entries(update.$set)) {
          if (key === "cards.$") {
            const index = deck.cards.findIndex(card => card.id === filter["cards.id"].$eq);
            assert(index >= 0);
            deck.cards[index] = value;
          } else deck[key] = value;
        }
        return select(options.projection);
      } };
    },
  };
  const load = Module._load;
  Module._load = function(request, parent, isMain) {
    if (parent?.filename === filename) {
      if (request === "../middleware/firebaseAuth") return (req, _res, next) => { req.user = { uid: "owner" }; next(); };
      if (request === "../models/FlashcardDeck") return model;
    }
    return load.call(this, request, parent, isMain);
  };
  let router;
  try { delete require.cache[filename]; router = require(filename); }
  finally { Module._load = load; }
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/large", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.revision, 1);
    assert.equal(body.cards.length, 500);
    if (payload.action === "rename") {
      assert.equal(body.name, payload.name);
      assert.deepEqual(body.cards, originalCards);
    } else {
      const reviewed = body.cards[251];
      assert.deepEqual(body.cards, originalCards.map((card, i) => i === 251
        ? reviewCard(card, payload.rating, reviewed.lastReviewedAt) : card));
    }
    return { readBytes, updateBytes };
  } finally { await new Promise(resolve => server.close(resolve)); }
}
(async () => {
  const results = {};
  for (const payload of [
    { action: "rename", name: "Renamed", revision: 0 },
    { action: "review", cardId: "card-251", rating: "good", revision: 0 },
  ]) {
    results[payload.action] = {
      before: await exercise(baselineRoute, payload),
      after: await exercise(currentRoute, payload),
    };
  }
  console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
