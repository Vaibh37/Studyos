// Keep fractional time for ranking, but pass only the displayed whole seconds
// to participant rows so idle/paused desks do not change on every room tick.
export const participantSeconds = (participant, now) =>
  (participant.elapsedMs + (participant.startedAt === null ? 0 : Math.max(0, now - participant.startedAt))) / 1000;

export const participantDisplaySeconds = (participant, now) => {
  const seconds = participantSeconds(participant, now);
  return Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
};

export function orderRoomParticipants(participants, selfId, sort, now) {
  return [...participants].sort((a, b) => {
    if (a.id === selfId) return -1;
    if (b.id === selfId) return 1;
    if (sort === "duration") return participantSeconds(b, now) - participantSeconds(a, now);
    return Number(b.status === "running") - Number(a.status === "running");
  });
}

// A duration tick can change the rank only when desks overtake one another.
// Keep the previous order when it is still sorted, including the original
// snapshot order as the tie-breaker. The cache owns only derived entries;
// participant records and previously returned arrays are never mutated.
export function createRoomParticipantOrder(participants, selfId, sort) {
  if (sort !== "duration") {
    const ordered = orderRoomParticipants(participants, selfId, sort, null);
    return () => ordered;
  }
  const entries = participants.map((participant, index) => ({
    participant, index, self: participant.id === selfId, seconds: 0,
  }));
  // Multiple self IDs would make the original comparator non-transitive.
  // Preserve its behavior for malformed snapshots rather than normalizing it.
  if (entries.filter(entry => entry.self).length > 1) {
    return now => orderRoomParticipants(participants, selfId, sort, now);
  }
  const compare = (a, b) =>
    Number(b.self) - Number(a.self) || b.seconds - a.seconds || a.index - b.index;
  let orderedEntries;
  let orderedParticipants;
  return now => {
    for (const entry of entries) {
      entry.seconds = participantSeconds(entry.participant, now);
      if (!Number.isFinite(entry.seconds)) {
        return orderRoomParticipants(participants, selfId, sort, now);
      }
    }
    if (orderedEntries) {
      let index = 1;
      while (index < orderedEntries.length &&
          compare(orderedEntries[index - 1], orderedEntries[index]) <= 0) index++;
      if (index >= orderedEntries.length) {
        return orderedParticipants;
      }
    }
    orderedEntries = [...entries].sort(compare);
    orderedParticipants = orderedEntries.map(entry => entry.participant);
    return orderedParticipants;
  };
}

export function filterRoomParticipants(participants, selfId, search) {
  if (!search) return participants;
  return participants.filter(p => [p.name, p.subject, p.id === selfId ? "You" : ""]
    .some(value => value?.toLowerCase().includes(search)));
}
