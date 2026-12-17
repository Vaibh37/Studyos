const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const FlashcardDeck = require("../models/FlashcardDeck");
const { flashcardLibraryPipeline } = require("../utils/flashcardLibrarySummary");
const { summarizeDeck } = require("../utils/flashcardCore.mjs");

const bsonSize = rows => rows.reduce((total, row) => total + mongoose.mongo.BSON.calculateObjectSize(row), 0);

test("MongoDB flashcard summaries match the scheduling oracle with bounded transfer", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing flashcard summary test outside isolated CI MongoDB");
  }
  const now = Date.parse("2026-11-30T12:00:00Z");
  const owner = "summary-ci-owner";
  const other = "summary-ci-other";
  const uri = "mongodb://127.0.0.1:27017/studyos_flashcard_summary_ci";
  let opened = false;
  try {
    await mongoose.connect(uri);
    opened = true;
    await FlashcardDeck.init();
    const docs = Array.from({ length: 50 }, (_, i) => ({
      userId: owner,
      deckId: `deck-${i}`,
      name: `Deck ${i}`,
      ...(i === 0 ? {} : { language: i % 2 ? "ja" : "" }),
      revision: i,
      createdAt: new Date(now - (50 - i) * 1000),
      updatedAt: new Date(now),
      cards: Array.from({ length: i === 0 ? 0 : 500 }, (_, j) => {
        const stage = i === 1 ? "new" : i === 2 || i === 3 ? "review" : ["new", "learning", "review"][j % 3];
        // Include the exact cutoff, past/future times, unsorted future dates,
        // duplicate next-due times, and all-new/all-due/none-due decks.
        const dueAt = i === 1 ? 0 : i === 2 ? now - j : i === 3 ? now + 2000 - j : [now, now - 1, now + 900, now + 100, now + 100][j % 5];
        return { id: `card-${j}`, front: `Private card ${j}`, back: `Answer ${j}`,
          reading: "", example: "", stage, dueAt, interval: 0, reviews: 0, lapses: 0, lastReviewedAt: 0 };
      }),
    }));
    const foreign = { ...docs[1], userId: other, name: "Private other account deck" };
    await FlashcardDeck.collection.insertMany([...docs, foreign]);

    // Previous production read: arrays of stage/dueAt for each deck, plus metadata.
    const baseline = await FlashcardDeck.find({ userId: owner })
      .select("deckId name language revision createdAt updatedAt cards.stage cards.dueAt")
      .sort({ createdAt: 1 }).lean();
    const expected = baseline.map(doc => summarizeDeck({
      _id: doc.deckId, name: doc.name, language: doc.language || "", cards: doc.cards,
      revision: doc.revision, createdAt: doc.createdAt, updatedAt: doc.updatedAt,
    }, now));
    const actual = await FlashcardDeck.aggregate(flashcardLibraryPipeline(owner, now));
    assert.deepEqual(actual, expected);
    assert.equal(actual.length, 50);
    assert.deepEqual(actual[0].stats, { total: 0, new: 0, due: 0, learned: 0, studied: 0, nextDue: null });
    assert.equal(actual[1].stats.new, 500);
    assert.equal(actual[1].stats.nextDue, null);
    assert.equal(actual[2].stats.due, 500);
    assert.equal(actual[2].stats.nextDue, null);
    assert.equal(actual[3].stats.due, 0);
    assert.equal(actual[3].stats.nextDue, now + 1501);
    assert.equal(actual[4].stats.nextDue, now + 100);
    assert(actual.every(row => !Object.hasOwn(row, "cards") && !Object.hasOwn(row, "userId")));
    assert.deepEqual(await FlashcardDeck.aggregate(flashcardLibraryPipeline("no-decks", now)), []);
    const otherRows = await FlashcardDeck.aggregate(flashcardLibraryPipeline(other, now));
    assert.equal(otherRows.length, 1);
    assert.equal(otherRows[0].name, foreign.name);

    const before = bsonSize(baseline);
    const after = bsonSize(actual);
    console.info(`Flashcard library (24,500 cards): ${before} -> ${after} BSON document bytes`);
    assert(after < before / 20, "Library read must reduce returned BSON document bytes by at least 95%");
  } finally {
    if (opened) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
});

test("project owner-scoped flashcard summaries without raw card material", async () => {
  const { flashcardLibraryPipeline } = require("../utils/flashcardLibrarySummary");
  const pipeline = flashcardLibraryPipeline("owner", 12345);
  assert.deepEqual(pipeline[0], { $match: { userId: "owner" } });
  const projection = pipeline.find(stage => stage.$project).$project;
  assert.equal(Object.hasOwn(projection, "cards"), false);
  assert.equal(Object.hasOwn(projection, "userId"), false);
  assert.deepEqual(projection.stats.$reduce.in.$let.vars.isDue, { $lte: ["$$this.dueAt", 12345] });
});
