// Keep fractional time for ranking, but pass only the displayed whole seconds
// to participant rows so idle/paused desks do not change on every room tick.
export const participantSeconds = (participant, now) =>
  (participant.elapsedMs + (participant.startedAt === null ? 0 : Math.max(0, now - participant.startedAt))) / 1000;

export const participantDisplaySeconds = (participant, now) =>
  Math.max(0, Math.floor(Number(participantSeconds(participant, now)) || 0));

export function orderRoomParticipants(participants, selfId, sort, now) {
  return [...participants].sort((a, b) => {
    if (a.id === selfId) return -1;
    if (b.id === selfId) return 1;
    if (sort === "duration") return participantSeconds(b, now) - participantSeconds(a, now);
    return Number(b.status === "running") - Number(a.status === "running");
  });
}

export function filterRoomParticipants(participants, selfId, search) {
  if (!search) return participants;
  return participants.filter(p => [p.name, p.subject, p.id === selfId ? "You" : ""]
    .some(value => value?.toLowerCase().includes(search)));
}
