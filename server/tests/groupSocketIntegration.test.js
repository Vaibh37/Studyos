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
const { Types } = require("mongoose");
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
      assert.equal(commands.length, 6, "Separate history and members must perform six finds");
      commands.length = 0;
      const response = await api(bundledPath, ownerUid);
      assert.equal(response.status, 200);
      bundled = await response.json();
      assert.equal(commands.length, 4, "Bundled request must share group/membership lookups");
      console.info("Chat history/receipts: 2 -> 1 HTTP requests; 6 -> 4 MongoDB find commands");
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

    // Unrelated accounts cannot kick another group's member.
    assert.equal((await api("/api/groups/" + groupId + "/members/" + memberUid,
      outsiderUid, "DELETE")).status, 403);
    assert.equal(members()?.size, 3);

    const kicked = await api("/api/groups/" + groupId + "/members/" + memberUid,
      ownerUid, "DELETE");
    assert.equal(kicked.status, 200, await kicked.text());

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
    assert.equal((await api("/api/groups/" + groupId + "/messages", memberUid)).status, 403);
    assert.equal((await api(bundledPath, memberUid)).status, 403);
    assert.equal((await api("/api/groups/" + groupId + "/messages", ownerUid)).status, 200);
  } finally {
    for (const client of clients) client.disconnect();
    await new Promise((resolve) => io.close(resolve));
    if (openedDb) {
      await socialDB.dropDatabase();
      await socialDB.close();
    }
  }
});
