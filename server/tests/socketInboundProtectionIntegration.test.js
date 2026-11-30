const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const Module = require("node:module");
const { Server } = require("socket.io");
const { io: connect } = require("../../client/node_modules/socket.io-client");
const { BSON } = require("mongoose").mongo;

const { socialDB } = require("../config/socialDb");
const Group = require("../models/social/Group");
const GroupMember = require("../models/social/GroupMember");
const LiveSession = require("../models/social/LiveSession");
const { registerSocketInboundProtection } = require("../utils/socketInboundProtection");
const { getAuthenticatedUserRoom } = require("../utils/groupRoomAccess");

test("inbound event limits block database floods across tabs, not other accounts", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !==
      "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing Socket.IO test outside isolated CI MongoDB");
  }

  const mainUid = "ci-socket-flood-actor";
  const otherUid = "ci-socket-flood-other";
  const uri = "mongodb://127.0.0.1:27017/studyos_socket_flood_ci";

  // No R2 dependency is exercised by this test. Never load R2 credentials.
  const realLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "../services/r2Storage" &&
        parent?.filename?.endsWith("liveStudySocket.js")) {
      return { deleteStoredObject: async () => {} };
    }
    return realLoad.call(this, request, parent, isMain);
  };
  let registerLiveStudySocket;
  try {
    registerLiveStudySocket = require("../socket/liveStudySocket");
  } finally {
    Module._load = realLoad;
  }
  const registerGroupTypingSocket = require("../socket/groupTypingSocket");
  const registerGroupReactionSocket = require("../socket/groupReactionSocket");

  const httpServer = http.createServer();
  const io = new Server(httpServer, { transports: ["websocket"] });
  io.use((socket, next) => {
    const uid = socket.handshake.auth?.token;
    if (![mainUid, otherUid].includes(uid)) {
      return next(new Error("Not authenticated"));
    }
    socket.user = { uid, name: uid };
    next();
  });
  io.on("connection", socket => {
    registerSocketInboundProtection(socket);
    socket.join(getAuthenticatedUserRoom(socket.user.uid));
    registerLiveStudySocket(io, socket);
    registerGroupTypingSocket(io, socket);
    registerGroupReactionSocket(io, socket);
  });

  const clients = [];
  const originalMemberLookup = GroupMember.findOne;
  const originalHeartbeatUpdate = LiveSession.updateOne;
  let memberQueries = 0;
  let heartbeatWrites = 0;
  let opened = false;
  try {
    await socialDB.openUri(uri, { monitorCommands: true });
    opened = true;
    const group = await Group.create({
      name: "Isolated socket flood group",
      ownerId: mainUid,
      inviteCode: "E15B9981",
      visibility: "private",
      memberCount: 2,
    });
    const groupId = String(group._id);
    await GroupMember.create([
      { groupId, userId: mainUid, role: "owner" },
      { groupId, userId: otherUid, role: "member" },
    ]);

    // Give both test accounts an active live session. Capturing BSON reply
    // sizes from Mongo command monitoring demonstrates the avoided document
    // transfer on the same fixture (re-encoded payload, not network framing).
    const oldSeenAt = new Date("2026-01-01T00:00:00Z");
    const sessions = await LiveSession.create([mainUid, otherUid].map(userId => ({
      userId, groupId, displayName: "CI heartbeat " + userId,
      picture: "https://example.invalid/avatar.png", subjectId: "fixture-subject",
      subjectName: "Mathematics", startedAt: oldSeenAt, lastSeenAt: oldSeenAt,
    })));
    const pendingCommands = new Map();
    const heartbeatReplies = [];
    const onCommandStarted = event => {
      if (event.databaseName !== socialDB.name) return;
      const command = event.command;
      if (event.commandName === "findAndModify" && command.findAndModify === LiveSession.collection.name) {
        pendingCommands.set(event.requestId, { kind: "findAndModify", filter: command.query });
      } else if (event.commandName === "update" && command.update === LiveSession.collection.name) {
        const [update] = command.updates;
        pendingCommands.set(event.requestId, { kind: "update", filter: update.q, upsert: update.upsert });
      }
    };
    const onCommandSucceeded = event => {
      const command = pendingCommands.get(event.requestId);
      if (!command) return;
      pendingCommands.delete(event.requestId);
      heartbeatReplies.push({
        ...command, bytes: BSON.calculateObjectSize(event.reply),
        returnsDocument: Boolean(event.reply.value), matched: event.reply.n ?? event.reply.lastErrorObject?.n,
      });
    };
    const dbClient = socialDB.getClient();
    dbClient.on("commandStarted", onCommandStarted);
    dbClient.on("commandSucceeded", onCommandSucceeded);
    // Model the old production command using the same active session.
    await LiveSession.findOneAndUpdate({ userId: mainUid }, { lastSeenAt: oldSeenAt });
    assert.equal(heartbeatReplies.length, 1);
    const baseline = heartbeatReplies[0];
    assert.equal(baseline.kind, "findAndModify");
    assert.equal(baseline.returnsDocument, true);
    const awaitReplies = async count => {
      const deadline = Date.now() + 3000;
      while (heartbeatReplies.length < count && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(heartbeatReplies.length, count);
    };

    GroupMember.findOne = function(...args) {
      memberQueries++;
      return originalMemberLookup.apply(this, args);
    };
    LiveSession.updateOne = function(...args) {
      heartbeatWrites++;
      return originalHeartbeatUpdate.apply(this, args);
    };

    await new Promise(resolve => httpServer.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + httpServer.address().port;
    async function connectAs(uid) {
      return new Promise((resolve, reject) => {
        const socket = connect(url, {
          auth: { token: uid },
          transports: ["websocket"],
          reconnection: false,
          timeout: 3000,
        });
        clients.push(socket);
        socket.once("connect", () => resolve(socket));
        socket.once("connect_error", reject);
      });
    }
    const actorTabOne = await connectAs(mainUid);
    const actorTabTwo = await connectAs(mainUid);
    const other = await connectAs(otherUid);
    const join = socket =>
      socket.timeout(3000).emitWithAck("group:join", { groupId });

    // 12 joins permitted per Firebase UID in 10 seconds, across all tabs.
    for (let index = 0; index < 7; index++) {
      assert.equal((await join(actorTabOne)).ok, true);
    }
    for (let index = 0; index < 5; index++) {
      assert.equal((await join(actorTabTwo)).ok, true);
    }

    const beforeBlockedJoin = memberQueries;
    const blockedJoin = await join(actorTabOne);
    assert.equal(blockedJoin.ok, false);
    assert.match(blockedJoin.message, /Too many requests/);
    assert.ok(blockedJoin.retryAfterMs > 0);
    assert.equal(memberQueries, beforeBlockedJoin,
      "blocked joins must not query group membership");

    // A separate member does not inherit someone else's limit.
    assert.equal((await join(other)).ok, true);

    // Reactions must be rate limited BEFORE the membership/database lookup.
    const react = socket => socket.timeout(3000).emitWithAck(
      "group:message:reaction-toggle",
      { groupId, messageId: "507f1f77bcf86cd799439011", emoji: "👍" }
    );
    for (let index = 0; index < 8; index++) {
      const response = await react(actorTabOne);
      assert.equal(response.ok, false);
      assert.match(response.message, /Message not found/);
    }
    const beforeBlockedReaction = memberQueries;
    const blockedReaction = await react(actorTabTwo);
    assert.equal(blockedReaction.ok, false);
    assert.match(blockedReaction.message, /Too many requests/);
    assert.equal(memberQueries, beforeBlockedReaction);

    // The normal Focus heartbeat interval is 30s; a malicious 6-event
    // burst must result in at most 5 MongoDB update operations.
    for (let index = 0; index < 4; index++) actorTabOne.emit("focus:heartbeat");
    // The acknowledgment is a packet-order barrier for the prior heartbeats.
    assert.equal((await actorTabOne.timeout(3000).emitWithAck(
      "group:typing:stop", { groupId }
    )).ok, true);
    for (let index = 0; index < 2; index++) actorTabTwo.emit("focus:heartbeat");
    assert.equal((await actorTabTwo.timeout(3000).emitWithAck(
      "group:typing:stop", { groupId }
    )).ok, true);
    assert.equal(heartbeatWrites, 5);
    // The packet barrier only proves handler invocation. Also wait for all
    // MongoDB commands to complete before inspecting durable state and replies.
    await awaitReplies(6);
    const writes = heartbeatReplies.slice(1);
    for (const reply of writes) {
      assert.equal(reply.kind, "update");
      assert.deepEqual(reply.filter, { userId: mainUid });
      assert.notEqual(reply.upsert, true);
      assert.equal(reply.returnsDocument, false);
      assert.equal(reply.matched, 1);
      assert(reply.bytes < baseline.bytes / 2, "a heartbeat must not return the session document");
    }
    console.info("Focus heartbeat Mongo reply: " + baseline.bytes + " -> " + writes[0].bytes +
      " BSON bytes; 1 discarded session document -> 0");
    const actorSession = await LiveSession.findById(sessions[0]._id).lean();
    const otherBefore = await LiveSession.findById(sessions[1]._id).lean();
    assert(actorSession.lastSeenAt > oldSeenAt);
    assert(actorSession.updatedAt >= actorSession.lastSeenAt);
    assert.equal(String(actorSession.groupId), groupId);
    assert.equal(actorSession.userId, mainUid);
    assert.equal(actorSession.subjectName, "Mathematics");
    assert.deepEqual(actorSession.startedAt, oldSeenAt);
    assert.deepEqual(otherBefore.lastSeenAt, oldSeenAt, "another account's presence must remain untouched");

    // The other user is still free to send normal heartbeats and reactions.
    other.emit("focus:heartbeat");
    assert.equal((await other.timeout(3000).emitWithAck(
      "group:typing:stop", { groupId }
    )).ok, true);
    assert.equal(heartbeatWrites, 6);
    await awaitReplies(7);
    assert.deepEqual(heartbeatReplies[6].filter, { userId: otherUid });
    assert.equal(heartbeatReplies[6].matched, 1);
    assert((await LiveSession.findById(sessions[1]._id).lean()).lastSeenAt > oldSeenAt);

    // A heartbeat without a current session must not upsert a live presence.
    await LiveSession.deleteOne({ _id: sessions[1]._id });
    other.emit("focus:heartbeat");
    assert.equal((await other.timeout(3000).emitWithAck(
      "group:typing:stop", { groupId }
    )).ok, true);
    assert.equal(heartbeatWrites, 7);
    await awaitReplies(8);
    assert.equal(heartbeatReplies[7].matched, 0);
    assert.equal(heartbeatReplies[7].returnsDocument, false);
    assert.equal(await LiveSession.countDocuments({ userId: otherUid }), 0);
    dbClient.off("commandStarted", onCommandStarted);
    dbClient.off("commandSucceeded", onCommandSucceeded);

    // A malicious selector must never reach the membership or live-session
    // query, even for an authenticated user with a valid membership.
    const beforeMalformed = memberQueries;
    const invalid = await other.timeout(3000).emitWithAck("group:join", { groupId: { $ne: null } });
    assert.equal(invalid.ok, false);
    assert.match(invalid.message, /Invalid event arguments/);
    const malformedAck = await other.timeout(3000).emitWithAck("group:join", { groupId }, "not-a-callback");
    assert.equal(malformedAck.ok, false);
    assert.equal(memberQueries, beforeMalformed);
    assert.equal((await join(other)).ok, true, "legitimate group traffic still works");
  } finally {
    GroupMember.findOne = originalMemberLookup;
    LiveSession.updateOne = originalHeartbeatUpdate;
    for (const socket of clients) socket.disconnect();
    await new Promise(resolve => io.close(resolve));
    if (opened) {
      await socialDB.dropDatabase();
      await socialDB.close();
    }
  }
});
