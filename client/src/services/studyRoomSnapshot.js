// Socket.IO decodes each full snapshot into fresh JSON objects. Reuse only
// value-identical DTOs so memoized desks keep their identity across packets.
// Unknown fields participate in equality too; new nested values conservatively
// replace the row rather than being assumed equal.
function sameRecord(a, b, nestedDesk = false) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" ||
      Array.isArray(a) || Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(key => Object.hasOwn(b, key) &&
    (nestedDesk && key === "desk" ? sameRecord(a[key], b[key]) : Object.is(a[key], b[key])));
}

export function reconcileRoomParticipants(previous, incoming) {
  if (!previous.length) return incoming.length ? incoming : previous;
  const byId = new Map(previous.map(participant => [participant.id, participant]));
  let unchanged = previous.length === incoming.length;
  const participants = incoming.map((participant, index) => {
    const prior = byId.get(participant.id);
    const row = prior && sameRecord(prior, participant, true) ? prior : participant;
    if (row !== previous[index]) unchanged = false;
    return row;
  });
  return unchanged ? previous : participants;
}

export function applyRoomSnapshot(previous, snapshot, now) {
  // Never carry identities across a cleared presence or a different room.
  const participants = reconcileRoomParticipants(previous.roomId === snapshot.roomId ? previous.participants : [], snapshot.participants);
  const offset = Number(snapshot.serverNow) - now;
  if (previous.roomId === snapshot.roomId && participants === previous.participants && Object.is(offset, previous.offset)) return previous;
  // Always resample the server clock, even for an identical roster.
  return { ...previous, roomId: snapshot.roomId, participants, offset };
}
