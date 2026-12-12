const { logError } = require("../utils/safeLogger");
const express = require("express");
const mongoose = require("mongoose");

const Event = require("../models/Event");

const firebaseAuth = require(
  "../middleware/firebaseAuth"
);

const router = express.Router();

// =========================================================
// VALID EVENT TYPES
// =========================================================

const VALID_EVENT_TYPES = [
  "exam",
  "assignment",
  "project",
  "study",
  "other",
];

// =========================================================
// NORMALIZE EVENT TYPE
// =========================================================

const normalizeEventType =
  (value) => {
    const normalized =
      String(
        value || "other"
      )
        .trim()
        .toLowerCase();

    return VALID_EVENT_TYPES.includes(
      normalized
    )
      ? normalized
      : "other";
  };

// =========================================================
// VALIDATE DATE
// =========================================================

const isValidDate =
  (value) => {
    if (!value) {
      return false;
    }

    const date =
      new Date(value);

    return !Number.isNaN(
      date.getTime()
    );
  };

// =========================================================
// ALL EVENT ROUTES REQUIRE LOGIN
// =========================================================

router.use(
  firebaseAuth
);

// =========================================================
// GET ALL EVENTS FOR CURRENT USER
// =========================================================

router.get(
  "/",
  async (req, res) => {
    try {
      const query = Event.find({
        userId: req.user.uid,
      }).sort({ date: 1 });
      if (req.query.view === "calendar") {
        // Calendar's edit form saves against the revision visible at open.
        query.select("_id title date type __v");
        res.set("Cache-Control", "no-store");
      }
      const events = await query;

      res.status(200).json(
        events
      );
    } catch (error) {
      logError("GET EVENTS ERROR:", error);

      res.status(500).json({
        message:
          "Failed to fetch events",
      });
    }
  }
);

// =========================================================
// CREATE EVENT
// =========================================================

const createEvent = async (req, res) => {
    try {
      const {
        title,
        date,
        type,
      } = req.body;

      if (
        typeof title !==
          "string" ||
        !title.trim()
      ) {
        return res
          .status(400)
          .json({
            message:
              "Event title is required",
          });
      }

      if (
        !isValidDate(
          date
        )
      ) {
        return res
          .status(400)
          .json({
            message:
              "A valid event date is required",
          });
      }

      const event =
        await new Event({
          userId:
            req.user.uid,

          title:
            title.trim(),

          date,

          type:
            normalizeEventType(
              type
            ),
        }).save({ session: req.mcpSession ?? null });

      res.status(201).json(
        event
      );
    } catch (error) {
      if (req.mcpSession) throw error;
      logError("CREATE EVENT ERROR:", error);

      res.status(500).json({
        message:
          "Failed to create event",
      });
    }
};
router.post("/", createEvent);

// =========================================================
// UPDATE EVENT
// =========================================================

const updateEvent = async (req, res) => {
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
              "Invalid event ID",
          });
      }

      const { title, date, type, expectedRevision } = req.body;
      if (expectedRevision !== undefined &&
          (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
        return res.status(400).json({ message: "Invalid event revision" });
      }
      const changes = {};
      if (title !== undefined) {
        if (typeof title !== "string" || !title.trim()) {
          return res.status(400).json({ message: "Event title cannot be empty" });
        }
        changes.title = title.trim();
      }
      if (date !== undefined) {
        if (!isValidDate(date)) {
          return res.status(400).json({ message: "Invalid event date" });
        }
        changes.date = date;
      }
      if (type !== undefined) changes.type = normalizeEventType(type);

      // Retain compatibility with older clients while incrementing the
      // revision on every write. A conditional save must match both owner and
      // the form's initial revision in the same atomic database operation.
      const owner = { _id: { $eq: id }, userId: req.user.uid };
      const filter = { ...owner };
      if (expectedRevision === 0) {
        filter.$or = [{ __v: 0 }, { __v: { $exists: false } }];
      } else if (expectedRevision !== undefined) {
        filter.__v = { $eq: expectedRevision };
      }
      const event = await Event.findOneAndUpdate(
        filter,
        { $set: changes, $inc: { __v: 1 } },
        { returnDocument: "after", runValidators: true, session: req.mcpSession }
      );
      if (!event) {
        // Do not reveal the existence/revision of another user's event.
        if (expectedRevision !== undefined && await Event.exists(owner).session(req.mcpSession ?? null)) {
          return res.status(409).json({
            message: "This event changed in another tab or device. Review the latest version before saving.",
          });
        }
        return res.status(404).json({ message: "Event not found" });
      }
      return res.status(200).json(event);
    } catch (error) {
      if (req.mcpSession) throw error;
      logError("UPDATE EVENT ERROR:", error);

      res.status(500).json({
        message:
          "Failed to update event",
      });
    }
};
router.put("/:id", updateEvent);

// =========================================================
// DELETE EVENT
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
              "Invalid event ID",
          });
      }

      const result =
        await Event.deleteOne({
          _id: id,

          userId:
            req.user.uid,
        });

      if (result.deletedCount !== 1) {
        return res
          .status(404)
          .json({
            message:
              "Event not found",
          });
      }

      res.status(200).json({
        message:
          "Event deleted successfully",
      });
    } catch (error) {
      logError("DELETE EVENT ERROR:", error);

      res.status(500).json({
        message:
          "Failed to delete event",
      });
    }
  }
);

module.exports = router;

// Internal domain handlers. The public router retains Firebase authentication.
module.exports.accountMcpHandlers = Object.freeze({ createEvent, updateEvent });
