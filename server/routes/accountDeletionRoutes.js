const { logError } = require("../utils/safeLogger");
const express = require("express");
const mongoose = require("mongoose");
const firebaseAuth = require("../middleware/firebaseAuth");
const adminAuth = require("../config/firebaseAdmin");

const Task = require("../models/Task");
const Subject = require("../models/Subject");
const Note = require("../models/Note");
const FlashcardDeck = require("../models/FlashcardDeck");
const Event = require("../models/Event");
const StudySession = require("../models/StudySession");
const VisitStreak = require("../models/VisitStreak");
const LeaderboardProfile = require("../models/LeaderboardProfile");
const FocusRun = require("../models/FocusRun");

const Group = require("../models/social/Group");
const GroupMember = require("../models/social/GroupMember");
const GroupMessage = require("../models/social/GroupMessage");
const GroupStudySession = require("../models/social/GroupStudySession");
const LiveSession = require("../models/social/LiveSession");
const GroupAttachmentUpload = require("../models/social/GroupAttachmentUpload");

const { deleteStoredObject } = require("../services/r2Storage");
const { revokeMemberGroupAccess, disconnectAccountSockets } = require("../utils/groupRoomAccess");
const { accountGrantCollection } = require("../mcp/accountGrantStore");
const { createLinkConsentStore, linkConsentCollection } = require("../mcp/accountLinkConsent.mjs");
const { mutationApprovalCollection } = require("../mcp/mutationApproval");
const { renewalCollection } = require("../mcp/accountRenewal.mjs");

const router = express.Router();

// Settings' confirmed private workspace reset is not account deletion.
// Do not accept a target UID or a caller-selected collection/filter. The
// authenticated UID is the only scope, and social/auth records stay intact.
router.delete("/study-data", firebaseAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.body?.confirmation !== "DELETE") {
    return res.status(400).json({ message: "Type DELETE to confirm clearing study data." });
  }

  const uid = req.user.uid;
  const filter = { userId: uid };
  const collections = { tasks: Task, notes: Note, events: Event, sessions: StudySession, flashcardDecks: FlashcardDeck };
  try {
    // Wait for every started write before reporting a partial failure. Keep
    // subjects if any child collection failed, so existing links remain valid.
    const entries = Object.entries(collections);
    const results = await Promise.allSettled(entries.map(async ([, Model]) => Model.deleteMany(filter)));
    const sessionResult = results[entries.findIndex(([key]) => key === "sessions")];
    if (sessionResult.status === "fulfilled") {
      void req.app.get("io")?.studyRoomPresence?.refreshProgress(uid);
    }
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;

    const subjects = await Subject.deleteMany(filter);
    const deletedCounts = Object.fromEntries(entries.map(([key], index) => [key, results[index].value.deletedCount]));
    deletedCounts.subjects = subjects.deletedCount;
    return res.json({ deleted: true, deletedCounts });
  } catch (error) {
    logError("CLEAR STUDY DATA FAILED:", error);
    return res.status(500).json({ message: "Couldn't delete all data. Some records may still remain." });
  }
});

router.delete("/", firebaseAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");

  if (process.env.ENABLE_ACCOUNT_DELETION !== "true") {
    return res.status(503).json({
      message: "Account deletion is not enabled on this server."
    });
  }

  const uid = req.user.uid;

  try {
    const token = req.headers.authorization.slice(7).trim();
    const decoded = await adminAuth.verifyIdToken(token, true);

    const age = Date.now() / 1000 - decoded.auth_time;

    if (
      decoded.uid !== uid ||
      !Number.isFinite(age) ||
      age < -60 ||
      age > 300
    ) {
      return res.status(401).json({
        message: "Please verify your identity again."
      });
    }

    const ownedGroups = await Group.countDocuments({
      ownerId: uid
    });

    if (ownedGroups > 0) {
      return res.status(409).json({
        message: "Delete your owned study groups before deleting your account."
      });
    }

    const messages = await GroupMessage.find({
      $or: [
        { userId: uid },
        { "attachments.uploadedBy": uid }
      ]
    }).select("userId attachments").lean();

    // Presigned uploads may have reached R2 without ever becoming messages.
    // These are owned by the deleting user and must be cleared as well.
    // Revisit all grants while they exist, including consumed ones, to
    // remove recently unlinked objects as well.
    const issuedUploads = await GroupAttachmentUpload.find({
      userId: uid
    }).select("storageKey").lean();

    const storageKeys = new Set();

    for (const message of messages) {
      for (const file of message.attachments || []) {
        if (
          file.storageKey &&
          (message.userId === uid || file.uploadedBy === uid)
        ) {
          storageKeys.add(file.storageKey);
        }
      }
    }

    for (const upload of issuedUploads) {
      if (upload.storageKey) storageKeys.add(upload.storageKey);
    }

    for (const key of storageKeys) {
      await deleteStoredObject(key);
    }

    const memberships = await GroupMember.find({
      userId: uid
    }).select("groupId").lean();

    await GroupMessage.deleteMany({ userId: uid });

    await GroupMessage.updateMany(
      { "replyTo.userId": uid },
      { $set: { replyTo: null } }
    );

    await GroupMessage.updateMany(
      {
        $or: [
          { "reactions.userId": uid },
          { deletedFor: uid },
          { "attachments.uploadedBy": uid }
        ]
      },
      {
        $pull: {
          reactions: { userId: uid },
          deletedFor: uid,
          attachments: { uploadedBy: uid }
        }
      }
    );

    await GroupMember.deleteMany({ userId: uid });
    await LiveSession.deleteMany({ userId: uid });
    await GroupStudySession.deleteMany({ userId: uid });
    await GroupAttachmentUpload.deleteMany({ userId: uid });

    const groupIds = new Set(
      memberships.map(m => String(m.groupId))
    );

    for (const groupId of groupIds) {
      revokeMemberGroupAccess(req.app.get("io"), groupId, uid);
    }

    for (const groupId of groupIds) {
      const count = await GroupMember.countDocuments({ groupId });
      await Group.updateOne(
        { _id: groupId },
        { $set: { memberCount: count } }
      );
    }

    // A task transaction either commits before grant deletion or loses
    // its active grant and stops. Delete study records after that boundary.
    const db = mongoose.connection.db;
    const consent = createLinkConsentStore(db.collection(linkConsentCollection));
    await consent.ensureIndexes();
    await consent.blockForAccountDeletion(uid);
    await db.collection(accountGrantCollection).deleteMany({ uid });
    await db.collection(mutationApprovalCollection).deleteMany({ uid });
    await db.collection(renewalCollection).deleteMany({ uid });

    const models = [
      Task, Subject, Note, FlashcardDeck, Event,
      StudySession, VisitStreak, LeaderboardProfile, FocusRun
    ];

    for (const model of models) {
      await model.deleteMany({ userId: uid });
    }

    // Firebase is deleted last so earlier failures can be retried.
    await adminAuth.deleteUser(uid);

    try {
      await consent.finishAccountDeletion(uid);
    } catch (markerError) {
      logError("MCP ACCOUNT DELETION MARKER EXPIRY FAILED:", markerError);
    }

    // If the browser had an authenticated Socket.IO connection, end it
    // instead of waiting for the client to disconnect or its token to expire.
    try {
      disconnectAccountSockets(req.app.get("io"), uid);
    } catch (socketError) {
      logError("ACCOUNT SOCKET DISCONNECT FAILED:", socketError);
      // Authentication and account data were deleted successfully.
    }

    return res.json({ deleted: true });

  } catch (error) {
    logError("ACCOUNT DELETION FAILED:", error);
    return res.status(500).json({
      message: "Account deletion failed. Please retry or contact support."
    });
  }
});

module.exports = router;
