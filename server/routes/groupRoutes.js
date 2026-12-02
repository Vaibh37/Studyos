const { logError } = require("../utils/safeLogger");
﻿const express = require("express");
const { publicGroupMessage } = require("../utils/publicGroupMessage");
const { createTurnstileGuard } = require("../middleware/turnstileGuard");
const { groupCreateLimiter, groupJoinLimiter } = require("../middleware/rateLimiters");
const crypto = require("crypto");

const firebaseAuth = require(
  "../middleware/firebaseAuth"
);

const Group = require(
  "../models/social/Group"
);

const GroupMember = require(
  "../models/social/GroupMember"
);

const GroupStudySession = require(
  "../models/social/GroupStudySession"
);
const GroupAttachmentUpload = require("../models/social/GroupAttachmentUpload");

const LiveSession = require(
  "../models/social/LiveSession"
);

const GroupMessage = require(
  "../models/social/GroupMessage"
);

const { deleteStoredObject } = require("../services/r2Storage");

const {
  beginGroupAccess,
  groupAccessEnded,
  revokeMemberGroupAccess,
  revokeDeletedGroupAccess,
} = require("../utils/groupRoomAccess");

const router = express.Router();

// A read can outlive its initial membership check. Track local revocation
// until the HTTP response finishes, then recheck the exact membership ID
// against the database before disclosing any private group data.
function trackGroupReads(req, res, next) {
  const accesses = new Map();
  let closed = false;
  const release = () => {
    closed = true;
    for (const access of accesses.values()) access.release();
    accesses.clear();
  };
  req.groupReadAccess = {
    track(groupId) {
      const id = String(groupId);
      if (!closed && !accesses.has(id)) {
        accesses.set(id, beginGroupAccess(req.app.get("io"), id, req.user.uid));
      }
    },
    isCurrent: groupId => !closed && accesses.get(String(groupId))?.isCurrent() === true,
  };
  if (req.params.groupId) req.groupReadAccess.track(req.params.groupId);
  res.once("finish", release);
  res.once("close", release);
  next();
}

async function sendGroupRead(req, res, membership, body, status = 200) {
  const { groupId } = req.params;
  const isCurrent = () => req.groupReadAccess.isCurrent(groupId);
  if (isCurrent()) {
    const current = await GroupMember.exists({ _id: membership._id, groupId, userId: req.user.uid });
    if (current && isCurrent()) return res.status(status).json(body);
  }
  if (!res.destroyed && !res.writableEnded) {
    return res.status(403).json({ message: groupAccessEnded().message });
  }
}


// =========================================================
// GENERATE INVITE CODE
// =========================================================

const generateInviteCode = () => {
  return crypto
    .randomBytes(4)
    .toString("hex")
    .toUpperCase();
};


// =========================================================
// GENERATE UNIQUE INVITE CODE
// =========================================================

const generateUniqueInviteCode =
  async () => {
    let inviteCode;
    let exists = true;

    while (exists) {
      inviteCode =
        generateInviteCode();

      exists =
        await Group.exists({
          inviteCode,
        });
    }

    return inviteCode;
  };


// =========================================================
// START OF CURRENT WEEK
//
// Monday 00:00 UTC
// =========================================================

const getStartOfWeek = () => {
  const now =
    new Date();

  const start =
    new Date(now);

  const day =
    start.getUTCDay();

  const daysSinceMonday =
    day === 0
      ? 6
      : day - 1;

  start.setUTCDate(
    start.getUTCDate() -
      daysSinceMonday
  );

  start.setUTCHours(
    0,
    0,
    0,
    0
  );

  return start;
};


// =========================================================
// CREATE GROUP
// POST /api/groups
// =========================================================

router.post(
  "/",
  firebaseAuth,
  groupCreateLimiter,
  createTurnstileGuard("group-create"),
  async (
    req,
    res
  ) => {
    try {
      const {
        name,
        description = "",
        visibility = "private",
      } = req.body;

      if (
        !name ||
        typeof name !==
          "string" ||
        !name.trim()
      ) {
        return res
          .status(400)
          .json({
            message:
              "Group name is required",
          });
      }

      if (
        typeof description !==
        "string"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Description must be text",
          });
      }

      if (
        ![
          "private",
          "public",
        ].includes(
          visibility
        )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group visibility",
          });
      }

      const inviteCode =
        await generateUniqueInviteCode();

      const group =
        await Group.create({
          name:
            name.trim(),

          description:
            description.trim(),

          ownerId:
            req.user.uid,

          inviteCode,

          visibility,
        });

      try {
        await GroupMember.create({
          groupId:
            group._id,

          userId:
            req.user.uid,

          role:
            "owner",

          displayName:
            req.user.name,

          picture:
            req.user.picture,
        });
      } catch (
        memberError
      ) {
        await Group.findByIdAndDelete(
          group._id
        );

        throw memberError;
      }

      return res
        .status(201)
        .json({
          message:
            "Group created successfully",

          group,
        });
    } catch (error) {
      logError("CREATE GROUP ERROR:", error);

      if (
        error.name ===
        "ValidationError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group name or description",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to create group",
        });
    }
  }
);


// =========================================================
// GET MY GROUPS
// GET /api/groups/mine
// =========================================================

router.get(
  "/mine",
  firebaseAuth,
  trackGroupReads,
  async (
    req,
    res
  ) => {
    try {
      const memberships =
        await GroupMember.find({
          userId:
            req.user.uid,
        }).lean();

      if (
        memberships.length ===
        0
      ) {
        return res.json({
          groups: [],
        });
      }

      const groupIds =
        memberships.map(
          (
            membership
          ) =>
            membership.groupId
        );

      for (const groupId of groupIds) req.groupReadAccess.track(groupId);

      const groups =
        await Group.find({
          _id: {
            $in:
              groupIds,
          },
        })
          .sort({
            updatedAt:
              -1,
          })
          .lean();

      // Recheck in one indexed query rather than one round trip per group.
      // A removed/rejoined membership has a new ID and cannot validate the
      // old snapshot. Use the current role rather than the original one.
      const currentMemberships = await GroupMember.find({
        userId: req.user.uid,
        _id: { $in: memberships.map(membership => membership._id) },
      }).select("_id groupId role").lean();

      const roleByGroupId =
        new Map();

      for (
        const membership
        of currentMemberships
      ) {
        roleByGroupId.set(
          membership
            .groupId
            .toString(),

          membership.role
        );
      }

      const result =
        groups.filter(group =>
          roleByGroupId.has(String(group._id)) && req.groupReadAccess.isCurrent(group._id)
        ).map(
          (
            group
          ) => ({
            ...group,

            role:
              roleByGroupId.get(
                group
                  ._id
                  .toString()
              ),
          })
        );

      return res.json({
        groups:
          result,
      });
    } catch (error) {
      logError("GET MY GROUPS ERROR:", error);

      return res
        .status(500)
        .json({
          message:
            "Failed to load groups",
        });
    }
  }
);


// =========================================================
// JOIN GROUP
// POST /api/groups/join
// =========================================================

router.post(
  "/join",
  firebaseAuth,
  groupJoinLimiter,
  createTurnstileGuard("group-join"),
  async (
    req,
    res
  ) => {
    try {
      const {
        inviteCode,
      } = req.body;

      if (
        !inviteCode ||
        typeof inviteCode !==
          "string" ||
        !inviteCode.trim()
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invite code is required",
          });
      }

      const normalizedCode =
        inviteCode
          .trim()
          .toUpperCase();

      if (!/^[A-F0-9]{8}$/.test(normalizedCode)) {
        return res.status(400).json({ message: "Invalid invite code" });
      }

      const group =
        await Group.findOne({
          inviteCode:
            normalizedCode,
        });

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Invalid invite code",
          });
      }

      const existingMember =
        await GroupMember.findOne({
          groupId:
            group._id,

          userId:
            req.user.uid,
        });

      if (
        existingMember
      ) {
        return res
          .status(409)
          .json({
            message:
              "You are already a member of this group",
          });
      }

      const member =
        await GroupMember.create({
          groupId:
            group._id,

          userId:
            req.user.uid,

          role:
            "member",

          displayName:
            req.user.name,

          picture:
            req.user.picture,
        });

      // Only roll back the membership this request created. A concurrent
      // kick/leave followed by a new join must not lose its newer membership.
      const rollbackMembership = async () => {
        const removed = await GroupMember.deleteOne({
          _id: member._id,
          groupId: group._id,
          userId: req.user.uid,
        });
        if (removed.deletedCount) {
          revokeMemberGroupAccess(req.app.get("io"), group._id, req.user.uid);
        }
      };

      let updatedGroup;
      try {
        // Recheck the invitation at the count write, and use its returned
        // state instead of adding one to a potentially stale read snapshot.
        updatedGroup = await Group.findOneAndUpdate(
          { _id: group._id, inviteCode: normalizedCode },
          { $inc: { memberCount: 1 } },
          { returnDocument: "after" }
        );
      } catch (countError) {
        await rollbackMembership();
        throw countError;
      }

      // A group may be deleted or its invite rotated after the first lookup.
      // A matched write is required for a successful join.
      if (!updatedGroup) {
        await rollbackMembership();
        return res.status(404).json({ message: "Invalid invite code" });
      }

      return res
        .status(201)
        .json({
          message:
            "Joined group successfully",

          group: {
            ...updatedGroup.toObject(),

            role:
              "member",
          },
        });
    } catch (error) {
      logError("JOIN GROUP ERROR:", error);

      if (
        error.code ===
        11000
      ) {
        return res
          .status(409)
          .json({
            message:
              "You are already a member of this group",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to join group",
        });
    }
  }
);


// =========================================================
// GET GROUP MESSAGES
// GET /api/groups/:groupId/messages
// =========================================================

router.get(
  "/:groupId/messages",
  firebaseAuth,
  trackGroupReads,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
      } = req.params;


      // -----------------------------------------------------
      // GROUP
      // -----------------------------------------------------

      const group =
        await Group.findById(
          groupId
        );

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Group not found",
          });
      }


      // -----------------------------------------------------
      // MEMBERSHIP
      // -----------------------------------------------------

      const membership =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (!membership) {
        return res
          .status(403)
          .json({
            message:
              "You are not a member of this group",
          });
      }


      // -----------------------------------------------------
      // LOAD LATEST MESSAGES
      //
      // $ne means:
      // exclude messages where the current UID exists inside
      // deletedFor[].
      //
      // Older messages without deletedFor still work.
      // -----------------------------------------------------

      const messageQuery = GroupMessage.find({
        groupId,
        deletedFor: { $ne: req.user.uid },
      })
        .select("-deletedFor")
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();

      // Opening a chat also needs read receipts. Bundle the optional narrow
      // projection behind the same membership check, not a second request.
      // A failed receipt read must not prevent valid history from loading.
      const includeReceipts = req.query.include === "receipts";
      const receiptQuery = includeReceipts
        ? GroupMember.find({ groupId, lastReadMessageId: { $ne: null } })
            .sort({ joinedAt: 1 })
            .select("-_id userId displayName picture lastReadMessageId lastReadAt")
            .lean()
            .exec()
            .catch(error => {
              logError("GET GROUP READ RECEIPTS ERROR:", error);
              return undefined;
            })
        : undefined;
      const [newestMessages, receiptMembers] = await Promise.all([messageQuery, receiptQuery]);

      // -----------------------------------------------------
      // API should return chronological order.
      // -----------------------------------------------------

      const messages =
        newestMessages.reverse().map(publicGroupMessage);


      return await sendGroupRead(req, res, membership, {
        group: {
          _id:
            group._id,

          name:
            group.name,
        },

        messages,
        // Omit on legacy/default reads or partial failure; an empty array
        // explicitly means a successful read with no receipts.
        ...(receiptMembers !== undefined ? { receiptMembers } : {}),
      });
    } catch (error) {
      logError("GET GROUP MESSAGES ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to load group messages",
        });
    }
  }
);



// =========================================================
// GET ONE GROUP MESSAGE
// GET /api/groups/:groupId/messages/:messageId
//
// Used when a reply points to an older message that is not
// inside the latest loaded message window.
// =========================================================

router.get(
  "/:groupId/messages/:messageId",
  firebaseAuth,
  trackGroupReads,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
        messageId,
      } = req.params;


      // -----------------------------------------------------
      // GROUP
      // -----------------------------------------------------

      const group =
        await Group.findById(
          groupId
        );

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Group not found",
          });
      }


      // -----------------------------------------------------
      // MEMBERSHIP
      // -----------------------------------------------------

      const membership =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (!membership) {
        return res
          .status(403)
          .json({
            message:
              "You are not a member of this group",
          });
      }


      // -----------------------------------------------------
      // MESSAGE
      // -----------------------------------------------------

      const message =
        await GroupMessage.findOne({
          _id:
            messageId,

          groupId,

          deletedFor: {
            $ne:
              req.user.uid,
          },
        })
          .select(
            "-deletedFor"
          )
          .lean();

      if (!message) {
        return await sendGroupRead(req, res, membership, { message: "Message not found" }, 404);
      }


      const safeMessage = publicGroupMessage(message);


      return await sendGroupRead(req, res, membership, {
        message:
          safeMessage,
      });
    } catch (error) {
      logError("GET GROUP MESSAGE ERROR:", error);


      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group or message ID",
          });
      }


      return res
        .status(500)
        .json({
          message:
            "Failed to load group message",
        });
    }
  }
);

// =========================================================
// GROUP LEADERBOARD
// GET /api/groups/:groupId/leaderboard
//
// Monday 00:00 UTC -> next Monday
// =========================================================

router.get(
  "/:groupId/leaderboard",
  firebaseAuth,
  trackGroupReads,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
      } = req.params;

      const group =
        await Group.findById(
          groupId
        );

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Group not found",
          });
      }

      const requesterMembership =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (
        !requesterMembership
      ) {
        return res
          .status(403)
          .json({
            message:
              "You are not a member of this group",
          });
      }

      const members =
        await GroupMember.find({
          groupId,
        })
          .sort({
            joinedAt:
              1,
          })
          .select("_id groupId userId role displayName picture joinedAt lastReadMessageId lastReadAt")
          .lean();

      const memberUserIds =
        members.map(
          (
            member
          ) =>
            member.userId
        );

      const weekStart =
        getStartOfWeek();

      const weekEnd =
        new Date(
          weekStart
        );

      weekEnd.setUTCDate(
        weekEnd.getUTCDate() +
          7
      );

      let totals =
        [];

      if (
        memberUserIds.length >
        0
      ) {
        totals =
          await GroupStudySession.aggregate(
            [
              {
                $match: {
                  groupId:
                    group._id,

                  userId: {
                    $in:
                      memberUserIds,
                  },

                  endedAt: {
                    $gte:
                      weekStart,

                    $lt:
                      weekEnd,
                  },
                },
              },

              {
                $group: {
                  _id:
                    "$userId",

                  totalSeconds: {
                    $sum:
                      "$durationSeconds",
                  },

                  sessionCount: {
                    $sum:
                      1,
                  },

                  lastSessionAt: {
                    $max:
                      "$endedAt",
                  },
                },
              },
            ]
          );
      }

      const totalsByUserId =
        new Map();

      for (
        const row
        of totals
      ) {
        totalsByUserId.set(
          row._id,
          row
        );
      }

      const leaderboard =
        members
          .map(
            (
              member
            ) => {
              const total =
                totalsByUserId.get(
                  member.userId
                );

              return {
                userId:
                  member.userId,

                displayName:
                  member.displayName ||
                  "StudyOS User",

                picture:
                  member.picture ||
                  null,

                role:
                  member.role,

                totalSeconds:
                  total
                    ?.totalSeconds ||
                  0,

                sessionCount:
                  total
                    ?.sessionCount ||
                  0,

                lastSessionAt:
                  total
                    ?.lastSessionAt ||
                  null,
              };
            }
          )
          .sort(
            (
              first,
              second
            ) => {
              if (
                second.totalSeconds !==
                first.totalSeconds
              ) {
                return (
                  second.totalSeconds -
                  first.totalSeconds
                );
              }

              if (
                second.sessionCount !==
                first.sessionCount
              ) {
                return (
                  second.sessionCount -
                  first.sessionCount
                );
              }

              return (
                first.displayName ||
                ""
              ).localeCompare(
                second.displayName ||
                  ""
              );
            }
          )
          .map(
            (
              entry,
              index
            ) => ({
              rank:
                index + 1,

              ...entry,

              isCurrentUser:
                entry.userId ===
                req.user.uid,
            })
          );

      return await sendGroupRead(req, res, requesterMembership, {
        group: {
          _id:
            group._id,

          name:
            group.name,
        },

        period: {
          type:
            "week",

          startsAt:
            weekStart,

          endsAt:
            weekEnd,
        },

        generatedAt:
          new Date(),

        leaderboard,
      });
    } catch (error) {
      logError("GROUP LEADERBOARD ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to load group leaderboard",
        });
    }
  }
);


// =========================================================
// GET GROUP MEMBERS
// GET /api/groups/:groupId/members
// =========================================================

router.get(
  "/:groupId/members",
  firebaseAuth,
  trackGroupReads,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
      } = req.params;

      const group =
        await Group.findById(
          groupId
        );

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Group not found",
          });
      }

      const requesterMembership =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (
        !requesterMembership
      ) {
        return res
          .status(403)
          .json({
            message:
              "You are not a member of this group",
          });
      }

      const members =
        await GroupMember.find({
          groupId,
        })
          .sort({
            joinedAt:
              1,
          })
          .select("_id groupId userId role displayName picture joinedAt lastReadMessageId lastReadAt")
          .lean();

      return await sendGroupRead(req, res, requesterMembership, {
        group: {
          _id:
            group._id,

          name:
            group.name,

          memberCount:
            group.memberCount,
        },

        members,
      });
    } catch (error) {
      logError("GET GROUP MEMBERS ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to load group members",
        });
    }
  }
);


// =========================================================
// CHANGE MEMBER ROLE
// PATCH /api/groups/:groupId/members/:targetUserId/role
// OWNER ONLY
// =========================================================

router.patch(
  "/:groupId/members/:targetUserId/role",
  firebaseAuth,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
        targetUserId,
      } = req.params;

      const {
        role,
      } = req.body;

      if (
        ![
          "admin",
          "member",
        ].includes(
          role
        )
      ) {
        return res
          .status(400)
          .json({
            message:
              "Role must be admin or member",
          });
      }

      const requester =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (
        !requester ||
        requester.role !==
          "owner"
      ) {
        return res
          .status(403)
          .json({
            message:
              "Only the group owner can change roles",
          });
      }

      const target =
        await GroupMember.findOne({
          groupId,

          userId:
            targetUserId,
        });

      if (!target) {
        return res
          .status(404)
          .json({
            message:
              "Member not found",
          });
      }

      if (
        target.role ===
        "owner"
      ) {
        return res
          .status(403)
          .json({
            message:
              "Owner role cannot be changed",
          });
      }

      target.role =
        role;

      await target.save();

      return res.json({
        message:
          `Member role changed to ${role}`,

        member:
          target,
      });
    } catch (error) {
      logError("CHANGE MEMBER ROLE ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to change member role",
        });
    }
  }
);


// =========================================================
// REMOVE MEMBER
// DELETE /api/groups/:groupId/members/:targetUserId
//
// OWNER:
// remove admin/member
//
// ADMIN:
// remove member
// =========================================================

router.delete(
  "/:groupId/members/:targetUserId",
  firebaseAuth,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
        targetUserId,
      } = req.params;

      if (
        targetUserId ===
        req.user.uid
      ) {
        return res
          .status(400)
          .json({
            message:
              "Use the leave group endpoint to leave",
          });
      }

      const requester =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (!requester) {
        return res
          .status(403)
          .json({
            message:
              "You are not a member of this group",
          });
      }

      if (
        ![
          "owner",
          "admin",
        ].includes(
          requester.role
        )
      ) {
        return res
          .status(403)
          .json({
            message:
              "You do not have permission to remove members",
          });
      }

      const target =
        await GroupMember.findOne({
          groupId,

          userId:
            targetUserId,
        });

      if (!target) {
        return res
          .status(404)
          .json({
            message:
              "Member not found",
          });
      }

      if (
        target.role ===
        "owner"
      ) {
        return res
          .status(403)
          .json({
            message:
              "Group owner cannot be removed",
          });
      }

      if (
        requester.role ===
          "admin" &&
        target.role !==
          "member"
      ) {
        return res
          .status(403)
          .json({
            message:
              "Admins can only remove regular members",
          });
      }

      // Only the request that actually deletes this membership may revoke
      // its live access and decrement the group's count. Match the allowed
      // target roles at write time as well, in case an admin's target was
      // promoted while the request was in flight.
      const removed = await GroupMember.deleteOne({
        _id:
          target._id,
        role: requester.role === "admin" ? "member" : { $in: ["admin", "member"] },
      });
      if (!removed.deletedCount) {
        return res.status(409).json({
          message: "Membership changed. Refresh the group and try again.",
        });
      }

      // Removed members must stop receiving live group broadcasts immediately.
      revokeMemberGroupAccess(req.app.get("io"), groupId, targetUserId);

      await LiveSession.deleteMany({
        groupId,

        userId:
          targetUserId,
      });

      await Group.findByIdAndUpdate(
        groupId,
        {
          $inc: {
            memberCount:
              -1,
          },
        }
      );

      return res.json({
        message:
          "Member removed successfully",
      });
    } catch (error) {
      logError("REMOVE MEMBER ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to remove member",
        });
    }
  }
);


// =========================================================
// REGENERATE INVITE CODE
// POST /api/groups/:groupId/invite-code/regenerate
// OWNER / ADMIN
// =========================================================

router.post(
  "/:groupId/invite-code/regenerate",
  firebaseAuth,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
      } = req.params;

      const membership =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (
        !membership ||
        ![
          "owner",
          "admin",
        ].includes(
          membership.role
        )
      ) {
        return res
          .status(403)
          .json({
            message:
              "You do not have permission to regenerate the invite code",
          });
      }

      const group =
        await Group.findById(
          groupId
        );

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Group not found",
          });
      }

      const inviteCode =
        await generateUniqueInviteCode();

      group.inviteCode =
        inviteCode;

      await group.save();

      return res.json({
        message:
          "Invite code regenerated successfully",

        inviteCode,
      });
    } catch (error) {
      logError("REGENERATE INVITE CODE ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to regenerate invite code",
        });
    }
  }
);


// =========================================================
// LEAVE GROUP
// DELETE /api/groups/:groupId/leave
// =========================================================

router.delete(
  "/:groupId/leave",
  firebaseAuth,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
      } = req.params;

      const group =
        await Group.findById(
          groupId
        );

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Group not found",
          });
      }

      const membership =
        await GroupMember.findOne({
          groupId,

          userId:
            req.user.uid,
        });

      if (!membership) {
        return res
          .status(404)
          .json({
            message:
              "You are not a member of this group",
          });
      }

      if (
        membership.role ===
        "owner"
      ) {
        return res
          .status(403)
          .json({
            message:
              "Group owner cannot leave the group",
          });
      }

      // A simultaneous kick, leave, or retry may have already removed the
      // same membership. Do not decrement again or revoke a newer join.
      const removed = await GroupMember.deleteOne({
        _id:
          membership._id,
        role: { $in: ["admin", "member"] },
      });
      if (!removed.deletedCount) {
        return res.status(409).json({
          message: "Membership changed. Refresh the group and try again.",
        });
      }

      // Leaving members must stop receiving live group broadcasts immediately.
      revokeMemberGroupAccess(req.app.get("io"), groupId, req.user.uid);

      await LiveSession.deleteMany({
        groupId,

        userId:
          req.user.uid,
      });

      await Group.findByIdAndUpdate(
        groupId,
        {
          $inc: {
            memberCount:
              -1,
          },
        }
      );

      return res.json({
        message:
          "Left group successfully",
      });
    } catch (error) {
      logError("LEAVE GROUP ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to leave group",
        });
    }
  }
);


// =========================================================
// DELETE GROUP
// DELETE /api/groups/:groupId
// OWNER ONLY
// =========================================================

router.delete(
  "/:groupId",
  firebaseAuth,
  async (
    req,
    res
  ) => {
    try {
      const {
        groupId,
      } = req.params;

      const group =
        await Group.findById(
          groupId
        );

      if (!group) {
        return res
          .status(404)
          .json({
            message:
              "Group not found",
          });
      }

      if (
        group.ownerId !==
        req.user.uid
      ) {
        return res
          .status(403)
          .json({
            message:
              "Only the group owner can delete the group",
          });
      }


      // -----------------------------------------------------
      // GROUP R2 ATTACHMENT CLEANUP
      // -----------------------------------------------------

      const fileMessages = await GroupMessage.find({
        groupId,
        "attachments.0": { $exists: true }
      })
        .select("attachments.storageKey")
        .lean();

      // Issued R2 uploads can exist independently of
      // chat messages. Delete them when the owning group is destroyed.
      const issuedUploads = await GroupAttachmentUpload.find({
        groupId,
      }).select("storageKey").lean();

      const storageKeys = new Set();

      for (const upload of issuedUploads) {
        if (upload.storageKey) storageKeys.add(upload.storageKey);
      }

      for (const message of fileMessages) {
        for (const attachment of message.attachments || []) {
          if (attachment.storageKey) {
            storageKeys.add(attachment.storageKey);
          }
        }
      }

      // If storage deletion fails, retain group records
      // so the owner can retry the operation.
      for (const key of storageKeys) {
        await deleteStoredObject(key);
      }

      // -----------------------------------------------------
      // CLEAN UP ALL GROUP DATA
      // -----------------------------------------------------

      await Promise.all([
        GroupMember.deleteMany({
          groupId,
        }),

        LiveSession.deleteMany({
          groupId,
        }),

        GroupStudySession.deleteMany({
          groupId,
        }),

        GroupMessage.deleteMany({
          groupId,
        }),

        GroupAttachmentUpload.deleteMany({
          groupId,
        }),
      ]);


      await Group.deleteOne({
        _id:
          groupId,
      });

      // The deleted group must not have any subscribed live sockets.
      revokeDeletedGroupAccess(req.app.get("io"), groupId);

      return res.json({
        message:
          "Group deleted successfully",
      });
    } catch (error) {
      logError("DELETE GROUP ERROR:", error);

      if (
        error.name ===
        "CastError"
      ) {
        return res
          .status(400)
          .json({
            message:
              "Invalid group ID",
          });
      }

      return res
        .status(500)
        .json({
          message:
            "Failed to delete group",
        });
    }
  }
);


module.exports =
  router;


