const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const Module = require("node:module");
const express = require("express");
const { Server } = require("socket.io");
const { io: connect } = require("../../client/node_modules/socket.io-client");

const { socialDB } = require("../config/socialDb");
const Group = require("../models/social/Group");
const GroupMember = require("../models/social/GroupMember");
const GroupMessage = require("../models/social/GroupMessage");
const { Types, mongo: { BSON } } = require("mongoose");
const registerGroupTypingSocket = require("../socket/groupTypingSocket");
const registerGroupReactionSocket = require("../socket/groupReactionSocket");
const {
  getAuthenticatedUserRoom,
} = require("../utils/groupRoomAccess");

// This integration test runs only against a deliberately isolated local
// MongoDB provided by GitHub Actions. Never point it at production data.
test("removing one of two group members immediately revokes all live sockets and blocks rejoin", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing group integration test outside isolated CI MongoDB");
  }

  const ownerUid = "ci-owner";
  const memberUid = "ci-member";
  const outsiderUid = "ci-outsider";
  const uri = "mongodb://127.0.0.1:27017/studyos_group_socket_ci";

  // Replace only this route module's Firebase middleware with synthetic test
  // identities. The real group data, Express route and Socket.IO stay intact.
  const fakeAuth = (req, res, next) => {
    const uid = req.headers.authorization?.replace(/^Bearer /, "");
    if (![ownerUid, memberUid, outsiderUid].includes(uid)) {
      return res.status(401).json({ message: "Authentication required" });
    }
    req.user = { uid, name: uid };
    next();
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent?.filename?.endsWith("groupRoutes.js") &&
        request === "../middleware/firebaseAuth") {
      return fakeAuth;
    }
    // File operations are not exercised; never require real Cloudflare
    // credentials for security integration tests.
    if (request === "../services/r2Storage" &&
        ["groupRoutes.js", "liveStudySocket.js"].some((name) =>
          parent?.filename?.endsWith(name))) {
      return { deleteStoredObject: async () => {} };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let groupRoutes;
  let registerLiveStudySocket;
  try {
    groupRoutes = require("../routes/groupRoutes");
    registerLiveStudySocket = require("../socket/liveStudySocket");
  } finally {
    Module._load = originalLoad;
  }

  const app = express();
  app.use(express.json());
  const httpServer = http.createServer(app);
  const io = new Server(httpServer, { transports: ["websocket"] });
  app.set("io", io);
  app.use("/api/groups", groupRoutes);

  io.use((socket, next) => {
    const uid = socket.handshake.auth?.token;
    if (![ownerUid, memberUid, outsiderUid].includes(uid)) {
      return next(new Error("Not authorized"));
    }
    socket.user = { uid, name: uid };
    return next();
  });

  io.on("connection", (socket) => {
    // Exactly the production connection setup, including private user room.
    socket.join(getAuthenticatedUserRoom(socket.user.uid));
    registerLiveStudySocket(io, socket);
    registerGroupTypingSocket(io, socket);
    registerGroupReactionSocket(io, socket);
  });

  const clients = [];
  let openedDb = false;
  try {
    await socialDB.openUri(uri, { monitorCommands: true });
    openedDb = true;
    const group = await Group.create({
      name: "Isolated socket permissions test",
      ownerId: ownerUid,
      inviteCode: "E10A9999",
      visibility: "private",
      memberCount: 2,
    });
    const groupId = String(group._id);
    await GroupMember.create([
      { groupId, userId: ownerUid, role: "owner" },
      { groupId, userId: memberUid, role: "member" },
    ]);

    await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = httpServer.address().port;
    const base = "http://127.0.0.1:" + port;

    async function connectAs(uid) {
      return new Promise((resolve, reject) => {
        const client = connect(base, {
          transports: ["websocket"],
          reconnection: false,
          timeout: 3000,
          auth: { token: uid },
        });
        clients.push(client);
        client.once("connect", () => resolve(client));
        client.once("connect_error", reject);
      });
    }

    async function api(path, uid, method = "GET") {
      return fetch(base + path, {
        method,
        headers: { Authorization: "Bearer " + uid },
      });
    }

    // The bundled history read shares the existing membership gate. Compare
    // actual MongoDB commands, public messages and receipt data against the
    // separate history/member endpoints on the same fixture.
    const historyPath = "/api/groups/" + groupId + "/messages";
    const bundledPath = historyPath + "?include=receipts";
    const membersPath = "/api/groups/" + groupId + "/members";
    const empty = await api(bundledPath, ownerUid);
    assert.equal(empty.status, 200);
    assert.deepEqual((await empty.json()).receiptMembers, []);

    const rows = Array.from({ length: 55 }, (_, index) => ({
      _id: new Types.ObjectId(), groupId: group._id, userId: ownerUid,
      message: "History " + index,
      createdAt: new Date(1700000000000 + index * 1000),
      ...(index === 54 ? { deletedFor: [ownerUid] } : {}),
    }));
    await GroupMessage.collection.insertMany(rows);
    const receiptFields = { displayName: "Reader", picture: "https://example.invalid/reader.png",
      lastReadMessageId: rows[53]._id, lastReadAt: new Date(1700000100000) };
    await GroupMember.updateOne({ groupId, userId: memberUid }, { $set: receiptFields });
    const unrelatedGroup = await Group.create({
      name: "Unrelated group", ownerId: outsiderUid, inviteCode: "E10A8888", memberCount: 1,
    });
    await GroupMember.create({
      groupId: unrelatedGroup._id, userId: outsiderUid, role: "owner", ...receiptFields,
    });

    const commands = [];
    const onCommand = event => {
      if (event.commandName === "find" && event.databaseName === socialDB.name) {
        commands.push(event.command.find);
      }
    };
    const dbClient = socialDB.getClient();
    dbClient.on("commandStarted", onCommand);
    let history, membersResult, bundled;
    try {
      const oldHistory = await api(historyPath, ownerUid);
      const oldMembers = await api(membersPath, ownerUid);
      assert.equal(oldHistory.status, 200);
      assert.equal(oldMembers.status, 200);
      history = await oldHistory.json();
      membersResult = await oldMembers.json();
      assert.equal(commands.length, 8, "Separate reads must each recheck the exact membership before responding");
      commands.length = 0;
      const response = await api(bundledPath, ownerUid);
      assert.equal(response.status, 200);
      bundled = await response.json();
      assert.equal(commands.length, 5, "Bundled reads must share group and both membership lookups");
      console.info("Chat history/receipts: 2 -> 1 HTTP requests; 8 -> 5 MongoDB find commands including final membership checks");
      commands.length = 0;
      assert.equal((await api(bundledPath, outsiderUid)).status, 403);
      assert.equal(commands.length, 2, "Unauthorized request must not query message or receipt rows");
    } finally {
      dbClient.off("commandStarted", onCommand);
    }
    assert.equal(Object.hasOwn(history, "receiptMembers"), false);
    assert.deepEqual(bundled.messages, history.messages);
    assert.deepEqual(bundled.group, history.group);
    assert.equal(bundled.messages.length, 50);
    assert.equal(bundled.messages[0].message, "History 4");
    assert.equal(bundled.messages.at(-1).message, "History 53");
    assert(!bundled.messages.some(message => Object.hasOwn(message, "deletedFor")));
    const wantedFields = ["userId", "displayName", "picture", "lastReadMessageId", "lastReadAt"];
    const expectedReceipts = membersResult.members.filter(member => member.lastReadMessageId)
      .map(member => Object.fromEntries(wantedFields.map(field => [field, member[field]])));
    assert.deepEqual(bundled.receiptMembers, expectedReceipts);
    assert.equal(bundled.receiptMembers.length, 1);
    assert.equal(bundled.receiptMembers[0].userId, memberUid);
    assert.equal(membersResult.members.length, 2);
    assert.equal((await fetch(base + bundledPath)).status, 401);
    assert.equal((await api("/api/groups/not-an-id/messages?include=receipts", ownerUid)).status, 400);
    assert.equal((await api("/api/groups/" + new Types.ObjectId() + "/messages?include=receipts", ownerUid)).status, 404);

    // An isolated receipt lookup error must not take down message history or
    // masquerade as a successful empty snapshot (the client can use /members).
    const originalFind = GroupMember.find;
    GroupMember.find = function (filter, ...args) {
      const query = originalFind.call(this, filter, ...args);
      if (filter.lastReadMessageId) query.exec = async () => { throw new Error("Synthetic receipt query failure"); };
      return query;
    };
    try {
      const response = await api(bundledPath, ownerUid);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), history);
    } finally {
      GroupMember.find = originalFind;
    }

    // Reproduce revocation between a real MongoDB query and HTTP response.
    // Keep a separate fixture so the live-socket assertions below are unchanged.
    const readingGroup = await Group.create({
      name: "Private read revocation fixture", ownerId: ownerUid, inviteCode: "E10A7777", memberCount: 2,
    });
    const readingGroupId = String(readingGroup._id);
    const readingPath = `/api/groups/${readingGroupId}`;
    const readingMessage = await GroupMessage.create({ groupId: readingGroupId, userId: ownerUid, message: "Private fixture" });
    await GroupMember.create({ groupId: readingGroupId, userId: ownerUid, role: "owner" });
    const readingMembership = { groupId: readingGroupId, userId: memberUid, role: "member" };
    async function resetReadingMember() {
      await GroupMember.deleteOne({ groupId: readingGroupId, userId: memberUid });
      await GroupMember.create(readingMembership);
      await Group.updateOne({ _id: readingGroupId }, { $set: { memberCount: 2 } });
    }
    async function kickReadingMember() {
      const response = await api(`${readingPath}/members/${memberUid}`, ownerUid, "DELETE");
      assert.equal(response.status, 200, await response.text());
    }
    const groupMatches = filter => String(filter.groupId) === readingGroupId;
    const listMatches = filter => filter._id?.$in?.some(id => String(id) === readingGroupId);

    async function pauseRead(model, method, matches, path, change) {
      const original = model[method];
      let resume, entered;
      const gate = new Promise(resolve => { resume = resolve; });
      const started = new Promise(resolve => { entered = resolve; });
      let timer, pending;
      model[method] = function(filter, ...args) {
        const query = original.call(this, filter, ...args);
        if (matches(filter)) {
          const exec = query.exec.bind(query);
          query.exec = async (...execArgs) => {
            const result = await exec(...execArgs);
            entered();
            await gate;
            return result;
          };
        }
        return query;
      };
      try {
        pending = api(path, memberUid);
        await Promise.race([started, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Read did not reach ${method}: ${path}`)), 3000);
        })]);
        await change();
        resume();
        return await pending;
      } finally {
        clearTimeout(timer);
        resume();
        model[method] = original;
        if (pending) await pending.catch(() => {});
      }
    }

    const dbOnlyRejoin = async () => {
      await GroupMember.deleteOne({ groupId: readingGroupId, userId: memberUid });
      await GroupMember.create(readingMembership);
    };
    for (const [model, method, path, change] of [
      [GroupMessage, "find", `${readingPath}/messages`, kickReadingMember],
      [GroupMessage, "find", `${readingPath}/messages?include=receipts`, dbOnlyRejoin],
      [GroupMessage, "findOne", `${readingPath}/messages/${readingMessage._id}`, kickReadingMember],
      [GroupMember, "find", `${readingPath}/members`, dbOnlyRejoin],
      [GroupMember, "find", `${readingPath}/leaderboard`, kickReadingMember],
      // Even when the final database lookup has already returned, same-server
      // revocation must invalidate it before the response can disclose data.
      [GroupMember, "exists", `${readingPath}/messages`, async () => { await kickReadingMember(); await GroupMember.create(readingMembership); }],
    ]) {
      await resetReadingMember();
      const response = await pauseRead(model, method, groupMatches, path, change);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { message: "Your group access ended." });
    }

    // Group list results should omit just the revoked row (including its
    // invite code) and keep unaffected memberships available.
    const minePath = "/api/groups/mine";
    await resetReadingMember();
    const listing = await pauseRead(Group, "find", listMatches, minePath, dbOnlyRejoin);
    assert.equal(listing.status, 200);
    const listed = (await listing.json()).groups;
    assert(listed.some(entry => entry._id === groupId));
    assert(!listed.some(entry => entry._id === readingGroupId));
    assert(!JSON.stringify(listed).includes(readingGroup.inviteCode));
    const fresh = await api(minePath, memberUid);
    assert((await fresh.json()).groups.some(entry => entry._id === readingGroupId), "A new request can use the new membership");

    const roles = await pauseRead(Group, "find", listMatches, minePath, async () => {
      await GroupMember.updateOne(readingMembership, { $set: { role: "admin" } });
    });
    assert.equal((await roles.json()).groups.find(entry => entry._id === readingGroupId).role, "admin");
    console.log("PASS in-flight group history, receipts, single message, roster, leaderboard and group list revocation");

    const owner = await connectAs(ownerUid);
    const memberA = await connectAs(memberUid);
    const memberB = await connectAs(memberUid);
    const outsider = await connectAs(outsiderUid);
    const join = (client) => client.timeout(3000).emitWithAck("group:join", { groupId });

    assert.equal((await join(owner)).ok, true);
    assert.equal((await join(memberA)).ok, true);
    assert.equal((await join(memberB)).ok, true);
    assert.equal((await join(outsider)).ok, false);

    const room = "group:" + groupId;
    const members = () => io.of("/").adapter.rooms.get(room);
    assert.equal(members()?.size, 3);

    // Compare real MongoDB replies on the same member fixture. Typing and
    // reactions only need profile fields; every event must still query the
    // current authenticated membership (including duplicate typing events).
    const reactionMessage = await GroupMessage.create({
      groupId, userId: ownerUid, message: "m".repeat(2000),
      replyTo: { messageId: new Types.ObjectId(), userId: ownerUid, message: "r".repeat(2000) },
      attachments: [{ storageKey: "synthetic/reaction.pdf", fileName: "document.pdf",
        mimeType: "application/pdf", size: 1024, uploadedBy: ownerUid }],
      deletedFor: [outsiderUid],
    });
    const messageBefore = await GroupMessage.findById(reactionMessage._id).lean();
    const reactionFinds = [];
    const pendingReactionFinds = new Map();
    const onReactionFind = event => {
      if (event.databaseName === socialDB.name && event.commandName === "find" &&
          event.command.find === GroupMessage.collection.name &&
          String(event.command.filter._id) === String(reactionMessage._id)) {
        pendingReactionFinds.set(event.requestId, event.command);
      }
    };
    const onReactionReply = event => {
      const command = pendingReactionFinds.get(event.requestId);
      if (!command) return;
      pendingReactionFinds.delete(event.requestId);
      reactionFinds.push({
        filter: command.filter, projection: command.projection,
        bytes: BSON.calculateObjectSize(event.reply.cursor.firstBatch[0]),
      });
    };
    dbClient.on("commandStarted", onReactionFind);
    dbClient.on("commandSucceeded", onReactionReply);
    const membershipCommands = [];
    const pendingMemberQueries = new Map();
    const onMemberFind = event => {
      if (event.databaseName === socialDB.name && event.commandName === "find" &&
          event.command.find === GroupMember.collection.name) {
        pendingMemberQueries.set(event.requestId, event.command);
      }
    };
    const onMemberReply = event => {
      const command = pendingMemberQueries.get(event.requestId);
      if (!command) return;
      pendingMemberQueries.delete(event.requestId);
      membershipCommands.push({
        filter: command.filter, projection: command.projection,
        docs: event.reply.cursor.firstBatch,
        bytes: BSON.calculateObjectSize(event.reply),
      });
    };
    dbClient.on("commandStarted", onMemberFind);
    dbClient.on("commandSucceeded", onMemberReply);
    const typing = (client, action) => client.timeout(3000).emitWithAck("group:typing:" + action, { groupId });
    const react = client => client.timeout(3000).emitWithAck("group:message:reaction-toggle", {
      groupId, messageId: String(reactionMessage._id), emoji: "👍",
    });
    const typingUpdates = [];
    owner.on("group:typing:update", update => typingUpdates.push(update));
    const nextTypingUpdate = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Typing broadcast missing")), 3000);
      owner.once("group:typing:update", update => { clearTimeout(timer); resolve(update); });
    });
    try {
      await GroupMember.findOne({ groupId, userId: memberUid });
      const baseline = membershipCommands[0];
      assert(baseline.docs[0].lastReadMessageId, "baseline includes unrelated receipt state");
      const [started, startAck] = await Promise.all([nextTypingUpdate(), typing(memberA, "start")]);
      assert.equal(startAck.ok, true);
      assert.deepEqual(started, {
        groupId, userId: memberUid, displayName: receiptFields.displayName,
        picture: receiptFields.picture, isTyping: true,
      });
      assert.equal((await typing(memberA, "start")).ok, true);
      const [stopped, stopAck] = await Promise.all([nextTypingUpdate(), typing(memberA, "stop")]);
      assert.equal(stopAck.ok, true);
      assert.deepEqual(stopped, { ...started, isTyping: false });
      assert.equal((await typing(memberA, "stop")).ok, true);
      assert.equal(typingUpdates.length, 2, "duplicate events must not emit twice");

      const added = await react(memberA);
      assert.equal(added.ok, true);
      assert.equal(added.update.action, "added");
      assert.equal(added.update.reactions.length, 1);
      assert.equal(added.update.reactions[0].displayName, receiptFields.displayName);
      assert.equal(added.update.reactions[0].picture, receiptFields.picture);
      const removed = await react(memberA);
      assert.equal(removed.ok, true);
      assert.equal(removed.update.action, "removed");
      assert.deepEqual(removed.update.reactions, []);
      assert.equal(reactionFinds.length, 2, "one selected message read per toggle");
      for (const read of reactionFinds) {
        assert.deepEqual(read.projection, { _id: 1, groupId: 1, isUnsent: 1, reactions: 1, __v: 1 });
        assert.equal(String(read.filter.groupId), groupId);
        assert.deepEqual(read.filter.deletedFor, { $ne: memberUid });
        assert(read.bytes < BSON.calculateObjectSize(messageBefore) / 4);
      }
      console.info("Reaction snapshot BSON body: " + BSON.calculateObjectSize(messageBefore) +
        " -> " + reactionFinds[0].bytes + " bytes");
      const messageAfter = await GroupMessage.findById(reactionMessage._id).lean();
      assert.deepEqual(messageAfter.reactions, []);
      for (const key of ["userId", "message", "attachments", "replyTo", "deletedFor", "isUnsent"]) {
        assert.deepEqual(messageAfter[key], messageBefore[key], key + " must not change");
      }

      assert.equal(typingUpdates.length, 2, "reaction traffic must not emit typing updates");
      assert.equal((await join(memberA)).ok, true);
      assert.equal(membershipCommands.length, 8, "one membership read per event");
      for (const reply of membershipCommands.slice(1)) {
        assert.deepEqual(reply.filter, baseline.filter);
        assert.deepEqual(reply.projection, { _id: 0, displayName: 1, picture: 1 });
        assert.deepEqual(reply.docs, [{
          displayName: receiptFields.displayName, picture: receiptFields.picture,
        }]);
        assert(reply.bytes < baseline.bytes * 0.75, "profile-only reply must be materially smaller");
      }
      console.info("Typing/reaction membership Mongo reply: " + baseline.bytes + " -> " +
        membershipCommands[1].bytes + " BSON bytes; full document -> profile-only lean result");
      const beforeOutsider = membershipCommands.length;
      assert.equal((await typing(outsider, "start")).ok, false);
      assert.equal((await typing(outsider, "stop")).ok, false);
      assert.equal((await react(outsider)).ok, false);
      assert.equal(membershipCommands.length, beforeOutsider + 3);
      for (const reply of membershipCommands.slice(beforeOutsider)) {
        assert.equal(reply.filter.userId, outsiderUid);
        assert.deepEqual(reply.docs, []);
      }
    } finally {
      dbClient.off("commandStarted", onReactionFind);
      dbClient.off("commandSucceeded", onReactionReply);
      dbClient.off("commandStarted", onMemberFind);
      dbClient.off("commandSucceeded", onMemberReply);
    }

    // Receipt advancement previously made two sequential message reads.
    // Compare the actual MongoDB commands against that baseline, then exercise
    // the same, older, absent and cross-group message/receipt cases.
    const receiptFinds = [];
    const onReceiptFind = event => {
      if (event.databaseName === socialDB.name && event.commandName === "find" &&
          event.command.find === GroupMessage.collection.name) {
        receiptFinds.push(event.command);
      }
    };
    const read = (client, id) => client.timeout(3000).emitWithAck("group:message:read", {
      groupId, messageId: String(id),
    });
    const nextReceipt = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Read receipt broadcast missing")), 3000);
      owner.once("group:message:read-updated", receipt => { clearTimeout(timer); resolve(receipt); });
    });
    const readUpdates = [];
    owner.on("group:message:read-updated", receipt => readUpdates.push(receipt));
    const otherMessage = await GroupMessage.create({
      groupId: unrelatedGroup._id, userId: outsiderUid, message: "Different group's message",
    });
    const missingId = new Types.ObjectId();
    dbClient.on("commandStarted", onReceiptFind);
    try {
      await GroupMessage.findOne({ _id: rows[54]._id, groupId }).select("_id groupId createdAt").lean();
      await GroupMessage.findOne({ _id: rows[53]._id, groupId }).select("_id createdAt").lean();
      const baselineFinds = receiptFinds.length;
      assert.equal(baselineFinds, 2);
      receiptFinds.length = 0;

      function assertLookup(...ids) {
        assert.equal(receiptFinds.length, 1, "A receipt needs a single bounded message lookup");
        const [command] = receiptFinds.splice(0);
        assert.equal(String(command.filter.groupId), groupId);
        assert.deepEqual(command.filter._id.$in.map(String).sort(), ids.map(String).sort());
        assert.deepEqual(command.projection, { _id: 1, createdAt: 1 });
      }

      const [broadcast, advanced] = await Promise.all([
        nextReceipt(), read(memberA, String(rows[54]._id).toUpperCase()),
      ]);
      assert.equal(advanced.ok, true);
      assert.deepEqual(advanced.receipt, broadcast);
      assert.equal(advanced.receipt.groupId, groupId);
      assert.equal(advanced.receipt.userId, memberUid);
      assert.equal(advanced.receipt.displayName, receiptFields.displayName);
      assert.equal(advanced.receipt.picture, receiptFields.picture);
      assert.equal(advanced.receipt.messageId, String(rows[54]._id));
      assertLookup(rows[53]._id, rows[54]._id);
      console.info("Advancing group read receipt: " + baselineFinds + " -> 1 MongoDB message finds (3 -> 2 total reads including membership)");

      assert.deepEqual(await read(memberA, String(rows[54]._id).toUpperCase()), advanced);
      assertLookup(rows[54]._id);
      assert.deepEqual(await read(memberB, rows[52]._id), advanced);
      assertLookup(rows[52]._id, rows[54]._id);
      assert.equal((await read(memberA, missingId)).ok, false);
      assertLookup(missingId, rows[54]._id);
      assert.equal((await read(memberA, otherMessage._id)).ok, false);
      assertLookup(otherMessage._id, rows[54]._id);
      assert.equal((await read(outsider, rows[54]._id)).ok, false);
      assert.equal(receiptFinds.length, 0, "Nonmembers must not query message history");

      const stored = await GroupMember.findOne({ groupId, userId: memberUid }).lean();
      assert.equal(String(stored.lastReadMessageId), advanced.receipt.messageId);
      assert.equal(stored.lastReadAt.toISOString(), advanced.receipt.readAt);
      assert.equal(readUpdates.length, 1, "Duplicate, older and rejected receipts do not broadcast");

      // A missing/out-of-group previous position must not block a valid read.
      for (const priorId of [missingId, otherMessage._id]) {
        await GroupMember.updateOne({ groupId, userId: memberUid }, { $set: { lastReadMessageId: priorId } });
        const [update, ack] = await Promise.all([nextReceipt(), read(memberA, rows[52]._id)]);
        assert.equal(ack.ok, true);
        assert.deepEqual(update, ack.receipt);
        assert.equal(ack.receipt.messageId, String(rows[52]._id));
        assertLookup(priorId, rows[52]._id);
      }
      const first = await read(owner, rows[51]._id);
      assert.equal(first.ok, true);
      assert.equal(first.receipt.messageId, String(rows[51]._id));
      assertLookup(rows[51]._id);
      const invalid = await read(owner, "not-a-message-id");
      assert.equal(invalid.ok, false);
      assert.equal(invalid.message, "Invalid message or group ID");
      assert.equal(receiptFinds.length, 0);
    } finally {
      dbClient.off("commandStarted", onReceiptFind);
    }

    // Force a real cross-tab compare-and-set race: both tabs read the same
    // prior position, but the older write is held until the newer commits.
    const originalReceiptUpdate = GroupMember.updateOne;
    let allowOlder, olderEntered;
    const olderGate = new Promise(resolve => { allowOlder = resolve; });
    const olderStarted = new Promise(resolve => { olderEntered = resolve; });
    let compareAndSetMisses = 0;
    GroupMember.updateOne = async function(filter, changes, ...rest) {
      if (String(changes?.$set?.lastReadMessageId) === String(rows[53]._id) && filter.userId === memberUid) {
        olderEntered();
        await olderGate;
      }
      const result = await originalReceiptUpdate.call(this, filter, changes, ...rest);
      if (filter.userId === memberUid && result.matchedCount === 0) compareAndSetMisses++;
      return result;
    };
    try {
      const older = read(memberA, rows[53]._id);
      let timer;
      try {
        await Promise.race([olderStarted, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Older receipt never reached conditional write")), 2000);
        })]);
      } finally { clearTimeout(timer); }
      const priorBroadcasts = readUpdates.length;
      const [latestBroadcast, latestAck] = await Promise.all([nextReceipt(), read(memberB, rows[54]._id)]);
      assert.equal(latestAck.ok, true);
      assert.deepEqual(latestAck.receipt, latestBroadcast);
      allowOlder();
      assert.deepEqual(await older, latestAck, "stale write must acknowledge the stored newer position");
      assert.equal(compareAndSetMisses, 1);
      assert.equal(readUpdates.length, priorBroadcasts + 1, "lost write must not broadcast");
      const latest = await GroupMember.findOne({ groupId, userId: memberUid }).lean();
      assert.equal(String(latest.lastReadMessageId), String(rows[54]._id));
      assert.equal(latest.lastReadAt.toISOString(), latestAck.receipt.readAt);
    } finally {
      allowOlder();
      GroupMember.updateOne = originalReceiptUpdate;
    }

    // Unrelated accounts cannot kick another group's member.
    assert.equal((await api("/api/groups/" + groupId + "/members/" + memberUid,
      outsiderUid, "DELETE")).status, 403);
    assert.equal(members()?.size, 3);

    // Hold both requests after they read the same membership, before either
    // deletion. The database must decide which one can change memberCount.
    async function raceMembershipDeletes(membershipId, requests) {
      const originalDelete = GroupMember.deleteOne;
      let arrivals = 0;
      let release, fail;
      const gate = new Promise((resolve, reject) => { release = resolve; fail = reject; });
      let timer;
      GroupMember.deleteOne = async function(filter, ...rest) {
        if (String(filter._id) === String(membershipId)) {
          if (++arrivals === 2) release();
          else timer = setTimeout(() => fail(new Error("Second membership delete did not arrive")), 3000);
          await gate;
        }
        return originalDelete.call(this, filter, ...rest);
      };
      try {
        const responses = await Promise.all(requests.map(send => send()));
        assert.equal(arrivals, 2);
        assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
        await Promise.all(responses.map(response => response.json()));
      } finally {
        clearTimeout(timer);
        GroupMember.deleteOne = originalDelete;
      }
    }

    const membership = await GroupMember.findOne({ groupId, userId: memberUid });
    const kick = () => api("/api/groups/" + groupId + "/members/" + memberUid, ownerUid, "DELETE");
    const leave = () => api("/api/groups/" + groupId + "/leave", memberUid, "DELETE");
    await raceMembershipDeletes(membership._id, [kick, leave]);
    assert.equal((await Group.findById(groupId)).memberCount, 1);
    assert.equal(await GroupMember.countDocuments({ groupId }), 1);

    // Two live tabs/devices of the removed member are both immediately evicted,
    // while the owner's live subscription and socket connections stay intact.
    assert.deepEqual([...members()], [owner.id]);
    assert.equal(memberA.connected, true);
    assert.equal(memberB.connected, true);
    assert.equal(owner.connected, true);

    const observed = { owner: 0, memberA: 0, memberB: 0 };
    owner.on("group:message:new", () => observed.owner++);
    memberA.on("group:message:new", () => observed.memberA++);
    memberB.on("group:message:new", () => observed.memberB++);

    const response = await owner.timeout(3000).emitWithAck(
      "group:message:send",
      { groupId, message: "Owner-only message after kick" },
    );
    assert.equal(response.ok, true);
    // Emitted to the remaining room member, not to either removed connection.
    assert.equal(observed.owner, 1);
    assert.equal(observed.memberA, 0);
    assert.equal(observed.memberB, 0);

    assert.equal((await join(memberA)).ok, false);
    assert.equal((await join(memberB)).ok, false);
    for (const formerMember of [memberA, memberB]) {
      assert.equal((await typing(formerMember, "start")).ok, false);
      assert.equal((await typing(formerMember, "stop")).ok, false);
      assert.equal((await react(formerMember)).ok, false);
      assert.equal((await read(formerMember, rows[54]._id)).ok, false);
    }
    assert.deepEqual([...members()], [owner.id], "typing/reaction events cannot rejoin a revoked room");
    assert.equal((await api("/api/groups/" + groupId + "/messages", memberUid)).status, 403);
    assert.equal((await api(bundledPath, memberUid)).status, 403);
    assert.equal((await api("/api/groups/" + groupId + "/messages", ownerUid)).status, 200);

    // Repeated leaves and repeated kicks must be safe independently, too.
    for (const send of [leave, kick]) {
      const retryMember = await GroupMember.create({ groupId, userId: memberUid, role: "member" });
      await Group.updateOne({ _id: groupId }, { $set: { memberCount: 2 } });
      await raceMembershipDeletes(retryMember._id, [send, send]);
      assert.equal((await Group.findById(groupId)).memberCount, 1);
      assert.equal(await GroupMember.countDocuments({ groupId }), 1);
    }

    // An admin can remove regular members, but not a target promoted after
    // the permission check and before the conditional database write.
    await GroupMember.create({ groupId, userId: outsiderUid, role: "admin" });
    const promoted = await GroupMember.create({ groupId, userId: memberUid, role: "member" });
    await Group.updateOne({ _id: groupId }, { $set: { memberCount: 3 } });
    const originalDelete = GroupMember.deleteOne;
    let intercepted = false;
    GroupMember.deleteOne = async function(filter, ...rest) {
      if (String(filter._id) === String(promoted._id)) {
        intercepted = true;
        await GroupMember.updateOne({ _id: promoted._id }, { $set: { role: "admin" } });
      }
      return originalDelete.call(this, filter, ...rest);
    };
    try {
      const response = await api("/api/groups/" + groupId + "/members/" + memberUid, outsiderUid, "DELETE");
      assert.equal(response.status, 409, await response.text());
      assert.equal(intercepted, true);
      assert.equal((await GroupMember.findById(promoted._id)).role, "admin");
      assert.equal((await Group.findById(groupId)).memberCount, 3);
      assert.equal(await GroupMember.countDocuments({ groupId }), 3);
    } finally {
      GroupMember.deleteOne = originalDelete;
    }
    console.log("PASS concurrent group kicks/leaves decrement once and admin promotion blocks stale removal");

    // Force both join requests to read the same initial memberCount before
    // either increments it. Their responses must use the atomic write result.
    await GroupMember.init();
    const joinFixture = await Group.create({
      name: "Concurrent invite join fixture", ownerId: ownerUid, inviteCode: "E10A6666",
    });
    await GroupMember.create({ groupId: joinFixture._id, userId: ownerUid, role: "owner" });
    const joinViaInvite = (uid, inviteCode) => fetch(base + "/api/groups/join", {
      method: "POST", headers: { Authorization: "Bearer " + uid, "Content-Type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });

    const originalCreate = GroupMember.create;
    let arrivals = 0, release, fail, timer;
    const gate = new Promise((resolve, reject) => { release = resolve; fail = reject; });
    GroupMember.create = async function(data, ...args) {
      if (String(data.groupId) === String(joinFixture._id)) {
        if (++arrivals === 2) release();
        else timer = setTimeout(() => fail(new Error("Second invite join did not arrive")), 3000);
        await gate;
      }
      return originalCreate.call(this, data, ...args);
    };
    try {
      const responses = await Promise.all([memberUid, outsiderUid].map(uid => joinViaInvite(uid, joinFixture.inviteCode)));
      assert.equal(arrivals, 2);
      assert.deepEqual(responses.map(r => r.status), [201, 201]);
      const bodies = await Promise.all(responses.map(r => r.json()));
      assert.deepEqual(bodies.map(b => b.group.memberCount).sort(), [2, 3]);
      assert.ok(bodies.every(b => b.group.role === "member" && b.group._id === String(joinFixture._id)));
      assert.equal((await Group.findById(joinFixture._id)).memberCount, 3);
      assert.equal(await GroupMember.countDocuments({ groupId: joinFixture._id }), 3);
      assert.equal((await joinViaInvite(memberUid, joinFixture.inviteCode)).status, 409);
      assert.equal((await Group.findById(joinFixture._id)).memberCount, 3);
    } finally {
      clearTimeout(timer);
      GroupMember.create = originalCreate;
    }

    // Pause the join after its original invite/member lookups. Finish an
    // owner deletion or invite rotation before allowing the provisional
    // membership write. Neither stale invitation may finalize the join.
    for (const [code, operation] of [["E10A5555", "delete"], ["E10A4444", "rotate"]]) {
      const fixture = await Group.create({
        name: "Stale invite fixture " + operation, ownerId: ownerUid, inviteCode: code,
      });
      const fixtureId = String(fixture._id);
      await GroupMember.create({ groupId: fixture._id, userId: ownerUid, role: "owner" });
      let intercepted = false;
      GroupMember.create = async function(data, ...args) {
        if (String(data.groupId) === fixtureId) {
          intercepted = true;
          if (operation === "delete") {
            const response = await api("/api/groups/" + fixtureId, ownerUid, "DELETE");
            assert.equal(response.status, 200);
          } else {
            const response = await api("/api/groups/" + fixtureId + "/invite-code/regenerate", ownerUid, "POST");
            assert.equal(response.status, 200);
            const body = await response.json();
            assert.notEqual(body.inviteCode, code);
          }
        }
        return originalCreate.call(this, data, ...args);
      };
      try {
        const response = await joinViaInvite(memberUid, code);
        assert.equal(response.status, 404);
        assert.deepEqual(await response.json(), { message: "Invalid invite code" });
        assert.equal(intercepted, true);
        assert.equal(await GroupMember.exists({ groupId: fixtureId, userId: memberUid }), null);
        if (operation === "delete") {
          assert.equal(await Group.exists({ _id: fixtureId }), null);
          assert.equal(await GroupMember.countDocuments({ groupId: fixtureId }), 0);
        } else {
          const current = await Group.findById(fixtureId);
          assert.equal(current.memberCount, 1);
          assert.equal(await GroupMember.countDocuments({ groupId: fixtureId }), 1);
          // A fresh invitation continues to work after the rollback.
          GroupMember.create = originalCreate;
          const freshJoin = await joinViaInvite(memberUid, current.inviteCode);
          assert.equal(freshJoin.status, 201);
          assert.equal((await freshJoin.json()).group.memberCount, 2);
        }
      } finally {
        GroupMember.create = originalCreate;
      }
    }
    // A failed count write must not leave a membership that blocks retry.
    const failureFixture = await Group.create({
      name: "Join count failure fixture", ownerId: ownerUid, inviteCode: "E10A3333",
    });
    await GroupMember.create({ groupId: failureFixture._id, userId: ownerUid, role: "owner" });
    const originalIncrement = Group.findOneAndUpdate;
    Group.findOneAndUpdate = function(filter, ...args) {
      if (String(filter._id) === String(failureFixture._id)) {
        throw new Error("Synthetic group count write failure before commit");
      }
      return originalIncrement.call(this, filter, ...args);
    };
    try {
      const response = await joinViaInvite(outsiderUid, failureFixture.inviteCode);
      assert.equal(response.status, 500);
      assert.equal(await GroupMember.exists({ groupId: failureFixture._id, userId: outsiderUid }), null);
      assert.equal((await Group.findById(failureFixture._id)).memberCount, 1);
    } finally {
      Group.findOneAndUpdate = originalIncrement;
    }
    const retry = await joinViaInvite(outsiderUid, failureFixture.inviteCode);
    assert.equal(retry.status, 201);
    assert.equal((await retry.json()).group.memberCount, 2);
    assert.equal(await GroupMember.countDocuments({ groupId: failureFixture._id }), 2);
    console.log("PASS concurrent invite join counts, stale invitation rollback, and retry after count write failure");
  } finally {
    for (const client of clients) client.disconnect();
    await new Promise((resolve) => io.close(resolve));
    if (openedDb) {
      await socialDB.dropDatabase();
      await socialDB.close();
    }
  }
});
