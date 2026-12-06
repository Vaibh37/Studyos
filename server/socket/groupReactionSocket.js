const { logError } = require("../utils/safeLogger");
const GroupMember =
  require(
    "../models/social/GroupMember"
  );

const GroupMessage =
  require(
    "../models/social/GroupMessage"
  );


// =========================================
// ROOM NAME
// =========================================

const { getGroupRoom, registerGroupAccessHandler, groupAccessEnded } = require("../utils/groupRoomAccess");


// =========================================
// ALLOWED REACTIONS
// =========================================

const ALLOWED_REACTIONS =
  new Set([
    "👍",
    "❤️",
    "😂",
    "🔥",
    "🎉",
    "👀",
  ]);


// =========================================
// MEMBER CHECK
// =========================================

const getMembership =
  async (
    groupId,
    userId
  ) => {
    // Keep the live membership check on every event, but fetch only the
    // profile fields used by the broadcast. No document methods are needed.
    return GroupMember.findOne({
      groupId,
      userId,
    }).select({ _id: 0, displayName: 1, picture: 1 }).lean();
  };


// =========================================
// REGISTER GROUP REACTION SOCKET
// =========================================

const registerGroupReactionSocket =
  (
    io,
    socket
  ) => {

    // =====================================
    // TOGGLE MESSAGE REACTION
    // =====================================

    registerGroupAccessHandler(io, socket,
      "group:message:reaction-toggle",
      async (
        data = {},
        callback,
        isCurrent
      ) => {
        try {
          const {
            groupId,
            messageId,
            emoji,
          } = data;


          // ---------------------------------
          // REQUIRED VALUES
          // ---------------------------------

          if (
            !groupId ||
            !messageId ||
            !emoji
          ) {
            return callback?.({
              ok: false,

              message:
                "Group ID, message ID and emoji are required",
            });
          }


          const normalizedEmoji =
            String(
              emoji
            ).trim();


          // ---------------------------------
          // REACTION WHITELIST
          // ---------------------------------

          if (
            !ALLOWED_REACTIONS.has(
              normalizedEmoji
            )
          ) {
            return callback?.({
              ok: false,

              message:
                "Unsupported reaction",
            });
          }


          // ---------------------------------
          // MEMBERSHIP CHECK
          // ---------------------------------

          const membership =
            await getMembership(
              groupId,
              socket.user.uid
            );


          if (!membership || !isCurrent()) {
            return callback?.({
              ok: false,

              message:
                "You are not a member of this group",
            });
          }


          // ---------------------------------
          // MESSAGE CHECK
          // ---------------------------------

          // Keep this hydrated for Mongoose array/version tracking, but
          // never fetch body, attachments, reply or unrelated profile data.
          const groupMessage =
            await GroupMessage.findOne({
              _id:
                messageId,

              groupId,
              deletedFor: { $ne: socket.user.uid },
            }).select({ _id: 1, groupId: 1, isUnsent: 1, reactions: 1, __v: 1 });


          if (!isCurrent()) return callback?.(groupAccessEnded());
          if (!groupMessage) {
            return callback?.({
              ok: false,

              message:
                "Message not found",
            });
          }


          // ---------------------------------
          // NO REACTIONS ON UNSENT MESSAGES
          // ---------------------------------

          if (
            groupMessage.isUnsent
          ) {
            return callback?.({
              ok: false,

              message:
                "You cannot react to an unsent message",
            });
          }


          // ---------------------------------
          // NORMALIZE REACTIONS ARRAY
          // ---------------------------------

          if (
            !Array.isArray(
              groupMessage.reactions
            )
          ) {
            groupMessage.reactions =
              [];
          }


          const currentUserId =
            String(
              socket.user.uid
            );


          // ---------------------------------
          // FIND SAME USER + SAME EMOJI
          // ---------------------------------

          const existingIndex =
            groupMessage.reactions.findIndex(
              (
                reaction
              ) =>
                String(
                  reaction.userId
                ) ===
                  currentUserId &&
                reaction.emoji ===
                  normalizedEmoji
            );


          let action;


          // ---------------------------------
          // REMOVE EXISTING REACTION
          // ---------------------------------

          if (
            existingIndex !==
            -1
          ) {
            groupMessage.reactions.splice(
              existingIndex,
              1
            );

            action =
              "removed";
          }


          // ---------------------------------
          // ADD NEW REACTION
          // ---------------------------------

          else {
            groupMessage.reactions.push({
              emoji:
                normalizedEmoji,

              userId:
                currentUserId,

              displayName:
                membership.displayName ||
                socket.user.name ||
                null,

              picture:
                membership.picture ||
                socket.user.picture ||
                null,

              reactedAt:
                new Date(),
            });

            action =
              "added";
          }


          // ---------------------------------
          // SAVE
          // ---------------------------------

          await groupMessage.save();


          // ---------------------------------
          // ENSURE AUTHORIZED SOCKET IS IN GROUP ROOM
          // ---------------------------------

          if (isCurrent()) socket.join(
            getGroupRoom(
              groupId
            )
          );


          // ---------------------------------
          // PAYLOAD
          // ---------------------------------

          const update = {
            groupId:
              String(
                groupMessage.groupId
              ),

            messageId:
              String(
                groupMessage._id
              ),

            reactions:
              groupMessage.reactions.map(
                (
                  reaction
                ) => ({
                  emoji:
                    reaction.emoji,

                  userId:
                    reaction.userId,

                  displayName:
                    reaction.displayName ||
                    null,

                  picture:
                    reaction.picture ||
                    null,

                  reactedAt:
                    reaction.reactedAt,
                })
              ),

            action,

            reaction: {
              emoji:
                normalizedEmoji,

              userId:
                currentUserId,
            },
          };


          // ---------------------------------
          // BROADCAST TO EVERYONE
          // ---------------------------------

          io
            .to(
              getGroupRoom(
                groupId
              )
            )
            .emit(
              "group:message:reaction-updated",
              update
            );


          callback?.({
            ok: true,

            update,
          });
        } catch (error) {
          logError("GROUP MESSAGE REACTION SOCKET ERROR:", error);


          if (
            error.name ===
            "CastError"
          ) {
            return callback?.({
              ok: false,

              message:
                "Invalid group or message ID",
            });
          }


          callback?.({
            ok: false,

            message:
              "Failed to update reaction",
          });
        }
      }
    );
  };


module.exports =
  registerGroupReactionSocket;