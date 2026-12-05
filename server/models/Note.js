const mongoose = require("mongoose");
const { MAX_CONCEPTS, GRADES } = require("../utils/noteLearningCore.mjs");

const memorySchema = new mongoose.Schema({
  id: { type: String, required: true, match: /^[a-f0-9]{16}$/ },
  attempts: { type: Number, required: true, min: 1, max: 100_000 },
  recalled: { type: Number, required: true, min: 0, max: 100_000 },
  lastReviewedAt: { type: Number, required: true, min: 1 },
  halfLifeMs: { type: Number, required: true, min: 600_000, max: 365 * 86_400_000 },
  dueAt: { type: Number, required: true, min: 1 },
  lastGrade: { type: String, enum: GRADES, required: true },
  lastAttemptId: { type: String, required: true, match: /^[a-zA-Z0-9_-]{8,80}$/ },
}, { _id: false });
const learningSchema = new mongoose.Schema({
  revision: { type: Number, required: true, default: 0, min: 0 },
  concepts: { type: [memorySchema], default: [], validate: a => a.length <= MAX_CONCEPTS },
}, { _id: false });


// =========================================================
// NOTE SCHEMA
// =========================================================

const noteSchema =
  new mongoose.Schema(
    {
      // =====================================================
      // OWNER
      // =====================================================

      userId: {
        type: String,
        required: true,
        index: true,
        trim: true,
      },

      // =====================================================
      // NOTE CONTENT
      // =====================================================

      title: {
        type: String,
        required: true,
        trim: true,
        maxlength: 160,
      },

      content: {
        type: String,
        default: "",
        maxlength: 200000,
      },

      // =====================================================
      // SUBJECT LINK
      // =====================================================

      subjectId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Subject",
        default: null,
        index: true,
      },

      // Keep the name as a lightweight snapshot.
      // The frontend still prefers the live Subject record
      // whenever that Subject exists.
      subjectName: {
        type: String,
        default: "",
        trim: true,
        maxlength: 120,
      },

      // Independent revision; reviewing a note does not change its editor
      // revision, updatedAt, or ordering in the note library.
      learning: { type: learningSchema, default: undefined },

      // =====================================================
      // PINNING
      // =====================================================

      pinned: {
        type: Boolean,
        default: false,
        index: true,
      },
    },
    {
      timestamps: true,
    }
  );

// =========================================================
// INDEXES
// =========================================================

noteSchema.index({
  userId: 1,
  pinned: -1,
  updatedAt: -1,
});

noteSchema.index({
  userId: 1,
  subjectId: 1,
  updatedAt: -1,
});

// =========================================================
// NORMALIZATION
// =========================================================

noteSchema.pre(
  "save",
  function () {
    if (!this.subjectId) {
      this.subjectName = "";
    }
  }
);

// =========================================================
// MODEL
// =========================================================

module.exports =
  mongoose.model(
    "Note",
    noteSchema
  );