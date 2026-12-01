// Socket broadcasts, acknowledgements and history requests may arrive in a
// different order from the database writes. A server readAt is an increasing
// timestamp within one membership; keep the newest known receipt.
function timestamp(receipt) {
  return receipt?.readAt ? new Date(receipt.readAt).getTime() : NaN;
}
export function mergeChatReceipt(previous, receipt) {
  if (!receipt?.groupId || !receipt?.userId || !receipt?.messageId) return previous;
  const groupId = String(receipt.groupId), userId = String(receipt.userId);
  const prior = previous?.groupId === groupId && previous?.userId === userId ? previous : undefined;
  const oldTime = timestamp(prior), newTime = timestamp(receipt);
  if (Number.isFinite(oldTime) && (!Number.isFinite(newTime) || newTime < oldTime)) return prior;
  // Equal timestamps from older servers remain compatible. New successful
  // advances have distinct timestamps; identical ack/echo packets are no-ops.
  const next = { ...prior, ...receipt, groupId, userId, messageId: String(receipt.messageId) };
  if (prior && Object.keys(next).length === Object.keys(prior).length &&
      Object.keys(next).every(key => Object.is(next[key], prior[key]))) return prior;
  return next;
}
