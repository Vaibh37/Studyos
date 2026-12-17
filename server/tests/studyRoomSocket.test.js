const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { Server } = require("socket.io");
const { io: connect } = require("../../client/node_modules/socket.io-client");
const { createStudyRoomPresence } = require("../socket/studyRoomSocket");
const { registerSocketInboundProtection } = require("../utils/socketInboundProtection");
const { validateSocketPacket } = require("../utils/socketEventValidation");
const { revokeMemberGroupAccess, revokeDeletedGroupAccess, getAuthenticatedUserRoom } = require("../utils/groupRoomAccess");

const GROUP = "507f1f77bcf86cd799439011";
const PRIVATE = `group:${GROUP}`;
const PUBLIC = "public:quiet";
const data = (roomId = PUBLIC, status = "idle", subject = "") => ({ roomId, status, subject });
const event = (socket, name) => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => { socket.off(name, listener); reject(new Error("Missing " + name)); }, 2500);
  function listener(value) { clearTimeout(timeout); resolve(value); }
  socket.once(name, listener);
});
const request = (socket, name, payload) => socket.timeout(3000).emitWithAck(name, payload);

test("room packets accept only bounded primitive fields and known room identifiers", () => {
  assert.equal(validateSocketPacket(["study-room:join", data()]), true);
  assert.equal(validateSocketPacket(["study-room:join", data(PRIVATE, "paused")]), true);
  for (const payload of [
    data("public:unknown"), data("group:invalid"), data(PUBLIC, "online"),
    data(PUBLIC, "running", "x".repeat(81)), { ...data(), uid: "other" },
    { ...data(), elapsedMs: 999999 }, { ...data(), roomId: { $ne: null } },
    { ...data(), subject: [] },
  ]) assert.equal(validateSocketPacket(["study-room:join", payload]), false);
  assert.equal(validateSocketPacket(["study-room:leave", { roomId: PUBLIC }]), true);
});

test("real room sockets: live state, server time, private authorization, deduplication, leave, reconnect and revocation", async t => {
  let clock = 100_000;
  const srv = http.createServer();
  const io = new Server(srv);
  const clients = [];
  const allowed = new Set(["room-alice", "room-bob"]);
  const manager = createStudyRoomPresence(io, {
    clock: () => clock,
    membership: async (id, uid) => id === GROUP && allowed.has(uid) ? { displayName: uid + " name" } : null,
  });
  io.studyRoomPresence = manager;
  io.use((socket, next) => { socket.user = { uid: socket.handshake.auth.uid, name: socket.handshake.auth.uid, email: "private@test.invalid" }; next(); });
  io.on("connection", socket => {
    socket.join(getAuthenticatedUserRoom(socket.user.uid));
    registerSocketInboundProtection(socket);
    manager.register(socket);
  });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  t.after(async () => { for (const socket of clients) socket.disconnect(); await new Promise(resolve => io.close(resolve)); });
  async function open(uid) {
    const socket = connect(`http://127.0.0.1:${srv.address().port}`, { auth: {uid}, transports: ["websocket"], forceNew: true });
    clients.push(socket);
    await event(socket, "connect");
    return socket;
  }
  const [alice, bob, stranger] = await Promise.all(["room-alice", "room-bob", "room-stranger"].map(open));
  assert.equal((await request(stranger, "study-room:join", data(PRIVATE))).ok, false);
  assert.equal((await request(stranger, "study-room:state", data(PUBLIC, "running"))).ok, false);
  const initial = await request(alice, "study-room:join", data());
  assert.equal(initial.ok, true);
  assert.equal(initial.participants.length, 1);
  assert.equal(initial.participants[0].name, "room-alice");
  assert.equal(Object.hasOwn(initial.participants[0], "uid"), false);
  assert.equal(Object.hasOwn(initial.participants[0], "email"), false);
  const newArrival = event(alice, "study-room:snapshot");
  const bobJoin = await request(bob, "study-room:join", data(PUBLIC, "running", "Math"));
  assert.equal(bobJoin.participants.length, 2);
  assert.equal((await newArrival).participants.length, 2);
  clock += 12_000;
  const pause = event(alice, "study-room:snapshot");
  assert.equal((await request(bob, "study-room:state", data(PUBLIC, "paused", "Math"))).ok, true);
  let snapshot = await pause;
  let member = snapshot.participants.find(p => p.id === bobJoin.participantId);
  assert.equal(member.elapsedMs, 12_000);
  assert.equal(member.startedAt, null);
  assert.equal(member.status, "paused");
  clock += 5_000;
  const resume = event(alice, "study-room:snapshot");
  await request(bob, "study-room:state", data(PUBLIC, "running", ""));
  member = (await resume).participants.find(p => p.id === bobJoin.participantId);
  assert.equal(member.startedAt, clock);
  assert.equal(member.elapsedMs, 12_000);
  assert.equal(member.subject, "");
  clock += 2_000;
  const bobTab = await open("room-bob");
  const removed = event(bob, "study-room:removed");
  const duplicate = await request(bobTab, "study-room:join", data(PUBLIC, "running"));
  assert.equal((await removed).roomId, PUBLIC);
  assert.equal(duplicate.participants.length, 2);
  assert.equal(duplicate.participantId, bobJoin.participantId);
  assert.equal(duplicate.participants.find(p => p.id === bobJoin.participantId).elapsedMs, 14_000);
  assert.equal((await request(bob, "study-room:state", data(PUBLIC, "idle"))).ok, false);
  const leave = event(alice, "study-room:snapshot");
  await request(bobTab, "study-room:leave", { roomId: PUBLIC });
  assert.equal((await leave).participants.length, 1);
  clock += 11_000;
  const reconnect = await request(bobTab, "study-room:join", data(PUBLIC, "running"));
  assert.equal(reconnect.participants.length, 2);
  const disconnect = event(alice, "study-room:snapshot");
  clock += 3500;
  bobTab.disconnect();
  assert.equal((await disconnect).participants.length, 1);
  clock += 11_000;
  bobTab.connect();
  await event(bobTab, "connect");
  const rejoined = await request(bobTab, "study-room:join", data(PUBLIC, "running"));
  assert.equal(rejoined.participants.length, 2);
  assert.equal(rejoined.participantId, reconnect.participantId);
  assert.equal(rejoined.participants.find(p => p.id === rejoined.participantId).elapsedMs, 3500);
  clock += 2500;
  const finished = event(alice, "study-room:snapshot");
  await request(bobTab, "study-room:state", data(PUBLIC, "idle"));
  const completed = (await finished).participants.find(p => p.id === rejoined.participantId);
  assert.equal(completed.elapsedMs, 6000);
  assert.equal(completed.startedAt, null);


  // A distinct room cannot receive public snapshots or join without membership.
  const privateAlice = await request(alice, "study-room:join", data(PRIVATE, "running"));
  assert.equal(privateAlice.participants.length, 1);
  assert.equal((await request(bobTab, "study-room:join", data(PRIVATE))).participants.length, 2);
  assert.equal((await request(stranger, "study-room:join", data(PRIVATE))).ok, false);
  const revoked = event(bobTab, "study-room:removed");
  allowed.delete("room-bob");
  revokeMemberGroupAccess(io, GROUP, "room-bob");
  assert.equal((await revoked).roomId, PRIVATE);
  assert.equal((await request(bobTab, "study-room:state", data(PRIVATE, "running"))).ok, false);
  const deleted = event(alice, "study-room:removed");
  revokeDeletedGroupAccess(io, GROUP);
  assert.equal((await deleted).roomId, PRIVATE);
  assert.equal((await request(alice, "study-room:state", data(PRIVATE, "running"))).ok, false);
});

test("live room directory reveals only aggregate occupancy, checks private membership and revokes subscriptions", async t => {
  const srv = http.createServer();
  const io = new Server(srv);
  const clients = [];
  const memberIds = new Set(["directory-alice", "directory-bob"]);
  const manager = createStudyRoomPresence(io, {
    membership: async (id, uid) => id === GROUP && memberIds.has(uid) ? { displayName: uid } : null,
    directoryMembership: async (ids, uid) => memberIds.has(uid) ? ids.filter(id => id === GROUP) : [],
  });
  io.studyRoomPresence = manager;
  io.use((socket,next) => { socket.user={uid:socket.handshake.auth.uid,name:socket.handshake.auth.uid};next(); });
  io.on("connection",socket => {
    socket.join(getAuthenticatedUserRoom(socket.user.uid));
    registerSocketInboundProtection(socket);
    manager.register(socket);
  });
  await new Promise(resolve=>srv.listen(0,"127.0.0.1",resolve));
  t.after(async()=>{for(const socket of clients)socket.disconnect();await new Promise(resolve=>io.close(resolve));});
  async function open(uid) {
    const socket=connect(`http://127.0.0.1:${srv.address().port}`,{auth:{uid},transports:["websocket"],forceNew:true});
    clients.push(socket);await event(socket,"connect");return socket;
  }
  const [alice,bob,stranger]=await Promise.all(["directory-alice","directory-bob","directory-stranger"].map(open));
  const subscribed=await request(alice,"study-room:directory:subscribe",{groupIds:[GROUP]});
  assert.equal(subscribed.ok,true);
  assert.equal(subscribed.rooms.length,5);
  assert.equal(subscribed.rooms.find(x=>x.roomId===PRIVATE).total,0);
  const denied=await request(stranger,"study-room:directory:subscribe",{groupIds:[GROUP]});
  assert.equal(denied.rooms.length,4);
  assert.equal(denied.rooms.some(x=>x.roomId===PRIVATE),false);
  assert.equal(validateSocketPacket(["study-room:directory:subscribe",{groupIds:[{$ne:null}]}]),false);
  assert.equal(validateSocketPacket(["study-room:directory:subscribe",{groupIds:Array(101).fill(GROUP)}]),false);
  let leaked=0;
  stranger.on("study-room:occupancy",summary=>{if(summary.roomId===PRIVATE)leaked++;});
  const change=event(alice,"study-room:occupancy");
  await request(bob,"study-room:join",data(PRIVATE,"running","Private topic"));
  const summary=await change;
  assert.deepEqual(summary,{roomId:PRIVATE,total:1,studying:1,capacity:200});
  const pause=event(alice,"study-room:occupancy");
  await request(bob,"study-room:state",data(PRIVATE,"paused","Private topic"));
  assert.equal((await pause).studying,0);
  const revoked=event(alice,"study-room:occupancy:removed");
  memberIds.delete("directory-alice");
  revokeMemberGroupAccess(io,GROUP,"directory-alice");
  assert.equal((await revoked).roomId,PRIVATE);
  let afterRevocation=0;
  alice.on("study-room:occupancy",s=>{if(s.roomId===PRIVATE)afterRevocation++;});
  await request(bob,"study-room:state",data(PRIVATE,"running","Private topic"));
  const publicChange=event(stranger,"study-room:occupancy");
  await request(bob,"study-room:join",data(PUBLIC,"running","Public topic"));
  assert.deepEqual(await publicChange,{roomId:PUBLIC,total:1,studying:1,capacity:200});
  assert.equal(leaked,0);
  assert.equal(afterRevocation,0);
  await request(stranger,"study-room:directory:unsubscribe",{});
  let afterUnsubscribe=0;stranger.on("study-room:occupancy",()=>afterUnsubscribe++);
  await request(bob,"study-room:state",data(PUBLIC,"paused"));
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(afterUnsubscribe,0);
});

test("living desks: unlock checks, private progress, recipient-only reactions, cooldown, verified milestones", async t => {
  const { DESK_DEFAULT } = require("../utils/studyDesk");
  let clock = 100_000;
  const counts = { "desk-a": 0, "desk-b": 10, "desk-c": 0 };
  const server = http.createServer();
  const io = new Server(server);
  const clients = [];
  const manager = createStudyRoomPresence(io, { clock: () => clock, loadProgress: async uid => counts[uid] || 0 });
  io.use((socket, next) => { socket.user = { uid: socket.handshake.auth.uid, name: socket.handshake.auth.uid }; next(); });
  io.on("connection", socket => { registerSocketInboundProtection(socket); manager.register(socket); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { for (const client of clients) client.disconnect(); await new Promise(resolve => io.close(resolve)); });
  async function open(uid) {
    const client = connect(`http://127.0.0.1:${server.address().port}`, { auth: { uid }, transports: ["websocket"], forceNew: true });
    clients.push(client); await event(client, "connect"); return client;
  }
  const [a, b, c] = await Promise.all(["desk-a", "desk-b", "desk-c"].map(open));
  const aj = await request(a, "study-room:join", data());
  const bj = await request(b, "study-room:join", data());
  const cj = await request(c, "study-room:join", data("public:night"));
  assert.equal(aj.deskProgress, 0);
  assert.equal(bj.deskProgress, 10);
  assert(bj.participants.every(p => !Object.hasOwn(p, "deskProgress") && !Object.hasOwn(p, "progress")));
  const desk = { roomId: PUBLIC, ...DESK_DEFAULT, activity: "typing", lamp: "round", accessory: "bonsai", encouragement: true };
  assert.equal(validateSocketPacket(["study-room:desk", { ...desk, accessory: { $ne: null } }]), false);
  assert.equal(validateSocketPacket(["study-room:desk", { ...desk, progress: 10 }]), false);
  assert.equal(validateSocketPacket(["study-room:encourage", { roomId: PUBLIC, participantId: bj.participantId, kind: "<script>" }]), false);
  const received = event(b, "study-room:snapshot");
  const ar = await request(a, "study-room:desk", desk);
  assert.equal(ar.desk.accessory, "books");
  assert.equal((await received).participants.find(p => p.id === aj.participantId).desk.activity, "typing");
  const encourage = (sock, participantId, kind = "wave") => request(sock, "study-room:encourage", { roomId: PUBLIC, participantId, kind });
  assert.equal((await encourage(a, bj.participantId)).ok, false, "B has not opted in");
  assert.equal((await encourage(a, cj.participantId)).ok, false, "Cross-room target");
  const br = await request(b, "study-room:desk", desk);
  assert.equal(br.desk.accessory, "bonsai");
  let leaked = false;
  c.on("study-room:encouragement", () => { leaked = true; });
  const incoming = event(a, "study-room:encouragement");
  b.on("study-room:encouragement", () => { leaked = true; });
  assert.equal((await encourage(b, aj.participantId, "thumb")).ok, true);
  assert.equal((await incoming).kind, "thumb");
  assert.equal((await encourage(b, aj.participantId)).ok, false, "Recipient cooldown");
  assert.equal(leaked, false);
  counts["desk-a"] = 3;
  const unlocked = event(a, "study-room:desk-progress");
  const celebration = event(b, "study-room:milestone");
  manager.recordSavedSession("desk-a", 1200);
  assert.equal((await unlocked).progress, 3);
  assert.equal((await celebration).participantId, aj.participantId);
  const plant = await request(a, "study-room:desk", { ...desk, accessory: "plant" });
  assert.equal(plant.desk.accessory, "plant");
  counts["desk-a"] = 0;
  const downgraded = event(a, "study-room:desk-progress");
  await manager.refreshProgress("desk-a");
  assert.equal((await downgraded).progress, 0);
  assert.equal((await request(a, "study-room:desk", { ...desk, accessory: "plant" })).desk.accessory, "books");
  clock += 9000;
  await request(a, "study-room:desk", { ...desk, encouragement: false });
  let sharedMilestone = false;
  b.on("study-room:milestone", () => { sharedMilestone = true; });
  const ownMilestone = event(a, "study-room:milestone");
  manager.recordSavedSession("desk-a", 60);
  await ownMilestone;
  assert.equal(sharedMilestone, false);
});

test("directory occupancy ignores participant-only updates while joins, running changes and leaves remain live", async t => {
  const { DESK_DEFAULT } = require("../utils/studyDesk");
  const server = http.createServer();
  const io = new Server(server);
  const clients = [];
  let progress = 0;
  const manager = createStudyRoomPresence(io, {
    membership: async id => id === GROUP ? { displayName: "Member" } : null,
    directoryMembership: async ids => ids.filter(id => id === GROUP),
    loadProgress: async () => progress,
  });
  io.use((socket, next) => {
    socket.user = { uid: socket.handshake.auth.uid, name: socket.handshake.auth.uid };
    next();
  });
  io.on("connection", socket => {
    socket.join(getAuthenticatedUserRoom(socket.user.uid));
    registerSocketInboundProtection(socket);
    manager.register(socket);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const socket of clients) socket.disconnect();
    await new Promise(resolve => io.close(resolve));
  });
  async function open(uid) {
    const socket = connect(`http://127.0.0.1:${server.address().port}`, {
      auth: { uid }, transports: ["websocket"], forceNew: true,
    });
    clients.push(socket);
    await event(socket, "connect");
    return socket;
  }
  const [member, directory, lateDirectory] = await Promise.all(["aggregate-member", "aggregate-viewer", "aggregate-late"].map(open));
  const subscribe = socket => request(socket, "study-room:directory:subscribe", { groupIds: [GROUP] });
  const initial = await subscribe(directory);
  assert.deepEqual(initial.rooms.find(room => room.roomId === PRIVATE), { roomId: PRIVATE, total: 0, studying: 0, capacity: 200 });

  const summaries = [], lateSummaries = [], snapshots = [];
  directory.on("study-room:occupancy", summary => summaries.push(summary));
  lateDirectory.on("study-room:occupancy", summary => lateSummaries.push(summary));
  member.on("study-room:snapshot", snapshot => snapshots.push(snapshot));

  const joined = await request(member, "study-room:join", data(PRIVATE, "running", "Math"));
  assert.equal(joined.ok, true);
  const assertSnapshot = async (name, payload, match) => {
    const next = event(member, "study-room:snapshot");
    assert.equal((await request(member, name, payload)).ok, true);
    const snapshot = await next;
    assert.equal(snapshot.roomId, PRIVATE);
    const participant = snapshot.participants.find(row => row.id === joined.participantId);
    assert.ok(participant);
    match(participant);
  };
  for (const subject of ["Physics", "Chemistry", "History", "English"]) {
    await assertSnapshot("study-room:state", data(PRIVATE, "running", subject), row => assert.equal(row.subject, subject));
  }
  for (const lamp of ["round", "lantern", "angle", "round"]) {
    await assertSnapshot("study-room:desk", { roomId: PRIVATE, ...DESK_DEFAULT, lamp }, row => assert.equal(row.desk.lamp, lamp));
  }
  const progressUpdate = event(member, "study-room:desk-progress");
  const beforeProgress = snapshots.length;
  progress = 3;
  await manager.refreshProgress("aggregate-member");
  assert.equal((await progressUpdate).progress, 3);
  // Ordered ack is a barrier for any unexpected roster packets.
  const unchanged = await request(member, "study-room:join", data(PRIVATE, "running", "English"));
  assert.equal(unchanged.deskProgress, 3);
  assert.equal(unchanged.participants[0].desk.lamp, "round");
  assert.equal(snapshots.length, beforeProgress, "private progress and identical rejoin must not publish");
  // Same-socket rejoin with a new subject publishes without changing counts.
  await assertSnapshot("study-room:join", data(PRIVATE, "running", "Math again"), row => assert.equal(row.subject, "Math again"));

  // New directory subscriptions always receive current counts, even if recent
  // room changes were participant-only and therefore not broadcast.
  const late = await subscribe(lateDirectory);
  assert.deepEqual(late.rooms.find(room => room.roomId === PRIVATE), { roomId: PRIVATE, total: 1, studying: 1, capacity: 200 });

  for (const status of ["paused", "idle", "paused", "running"]) {
    await assertSnapshot("study-room:state", data(PRIVATE, status, "Math again"), row => assert.equal(row.status, status));
  }
  // A same-socket rejoin that changes running status must publish counts.
  await assertSnapshot("study-room:join", data(PRIVATE, "paused"), row => assert.equal(row.status, "paused"));
  assert.equal((await request(member, "study-room:leave", { roomId: PRIVATE })).ok, true);

  // A fresh subscription acknowledgement on each viewer socket is an ordered
  // delivery barrier for all prior occupancy packets, avoiding timing sleeps.
  const [final, lateFinal] = await Promise.all([subscribe(directory), subscribe(lateDirectory)]);
  const summary = (total, studying) => ({ roomId: PRIVATE, total, studying, capacity: 200 });
  assert.deepEqual(final.rooms.find(room => room.roomId === PRIVATE), summary(0, 0));
  assert.deepEqual(lateFinal.rooms.find(room => room.roomId === PRIVATE), summary(0, 0));
  t.diagnostic(`Participant-only changes and occupancy transitions preserved; ${summaries.length} occupancy packets and ${snapshots.length} participant snapshots delivered before leave`);
  assert.equal(snapshots.length, 15, "every public participant change must publish");
  const expected = [summary(1, 1), summary(1, 0), summary(1, 1), summary(1, 0), summary(0, 0)];
  assert.deepEqual(summaries, expected, "only aggregate changes should reach the directory");
  assert.deepEqual(lateSummaries, expected.slice(1), "late viewers receive all subsequent aggregate changes");
});

test("private progress and same-room rejoin avoid peer snapshots unless the public desk or status changes", async t => {
  const { DESK_DEFAULT } = require("../utils/studyDesk");
  let clock = 100_000, progress = 0, lookups = 0;
  const server = http.createServer();
  const io = new Server(server), clients = [];
  const manager = createStudyRoomPresence(io, {
    clock: () => clock,
    loadProgress: async uid => { lookups++; return uid === "progress-owner" ? progress : 0; },
  });
  io.use((socket, next) => { socket.user = { uid: socket.handshake.auth.uid, name: socket.handshake.auth.uid }; next(); });
  io.on("connection", socket => { registerSocketInboundProtection(socket); manager.register(socket); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { for (const c of clients) c.disconnect(); await new Promise(resolve => io.close(resolve)); });
  async function open(uid) {
    const socket = connect(`http://127.0.0.1:${server.address().port}`, { auth: { uid }, transports: ["websocket"], forceNew: true });
    clients.push(socket); await event(socket, "connect"); return socket;
  }
  const [owner, peer] = await Promise.all([open("progress-owner"), open("progress-peer")]);
  const joined = await request(owner, "study-room:join", data(PUBLIC, "running", "Math"));
  await request(peer, "study-room:join", data());
  const peerSnapshots = [], peerPrivate = [];
  peer.on("study-room:snapshot", snapshot => peerSnapshots.push(snapshot));
  peer.on("study-room:desk-progress", packet => peerPrivate.push(packet));
  const barrier = () => request(peer, "study-room:state", data());
  const current = snapshot => snapshot.participants.find(row => row.id === joined.participantId);
  const progressEvent = event(owner, "study-room:desk-progress");
  progress = 3; clock += 5000;
  await manager.refreshProgress("progress-owner");
  assert.deepEqual(await progressEvent, { roomId: PUBLIC, progress: 3 });
  await barrier();
  assert.equal(peerSnapshots.length, 0);
  const same = await request(owner, "study-room:join", data(PUBLIC, "running", "Math"));
  await barrier();
  assert.equal(same.deskProgress, 3);
  assert.equal(same.serverNow, clock);
  assert.equal(current(same).startedAt, joined.serverNow);
  assert.equal(peerSnapshots.length, 0);
  assert.equal(lookups, 4, "join and progress checks still verify saved history");

  const plant = event(peer, "study-room:snapshot");
  await request(owner, "study-room:desk", { roomId: PUBLIC, ...DESK_DEFAULT, accessory: "plant" });
  assert.equal(current(await plant).desk.accessory, "plant");
  const revoked = event(peer, "study-room:snapshot");
  const privateUpdate = event(owner, "study-room:desk-progress");
  progress = 0;
  await manager.refreshProgress("progress-owner");
  assert.equal((await privateUpdate).progress, 0);
  assert.equal(current(await revoked).desk.accessory, "books");

  // A same-room join can also revoke progress after a verified history change.
  progress = 10;
  const unlock = event(owner, "study-room:desk-progress");
  await manager.refreshProgress("progress-owner");
  assert.equal((await unlock).progress, 10);
  const bonsai = event(peer, "study-room:snapshot");
  await request(owner, "study-room:desk", { roomId: PUBLIC, ...DESK_DEFAULT, accessory: "bonsai" });
  assert.equal(current(await bonsai).desk.accessory, "bonsai");
  progress = 0;
  const downgraded = event(peer, "study-room:snapshot");
  const rejoined = await request(owner, "study-room:join", data(PUBLIC, "running", "Math"));
  assert.equal(rejoined.deskProgress, 0);
  assert.equal(current(rejoined).desk.accessory, "books");
  assert.equal(current(await downgraded).desk.accessory, "books");

  const paused = event(peer, "study-room:snapshot");
  await request(owner, "study-room:join", data(PUBLIC, "paused", "Physics"));
  assert.equal(current(await paused).status, "paused");
  assert.equal(current(peerSnapshots.at(-1)).elapsedMs, 5000);
  assert.equal(current(peerSnapshots.at(-1)).subject, "Physics");
  await barrier();
  assert.equal(peerSnapshots.length, 5, "only five visible desk/state changes should reach the peer");
  assert.deepEqual(peerPrivate, [], "private progress must not reach peers");
  assert(peerSnapshots.every(snapshot => snapshot.participants.every(row => !Object.hasOwn(row, "progress") && !Object.hasOwn(row, "deskProgress"))));
});

test("a private-only refresh does not allocate or publish a maximum-capacity public roster", async t => {
  const publications = [];
  let progress = 0;
  const manager = createStudyRoomPresence({
    to: channel => ({ emit: (name, payload) => { publications.push({ channel, name, payload }); } }),
  }, { clock: () => 100_000, loadProgress: async () => progress });
  const clients = [];
  for (let i = 0; i < 200; i++) {
    const handlers = new Map(), deliveries = [];
    const socket = {
      connected: true, user: { uid: "capacity-" + i, name: "Student " + i },
      rooms: new Set(), on: (name, handler) => handlers.set(name, handler),
      join: room => socket.rooms.add(room), leave: room => socket.rooms.delete(room),
      emit: (name, payload) => deliveries.push({ name, payload }),
    };
    manager.register(socket);
    const send = (name, payload) => new Promise(resolve => handlers.get(name)(payload, resolve));
    const response = await send("study-room:join", data(PUBLIC, i % 2 ? "idle" : "running", "Study"));
    assert.equal(response.ok, true);
    clients.push({ send, deliveries, response });
    publications.length = 0;
  }
  const last = clients.at(-1).response;
  assert.equal(last.participants.length, 200);
  const roster = { roomId: last.roomId, serverNow: last.serverNow, participants: last.participants };
  const oldBytes = Buffer.byteLength(JSON.stringify(roster));
  progress = 1;
  for (let i = 0; i < 200; i++) await manager.refreshProgress("capacity-" + i);
  assert.equal(publications.length, 0);
  for (const client of clients) assert.deepEqual(client.deliveries, [{ name: "study-room:desk-progress", payload: { roomId: PUBLIC, progress: 1 } }]);
  assert.equal((await clients[0].send("study-room:join", data(PUBLIC, "running", "Study"))).participants.length, 200);
  assert.equal(publications.length, 0);
  const privateBytes = clients.reduce((n, client) => n + Buffer.byteLength(JSON.stringify(client.deliveries[0].payload)), 0);
  t.diagnostic(`200 private refreshes at maximum room capacity: prior behavior would broadcast 200 full ${oldBytes}-byte JSON rosters to 200 recipients each; now 0 roster publications and ${privateBytes} total private JSON bytes (uncompressed payload model, not network bytes)`);
});

test("room publication reuses only unchanged immutable public rows", async () => {
  const { DESK_DEFAULT } = require("../utils/studyDesk");
  const packets = [];
  let now = 100_000;
  const manager = createStudyRoomPresence({
    to: () => ({ emit: (name, packet) => {
      if (name === "study-room:snapshot") packets.push(packet);
    } }),
  }, { clock: () => now });
  function open(uid) {
    const handlers = new Map();
    const socket = {
      user: { uid, name: uid }, connected: true, rooms: new Set(),
      on: (event, handler) => handlers.set(event, handler),
      join: room => socket.rooms.add(room), leave: room => socket.rooms.delete(room),
      emit() {},
    };
    manager.register(socket);
    return (event, payload) => new Promise(resolve => handlers.get(event)(payload, resolve));
  }
  const a = open("a"), b = open("b");
  await a("study-room:join", data(PUBLIC, "running", "Math"));
  const joined = await b("study-room:join", data());
  const original = packets.at(-1);
  assert.deepEqual(original.participants, joined.participants);
  assert.strictEqual(original.participants[0], joined.participants[0]);
  assert(Object.isFrozen(original.participants[0]));
  assert(Object.isFrozen(original.participants[0].desk));
  now += 5000;
  await a("study-room:state", data(PUBLIC, "paused", "Physics"));
  const paused = packets.at(-1);
  assert.equal(paused.serverNow, now);
  assert.notStrictEqual(paused.participants, original.participants);
  assert.notStrictEqual(paused.participants[0], original.participants[0]);
  assert.strictEqual(paused.participants[1], original.participants[1]);
  assert.equal(original.participants[0].status, "running");
  assert.equal(original.participants[0].subject, "Math");
  assert.equal(paused.participants[0].elapsedMs, 5000);
  assert.equal(paused.participants[0].startedAt, null);
  await b("study-room:desk", { roomId: PUBLIC, ...DESK_DEFAULT, lamp: "round" });
  const changedDesk = packets.at(-1);
  assert.strictEqual(changedDesk.participants[0], paused.participants[0]);
  assert.notStrictEqual(changedDesk.participants[1], paused.participants[1]);
  assert.equal(paused.participants[1].desk.lamp, "angle");
  assert.equal(changedDesk.participants[1].desk.lamp, "round");
  assert.deepEqual(Object.keys(changedDesk.participants[1]).sort(),
    ["id", "name", "subject", "status", "elapsedMs", "startedAt", "desk"].sort());
  await a("study-room:leave", { roomId: PUBLIC });
  assert.deepEqual(packets.at(-1).participants, [changedDesk.participants[1]]);
  await a("study-room:join", data(PUBLIC, "idle"));
  assert.notEqual(packets.at(-1).participants[1].id, original.participants[0].id);
  assert.strictEqual(packets.at(-1).participants[0], changedDesk.participants[1]);
});

test("realtime limiter default budgets ignore wall-clock jumps", t => {
  const { createSocketRateLimiter } = require("../utils/socketRateLimiter");
  const wall = 1_800_000_000_000;
  const windowMs = 60_000;
  t.mock.method(Date, "now", () => wall);
  const limit = createSocketRateLimiter([{ windowMs, max: 1 }], { maxKeys: 1 });
  assert.equal(limit("first").allowed, true);
  Date.now.mock.mockImplementation(() => wall + 86_400_000);
  assert.equal(limit("first").allowed, false, "forward jump must not reset an active budget");
  assert.equal(limit("second").allowed, false, "forward jump must not free active identity capacity");
  Date.now.mock.mockImplementation(() => wall - 86_400_000);
  const result = limit("first");
  assert.equal(result.allowed, false);
  assert.ok(Number.isInteger(result.retryAfterMs));
  assert.ok(result.retryAfterMs >= 1 && result.retryAfterMs <= windowMs,
    "backward jump must not lengthen retry time");
});

test("enforce exact cosmetic unlock thresholds and strip extra fields", async () => {
  const { DESK_DEFAULT, allowedDesk } = require("../utils/studyDesk");
  const plant = { ...DESK_DEFAULT, accessory: "plant", privateField: "hidden" };
  assert.equal(allowedDesk(plant, 2.99).accessory, "books"); assert.equal(allowedDesk(plant, 3).accessory, "plant");
  assert.equal(Object.hasOwn(allowedDesk(plant, 3), "privateField"), false);
  const bonsai = { ...DESK_DEFAULT, accessory: "bonsai" };
  assert.equal(allowedDesk(bonsai, 9).accessory, "books"); assert.equal(allowedDesk(bonsai, 10).accessory, "bonsai");
});
