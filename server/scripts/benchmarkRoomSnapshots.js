/* Node 24, from repo root:
 * node server/scripts/benchmarkRoomSnapshots.js /path/to/baseline/server/socket/studyRoomSocket.js
 * The baseline module needs its sibling utilities. Use a separate git worktree.
 * Synthetic in-process sockets; no network, database, or production data.
 */
const assert = require("node:assert/strict");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const current = require("../socket/studyRoomSocket").createStudyRoomPresence;
if (!process.argv[2]) throw new Error("Supply a baseline studyRoomSocket module");
const baseline = require(path.resolve(process.argv[2])).createStudyRoomPresence;
const ROOM = "public:quiet";
const members = 200, updates = 4000;
async function setup(create, countAllocations) {
  let previous, replacements = 0, published = 0;
  const io = { to: () => ({ emit(name, packet) {
    if (name !== "study-room:snapshot") return;
    published++;
    if (countAllocations && previous) {
      for (let i = 0; i < packet.participants.length; i++) {
        if (packet.participants[i] !== previous.participants[i]) replacements++;
      }
    }
    previous = packet;
  } }) };
  const manager = create(io, { clock: () => 100000 });
  const sockets = [];
  for (let i = 0; i < members; i++) {
    const handlers = new Map();
    const socket = {
      connected: true, user: { uid: "student-" + i, name: "Student " + i },
      rooms: new Set(), on: (name, handler) => handlers.set(name, handler),
      join: room => socket.rooms.add(room), leave: room => socket.rooms.delete(room),
      emit() {},
    };
    manager.register(socket);
    const send = (name, data) => new Promise(resolve => handlers.get(name)(data, resolve));
    const joined = await send("study-room:join", { roomId: ROOM, status: "idle", subject: "" });
    assert.equal(joined.ok, true);
    sockets.push(send);
  }
  replacements = 0; published = 0;
  const start = performance.now();
  for (let i = 0; i < updates; i++) {
    await sockets[i % members]("study-room:state", {
      roomId: ROOM, status: "idle", subject: "Topic " + i,
    });
  }
  const elapsedMs = performance.now() - start;
  assert.equal(published, updates);
  assert.equal(previous.participants.length, members);
  for (let i = 0; i < members; i++) {
    assert.equal(previous.participants[i].subject, "Topic " + (updates - members + i));
  }
  return { elapsedMs, replacements };
}
(async () => {
  const beforeCount = await setup(baseline, true);
  const afterCount = await setup(current, true);
  for (let i = 0; i < 3; i++) { await setup(baseline, false); await setup(current, false); }
  const before = [], after = [];
  for (let i = 0; i < 9; i++) {
    if (i % 2) { after.push((await setup(current, false)).elapsedMs); before.push((await setup(baseline, false)).elapsedMs); }
    else { before.push((await setup(baseline, false)).elapsedMs); after.push((await setup(current, false)).elapsedMs); }
  }
  const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log(JSON.stringify({
    node: process.version, members, updates, samples: 9,
    baselineNewRows: beforeCount.replacements, currentNewRows: afterCount.replacements,
    baselineMedianMs: median(before), currentMedianMs: median(after),
  }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
