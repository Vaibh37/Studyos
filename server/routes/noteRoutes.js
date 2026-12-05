const { logError } = require("../utils/safeLogger");
const express =
  require("express");

const mongoose =
  require("mongoose");

const Note =
  require("../models/Note");

const { parseLiteralSearch } = require("../utils/literalSearch");
const { applyLearningReview, restoreLearning } = require("../utils/noteLearningCore.mjs");

const Subject =
  require("../models/Subject");

const firebaseAuth =
  require(
    "../middleware/firebaseAuth"
  );

const router =
  express.Router();

// =========================================================
// ALL ROUTES REQUIRE LOGIN
// =========================================================

router.use(
  firebaseAuth
);

// =========================================================
// HELPERS
// =========================================================

const createHttpError = (
  status,
  message
) => {
  const error =
    new Error(message);

  error.status =
    status;

  return error;
};

// =========================================================
// CLEAN TITLE
// =========================================================

const cleanTitle = (
  value
) => {
  if (
    typeof value !==
    "string"
  ) {
    return "";
  }

  return value
    .trim()
    .replace(
      /\s+/g,
      " "
    );
};

// =========================================================
// RESOLVE OWNED SUBJECT
// =========================================================

const resolveOwnedSubject =
  async (
    userId,
    rawSubjectId
  ) => {
    // Null / empty means:
    // note is intentionally unassigned.

    if (
      rawSubjectId ===
        null ||
      rawSubjectId ===
        undefined ||
      rawSubjectId ===
        ""
    ) {
      return null;
    }

    const subjectId =
      String(
        rawSubjectId
      ).trim();

    if (
      !mongoose.Types
        .ObjectId
        .isValid(
          subjectId
        )
    ) {
      throw createHttpError(
        400,
        "Invalid subject ID"
      );
    }

    const subject =
      await Subject.findOne({
        _id:
          subjectId,

        userId,
      });

    if (!subject) {
      throw createHttpError(
        404,
        "Subject not found"
      );
    }

    return subject;
  };

// =========================================================
// SEND ROUTE ERROR
// =========================================================

const sendRouteError = (
  res,
  error,
  fallbackMessage
) => {
  const status =
    Number(
      error?.status
    ) || 500;

  if (
    status >= 500
  ) {
    logError(fallbackMessage, error);
  }

  return res
    .status(status)
    .json({
      message:
        status >= 500
          ? fallbackMessage
          : error.message,
    });
};

// =========================================================
// GET ALL NOTES
//
// Optional query parameters:
//
// ?q=biology
// ?subjectId=<id>
// ?subjectId=none
// ?pinned=true
// ?view=summary (metadata for subject and progress analytics)
// =========================================================

router.get(
  "/",
  async (
    req,
    res
  ) => {
    try {
      const filter = {
        userId:
          req.user.uid,
      };

      // ===================================================
      // SUBJECT FILTER
      // ===================================================

      const rawSubjectId =
        req.query
          .subjectId;

      if (
        rawSubjectId ===
        "none"
      ) {
        filter.subjectId =
          null;
      } else if (
        rawSubjectId
      ) {
        if (
          !mongoose.Types
            .ObjectId
            .isValid(
              rawSubjectId
            )
        ) {
          return res
            .status(400)
            .json({
              message:
                "Invalid subject ID",
            });
        }

        filter.subjectId =
          rawSubjectId;
      }

      // ===================================================
      // PIN FILTER
      // ===================================================

      if (
        req.query.pinned ===
        "true"
      ) {
        filter.pinned =
          true;
      }

      if (
        req.query.pinned ===
        "false"
      ) {
        filter.pinned =
          false;
      }

      // ===================================================
      // SEARCH
      // ===================================================

      const { pattern: searchPattern, error: searchError } =
        parseLiteralSearch(req.query.q);

      if (searchError) {
        return res.status(400).json({ message: searchError });
      }

      if (searchPattern) {
        filter.$or = [
          { title: searchPattern },
          { content: searchPattern },
          { subjectName: searchPattern },
        ];
      }

      // ===================================================
      // FIND
      // ===================================================

      const query = Note.find(filter).sort({
        pinned: -1,
        updatedAt: -1,
      });

      // Analytics pages need only metadata. Keep the default full response
      // for editors, backups and older clients, and keep every owner filter.
      if (req.query.view === "summary") {
        query.select("_id subjectId subjectName pinned createdAt updatedAt");
        res.set("Cache-Control", "no-store");
      }

      const notes = await query;

      return res
        .status(200)
        .json(
          notes
        );
    } catch (error) {
      return sendRouteError(
        res,
        error,
        "Failed to fetch notes"
      );
    }
  }
);

// =========================================================
// GET ONE NOTE
// =========================================================

router.get(
  "/:id",
  async (
    req,
    res
  ) => {
    try {
      const {
        id,
      } =
        req.params;

      if (
        !mongoose.Types
          .ObjectId
          .isValid(
            id
          )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid note ID",
          });
      }

      const note =
        await Note.findOne({
          _id:
            id,

          userId:
            req.user.uid,
        });

      if (!note) {
        return res
          .status(404)
          .json({
            message:
              "Note not found",
          });
      }

      return res
        .status(200)
        .json(
          note
        );
    } catch (error) {
      return sendRouteError(
        res,
        error,
        "Failed to fetch note"
      );
    }
  }
);

// =========================================================
// CREATE NOTE
// =========================================================

router.post(
  "/",
  async (
    req,
    res
  ) => {
    try {
      const {
        title,
        content,
        subjectId,
        pinned,
      } =
        req.body;

      // ===================================================
      // TITLE
      // ===================================================

      const safeTitle =
        cleanTitle(
          title
        );

      if (
        !safeTitle
      ) {
        return res
          .status(400)
          .json({
            message:
              "Note title is required",
          });
      }

      if (
        safeTitle.length >
        160
      ) {
        return res
          .status(400)
          .json({
            message:
              "Note title cannot exceed 160 characters",
          });
      }

      // ===================================================
      // CONTENT
      // ===================================================

      const safeContent =
        typeof content ===
        "string"
          ? content
          : "";

      if (
        safeContent.length >
        200000
      ) {
        return res
          .status(400)
          .json({
            message:
              "Note content is too large",
          });
      }

      // ===================================================
      // PINNED
      // ===================================================

      if (
        pinned !==
          undefined &&
        typeof pinned !==
          "boolean"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Pinned must be true or false",
          });
      }

      // ===================================================
      // SUBJECT
      // ===================================================

      const subject =
        await resolveOwnedSubject(
          req.user.uid,
          subjectId
        );

      // ===================================================
      // CREATE
      // ===================================================

      const note =
        await Note.create({
          userId:
            req.user.uid,

          title:
            safeTitle,

          content:
            safeContent,

          subjectId:
            subject?._id ||
            null,

          subjectName:
            subject?.name ||
            "",

          pinned:
            Boolean(
              pinned
            ),
          ...(req.body.learning ? { learning: restoreLearning(safeContent, req.body.learning) } : {}),
        });

      return res
        .status(201)
        .json(
          note
        );
    } catch (error) {
      return sendRouteError(
        res,
        error,
        "Failed to create note"
      );
    }
  }
);


// Record a self-rated learning attempt against an exact, currently owned note.
// The client never sends its explanation, source text, time, or proposed
// schedule. Separate CAS preserves editor writes and cross-device safety.
router.post("/:id/learning/review", async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) throw createHttpError(400, "Invalid note ID");
    const owner = { _id: req.params.id, userId: req.user.uid };
    const note = await Note.findOne(owner).select("content learning __v").lean();
    if (!note) throw createHttpError(404, "Note not found");
    const result = applyLearningReview(note.content, note.learning, req.body);
    if (result.replayed) return res.set("Cache-Control", "no-store").json({ _id: req.params.id, learning: result.learning });
    const saved = await Note.findOneAndUpdate({
      ...owner,
      __v: note.__v == null ? { $exists: false } : note.__v,
      "learning.revision": note.learning?.revision == null ? { $exists: false } : note.learning.revision,
    }, { $set: { learning: result.learning } }, {
      returnDocument: "after", runValidators: true, timestamps: false, projection: { learning: 1 },
    }).lean();
    if (!saved) throw createHttpError(409, "Note or study progress changed on another device. Reopen the session.");
    return res.set("Cache-Control", "no-store").json({ _id: String(saved._id), learning: saved.learning });
  } catch (error) {
    return sendRouteError(res, error, "Failed to save study progress");
  }
});

// =========================================================
// UPDATE NOTE
// =========================================================

router.put(
  "/:id",
  async (
    req,
    res
  ) => {
    try {
      const {
        id,
      } =
        req.params;

      if (
        !mongoose.Types
          .ObjectId
          .isValid(
            id
          )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid note ID",
          });
      }

      // ===================================================
      // OWN NOTE
      // ===================================================

      const note =
        await Note.findOne({
          _id:
            id,

          userId:
            req.user.uid,
        });

      if (!note) {
        return res
          .status(404)
          .json({
            message:
              "Note not found",
          });
      }

      const {
        title,
        content,
        subjectId,
        pinned,
        expectedRevision,
      } =
        req.body;

      // Full note reads already expose Mongoose's revision (__v). Accept
      // older clients without a precondition, but always use atomic CAS for
      // the server-side read/validate/write sequence.
      const revision = note.__v ?? 0;
      if (expectedRevision !== undefined &&
          (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
        throw createHttpError(400, "Invalid note revision");
      }
      const conflictMessage = "This note changed on another device or tab. Review the latest version before saving.";
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        throw createHttpError(409, conflictMessage);
      }

      // ===================================================
      // TITLE
      // ===================================================

      if (
        title !==
        undefined
      ) {
        const safeTitle =
          cleanTitle(
            title
          );

        if (
          !safeTitle
        ) {
          return res
            .status(400)
            .json({
              message:
                "Note title cannot be empty",
            });
        }

        if (
          safeTitle.length >
          160
        ) {
          return res
            .status(400)
            .json({
              message:
                "Note title cannot exceed 160 characters",
            });
        }

        note.title =
          safeTitle;
      }

      // ===================================================
      // CONTENT
      // ===================================================

      if (
        content !==
        undefined
      ) {
        if (
          typeof content !==
          "string"
        ) {
          return res
            .status(400)
            .json({
              message:
                "Note content must be text",
            });
        }

        if (
          content.length >
          200000
        ) {
          return res
            .status(400)
            .json({
              message:
                "Note content is too large",
            });
        }

        note.content =
          content;
      }

      // ===================================================
      // PINNED
      // ===================================================

      if (
        pinned !==
        undefined
      ) {
        if (
          typeof pinned !==
          "boolean"
        ) {
          return res
            .status(400)
            .json({
              message:
                "Pinned must be true or false",
            });
        }

        note.pinned =
          pinned;
      }

      // ===================================================
      // SUBJECT
      // ===================================================

      if (
        subjectId !==
        undefined
      ) {
        const subject =
          await resolveOwnedSubject(
            req.user.uid,
            subjectId
          );

        note.subjectId =
          subject?._id ||
          null;

        note.subjectName =
          subject?.name ||
          "";
      }

      // ===================================================
      // SAVE
      // ===================================================

      // Use the original revision in the write predicate, not just the
      // preceding read. Two overlapping saves based on the same revision
      // cannot both succeed. Legacy documents without __v start at zero.
      const saved = await Note.findOneAndUpdate(
        { _id: note._id, userId: req.user.uid,
          __v: note.__v == null ? { $exists: false } : note.__v },
        { $set: { title: note.title, content: note.content,
          subjectId: note.subjectId, subjectName: note.subjectId ? note.subjectName : "",
          pinned: note.pinned }, $inc: { __v: 1 } },
        { returnDocument: "after", runValidators: true }
      );
      if (!saved) throw createHttpError(409, conflictMessage);

      return res.status(200).json(saved);
    } catch (error) {
      return sendRouteError(
        res,
        error,
        "Failed to update note"
      );
    }
  }
);

// =========================================================
// DELETE NOTE
// =========================================================

router.delete(
  "/:id",
  async (
    req,
    res
  ) => {
    try {
      const {
        id,
      } =
        req.params;

      if (
        !mongoose.Types
          .ObjectId
          .isValid(
            id
          )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid note ID",
          });
      }

      const objectId = new mongoose.Types.ObjectId(id);

      const result =
        await Note
          .deleteOne({
            _id:
              objectId,

            userId:
              req.user.uid,
          });

      if (result.deletedCount !== 1) {
        return res
          .status(404)
          .json({
            message:
              "Note not found",
          });
      }

      return res
        .status(200)
        .json({
          message:
            "Note deleted successfully",

          deletedId:
            objectId.toHexString(),
        });
    } catch (error) {
      return sendRouteError(
        res,
        error,
        "Failed to delete note"
      );
    }
  }
);

module.exports =
  router;