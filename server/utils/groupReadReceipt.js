// One receipt per authenticated membership. Compare-and-set the observed
// message AND read time so concurrent tabs/servers cannot overwrite a newer
// position with an older one (including an ABA with equal message times).
const MAX_ATTEMPTS = 4;
const { groupAccessEnded } = require("./groupRoomAccess");

async function advanceGroupReadReceipt({ groupId, messageId, user }, {
  GroupMember, GroupMessage, now = Date.now, isCurrent = () => true,
}) {
  if (!groupId || !messageId) return { ok: false, message: "Group ID and message ID are required" };
  const userId = user.uid;
  const targetId = String(messageId).toLowerCase();
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (!isCurrent()) return groupAccessEnded();
    // Repeat the live authorization check after any lost compare-and-set.
    const membership = await GroupMember.findOne({ groupId, userId });
    if (!isCurrent()) return groupAccessEnded();
    if (!membership) return { ok: false, message: "You are not a member of this group" };

    const previousId = membership.lastReadMessageId?.toString();
    const receiptMessageIds = previousId && previousId !== targetId ? [messageId, previousId] : [messageId];
    const messages = await GroupMessage.find({ _id: { $in: receiptMessageIds }, groupId })
      .select({ _id: 1, createdAt: 1 }).lean();
    if (!isCurrent()) return groupAccessEnded();
    const target = messages.find(message => String(message._id) === targetId);
    if (!target) return { ok: false, message: "Message not found" };

    const receipt = (id, readAt) => ({
      groupId: String(groupId), userId: String(userId),
      displayName: membership.displayName || user.name || null,
      picture: membership.picture || user.picture || null,
      messageId: String(id), readAt,
    });
    const previous = messages.find(message => String(message._id) === previousId);
    if (previousId === targetId || (previous && new Date(previous.createdAt).getTime() > new Date(target.createdAt).getTime())) {
      return { ok: true, advanced: false, receipt: receipt(previousId, membership.lastReadAt || null) };
    }

    // Keep the existing readAt wire field, but use strictly increasing
    // milliseconds for successful advances, even at the same clock tick or
    // after a small clock rollback. Clients can discard delayed older packets.
    const previousReadAt = membership.lastReadAt ? new Date(membership.lastReadAt).getTime() : -Infinity;
    const readAt = new Date(Math.max(now(), Number.isFinite(previousReadAt) ? previousReadAt + 1 : -Infinity));
    const updated = await GroupMember.updateOne({
      _id: membership._id, groupId, userId,
      lastReadMessageId: membership.lastReadMessageId ?? null,
      lastReadAt: membership.lastReadAt ?? null,
    }, { $set: { lastReadMessageId: target._id, lastReadAt: readAt } });
    if (updated.matchedCount === 1) return { ok: true, advanced: true, receipt: receipt(target._id, readAt) };
    // Lost the race (or membership was removed). Re-read under the same
    // identity and group; do not ever upsert or acknowledge an uncommitted read.
  }
  return { ok: false, message: "Read receipt changed. Try again." };
}

module.exports = { advanceGroupReadReceipt };
