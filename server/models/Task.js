const mongoose = require("mongoose");

const taskSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },

    subjectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Subject",
      default: null,
      index: true,
    },

    subjectName: {
      type: String,
      default: "",
      trim: true,
    },

    priority: {
      type: String,
      enum: ["low", "medium", "high"],
      default: "medium",
      index: true,
    },

    dueDate: {
      type: Date,
      default: null,
      index: true,
    },

    dueTime: {
      type: String,
      default: "",
      trim: true,
    },

    completed: {
      type: Boolean,
      default: false,
      index: true,
    },

    completedAt: {
      type: Date,
      default: null,
    },
    // Persist the first-ever completion so toggling a task cannot
    // move its leaderboard reward into another day.
    firstCompletedAt: { type: Date, default: null },
    // Freeze the rewarded priority at the first completion.
    scoredPriority: {
      type: String,
      enum: ["low", "medium", "high"],
      default: null,
    },
  },
  {
    timestamps: true,
    // The pre-save hook derives completion rewards and normalizes due
    // fields from the current document. Never commit a stale snapshot.
    optimisticConcurrency: true,
  }
);

// =========================================================
// INDEXES
// =========================================================

taskSchema.index({
  userId: 1,
  completed: 1,
  dueDate: 1,
});

taskSchema.index({
  userId: 1,
  priority: 1,
});

// =========================================================
// NORMALIZE TASK BEFORE SAVE
// =========================================================

taskSchema.pre("save", function () {
  if (!this.subjectId) {
    this.subjectName = "";
  }

  if (!this.dueDate) {
    this.dueTime = "";
  }

  // Backfill older completed tasks on their first subsequent update.
  if (!this.firstCompletedAt && this.completedAt) {
    this.firstCompletedAt = this.completedAt;
    this.scoredPriority = this.scoredPriority || this.priority;
  }

  if (
    this.completed &&
    !this.completedAt
  ) {
    this.completedAt =
      new Date();
  }
  if (this.completed && !this.firstCompletedAt) {
    this.firstCompletedAt = this.completedAt;
    this.scoredPriority = this.priority;
  }

  if (!this.completed) {
    this.completedAt =
      null;
  }
});

// Owner-scoped list order; avoids a blocking sort on large study histories.
taskSchema.index({ userId: 1, completed: 1, dueDate: 1, createdAt: -1 });
// The leaderboard can earn credit only on completed tasks. The date range on
// firstCompletedAt (or completedAt for legacy null/missing first completion)
// has a different access pattern from deadline-sorted task lists.
taskSchema.index(
  { userId: 1, firstCompletedAt: 1, completedAt: 1 },
  { name: "leaderboard_completed_tasks_by_user_date", partialFilterExpression: { completed: true } }
);

module.exports =
  mongoose.model(
    "Task",
    taskSchema
  );