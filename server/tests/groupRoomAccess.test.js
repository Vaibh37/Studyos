const test = require("node:test");
const assert = require("node:assert/strict");

const {
  getAuthenticatedUserRoom,
  beginGroupAccess,
  disconnectAccountSockets,
  revokeMemberGroupAccess,
  revokeDeletedGroupAccess,
} = require("../utils/groupRoomAccess");

function fakeIo() {
  const operations = [];
  return {
    operations,
    in(room) {
      return {
        socketsLeave(targetRoom) {
          operations.push({ sourceRoom: room, targetRoom });
        },
        disconnectSockets() {},
      };
    },
  };
}

test("each authenticated user gets a distinct private Socket.IO room", () => {
  assert.equal(getAuthenticatedUserRoom("firebase-a"), "user:firebase-a");
  assert.notEqual(getAuthenticatedUserRoom("firebase-a"), getAuthenticatedUserRoom("firebase-b"));
});

test("removing a member revokes only that user's membership in the target live group room", () => {
  const io = fakeIo();
  revokeMemberGroupAccess(io, "group-one", "firebase-a");
  assert.deepEqual(io.operations, [
    { sourceRoom: "user:firebase-a", targetRoom: "group:group-one" },
  ]);
});

test("deleting a group revokes its live room for all connected members", () => {
  const io = fakeIo();
  revokeDeletedGroupAccess(io, "group-one");
  assert.deepEqual(io.operations, [
    { sourceRoom: "group:group-one", targetRoom: "group:group-one" },
  ]);
});

test("revocation handles missing socket server or empty IDs safely", () => {
  const io = fakeIo();
  revokeMemberGroupAccess(null, "group-one", "firebase-a");
  revokeMemberGroupAccess(io, "", "firebase-a");
  revokeMemberGroupAccess(io, "group-one", "");
  revokeDeletedGroupAccess(null, "group-one");
  revokeDeletedGroupAccess(io, "");
  assert.deepEqual(io.operations, []);
});

test("pending HTTP and socket operations share scoped revocation, including group ID normalization", () => {
  const group = "507f1f77bcf86cd799439011";
  const io = fakeIo(), other = fakeIo();
  const stale = beginGroupAccess(io, group.toUpperCase(), "alice");
  const peer = beginGroupAccess(io, group, "bob");
  const separateGroup = beginGroupAccess(io, "another", "alice");
  const separateServer = beginGroupAccess(other, group, "alice");
  assert.equal(stale.isCurrent(), true);
  revokeMemberGroupAccess(io, group, "alice");
  assert.equal(stale.isCurrent(), false);
  assert.equal(peer.isCurrent(), true);
  assert.equal(separateGroup.isCurrent(), true);
  assert.equal(separateServer.isCurrent(), true);
  const rejoined = beginGroupAccess(io, group, "alice");
  assert.equal(rejoined.isCurrent(), true, "new requests reauthorize independently");
  revokeDeletedGroupAccess(io, group);
  assert.equal(peer.isCurrent(), false);
  assert.equal(rejoined.isCurrent(), false);
  assert.equal(separateGroup.isCurrent(), true);
  disconnectAccountSockets(io, "alice");
  assert.equal(separateGroup.isCurrent(), false);
  for (const access of [stale, peer, separateGroup, separateServer, rejoined]) {
    access.release();
    access.release();
    assert.equal(access.isCurrent(), false);
  }
  const current = beginGroupAccess(io, group, "alice");
  assert.equal(current.isCurrent(), true);
  current.release();
  const withoutSocketServer = beginGroupAccess(null, group, "alice");
  assert.equal(withoutSocketServer.isCurrent(), true);
  withoutSocketServer.release();
  assert.equal(withoutSocketServer.isCurrent(), false);
});

test("release pending access guards idempotently and keep later operations independent", async () => {
  const { beginGroupAccess } = require("../utils/groupRoomAccess");
  const io = {};
  const first = beginGroupAccess(io, "g", "u");
  assert.equal(first.isCurrent(), true);
  first.release(); first.release();
  assert.equal(first.isCurrent(), false);
  const next = beginGroupAccess(io, "g", "u");
  assert.equal(next.isCurrent(), true);
  next.release();
  assert.equal(next.isCurrent(), false);
});
