const { logError } = require("../utils/safeLogger");
const express = require("express");
const mongoose = require("mongoose");

const Task = require("../models/Task");
const { parseLiteralSearch } = require("../utils/literalSearch");
const Subject = require("../models/Subject");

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

      const tasks =
        await Task.find(
          filter
        ).sort({
          completed: 1,
          dueDate: 1,
          createdAt: -1,
        });

      res.status(200).json(
        tasks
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

// =========================================================
// CREATE TASK
// =========================================================

router.post(
  "/",
  async (req, res) => {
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
          );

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

      const task =
        await Task.create({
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
        });

      res.status(201).json(
        task
      );
    } catch (error) {
      logError("CREATE TASK ERROR:", error);

      res.status(500).json({
        message:
          "Failed to create task",
      });
    }
  }
);

// =========================================================
// UPDATE TASK
// =========================================================

router.patch(
  "/:id",
  async (req, res) => {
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
        });

      if (!task) {
        return res
          .status(404)
          .json({
            message:
              "Task not found",
          });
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
            );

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
        if (!await Task.exists(ownerFilter)) {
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
      logError("UPDATE TASK ERROR:", error);

      res.status(500).json({
        message:
          "Failed to update task",
      });
    }
  }
);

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