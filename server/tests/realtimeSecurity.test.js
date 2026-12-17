const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const Module = require("node:module");
const { Server } = require("socket.io");
const { io: connect } = require("../../client/node_modules/socket.io-client");
const { validateSocketPacket } = require("../utils/socketEventValidation");
const { registerSocketInboundProtection } = require("../utils/socketInboundProtection");
const { createSocketRateLimiter } = require("../utils/socketRateLimiter");
const { createSocketAdmission } = require("../utils/socketAdmission");
const { publicGroupMessage } = require("../utils/publicGroupMessage");
const { getAuthenticatedUserRoom, getGroupRoom, revokeMemberGroupAccess, revokeDeletedGroupAccess, disconnectAccountSockets, registerGroupAccessHandler } = require("../utils/groupRoomAccess");
const { validAuthToken } = require("../utils/authToken");

const id = "507f1f77bcf86cd799439011";
const msg = "507f1f77bcf86cd799439012";
const noop = () => {};

test("realtime schemas reject query selectors, unsafe argument shapes and unknown events", () => {
  for (const bad of [null, [], {}, {$ne: null}, {$in: [id]}, [id], 5, "invalid-id"]) {
    assert.equal(validateSocketPacket(["group:join", {groupId: bad}, noop]), false);
    assert.equal(validateSocketPacket(["group:message:unsend", {groupId: id, messageId: bad}, noop]), false);
  }
  for (const packet of [
    ["group:join", {groupId: id}, "not-a-callback", noop],
    ["group:join", {groupId: id, unexpected: true}, noop],
    ["group:join", JSON.parse('{"groupId":"' + id + '","__proto__":{}}'), noop],
    ["group:message:send", {groupId: id, message: "x".repeat(2001)}, noop],
    ["group:message:send", {groupId: id, message: "hello", replyToMessageId: {$ne: null}}, noop],
    ["focus:start", {groupId: id, subjectId: {$ne: null}}, noop],
    ["focus:stop", {durationSeconds: { $gt: 0 }}, noop],
    ["focus:heartbeat", {groupId: id}],
    ["unknown:event", {}, noop],
  ]) assert.equal(validateSocketPacket(packet), false, packet[0]);
  const valid = ["group:join", {groupId: id.toUpperCase()}, noop];
  assert.equal(validateSocketPacket(valid), true);
  assert.equal(valid[1].groupId, id);
  assert.equal(validateSocketPacket(["group:message:send", {groupId: id, message: "hello", replyToMessageId: ""}, noop]), true);
  assert.equal(validateSocketPacket(["group:message:reaction-toggle", {groupId: id, messageId: msg, emoji: "👍"}, noop]), true);
  assert.equal(validateSocketPacket(["focus:start", {groupId: id, subjectId: null, subjectName: "General Study"}, noop]), true);
  assert.equal(validateSocketPacket(["focus:stop", {durationSeconds: 42}, noop]), true);
  assert.equal(validateSocketPacket(["focus:stop", noop]), true);
  assert.equal(validateSocketPacket(["focus:stop"]), true);
  assert.equal(validateSocketPacket(["focus:heartbeat"]), true);
});

test("rate limits expire inactive keys without evicting active budgets", () => {
  let now = 1000;
  const limit = createSocketRateLimiter([{ windowMs: 100, max: 2 }], {clock: () => now, maxKeys: 2});
  assert.equal(limit("a").allowed, true);
  assert.equal(limit("a").allowed, true);
  assert.equal(limit("b").allowed, true);
  assert.equal(limit("c").allowed, false);
  assert.equal(limit("a").allowed, false);
  now += 101;
  assert.equal(limit("c").allowed, true);
  assert.equal(limit("a").allowed, true);
});

// Reference implementation: an intentionally allocation-heavy version of
// the original sliding-window rules. Compare the optimized limiter's whole
// result, including its denial retry timestamp and capacity failures.
function referenceRateLimiter(limits, clock, maxKeys) {
  const histories = new Map();
  const largestWindow = Math.max(...limits.map(limit => limit.windowMs), 0);
  let nextSweep = 0;
  return key => {
    const now = clock();
    if (now >= nextSweep) {
      for (const [id, attempts] of histories) {
        if (now - attempts.at(-1) >= largestWindow) histories.delete(id);
      }
      nextSweep = now + largestWindow;
    }
    const previous = histories.get(key);
    const recent = (previous || []).filter(time => now - time < largestWindow);
    for (const limit of limits) {
      const matching = recent.filter(time => now - time < limit.windowMs);
      if (matching.length >= limit.max) {
        histories.set(key, recent);
        return { allowed: false, retryAfterMs: Math.max(1, limit.windowMs - (now - matching[0])) };
      }
    }
    if (!previous && histories.size >= maxKeys) {
      return { allowed: false, retryAfterMs: Math.max(1, nextSweep - now) };
    }
    histories.set(key, [...recent, now]);
    return { allowed: true, retryAfterMs: 0 };
  };
}

test("socket limiter matches the original burst, sustained and capacity decisions", () => {
  const policies = [
    [{ windowMs: 10_000, max: 80 }, { windowMs: 60_000, max: 300 }],
    [{ windowMs: 60_000, max: 5 }, { windowMs: 10_000, max: 2 }],
    [{ windowMs: 100, max: 2 }],
    [{ windowMs: 20, max: 2 }, { windowMs: 20, max: 3 }, { windowMs: 100, max: 4 }],
    [],
  ];
  let seed = 0x37c01;
  const random = bound => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % bound;
  };
  const steps = [0, 0, 0, 1, 2, 25, 100, 999, 5_000, 9_999, 10_000, 60_000, -10, -5_000];
  let compared = 0;
  for (const limits of policies) {
    for (const maxKeys of [1, 5, 50]) {
      let now = 100_000;
      const clock = () => now;
      const previous = referenceRateLimiter(limits, clock, maxKeys);
      const optimized = createSocketRateLimiter(limits, { clock, maxKeys });
      const check = key => {
        assert.deepEqual(optimized(key), previous(key), `policy=${JSON.stringify(limits)} now=${now} key=${key}`);
        compared++;
      };
      // Hit the actual upper occupancy limits, exact expiry boundaries,
      // repeated denials, and independent/capacity-limited identities.
      for (let burst = 0; burst < 8; burst++) {
        for (let attempt = 0; attempt < 320; attempt++) check("busy");
        check("independent");
        now += 10_000;
      }
      for (let i = 0; i < 4_000; i++) {
        now += steps[random(steps.length)];
        check("user-" + random(12));
      }
    }
  }
  assert.equal(compared, 98_520);
});

test("socket limiter preserves insertion order during a wall-clock rollback", () => {
  let now = 1000;
  const limit = createSocketRateLimiter([{ windowMs: 100, max: 3 }, { windowMs: 500, max: 5 }], {
    clock: () => now,
  });
  assert.equal(limit("key").allowed, true);
  now = 1090;
  assert.equal(limit("key").allowed, true);
  now = 1050;
  assert.equal(limit("key").allowed, true);
  assert.deepEqual(limit("key"), { allowed: false, retryAfterMs: 50 });
  now = 1100;
  assert.equal(limit("key").allowed, true);
  // At 1150, the timestamp 1050 has expired even though 1090 before it
  // has not. A prefix-only prune would retain that stale attempt.
  now = 1150;
  assert.equal(limit("key").allowed, true);
  assert.deepEqual(limit("key"), { allowed: false, retryAfterMs: 40 });

  // The largest window now also expires the middle, out-of-order entry
  // (1050), while retaining 1090 and 1100. It must free two slots.
  now = 1550;
  assert.equal(limit("key").allowed, true);
  assert.equal(limit("key").allowed, true);
  assert.deepEqual(limit("key"), { allowed: false, retryAfterMs: 40 });
});

test("room revocation is canonical; unsent and private hide metadata never leaves the server", () => {
  assert.equal(getGroupRoom(id.toUpperCase()), getGroupRoom(id));
  const calls = [];
  revokeMemberGroupAccess({in: room => ({socketsLeave: target => calls.push([room, target])})}, id.toUpperCase(), "member");
  assert.deepEqual(calls, [["user:member", getGroupRoom(id)]]);
  const db = {_id: msg, message: "text", deletedFor: ["member"], attachments: [{storageKey: "private"}],
    reactions: [{emoji: "👍"}], replyTo: {message: "quote"}, isUnsent: true};
  const safe = publicGroupMessage(db);
  assert.equal(Object.hasOwn(safe, "deletedFor"), false);
  assert.equal(safe.message, null);
  assert.deepEqual(safe.attachments, []);
  assert.deepEqual(safe.reactions, []);
  assert.equal(safe.replyTo, null);
  assert.equal(db.attachments.length, 1, "database cleanup metadata retained");
  assert.equal(db.deletedFor.length, 1);
  assert.equal(publicGroupMessage({...db, isUnsent:false}).message, "text");
});

test("auth inputs are bounded before Firebase verification", () => {
  assert.equal(validAuthToken("example-token"), true);
  for (const value of [null, {}, ["token"], 123, "", "  ", "x".repeat(8193)]) assert.equal(validAuthToken(value), false);
});

test("connection admission checks origin then shares IP budgets across IPv6 addresses", () => {
  const limit = createSocketRateLimiter([{windowMs: 1000, max: 1}]);
  const admit = createSocketAdmission({ limiter: limit, readIp: req => req.ip,
    origin: (origin, cb) => cb(null, origin === "https://allowed.example" || !origin) });
  const call = (origin, ip) => new Promise(resolve => admit({headers:{origin},ip}, (message, allowed) => resolve({message, allowed})));
  return (async () => {
    assert.equal((await call("https://rejected.example", "2001:db8:abcd:1200::1")).allowed, false);
    assert.equal((await call("https://allowed.example", "2001:db8:abcd:1200::1")).allowed, true);
    assert.equal((await call("https://allowed.example", "2001:db8:abcd:1200::2")).allowed, false);
    assert.equal((await call(undefined, "192.0.2.1")).allowed, true);
    assert.equal((await call(undefined, null)).allowed, false);
  })();
});

test("real Socket.IO rejects invalid packets before handlers and denies foreign WebSocket origins", async () => {
  const httpServer = http.createServer();
  const io = new Server(httpServer, {
    allowRequest: createSocketAdmission({ readIp: () => "192.0.2.1", origin: (value, cb) => cb(null, value !== "https://untrusted.example") }),
    maxHttpBufferSize: 32 * 1024,
  });
  let handlerCalls = 0, joinedId;
  io.use((socket, next) => {socket.user = {uid: "isolated-test-user"}; next()});
  io.on("connection", socket => {
    registerSocketInboundProtection(socket);
    socket.on("group:join", (data, ack) => {
      handlerCalls++;
      joinedId = data.groupId;
      ack?.({ok: true});
    });
  });
  const clients = [];
  try {
    await new Promise(resolve => httpServer.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + httpServer.address().port;
    async function connectAs(extraHeaders) {
      const client = connect(url, {transports:["websocket"], extraHeaders, timeout:2000, reconnection:false, forceNew:true});
      clients.push(client);
      return new Promise(resolve => {
        client.once("connect", () => resolve({client, allowed:true}));
        client.once("connect_error", () => resolve({client, allowed:false}));
      });
    }
    assert.equal((await connectAs({Origin:"https://untrusted.example"})).allowed, false);
    const {client, allowed} = await connectAs({Origin:"https://allowed.example"});
    assert.equal(allowed, true);
    const invoke = (...args) => client.timeout(2000).emitWithAck("group:join", ...args);
    assert.equal((await invoke({groupId:{$ne:null}})).ok, false);
    assert.equal((await invoke({groupId:id}, "not-a-callback")).ok, false);
    assert.equal((await invoke({groupId:id.toUpperCase()})).ok, true);
    assert.equal(handlerCalls, 1);
    assert.equal(joinedId, id);
  } finally {
    for (const client of clients) client.disconnect();
    await io.close();
  }
});

test("expiry timer disconnects a socket without waiting for Firebase network rechecks", () => {
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "../config/firebaseAdmin" && parent?.filename?.endsWith("firebaseSocketSessionGuard.js")) return {};
    return originalLoad.call(this, request, parent, isMain);
  };
  let enforceSocketExpiry;
  try { ({enforceSocketExpiry} = require("../utils/firebaseSocketSessionGuard")) }
  finally { Module._load = originalLoad; }
  let disconnected = 0, scheduled, listener, canceled;
  const socket = {data: {firebaseSession: {expiresAt: 2}}, disconnect: () => disconnected++,
    once: (event, cb) => {assert.equal(event, "disconnect"); listener = cb}};
  const timer = {unref(){}};
  assert.equal(enforceSocketExpiry(socket, {clock: () => 1000, schedule: (cb, ms) => {
    assert.equal(ms, 1000); scheduled = cb; return timer;
  }, cancel: value => {canceled = value}}), true);
  scheduled(); assert.equal(disconnected, 1);
  listener(); assert.equal(canceled, timer);
  assert.equal(enforceSocketExpiry(socket, {clock: () => 2000}), false);
  assert.equal(disconnected, 2);
});

test("R2 presigned PUT cryptographically binds approved file size and MIME type", async () => {
  const { S3Client } = require("@aws-sdk/client-s3");
  const fakeClient = new S3Client({region:"auto", endpoint:"https://storage.example.invalid",
    credentials:{accessKeyId:"synthetic-test-key", secretAccessKey:"synthetic-test-secret"}});
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "../config/r2" && parent?.filename?.endsWith("r2Storage.js")) {
      return {r2Client: fakeClient, R2_BUCKET_NAME: "test-bucket"};
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let createUploadUrl, sanitizeFileName, createGroupStorageKey;
  try { ({createUploadUrl, sanitizeFileName, createGroupStorageKey} = require("../services/r2Storage")) }
  finally { Module._load = originalLoad; }
  try {
    for (const name of [".", "..", " .. "]) {
      assert.equal(sanitizeFileName(name), "file");
      assert.ok(createGroupStorageKey("group", name).endsWith("/file"));
    }
    assert.equal(sanitizeFileName("notes.pdf"), "notes.pdf");
    assert.equal(sanitizeFileName(".hidden"), ".hidden");
    const {uploadUrl} = await createUploadUrl({storageKey:"groups/test/document.pdf",mimeType:"application/pdf",size:112});
    const signed = new URL(uploadUrl).searchParams.get("X-Amz-SignedHeaders").split(";");
    assert.ok(signed.includes("content-type"), signed.join(","));
    assert.ok(signed.includes("content-length"), signed.join(","));
    await assert.rejects(createUploadUrl({storageKey:"test",mimeType:"application/pdf",size:25*1024*1024+1}), /Valid upload size/);
    await assert.rejects(createUploadUrl({storageKey:"test",mimeType:"application/pdf",size:1.5}), /Valid upload size/);
  } finally {fakeClient.destroy()}
});

test("authenticated API budget applies across IPs without blocking other accounts", async () => {
  const express = require("express");
  const { authenticatedApiLimiter } = require("../middleware/rateLimiters");
  const { rateLimit } = require("express-rate-limit");
  const app = express();
  app.set("trust proxy", 1);
  // An independent fixture IP ceiling must not mask the tested account quota.
  app.use(rateLimit({ windowMs: 60_000, limit: 1000 }));
  app.get("/private", (req, res, next) => {
    req.user = { uid: req.headers.authorization };
    next();
  }, authenticatedApiLimiter, (req, res) => res.json({ok:true}));
  const server = http.createServer(app);
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const call = (uid, ip) => fetch(base + "/private", {headers:{authorization:uid,"x-forwarded-for":ip}}).then(async r => {
      await r.arrayBuffer();
      return r.status;
    });
    for (let i = 0; i < 360; i++) {
      assert.equal(await call("budget-alice", i%2 ? "192.0.2.10" : "192.0.2.11"), 200);
    }
    assert.equal(await call("budget-alice", "192.0.2.12"), 429);
    assert.equal(await call("budget-bob", "192.0.2.12"), 200);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("live Focus heartbeat is an authenticated write-only update without upsert", async () => {
  // Exercise the actual registered event without requiring MongoDB or R2
  // credentials. The real database command/reply is tested separately in CI.
  const LiveSession = require("../models/social/LiveSession");
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "../services/r2Storage" && parent?.filename?.endsWith("liveStudySocket.js")) {
      return { deleteStoredObject: async () => {} };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let register;
  try { register = require("../socket/liveStudySocket"); }
  finally { Module._load = originalLoad; }

  const originalUpdate = LiveSession.updateOne;
  const originalReadUpdate = LiveSession.findOneAndUpdate;
  const commands = [];
  LiveSession.updateOne = async (...args) => {
    commands.push(args);
    return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
  };
  LiveSession.findOneAndUpdate = async () => assert.fail("heartbeat must not fetch a document");
  try {
    const handlers = new Map();
    const socket = { user: { uid: "authenticated-heartbeat-owner" }, on: (event, handler) => handlers.set(event, handler) };
    register({}, socket);
    const start = Date.now();
    await handlers.get("focus:heartbeat")();
    assert.equal(commands.length, 1);
    const [filter, update, options] = commands[0];
    assert.deepEqual(filter, { userId: socket.user.uid });
    assert.deepEqual(Object.keys(update), ["lastSeenAt"]);
    assert(update.lastSeenAt instanceof Date);
    assert(update.lastSeenAt.getTime() >= start && update.lastSeenAt.getTime() <= Date.now());
    assert.notEqual(options?.upsert, true);
  } finally {
    LiveSession.updateOne = originalUpdate;
    LiveSession.findOneAndUpdate = originalReadUpdate;
  }
});

test("typing and reaction events read only the current membership profile without hydration", async () => {
  const GroupMember = require("../models/social/GroupMember");
  const GroupMessage = require("../models/social/GroupMessage");
  const registerTyping = require("../socket/groupTypingSocket");
  const registerReaction = require("../socket/groupReactionSocket");
  const originalMemberLookup = GroupMember.findOne;
  const originalMessageLookup = GroupMessage.findOne;
  const lookups = [];
  let member = {}; // Legacy profile with both optional fields absent.
  let messageReads = 0;
  const message = {
    _id: msg, groupId: id, reactions: [], isUnsent: false,
    save: async () => {},
  };
  GroupMember.findOne = function(filter) {
    const query = originalMemberLookup.call(this, filter);
    query.exec = async () => {
      lookups.push({
        filter: query.getFilter(), projection: query.projection(), lean: query.mongooseOptions().lean,
      });
      return member;
    };
    return query;
  };
  GroupMessage.findOne = filter => {
    const query = originalMessageLookup.call(GroupMessage, filter);
    query.exec = async () => {
      messageReads++;
      assert.deepEqual(query.getFilter(), { _id: msg, groupId: id, deletedFor: { $ne: "typing-test-member" } });
      assert.deepEqual(query.projection(), { _id: 1, groupId: 1, isUnsent: 1, reactions: 1, __v: 1 });
      assert.equal(query.mongooseOptions().lean, undefined);
      return message;
    };
    return query;
  };
  try {
    const handlers = new Map(), updates = [];
    const broadcaster = { emit: (event, update) => updates.push({ event, update }) };
    const socket = {
      connected: true,
      user: { uid: "typing-test-member", name: "Fallback name", picture: "https://example.invalid/fallback.png" },
      on: (event, handler) => handlers.set(event, handler),
      to: () => broadcaster, join: () => {},
    };
    registerTyping({}, socket);
    registerReaction({ to: () => broadcaster }, socket);
    const invoke = async (event, data = {}) => {
      let ack;
      await handlers.get(event)({ groupId: id, ...data }, result => { ack = result; });
      return ack;
    };
    assert.equal((await invoke("group:typing:start")).ok, true);
    assert.equal(updates[0].update.displayName, socket.user.name);
    assert.equal(updates[0].update.picture, socket.user.picture);
    assert.equal((await invoke("group:typing:start")).ok, true);
    assert.equal(updates.length, 1, "duplicate start is not broadcast");
    assert.equal((await invoke("group:typing:stop")).ok, true);
    assert.equal(updates[1].update.isTyping, false);
    const added = await invoke("group:message:reaction-toggle", { messageId: msg, emoji: "👍" });
    assert.equal(added.ok, true);
    assert.equal(added.update.reactions[0].displayName, socket.user.name);
    assert.equal(added.update.reactions[0].picture, socket.user.picture);

    // Membership is not cached: revocation stops both handlers.
    member = null;
    assert.equal((await invoke("group:typing:start")).ok, false);
    assert.equal((await invoke("group:typing:stop")).ok, false);
    assert.equal((await invoke("group:message:reaction-toggle", { messageId: msg, emoji: "👍" })).ok, false);
    assert.equal(messageReads, 1);
    assert.equal(updates.length, 3);
    assert.equal(lookups.length, 7);
    for (const lookup of lookups) assert.deepEqual(lookup, {
      filter: { groupId: id, userId: socket.user.uid },
      projection: { _id: 0, displayName: 1, picture: 1 },
      lean: true,
    });
  } finally {
    GroupMember.findOne = originalMemberLookup;
    GroupMessage.findOne = originalMessageLookup;
  }
});

test("projected reaction documents preserve Mongoose add/remove update and version semantics", async () => {
  const { Types } = require("mongoose");
  const GroupMessage = require("../models/social/GroupMessage");
  const raw = {
    _id: new Types.ObjectId(), __v: 2, groupId: new Types.ObjectId(),
    userId: "synthetic-author", message: "test", displayName: null, picture: null,
    isUnsent: false, attachments: [], replyTo: null, deletedFor: [], editedAt: null,
    unsentAt: null, createdAt: new Date(0), updatedAt: new Date(0),
  };
  const projection = { _id: 1, groupId: 1, isUnsent: 1, reactions: 1, __v: 1 };
  const reaction = { emoji: "👍", userId: "synthetic-peer", reactedAt: new Date(0) };
  const commands = [];
  const original = GroupMessage.collection.updateOne;
  GroupMessage.collection.updateOne = async (filter, update) => {
    // Compare the real Mongoose save commands; normalize the generated time.
    assert(update.$set.updatedAt instanceof Date);
    const snapshot = JSON.parse(JSON.stringify({ filter, update }));
    delete snapshot.update.$set.updatedAt;
    if (!Object.keys(snapshot.update.$set).length) delete snapshot.update.$set;
    commands.push(snapshot);
    return { matchedCount: 1, modifiedCount: 1 };
  };
  try {
    for (const add of [true, false]) {
      const source = { ...raw, reactions: add ? [] : [{ ...reaction, displayName: null, picture: null }] };
      const selected = Object.fromEntries(Object.keys(projection).map(key => [key, source[key]]));
      for (const doc of [GroupMessage.hydrate(source), GroupMessage.hydrate(selected, projection)]) {
        if (add) doc.reactions.push(reaction);
        else doc.reactions.splice(0, 1);
        await doc.save();
      }
      assert.deepEqual(commands[0], commands[1], "projection changed the write or version filter");
      assert.equal(commands[1].update.$inc.__v, 1);
      if (!add) assert.equal(commands[1].filter.__v, 2);
      commands.length = 0;
    }
  } finally {
    GroupMessage.collection.updateOne = original;
  }
});

test("typing applies the newest received intent even when membership reads finish backwards", async () => {
  const GroupMember = require("../models/social/GroupMember");
  const register = require("../socket/groupTypingSocket");
  const original = GroupMember.findOne;
  const reads = [], handlers = new Map(), updates = [], joined = [];
  GroupMember.findOne = filter => ({ select: () => ({ lean: () => new Promise(resolve => reads.push({ filter, resolve })) }) });
  const socket = {
    connected: true,
    user: { uid: "typing-race" }, on: (event, handler) => handlers.set(event, handler),
    to: () => ({ emit: (_, update) => updates.push(update) }), join: room => joined.push(room),
  };
  try {
    register({}, socket);
    const invoke = (action, groupId = id) => new Promise(resolve => handlers.get("group:typing:" + action)({ groupId }, resolve));
    const finish = i => reads[i].resolve({ displayName: "Student" });
    const firstStart = invoke("start"), firstStop = invoke("stop");
    finish(1); assert.equal((await firstStop).ok, true);
    finish(0); assert.equal((await firstStart).ok, true);
    assert.equal(updates.length, 0); assert.equal(joined.length, 0);

    const start = invoke("start"); finish(2); await start;
    const staleStop = invoke("stop"), newerStart = invoke("start");
    finish(4); await newerStart; finish(3); await staleStop;
    assert.deepEqual(updates.map(u => u.isTyping), [true]);

    // Different groups keep independent intents; a disconnect cancels pending
    // starts and removes the already-announced group.
    const other = invoke("start", msg);
    const finalStop = invoke("stop"); finish(6); await finalStop;
    assert.deepEqual(updates.map(u => u.isTyping), [true, false]);
    const finalStart = invoke("start"); finish(7); await finalStart;
    handlers.get("disconnecting")(); finish(5); await other;
    assert.deepEqual(updates.map(u => [u.groupId, u.isTyping]), [[id, true], [id, false], [id, true], [id, false]]);
    assert(reads.every(read => read.filter.userId === socket.user.uid));
  } finally { GroupMember.findOne = original; }
});

test("read receipts compare-and-set across tabs, retry conflicts, and preserve monotonic readAt", async () => {
  const { advanceGroupReadReceipt } = require("../utils/groupReadReceipt");
  const user = { uid: "reader", name: "Reader" };
  const ids = ["507f1f77bcf86cd799439020", "507f1f77bcf86cd799439021", "507f1f77bcf86cd799439022"];
  const rows = ids.map((id, index) => ({ _id: id, createdAt: new Date(1000 + index * 1000) }));
  let stored = { _id: msg, groupId: id, userId: user.uid, lastReadMessageId: ids[0], lastReadAt: new Date(5000) };
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let hold = true, lost = 0, reads = 0, writes = 0;
  const GroupMember = {
    async findOne(filter) {
      assert.deepEqual(filter, { groupId: id, userId: user.uid });
      reads++; return stored ? { ...stored } : null;
    },
    async updateOne(filter, change) {
      assert.equal(filter._id, msg);
      assert.equal(filter.groupId, id);
      assert.equal(filter.userId, user.uid);
      writes++;
      if (hold && change.$set.lastReadMessageId === ids[1]) { entered(); await gate; }
      if (!stored || stored.lastReadMessageId !== filter.lastReadMessageId ||
          Number(stored.lastReadAt) !== Number(filter.lastReadAt)) {
        lost++; return { matchedCount: 0 };
      }
      stored = { ...stored, ...change.$set };
      return { matchedCount: 1 };
    },
  };
  const GroupMessage = {
    find(filter) {
      assert.equal(filter.groupId, id);
      assert(filter._id.$in.length <= 2);
      return { select: projection => {
        assert.deepEqual(projection, { _id: 1, createdAt: 1 });
        return { lean: async () => rows.filter(row => filter._id.$in.map(value => String(value).toLowerCase()).includes(row._id)) };
      }};
    },
  };
  const read = messageId => advanceGroupReadReceipt({ groupId: id, messageId, user }, { GroupMember, GroupMessage, now: () => 4000 });
  const older = read(ids[1]); await waiting;
  const newer = await read(ids[2].toUpperCase());
  release(); hold = false;
  assert.equal(newer.advanced, true);
  assert.equal(newer.receipt.messageId, ids[2]);
  assert.equal(newer.receipt.readAt.getTime(), 5001, "receipt order must survive clock rollback");
  const stale = await older;
  assert.deepEqual(stale, { ...newer, advanced: false });
  assert.equal(stored.lastReadMessageId, ids[2]);
  assert.equal(lost, 1);
  assert.equal(reads, 3);
  assert.equal(writes, 2);
  assert.deepEqual(await read(ids[2]), { ...newer, advanced: false });
  assert.equal(writes, 2, "duplicate read must not rewrite readAt");
  assert.equal((await read("507f1f77bcf86cd799439099")).ok, false);

  // A membership removed before the conditional write cannot be recreated.
  stored.lastReadMessageId = ids[0];
  GroupMember.updateOne = async () => { stored = null; return { matchedCount: 0 }; };
  assert.deepEqual(await read(ids[1]), { ok: false, message: "You are not a member of this group" });

  // Bound retry work when a pathological competing write wins every attempt.
  stored = { _id: msg, groupId: id, userId: user.uid, lastReadMessageId: ids[0], lastReadAt: new Date(5000) };
  let attempts = 0;
  GroupMember.updateOne = async () => { attempts++; return { matchedCount: 0 }; };
  assert.equal((await read(ids[1])).ok, false);
  assert.equal(attempts, 4);
});


test("revocation invalidates in-flight group subscriptions and private replies on real sockets", async t => {
  const GroupMember = require("../models/social/GroupMember");
  const GroupMessage = require("../models/social/GroupMessage");
  const LiveSession = require("../models/social/LiveSession");
  const load = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "../services/r2Storage" && parent?.filename?.endsWith("liveStudySocket.js")) {
      return { deleteStoredObject: async () => {} };
    }
    return load.call(this, request, parent, isMain);
  };
  let registerLive;
  try { registerLive = require("../socket/liveStudySocket"); }
  finally { Module._load = load; }
  const registerTyping = require("../socket/groupTypingSocket");
  const registerReaction = require("../socket/groupReactionSocket");
  const originals = [];
  const replace = (model, method, value) => {
    originals.push([model, method, model[method]]);
    model[method] = value;
  };
  const deferred = () => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
  };
  let pause = null;
  const stages = [];
  const stage = (name, result) => {
    stages.push(name);
    if (pause?.name !== name) return Promise.resolve(result);
    const blocked = pause;
    pause = null;
    blocked.started.resolve();
    return blocked.release.promise.then(() => result);
  };
  const query = promise => ({
    select() { return this; },
    sort() { return this; },
    lean() { return promise; },
    then(resolve, reject) { return promise.then(resolve, reject); },
  });
  replace(GroupMember, "findOne", filter => query(stage("membership", {
    _id: msg, ...filter, displayName: "Synthetic student", lastReadMessageId: null,
  })));
  replace(GroupMember, "updateOne", () => stage("read write", { matchedCount: 1 }));
  replace(GroupMessage, "find", () => query(Promise.resolve([{ _id: msg, createdAt: new Date(1) }])));
  replace(GroupMessage, "findOne", () => query(Promise.resolve({
    _id: msg, groupId: id, reactions: [], isUnsent: false,
    save: () => stage("reaction write"),
  })));
  replace(GroupMessage, "create", fields => stage("message write", { _id: msg, ...fields }));
  replace(LiveSession, "find", () => query(stage("live roster", [{ userId: "synthetic-peer", groupId: id }])));
  replace(LiveSession, "findOne", async () => null);
  replace(LiveSession, "findOneAndUpdate", () => stage("focus write", { userId: "synthetic-student", groupId: id }));

  const server = http.createServer();
  const io = new Server(server);
  const clients = [];
  io.use((socket, next) => { socket.user = { uid: socket.handshake.auth.uid }; next(); });
  io.on("connection", socket => {
    socket.join(getAuthenticatedUserRoom(socket.user.uid));
    registerSocketInboundProtection(socket);
    registerLive(io, socket); registerTyping(io, socket); registerReaction(io, socket);
  });
  // Use a server-initiated barrier instead of an unvalidated client event.
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const client of clients) client.disconnect();
    await new Promise(resolve => io.close(resolve));
    for (const [model, method, original] of originals) model[method] = original;
  });
  async function open(uid) {
    const client = connect("http://127.0.0.1:" + server.address().port, {
      auth: { uid }, transports: ["websocket"], reconnection: false, forceNew: true,
    });
    clients.push(client);
    await new Promise((resolve, reject) => { client.once("connect", resolve); client.once("connect_error", reject); });
    return client;
  }
  const room = getGroupRoom(id);
  const cases = [
    ["group:join", {}, "membership"],
    ["group:join", {}, "live roster"],
    ["group:typing:start", {}, "membership"],
    ["group:typing:stop", {}, "membership"],
    ["group:message:send", { message: "synthetic" }, "membership"],
    ["group:message:send", { message: "synthetic" }, "message write"],
    ["group:message:reaction-toggle", { messageId: msg, emoji: "👍" }, "membership"],
    ["group:message:reaction-toggle", { messageId: msg, emoji: "👍" }, "reaction write"],
    ["group:message:read", { messageId: msg }, "membership"],
    ["group:message:read", { messageId: msg }, "read write"],
    ["focus:start", {}, "membership"],
    ["focus:start", {}, "focus write"],
    ["group:join", {}, "membership", true],
    ["group:typing:start", {}, "membership", true],
  ];
  for (const [index, [name, payload, boundary, deleted]] of cases.entries()) {
    await t.test(name + " / " + boundary + (deleted ? " / deleted group" : ""), async () => {
      const uid = "revocation-race-" + index;
      const client = await open(uid);
      const otherTab = await open(uid);
      const peer = await open("revocation-peer-" + index);
      const socket = io.sockets.sockets.get(client.id);
      const sibling = io.sockets.sockets.get(otherTab.id);
      const authorizedPeer = io.sockets.sockets.get(peer.id);
      for (const target of [socket, sibling, authorizedPeer]) target.join(room);
      socket.join(getGroupRoom(msg)); // unrelated group must survive member removal
      const rosters = [], packets = [];
      client.on("focus:live-users", value => rosters.push(value));
      client.on("synthetic-private-group-packet", value => packets.push(value));
      const blocked = { name: boundary, started: deferred(), release: deferred() };
      pause = blocked;
      stages.length = 0;
      const pending = client.timeout(3000).emitWithAck(name, { groupId: id, ...payload });
      try {
        await Promise.race([blocked.started.promise, new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error("Did not reach " + boundary)), 1500);
          timer.unref();
        })]);
        if (deleted) revokeDeletedGroupAccess(io, id.toUpperCase());
        else revokeMemberGroupAccess(io, id.toUpperCase(), uid);
        assert.equal(socket.rooms.has(room), false);
        assert.equal(sibling.rooms.has(room), false);
        assert.equal(authorizedPeer.rooms.has(room), !deleted);
        assert.equal(socket.rooms.has(getGroupRoom(msg)), true);
        blocked.release.resolve();
        const ack = await pending;
        assert.equal(socket.rooms.has(room), false, "stale operation must not restore broadcast access");
        assert.equal(ack.ok, false, "revoked caller must not receive a successful private reply");
        assert.equal(rosters.length, 0, "revocation must suppress a directly addressed roster");
        if (boundary === "membership") assert.equal(stages.some(name => name.endsWith("write")), false, "do not start a write after access ends");
        io.to(room).emit("synthetic-private-group-packet", { private: true });
        client.once("synthetic-barrier", ack => ack());
        await socket.timeout(1000).emitWithAck("synthetic-barrier");
        assert.deepEqual(packets, []);
        // A fresh, successful membership lookup (e.g. a legitimate rejoin)
        // must not be permanently blocked by the old revocation.
        if (!deleted) {
          assert.equal((await client.timeout(3000).emitWithAck("group:join", { groupId: id })).ok, true);
          assert.equal(socket.rooms.has(room), true);
        }
      } finally {
        blocked.release.resolve();
        await pending.catch(() => {});
        for (const target of [client, otherTab, peer]) target.disconnect();
      }
    });
  }
});


test("pending access is scoped to the revoked account, group and server, including all tabs", async () => {
  const createServer = () => ({ in: () => ({ socketsLeave() {}, disconnectSockets() {} }) });
  const io = createServer(), otherIo = createServer();
  function begin(server, uid, groupId) {
    const socket = { connected: true, user: { uid }, on(_, handler) { this.handler = handler; } };
    let release, reply;
    registerGroupAccessHandler(server, socket, "synthetic", async (_data, ack, isCurrent) => {
      await new Promise(resolve => { release = resolve; });
      ack({ ok: isCurrent(), privateValue: "synthetic" });
    });
    const done = socket.handler({ groupId }, value => { reply = value; });
    return { socket, async finish() { release(); await done; return reply; } };
  }
  const tab1 = begin(io, "member", id), tab2 = begin(io, "member", id);
  const otherGroup = begin(io, "member", msg), otherMember = begin(io, "peer", id);
  const otherServer = begin(otherIo, "member", id);
  revokeMemberGroupAccess(io, id, "member");
  for (const tab of [tab1, tab2]) {
    assert.deepEqual(await tab.finish(), { ok: false, message: "Your group access ended." });
  }
  for (const unaffected of [otherGroup, otherMember, otherServer]) {
    assert.deepEqual(await unaffected.finish(), { ok: true, privateValue: "synthetic" });
  }
  const fresh = begin(io, "member", id);
  assert.equal((await fresh.finish()).ok, true, "a completed revocation must not poison future membership checks");

  const accountOne = begin(io, "member", id), accountTwo = begin(io, "member", msg);
  const remains = begin(io, "peer", id);
  disconnectAccountSockets(io, "member");
  for (const revoked of [accountOne, accountTwo]) assert.equal((await revoked.finish()).ok, false);
  assert.equal((await remains.finish()).ok, true);

  const closed = begin(io, "peer", id);
  closed.socket.connected = false;
  assert.deepEqual(await closed.finish(), { ok: false, message: "Your group access ended." });
});

test("stop a revoked read receipt before database lookup", async () => {
  const { advanceGroupReadReceipt } = require("../utils/groupReadReceipt");
  let reads = 0;
  const models = { GroupMember: { findOne() { reads++; } }, GroupMessage: { find() { reads++; } }, isCurrent: () => false };
  const result = await advanceGroupReadReceipt({ groupId: "g", messageId: "m", user: { uid: "u" } }, models);
  assert.equal(result.ok, false);
  assert.match(result.message, /access ended/);
  assert.equal(reads, 0);
});

test("do not extend the rate-limit window with denied attempts", async () => {
  const { createSocketRateLimiter } = require("../utils/socketRateLimiter");
  let at = 0;
  const check = createSocketRateLimiter([{ max: 1, windowMs: 1000 }], { clock: () => at });
  assert.equal(check("u").allowed, true);
  for (at of [1, 500, 999]) assert.equal(check("u").allowed, false);
  at = 1000; assert.equal(check("u").allowed, true);
});

test("deny unavailable client addresses before opening connection budgets", async () => {
  let charged=0;
  const admit=createSocketAdmission({origin:(_value,cb)=>cb(null,true),readIp:()=>null,limiter:()=>{charged++;return{allowed:true}}});
  const result=await new Promise(resolve=>admit({headers:{}},(error,allowed)=>resolve({error,allowed})));
  assert.equal(result.allowed,false);assert.match(result.error,/origin unavailable/);assert.equal(charged,0);
});
