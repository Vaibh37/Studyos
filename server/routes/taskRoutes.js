const { logError } = require("../utils/safeLogger");
const express = require("express");
const mongoose = require("mongoose");

const Task = require("../models/Task");
const { parseLiteralSearch } = require("../utils/literalSearch");
const Subject = require("../models/Subject");
const { examPlanWriteLimiter } = require("../middleware/rateLimiters");
const { validDay, validPlanId, parseExamPlan, parseExamBatch, examTaskId } = require("../utils/examPlan");

const firebaseAuth = require(
  "../middleware/firebaseAuth"
);

const router = express.Router();

// =========================================================
// ALL TASK ROUTES REQUIRE LOGIN
// =========================================================

router.use(firebaseAuth);

// =========================================================
// HELPERS
// =========================================================

const VALID_PRIORITIES = [
  "low",
  "medium",
  "high",
];

const isValidPriority = (
  priority
) =>
  VALID_PRIORITIES.includes(
    priority
  );

const isValidDueTime = (
  dueTime
) => {
  if (!dueTime) {
    return true;
  }

  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(
    dueTime
  );
};

const parseDueDate = (
  dueDate
) => {
  if (
    dueDate === null ||
    dueDate === undefined ||
    dueDate === ""
  ) {
    return null;
  }

  const parsedDate =
    new Date(dueDate);

  if (
    Number.isNaN(
      parsedDate.getTime()
    )
  ) {
    return undefined;
  }

  return parsedDate;
};

// =========================================================
// GET ALL TASKS FOR CURRENT USER
// =========================================================

router.get(
  "/",
  async (req, res) => {
    try {
      const filter = {
        userId:
          req.user.uid,
      };

      const {
        completed,
        priority,
        subjectId,
        search,
      } = req.query;

      // =====================================
      // COMPLETED FILTER
      // =====================================

      if (
        completed === "true"
      ) {
        filter.completed =
          true;
      }

      if (
        completed === "false"
      ) {
        filter.completed =
          false;
      }

      // =====================================
      // PRIORITY FILTER
      // =====================================

      if (
        priority &&
        isValidPriority(
          priority
        )
      ) {
        filter.priority = { $eq: priority };
      }

      // =====================================
      // SUBJECT FILTER
      // =====================================

      if (subjectId) {
        if (
          typeof subjectId !== "string" ||
          !mongoose.Types.ObjectId.isValid(subjectId)
        ) {
          return res
            .status(400)
            .json({
              message:
                "Invalid subject ID",
            });
        }

        filter.subjectId = { $eq: subjectId };
      }

      // =====================================
      // SEARCH
      // =====================================

      const { pattern: searchPattern, error: searchError } =
        parseLiteralSearch(search);

      if (searchError) {
        return res.status(400).json({ message: searchError });
      }

      if (searchPattern) {
        // Only the bounded, escaped literal expression may reach $regex.
        filter.title = { $regex: searchPattern };
      }

      const calendarView = req.query.view === "calendar";
      if (calendarView) {
        filter.dueDate = { $ne: null };
        // Only exclude a native true flag here. Mongoose still casts legacy
        // completion flags and deadlines before the final Calendar filter.
        filter.$expr = { $ne: ["$completed", true] };
      }
      const query = Task.find(filter).sort({
        completed: 1,
        dueDate: 1,
        createdAt: -1,
      });
      if (calendarView) {
        query.select("_id title dueDate dueTime subjectName priority completed");
        res.set("Cache-Control", "no-store");
      }
      const tasks = await query;

      res.status(200).json(
        calendarView ? tasks.filter(task => task.dueDate && !task.completed) : tasks
      );
    } catch (error) {
      logError("GET TASKS ERROR:", error);

      res.status(500).json({
        message:
          "Failed to fetch tasks",
      });
    }
  }
);

// Create a complete, bounded plan without overwriting existing tasks on a
// retry. The deterministic IDs are owner-scoped; normal task edits never
// regenerate or replace the user's work.
const saveExamPlan = async (req, res) => {
  try {
    const items = parseExamBatch(req.body);
    if (!items) return res.status(400).json({ message: "Invalid exam plan or schedule." });
    const uid = req.user.uid;
    const subjectId = req.body.subjectId;
    let subject = null;
    if (subjectId != null && subjectId !== "") {
      if (typeof subjectId !== "string" || !mongoose.isObjectIdOrHexString(subjectId)) {
        return res.status(400).json({ message: "Invalid subject ID." });
      }
      subject = await Subject.findOne({ _id: subjectId, userId: uid }).session(req.mcpSession ?? null);
      if (!subject) return res.status(404).json({ message: "Subject not found." });
    }
    const ids = items.map(row => examTaskId(uid, row.examPlan.planId, row.examPlan.item));
    const existing = await Task.find({ _id: { $in: ids }, userId: uid }).session(req.mcpSession ?? null).lean();
    const byId = new Map(existing.map(row => [String(row._id), row]));
    // Reject reuse of a plan item key for different content.
    for (let i = 0; i < items.length; i++) {
      const old = byId.get(ids[i]);
      if (old && Object.keys(items[i].examPlan).some(k => old.examPlan?.[k] !== items[i].examPlan[k])) {
        return res.status(409).json({ message: "This plan ID already contains different work." });
      }
    }
    const now = new Date();
    try {
      await Task.bulkWrite(items.map((row, i) => ({
        updateOne: {
          filter: { _id: ids[i], userId: uid },
          update: { $setOnInsert: {
            ...row, userId: uid, subjectId: subject?._id || null, subjectName: subject?.name || "",
            priority: "medium", completed: false, completedAt: null, dueTime: "",
            firstCompletedAt: null, scoredPriority: null, createdAt: now, updatedAt: now, __v: 0,
          } },
          upsert: true, timestamps: false,
        },
      })), { ordered: false, session: req.mcpSession });
    } catch (error) {
      // Concurrent identical retries can race on the primary key. Verify
      // the committed result below; any missing item still requires retry.
      if (req.mcpSession || error.code !== 11000) throw error;
    }
    const tasks = await Task.find({ _id: { $in: ids }, userId: uid }).session(req.mcpSession ?? null).lean();
    const committed = new Map(tasks.map(row => [String(row._id), row]));
    if (tasks.length !== items.length || items.some((row,i) =>
      Object.keys(row.examPlan).some(k => committed.get(ids[i])?.examPlan?.[k] !== row.examPlan[k]))) {
      return res.status(409).json({ message: "Plan save incomplete. Retry the same plan." });
    }
    return res.status(201).json({ tasks });
  } catch (error) {
    if (req.mcpSession) throw error;
    logError("EXAM PLAN CREATE ERROR:", error);
    return res.status(500).json({ message: "Could not confirm plan save. Retry the same plan." });
  }
};
router.post("/exam-plan", examPlanWriteLimiter, saveExamPlan);

// A recovery is a deliberate change of dates only, scoped to the user's
// own pending plan. Version checks coexist with normal optimistic saves.
router.patch("/exam-plan/:planId", examPlanWriteLimiter, async (req, res) => {
  try {
    const { planId } = req.params;
    const { changes } = req.body || {};
    if (!validPlanId(planId) || !Array.isArray(changes) || !changes.length || changes.length > 60 ||
      changes.some(row => !row || typeof row.id !== "string" || !mongoose.isObjectIdOrHexString(row.id) ||
        !validDay(row.dueDate) || typeof row.updatedAt !== "string" || !Number.isFinite(Date.parse(row.updatedAt)) ||
        !Number.isSafeInteger(row.version) || row.version < 0) ||
      new Set(changes.map(row => row.id)).size !== changes.length) {
      return res.status(400).json({ message: "Invalid recovery changes." });
    }
    const uid = req.user.uid;
    const filter = { userId: uid, "examPlan.planId": planId, completed: false };
    const rows = await Task.find({ ...filter, _id: { $in: changes.map(row => row.id) } }).lean();
    const byId = new Map(rows.map(row => [String(row._id), row]));
    if (rows.length !== changes.length || changes.some(change => {
      const row = byId.get(change.id);
      return !row || row.__v !== change.version || row.updatedAt.toISOString() !== new Date(change.updatedAt).toISOString() || change.dueDate >= row.examPlan.examDate;
    })) return res.status(409).json({ message: "The plan changed. Refresh before rescheduling." });
    const result = await Task.bulkWrite(changes.map(change => ({
      updateOne: {
        filter: { ...filter, _id: change.id, __v: change.version, updatedAt: new Date(change.updatedAt) },
        update: { $set: { dueDate: new Date(change.dueDate) }, $inc: { __v: 1 } },
      }
    })), { ordered: false });
    if (result.matchedCount !== changes.length) {
      return res.status(409).json({ message: "Some dates may have been updated. Refresh to see the current plan." });
    }
    return res.json({ updated: result.modifiedCount });
  } catch (error) {
    logError("EXAM PLAN RECOVERY ERROR:", error);
    return res.status(500).json({ message: "Could not confirm rescheduling. Refresh before retrying." });
  }
});

// =========================================================
// CREATE TASK
// =========================================================

const createTaskHandler = (Task, Subject) => async (req, res) => {
    try {
      const {
        title,
        subjectId,
        priority =
          "medium",
        dueDate,
        dueTime = "",
      } = req.body;

      // =====================================
      // TITLE
      // =====================================

      if (
        typeof title !==
          "string" ||
        !title.trim()
      ) {
        return res
          .status(400)
          .json({
            message:
              "Task title is required",
          });
      }

      // =====================================
      // PRIORITY
      // =====================================

      if (
        !isValidPriority(
          priority
        )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Priority must be low, medium or high",
          });
      }

      // =====================================
      // DUE DATE
      // =====================================

      const parsedDueDate =
        parseDueDate(
          dueDate
        );

      if (
        parsedDueDate ===
        undefined
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid due date",
          });
      }

      // =====================================
      // DUE TIME
      // =====================================

      if (
        dueTime &&
        !isValidDueTime(
          dueTime
        )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid due time",
          });
      }

      if (
        dueTime &&
        !parsedDueDate
      ) {
        return res
          .status(400)
          .json({
            message:
              "A due date is required when due time is set",
          });
      }

      // =====================================
      // SUBJECT
      // =====================================

      let selectedSubject =
        null;

      if (subjectId) {
        if (
          !mongoose.Types.ObjectId.isValid(
            subjectId
          )
        ) {
          return res
            .status(400)
            .json({
              message:
                "Invalid subject ID",
            });
        }

        selectedSubject =
          await Subject.findOne(
            {
              _id: subjectId,

              userId:
                req.user.uid,
            }
          ).session(req.mcpSession ?? null);

        if (
          !selectedSubject
        ) {
          return res
            .status(404)
            .json({
              message:
                "Subject not found",
            });
        }
      }

      // =====================================
      // CREATE
      // =====================================

      const examPlan = req.body.examPlan === undefined ? undefined : parseExamPlan(req.body.examPlan);
      if (req.body.examPlan !== undefined && !examPlan) {
        return res.status(400).json({ message: "Invalid exam plan metadata." });
      }
      const task =
        await new Task({
          ...(examPlan ? { examPlan } : {}),
          userId:
            req.user.uid,

          title:
            title.trim(),

          subjectId:
            selectedSubject
              ? selectedSubject._id
              : null,

          subjectName:
            selectedSubject
              ? selectedSubject.name
              : "",

          priority,

          dueDate:
            parsedDueDate,

          dueTime:
            parsedDueDate
              ? dueTime
              : "",

          completed:
            false,

          completedAt:
            null,
        }).save({ session: req.mcpSession ?? null });

      res.status(201).json(
        task
      );
    } catch (error) {
      if (req.mcpSession) throw error;
      logError("CREATE TASK ERROR:", error);

      res.status(500).json({
        message:
          "Failed to create task",
      });
    }
};
const createTask = createTaskHandler(Task, Subject);
router.post("/", createTask);

// =========================================================
// UPDATE TASK
// =========================================================

const updateTaskHandler = (Task, Subject) => async (req, res) => {
    try {
      const { id } =
        req.params;

      // =====================================
      // TASK ID
      // =====================================

      if (
        !mongoose.Types.ObjectId.isValid(
          id
        )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid task ID",
          });
      }

      const task =
        await Task.findOne({
          _id: id,

          userId:
            req.user.uid,
        }).session(req.mcpSession ?? null);

      if (!task) {
        return res
          .status(404)
          .json({
            message:
              "Task not found",
          });
      }

      const expectedRevision = req.body.expectedRevision;
      if (expectedRevision !== undefined &&
          (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
        return res.status(400).json({ message: "Invalid task revision" });
      }
      if (expectedRevision !== undefined && expectedRevision !== (task.__v ?? 0)) {
        return res.status(409).json({ message: "This task changed. Refresh before trying again." });
      }

      const {
        title,
        subjectId,
        priority,
        dueDate,
        dueTime,
        completed,
      } = req.body;

      // =====================================
      // TITLE
      // =====================================

      if (
        title !== undefined
      ) {
        if (
          typeof title !==
            "string" ||
          !title.trim()
        ) {
          return res
            .status(400)
            .json({
              message:
                "Task title cannot be empty",
            });
        }

        task.title =
          title.trim();
      }

      // =====================================
      // PRIORITY
      // =====================================

      if (
        priority !==
        undefined
      ) {
        if (
          !isValidPriority(
            priority
          )
        ) {
          return res
            .status(400)
            .json({
              message:
                "Priority must be low, medium or high",
            });
        }

        task.priority =
          priority;
      }

      // =====================================
      // SUBJECT
      // =====================================

      if (
        subjectId !==
        undefined
      ) {
        if (
          subjectId ===
            null ||
          subjectId === ""
        ) {
          task.subjectId =
            null;

          task.subjectName =
            "";
        } else {
          if (
            !mongoose.Types.ObjectId.isValid(
              subjectId
            )
          ) {
            return res
              .status(400)
              .json({
                message:
                  "Invalid subject ID",
              });
          }

          const subject =
            await Subject.findOne(
              {
                _id: subjectId,

                userId:
                  req.user.uid,
              }
            ).session(req.mcpSession ?? null);

          if (!subject) {
            return res
              .status(404)
              .json({
                message:
                  "Subject not found",
              });
          }

          task.subjectId =
            subject._id;

          task.subjectName =
            subject.name;
        }
      }

      // =====================================
      // DUE DATE
      // =====================================

      if (
        dueDate !==
        undefined
      ) {
        const parsedDueDate =
          parseDueDate(
            dueDate
          );

        if (
          parsedDueDate ===
          undefined
        ) {
          return res
            .status(400)
            .json({
              message:
                "Invalid due date",
            });
        }

        task.dueDate =
          parsedDueDate;

        if (
          !parsedDueDate
        ) {
          task.dueTime =
            "";
        }
      }

      // =====================================
      // DUE TIME
      // =====================================

      if (
        dueTime !==
        undefined
      ) {
        if (
          dueTime &&
          !isValidDueTime(
            dueTime
          )
        ) {
          return res
            .status(400)
            .json({
              message:
                "Invalid due time",
            });
        }

        if (
          dueTime &&
          !task.dueDate
        ) {
          return res
            .status(400)
            .json({
              message:
                "A due date is required when due time is set",
            });
        }

        task.dueTime =
          dueTime;
      }

      // =====================================
      // COMPLETED
      // =====================================

      if (
        completed !==
        undefined
      ) {
        if (
          typeof completed !==
          "boolean"
        ) {
          return res
            .status(400)
            .json({
              message:
                "Completed must be a boolean",
            });
        }

        task.completed =
          completed;
      }

      // The model derives completion/XP fields and normalizes deadlines
      // during save. Its optimistic version check protects that read-modify-
      // write from concurrent PATCH requests. Also match the owner and
      // explicitly guard legacy rows that have no __v yet.
      const ownerFilter = { _id: id, userId: req.user.uid };
      task.$where = {
        userId: req.user.uid,
        __v: task.__v === undefined ? { $exists: false } : task.__v,
      };
      try {
        await task.save();
      } catch (saveError) {
        if (!(saveError instanceof mongoose.Error.VersionError) &&
            !(saveError instanceof mongoose.Error.DocumentNotFoundError)) throw saveError;
        if (!await Task.exists(ownerFilter).session(req.mcpSession ?? null)) {
          return res.status(404).json({ message: "Task not found" });
        }
        return res.status(409).json({
          message: "This task changed in another tab or device. Refresh before trying again.",
        });
      }

      res.status(200).json(
        task
      );
    } catch (error) {
      if (req.mcpSession) throw error;
      logError("UPDATE TASK ERROR:", error);

      res.status(500).json({
        message:
          "Failed to update task",
      });
    }
};
const updateTask = updateTaskHandler(Task, Subject);
router.patch("/:id", updateTask);

// =========================================================
// DELETE TASK
// =========================================================

router.delete(
  "/:id",
  async (req, res) => {
    try {
      const { id } =
        req.params;

      if (
        !mongoose.Types.ObjectId.isValid(
          id
        )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid task ID",
          });
      }

      const objectId = new mongoose.Types.ObjectId(id);

      const result =
        await Task.deleteOne(
          {
            _id: objectId,

            userId:
              req.user.uid,
          }
        );

      if (result.deletedCount !== 1) {
        return res
          .status(404)
          .json({
            message:
              "Task not found",
          });
      }

      res.status(200).json({
        message:
          "Task deleted successfully",

        taskId:
          objectId.toHexString(),
      });
    } catch (error) {
      logError("DELETE TASK ERROR:", error);

      res.status(500).json({
        message:
          "Failed to delete task",
      });
    }
  }
);

module.exports =
  router;

// Internal domain handlers. The public router retains Firebase authentication.
module.exports.accountMcpHandlers = Object.freeze({ createTask, updateTask, saveExamPlan });
module.exports.createScopedTaskHandlers = (Task, Subject) => ({
  createTask: createTaskHandler(Task, Subject), updateTask: updateTaskHandler(Task, Subject),
});
