// Socket.IO room revocation for StudyOS study groups.
//
// Each authenticated socket joins a user-scoped room on connection.
// This lets us immediately revoke an already-connected user's group
// broadcasts without disconnecting unrelated groups or sessions.
// Adapter operations also support multi-node Socket.IO setups when
// an appropriate shared adapter is configured.

const getAuthenticatedUserRoom = (uid) => `user:${String(uid)}`;
const getGroupRoom = (groupId) => {
  const id = String(groupId);
  return `group:${/^[a-f\d]{24}$/i.test(id) ? id.toLowerCase() : id}`;
};

// An already-started async membership read can return its pre-revocation
// result. Track only pending events, not a durable membership cache; a fresh
// event must still query the database and can join after a legitimate rejoin.
// This guard coordinates revocation and admission on this Socket.IO server.
const pendingByServer = new WeakMap();
const groupAccessEnded = () => ({ ok: false, message: "Your group access ended." });

function registerGroupAccessHandler(io, socket, event, handler) {
  socket.on(event, async (data = {}, callback) => {
    let pending = pendingByServer.get(io);
    if (!pending) {
      pending = new Set();
      pendingByServer.set(io, pending);
    }
    const operation = { room: getGroupRoom(data?.groupId), uid: String(socket.user.uid), revoked: false };
    pending.add(operation);
    const isCurrent = () => socket.connected && !operation.revoked;
    const reply = typeof callback === "function"
      ? result => callback(isCurrent() ? result : groupAccessEnded())
      : undefined;
    try {
      await handler(data, reply, isCurrent);
    } finally {
      pending.delete(operation);
      if (!pending.size) pendingByServer.delete(io);
    }
  });
}

function invalidatePending(io, predicate) {
  for (const operation of pendingByServer.get(io) || []) {
    if (predicate(operation)) operation.revoked = true;
  }
}

function revokeMemberGroupAccess(io, groupId, uid) {
  if (!io || !groupId || !uid) return;
  const room = getGroupRoom(groupId);
  invalidatePending(io, operation => operation.room === room && operation.uid === String(uid));
  io.studyRoomPresence?.revokeGroupMember(groupId, uid);
  io.in(getAuthenticatedUserRoom(uid)).socketsLeave(room);
}

function revokeDeletedGroupAccess(io, groupId) {
  if (!io || !groupId) return;
  const room = getGroupRoom(groupId);
  invalidatePending(io, operation => operation.room === room);
  io.studyRoomPresence?.revokeGroup(groupId);
  io.in(room).socketsLeave(room);
}

// Terminate all active connections for a permanently deleted Firebase user.
// Existing sockets authenticated earlier must not remain usable.
function disconnectAccountSockets(io, uid) {
  if (!io || !uid) return;
  invalidatePending(io, operation => operation.uid === String(uid));
  io.studyRoomPresence?.removeAccount(uid);
  io.in(getAuthenticatedUserRoom(uid)).disconnectSockets(true);
}

module.exports = {
  getGroupRoom,
  registerGroupAccessHandler,
  groupAccessEnded,
  getAuthenticatedUserRoom,
  revokeMemberGroupAccess,
  revokeDeletedGroupAccess,
  disconnectAccountSockets,
};
