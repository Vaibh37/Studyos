const mongoose = require("mongoose");

const studySessionSchema =
  new mongoose.Schema(
    {
      userId: {
        type: String,
        index: true,
        default: null,
      },

      subjectId: {
        type:
          mongoose.Schema.Types
            .ObjectId,

        ref: "Subject",

        default: null,
      },

      subjectName: {
        type: String,
        default:
          "General Study",
        trim: true,
      },

      plannedMinutes: {
        type: Number,
        required: true,
        min: 1,
        max: 720,
      },

      durationSeconds: {
        type: Number,
        required: true,
        min: 1,
      },

      // Only a one-time server-issued run can earn public ranking credit.
      verified: { type: Boolean, default: false, index: true },

      startedAt: {
        type: Date,
        required: true,
      },

      endedAt: {
        type: Date,
        required: true,
      },
    },
    {
      timestamps: true,
    }
  );

// Owner-scoped list order; avoids a blocking sort on large study histories.
studySessionSchema.index({ userId: 1, endedAt: -1 });
// Ranking uses startedAt, not endedAt. Bound the scan to the seven-day window
// for each eligible account, including the legacy verification branch.
studySessionSchema.index({ userId: 1, startedAt: 1 }, { name: "leaderboard_sessions_by_user_start" });
// Room joins/desk refreshes count at most ten verified sessions of >=20 min.
// Index only eligible sessions, with all predicate fields covered. Short,
// manual and legacy unverified rows do not consume index entries.
studySessionSchema.index(
  { userId: 1, verified: 1, durationSeconds: 1 },
  {
    name: "desk_verified_long_sessions_by_user",
    partialFilterExpression: { verified: true, durationSeconds: { $gte: 20 * 60 } },
  }
);

module.exports =
  mongoose.model(
    "StudySession",
    studySessionSchema
  );