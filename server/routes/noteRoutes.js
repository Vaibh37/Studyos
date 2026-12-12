const { createHash } = require("node:crypto");
const { logError } = require("../utils/safeLogger");
const express =
  require("express");

const mongoose =
  require("mongoose");

const Note =
  require("../models/Note");

const { parseLiteralSearch } = require("../utils/literalSearch");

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
    rawSubjectId,
    session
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
      }).session(session ?? null);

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

// Frontends must verify backend support before enabling the durable queue.
router.get("/offline-capability", (_req, res) => res.json({ version: 1 }));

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

const createNote = async (req, res) => {
    try {
      const {
        title,
        content,
        subjectId,
        pinned,
        offlineNonce,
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

      // Idempotent offline creation. The server derives the identifier from
      // the authenticated owner and a 128-bit nonce; a caller cannot supply
      // another user's MongoDB identifier.
      let offlineId;
      if (offlineNonce !== undefined) {
        if (typeof offlineNonce !== "string" || !/^[a-f0-9]{32}$/.test(offlineNonce)) {
          return res.status(400).json({ message: "Invalid offline note identifier" });
        }
        offlineId = createHash("sha256").update("studyos-offline-note-v1\0" + req.user.uid + "\0" + offlineNonce).digest("hex").slice(0, 24);
        const existing = await Note.findOne({ _id: offlineId, userId: req.user.uid }).session(req.mcpSession ?? null).lean();
        if (existing) return res.status(200).json(existing);
      }

      // ===================================================
      // SUBJECT
      // ===================================================

      const subject =
        await resolveOwnedSubject(
          req.user.uid,
          subjectId,
          req.mcpSession
        );

      // ===================================================
      // CREATE
      // ===================================================

      const note =
        await new Note({
          ...(offlineId ? { _id: offlineId } : {}),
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
        }).save({ session: req.mcpSession ?? null });

      return res
        .status(201)
        .json(
          note
        );
    } catch (error) {
      if (req.mcpSession && ![400, 404, 409].includes(error.status)) throw error;
      if (error?.code === 11000 && req.body?.offlineNonce !== undefined) {
        return res.status(409).json({ message: "Offline note already exists. Verify the saved note." });
      }
      return sendRouteError(
        res,
        error,
        "Failed to create note"
      );
    }
};
router.post("/", createNote);

// =========================================================
// UPDATE NOTE
// =========================================================

const updateNote = async (req, res) => {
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
        }).session(req.mcpSession ?? null);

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
            subjectId,
            req.mcpSession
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
        { returnDocument: "after", runValidators: true, session: req.mcpSession }
      );
      if (!saved) throw createHttpError(409, conflictMessage);

      return res.status(200).json(saved);
    } catch (error) {
      if (req.mcpSession && ![400, 404, 409].includes(error.status)) throw error;
      return sendRouteError(
        res,
        error,
        "Failed to update note"
      );
    }
};
router.put("/:id", updateNote);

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

// Internal domain handlers. The public router retains Firebase authentication.
module.exports.accountMcpHandlers = Object.freeze({ createNote, updateNote });
