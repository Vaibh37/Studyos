const { logError } = require("../utils/safeLogger");
const GroupMember =
  require(
    "../models/social/GroupMember"
  );


// =========================================
// ROOM NAME
// =========================================

const { getGroupRoom } = require("../utils/groupRoomAccess");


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
// REGISTER GROUP TYPING SOCKET
// =========================================

const registerGroupTypingSocket =
  (
    io,
    socket
  ) => {

    /*
      Stores only this socket's
      currently-active typing groups.

      Nothing here is persisted
      to MongoDB.
    */

    const typingGroups =
      new Map();


    // =====================================
    // START TYPING
    // =====================================

    socket.on(
      "group:typing:start",
      async (
        data = {},
        callback
      ) => {
        try {
          const {
            groupId,
          } = data;


          // ---------------------------------
          // VALIDATE GROUP
          // ---------------------------------

          if (!groupId) {
            return callback?.({
              ok: false,

              message:
                "Group ID is required",
            });
          }


          const groupKey =
            String(
              groupId
            );


          // ---------------------------------
          // MEMBERSHIP CHECK
          // ---------------------------------

          const membership =
            await getMembership(
              groupId,
              socket.user.uid
            );


          if (!membership) {
            return callback?.({
              ok: false,

              message:
                "You are not a member of this group",
            });
          }


          // ---------------------------------
          // MAKE SURE SOCKET IS IN ROOM
          // ---------------------------------

          socket.join(
            getGroupRoom(
              groupKey
            )
          );


          // ---------------------------------
          // ALREADY TYPING
          //
          // Frontend should normally emit
          // start only once, but this prevents
          // duplicate broadcasts anyway.
          // ---------------------------------

          if (
            typingGroups.has(
              groupKey
            )
          ) {
            return callback?.({
              ok: true,
            });
          }


          const typingUser = {
            groupId:
              groupKey,

            userId:
              String(
                socket.user.uid
              ),

            displayName:
              membership.displayName ||
              socket.user.name ||
              "Member",

            picture:
              membership.picture ||
              socket.user.picture ||
              null,
          };


          typingGroups.set(
            groupKey,
            typingUser
          );


          // ---------------------------------
          // DON'T SEND BACK TO TYPER
          // ---------------------------------

          socket
            .to(
              getGroupRoom(
                groupKey
              )
            )
            .emit(
              "group:typing:update",
              {
                ...typingUser,

                isTyping:
                  true,
              }
            );


          callback?.({
            ok: true,
          });
        } catch (error) {
          logError("GROUP TYPING START SOCKET ERROR:", error);


          if (
            error.name ===
            "CastError"
          ) {
            return callback?.({
              ok: false,

              message:
                "Invalid group ID",
            });
          }


          callback?.({
            ok: false,

            message:
              "Failed to start typing indicator",
          });
        }
      }
    );


    // =====================================
    // STOP TYPING
    // =====================================

    socket.on(
      "group:typing:stop",
      async (
        data = {},
        callback
      ) => {
        try {
          const {
            groupId,
          } = data;


          if (!groupId) {
            return callback?.({
              ok: false,

              message:
                "Group ID is required",
            });
          }


          const groupKey =
            String(
              groupId
            );


          // ---------------------------------
          // MEMBERSHIP CHECK
          // ---------------------------------

          const membership =
            await getMembership(
              groupId,
              socket.user.uid
            );


          if (!membership) {
            return callback?.({
              ok: false,

              message:
                "You are not a member of this group",
            });
          }


          // ---------------------------------
          // ALREADY STOPPED
          // ---------------------------------

          if (
            !typingGroups.has(
              groupKey
            )
          ) {
            return callback?.({
              ok: true,
            });
          }


          const existingTypingUser =
            typingGroups.get(
              groupKey
            );


          typingGroups.delete(
            groupKey
          );


          socket
            .to(
              getGroupRoom(
                groupKey
              )
            )
            .emit(
              "group:typing:update",
              {
                groupId:
                  groupKey,

                userId:
                  String(
                    socket.user.uid
                  ),

                displayName:
                  existingTypingUser
                    ?.displayName ||
                  membership.displayName ||
                  socket.user.name ||
                  "Member",

                picture:
                  existingTypingUser
                    ?.picture ||
                  membership.picture ||
                  socket.user.picture ||
                  null,

                isTyping:
                  false,
              }
            );


          callback?.({
            ok: true,
          });
        } catch (error) {
          logError("GROUP TYPING STOP SOCKET ERROR:", error);


          if (
            error.name ===
            "CastError"
          ) {
            return callback?.({
              ok: false,

              message:
                "Invalid group ID",
            });
          }


          callback?.({
            ok: false,

            message:
              "Failed to stop typing indicator",
          });
        }
      }
    );


    // =====================================
    // DISCONNECT CLEANUP
    //
    // "disconnecting" is intentional.
    // At this point Socket.IO still knows
    // which rooms this socket belongs to.
    // =====================================

    socket.on(
      "disconnecting",
      () => {

        for (
          const [
            groupId,
            typingUser,
          ]
          of typingGroups.entries()
        ) {

          socket
            .to(
              getGroupRoom(
                groupId
              )
            )
            .emit(
              "group:typing:update",
              {
                groupId:
                  String(
                    groupId
                  ),

                userId:
                  String(
                    socket.user.uid
                  ),

                displayName:
                  typingUser
                    ?.displayName ||
                  socket.user.name ||
                  "Member",

                picture:
                  typingUser
                    ?.picture ||
                  socket.user.picture ||
                  null,

                isTyping:
                  false,
              }
            );
        }


        typingGroups.clear();
      }
    );
  };


module.exports =
  registerGroupTypingSocket;