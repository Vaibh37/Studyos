const express = require("express");
const firebaseAuth = require("../middleware/firebaseAuth");
const FlashcardDeck = require("../models/FlashcardDeck");
const { logError } = require("../utils/safeLogger");
const { makeDeck, applyDeckAction, validateId, MAX_DECKS } = require("../utils/flashcardCore.mjs");

const { flashcardLibraryPipeline } = require("../utils/flashcardLibrarySummary");

const router = express.Router();
router.use(firebaseAuth);
router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
const present = doc => ({
  _id: doc.deckId, name: doc.name, language: doc.language || "", cards: doc.cards,
  revision: doc.revision, createdAt: doc.createdAt, updatedAt: doc.updatedAt,
});
// Keep identifier equality explicit so request values cannot become selectors.
const owned = req => ({ userId: req.user.uid, deckId: { $eq: validateId(req.params.id) } });
const withSession = (query, session) => session ? query.session(session) : query;
const wrap = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (err) {
    if ([400, 404, 409].includes(err.status)) return res.status(err.status).json({ message: err.message });
    if (req.mcpSession) throw err;
    logError("FLASHCARDS API ERROR:", err);
    return res.status(500).json({ message: "Could not complete flashcard request." });
  }
};

router.get("/", wrap(async (req, res) => {
  // Only deck metadata and computed stats leave MongoDB.
  res.json(await FlashcardDeck.aggregate(flashcardLibraryPipeline(req.user.uid)));
}));

const createDeck = wrap(async (req, res) => {
  const deck = makeDeck(req.body);
  const query = { userId: req.user.uid, deckId: { $eq: deck._id } };
  // Idempotent creation keeps retries and starter packs from duplicating decks.
  const session = req.mcpSession ?? null;
  const existing = await withSession(FlashcardDeck.findOne(query),session).lean();
  if (existing) return res.json(present(existing));
  if (await withSession(FlashcardDeck.countDocuments({ userId: req.user.uid }),session) >= MAX_DECKS) {
    return res.status(409).json({ message: "You can create up to 50 decks." });
  }
  const { _id, createdAt, updatedAt, ...values } = deck;
  try {
    const fields = { userId: req.user.uid, deckId: _id, ...values };
    const doc = session ? await new FlashcardDeck(fields).save({ session }) : await FlashcardDeck.create(fields);
    res.status(201).json(present(doc.toObject()));
  } catch (err) {
    if (session || err.code !== 11000) throw err;
    const recovered = await FlashcardDeck.findOne(query).lean();
    if (!recovered) throw err;
    res.json(present(recovered));
  }
});
router.post("/", createDeck);

router.get("/:id", wrap(async (req, res) => {
  const doc = await FlashcardDeck.findOne(owned(req)).lean();
  if (!doc) return res.status(404).json({ message: "Deck not found." });
  res.json(present(doc));
}));

// All review requests read and replace just the selected card. Only clients
// opting in to the compact response receive the one-card update result.
// Both use the same scheduler and owner/CAS predicates. A concurrent edit or review loses the
// revision check rather than overwriting another device's changes.
async function reviewOneCard(query, payload, res, compact, session) {
  let cardId;
  try { cardId = validateId(payload.cardId); }
  catch (error) {
    if (compact) throw error;
    // The original full-response API checked existence and revision before
    // validating the card ID. Preserve that precedence on malformed requests
    // without allowing an unvalidated value into a MongoDB selector.
    const metadata = await withSession(FlashcardDeck.findOne(query),session).select({ _id: 0, revision: 1 }).lean();
    if (!metadata) return res.status(404).json({ message: "Deck not found." });
    applyDeckAction({ revision: metadata.revision, cards: [] }, payload);
    throw error;
  }
  const projection = { _id: 0, deckId: 1, revision: 1, updatedAt: 1, cards: { $elemMatch: { id: { $eq: cardId } } } };
  const doc = await withSession(FlashcardDeck.findOne(query),session).select(projection).lean();
  if (!doc) return res.status(404).json({ message: "Deck not found." });
  const next = applyDeckAction({ revision: doc.revision, cards: doc.cards || [] }, payload);
  const updated = await FlashcardDeck.findOneAndUpdate(
    { ...query, revision: doc.revision, "cards.id": { $eq: cardId } },
    { $set: { "cards.$": next.cards[0], revision: next.revision } },
    { returnDocument: "after", runValidators: true, ...(session ? { session } : {}), ...(compact ? { projection } : {}) }
  ).lean();
  if (!updated) return res.status(409).json({ message: "This deck changed on another device. Refresh and try again." });
  if (!compact) return res.json(present(updated));
  res.json({
    view: "review",
    _id: updated.deckId,
    card: updated.cards[0],
    revision: updated.revision,
    updatedAt: updated.updatedAt,
  });
}

// Renaming never changes cards. Read only the revision and keep the
// legacy full-deck response from the atomic update, not a second read.
async function renameDeck(query, payload, res, session) {
  const doc = await withSession(FlashcardDeck.findOne(query),session).select({ _id: 0, revision: 1 }).lean();
  if (!doc) return res.status(404).json({ message: "Deck not found." });
  const next = applyDeckAction({ revision: doc.revision, cards: [] }, payload);
  const updated = await FlashcardDeck.findOneAndUpdate(
    { ...query, revision: doc.revision },
    { $set: { name: next.name, revision: next.revision } },
    { returnDocument: "after", runValidators: true, ...(session ? { session } : {}) }
  ).lean();
  if (!updated) return res.status(409).json({ message: "This deck changed on another device. Refresh and try again." });
  return res.json(present(updated));
}

const changeDeck = wrap(async (req, res) => {
  const query = owned(req);
  const session = req.mcpSession ?? null;
  if (req.body?.action === "review") {
    return reviewOneCard(query, req.body, res, req.query.view === "review", session);
  }
  if (req.body?.action === "rename") return renameDeck(query, req.body, res, session);

  const doc = await withSession(FlashcardDeck.findOne(query),session).lean();
  if (!doc) return res.status(404).json({ message: "Deck not found." });
  const next = applyDeckAction(present(doc), req.body);
  const updated = await FlashcardDeck.findOneAndUpdate(
    { ...query, revision: doc.revision },
    { $set: { name: next.name, cards: next.cards, revision: next.revision } },
    { returnDocument: "after", runValidators: true, ...(session ? { session } : {}) }
  ).lean();
  if (!updated) return res.status(409).json({ message: "This deck changed on another device. Refresh and try again." });
  res.json(present(updated));
});
router.patch("/:id", changeDeck);

router.delete("/:id", wrap(async (req, res) => {
  const query = owned(req);
  const { expectedRevision, expectedCreatedAt } = req.query;
  const conditional = expectedRevision !== undefined || expectedCreatedAt !== undefined;
  const filter = { ...query };
  if (conditional) {
    const revision = typeof expectedRevision === "string" ? Number(expectedRevision) : NaN;
    const createdAt = typeof expectedCreatedAt === "string" ? new Date(expectedCreatedAt) : null;
    if (typeof expectedRevision !== "string" || !/^(0|[1-9]\d*)$/.test(expectedRevision) ||
        !Number.isSafeInteger(revision) || !createdAt || !Number.isFinite(createdAt.getTime()) ||
        createdAt.toISOString() !== expectedCreatedAt) {
      return res.status(400).json({ message: "Invalid deck deletion precondition." });
    }
    filter.revision = revision;
    filter.createdAt = createdAt;
  }
  // Keep older clients compatible, but new confirmations match ownership,
  // revision and creation timestamp atomically, never a read-then-delete.
  const removed = await FlashcardDeck.deleteOne(filter);
  if (!removed.deletedCount) {
    if (conditional && await FlashcardDeck.exists(query)) {
      return res.status(409).json({ message: "This deck changed on another device. Refresh and try again." });
    }
    return res.status(404).json({ message: "Deck not found." });
  }
  res.json({ deleted: true });
}));
router.delete("/", wrap(async (req, res) => {
  await FlashcardDeck.deleteMany({ userId: req.user.uid });
  res.json({ deleted: true });
}));
module.exports = router;

// Internal domain handlers. The public router retains Firebase authentication.
module.exports.accountMcpHandlers = Object.freeze({ createDeck, changeDeck });
