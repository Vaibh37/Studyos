const { logError } = require("../utils/safeLogger");
const express = require("express");
const mongoose = require("mongoose");

const Subject = require("../models/Subject");
const Task = require("../models/Task");
const Note = require("../models/Note");

const StudySession = require(
  "../models/StudySession"
);

const firebaseAuth = require(
  "../middleware/firebaseAuth"
);

const router = express.Router();

// =========================================================
// ALL SUBJECT ROUTES REQUIRE LOGIN
// =========================================================

router.use(firebaseAuth);

// =========================================================
// GET ALL SUBJECTS FOR CURRENT USER
// =========================================================

router.get("/", async (req, res) => {
  try {
    const subjects =
      await Subject.find({
        userId:
          req.user.uid,
      }).sort({
        createdAt:
          -1,
      });

    res.status(200).json(
      subjects
    );
  } catch (error) {
    logError("GET SUBJECTS ERROR:", error);

    res.status(500).json({
      message:
        "Failed to fetch subjects",
    });
  }
});

// =========================================================
// CREATE SUBJECT
// =========================================================

const createSubject = async (req, res) => {
  try {
    const {
      name,
      code,
      description,
      color,
    } = req.body;

    if (
      typeof name !==
        "string" ||
      !name.trim()
    ) {
      return res.status(400).json({
        message:
          "Subject name is required",
      });
    }

    const subject =
      await new Subject({
        userId:
          req.user.uid,

        name:
          name.trim(),

        code:
          typeof code ===
          "string"
            ? code.trim()
            : "",

        description:
          typeof description ===
          "string"
            ? description.trim()
            : "",

        color:
          typeof color ===
            "string" &&
          color.trim()
            ? color.trim()
            : "#6366f1",
      }).save({ session: req.mcpSession ?? null });

    res.status(201).json(
      subject
    );
  } catch (error) {
    if (req.mcpSession) throw error;
    logError("CREATE SUBJECT ERROR:", error);

    res.status(500).json({
      message:
        "Failed to create subject",
    });
  }
};
router.post("/", createSubject);

// =========================================================
// UPDATE SUBJECT
//
// If the subject NAME changes, keep every cached subjectName
// snapshot in sync:
//
// Task.subjectName
// Note.subjectName
// StudySession.subjectName
//
// We intentionally do NOT update their updatedAt timestamp.
// Renaming Mathematics should not make every linked Note look
// like it was just edited.
// =========================================================

router.put(
  "/:id",
  async (req, res) => {
    try {
      const {
        id,
      } = req.params;

      if (
        !mongoose.Types.ObjectId.isValid(
          id
        )
      ) {
        return res.status(400).json({
          message:
            "Invalid subject ID",
        });
      }

      const subject =
        await Subject.findOne({
          _id:
            id,

          userId:
            req.user.uid,
        });

      if (
        !subject
      ) {
        return res.status(404).json({
          message:
            "Subject not found",
        });
      }

      const {
        name,
        code,
        description,
        color,
      } = req.body;

      // ===================================================
      // NAME
      // ===================================================

      if (
        name !==
        undefined
      ) {
        if (
          typeof name !==
            "string" ||
          !name.trim()
        ) {
          return res.status(400).json({
            message:
              "Subject name cannot be empty",
          });
        }

        subject.name =
          name.trim();
      }

      // ===================================================
      // CODE
      // ===================================================

      if (
        code !==
        undefined
      ) {
        subject.code =
          typeof code ===
          "string"
            ? code.trim()
            : "";
      }

      // ===================================================
      // DESCRIPTION
      // ===================================================

      if (
        description !==
        undefined
      ) {
        subject.description =
          typeof description ===
          "string"
            ? description.trim()
            : "";
      }

      // ===================================================
      // COLOR
      // ===================================================

      if (
        color !==
          undefined &&
        typeof color ===
          "string" &&
        color.trim()
      ) {
        subject.color =
          color.trim();
      }

      // ===================================================
      // SAVE SUBJECT
      // ===================================================

      await subject.save();

      // ===================================================
      // PROPAGATE NAME CHANGE
      // ===================================================

      // Reconcile whenever the request supplies a name, even if the
      // Subject row already has it. A previous rename may have committed
      // that row but failed while updating some of its linked records.
      const syncName = name !== undefined;

      let renamedReferences = {
        tasks: 0,
        notes: 0,
        studySessions: 0,
      };

      if (
        syncName
      ) {
        // Only repair stale snapshots. In particular, repeating the same
        // request must not advance the revision of already-current notes.
        const staleReferences = {
          userId: req.user.uid,
          subjectId: subject._id,
          subjectName: { $ne: subject.name },
        };
        const results = await Promise.allSettled([
            // -----------------------------------------------
            // TASKS
            // -----------------------------------------------

            Task.updateMany(
              staleReferences,
              {
                $set: {
                  subjectName:
                    subject.name,
                },
                $inc: { __v: 1 },
              },
              {
                timestamps:
                  false,
              }
            ),

            // -----------------------------------------------
            // NOTES
            // -----------------------------------------------

            Note.updateMany(
              staleReferences,
              {
                $set: {
                  subjectName:
                    subject.name,
                },
                $inc: { __v: 1 },
              },
              {
                timestamps:
                  false,
              }
            ),

            // -----------------------------------------------
            // STUDY SESSIONS
            // -----------------------------------------------

            StudySession.updateMany(
              staleReferences,
              {
                $set: {
                  subjectName:
                    subject.name,
                },
              },
              {
                timestamps:
                  false,
              }
            ),
          ]);

        // Await all writes on failure as well, so a retry can't race with a
        // still-running update from the failed request.
        const failed = results.find(result => result.status === "rejected");
        if (failed) throw failed.reason;
        const [taskResult, noteResult, sessionResult] = results.map(result => result.value);

        renamedReferences = {
          tasks:
            taskResult.modifiedCount ||
            0,

          notes:
            noteResult.modifiedCount ||
            0,

          studySessions:
            sessionResult.modifiedCount ||
            0,
        };
      }

      // ===================================================
      // RESPONSE
      //
      // Keep the Subject itself as the normal response shape
      // because the frontend expects the saved Subject object.
      // ===================================================

      res.status(200).json(
        subject
      );

      if (
        syncName
      ) {
        console.info("Subject references updated", renamedReferences);
      }
    } catch (error) {
      logError("UPDATE SUBJECT ERROR:", error);

      res.status(500).json({
        message:
          "Failed to update subject",
      });
    }
  }
);

// =========================================================
// DELETE SUBJECT
//
// DO NOT delete related user data.
//
// Tasks:
// subjectId   -> null
// subjectName -> ""
//
// Notes:
// subjectId   -> null
// subjectName -> ""
//
// Study Sessions:
// subjectId   -> null
// subjectName stays unchanged so historical Focus records
// still remember what the user studied.
// =========================================================

router.delete(
  "/:id",
  async (req, res) => {
    try {
      const {
        id,
      } = req.params;

      if (
        !mongoose.Types.ObjectId.isValid(
          id
        )
      ) {
        return res.status(400).json({
          message:
            "Invalid subject ID",
        });
      }

      // ===================================================
      // VERIFY OWNERSHIP
      // ===================================================

      const subject =
        await Subject.findOne({
          _id:
            id,

          userId:
            req.user.uid,
        });

      if (
        !subject
      ) {
        return res.status(404).json({
          message:
            "Subject not found",
        });
      }

      // ===================================================
      // UNLINK REFERENCES
      // ===================================================

      const [
        taskResult,
        noteResult,
        sessionResult,
      ] =
        await Promise.all([
          Task.updateMany(
            {
              userId:
                req.user.uid,

              subjectId:
                subject._id,
            },
            {
              $set: {
                subjectId:
                  null,

                subjectName:
                  "",
              },
              $inc: { __v: 1 },
            },
            {
              timestamps:
                false,
            }
          ),

          Note.updateMany(
            {
              userId:
                req.user.uid,

              subjectId:
                subject._id,
            },
            {
              $set: {
                subjectId:
                  null,

                subjectName:
                  "",
              },
              $inc: { __v: 1 },
            },
            {
              timestamps:
                false,
            }
          ),

          StudySession.updateMany(
            {
              userId:
                req.user.uid,

              subjectId:
                subject._id,
            },
            {
              $set: {
                subjectId:
                  null,
              },
            },
            {
              timestamps:
                false,
            }
          ),
        ]);

      // ===================================================
      // DELETE SUBJECT
      // ===================================================

      await subject.deleteOne();

      // ===================================================
      // RESPONSE
      // ===================================================

      res.status(200).json({
        message:
          "Subject deleted successfully",

        unlinked: {
          tasks:
            taskResult.modifiedCount ||
            0,

          notes:
            noteResult.modifiedCount ||
            0,

          studySessions:
            sessionResult.modifiedCount ||
            0,
        },
      });
    } catch (error) {
      logError("DELETE SUBJECT ERROR:", error);

      res.status(500).json({
        message:
          "Failed to delete subject",
      });
    }
  }
);

module.exports = router;

// Internal domain handlers. The public router retains Firebase authentication.
module.exports.accountMcpHandlers = Object.freeze({ createSubject });
