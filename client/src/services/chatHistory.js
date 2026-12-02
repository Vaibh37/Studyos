const LIMIT = 250;
const timestampOf = message => new Date(message.createdAt).getTime();

// Chat state is immutable. Only arrays returned by this module with valid,
// unique IDs and chronological timestamps qualify for incremental insertion.
// Weak references do not retain history after a room/account change.
const orderedHistories = new WeakSet();

function rememberOrdered(messages) {
  orderedHistories.add(messages);
  return messages;
}

function mergeOne(current, message) {
  if (!message?._id) return rememberOrdered(current.slice());

  const timestamp = timestampOf(message);
  if (!Number.isFinite(timestamp)) return null;
  const id = String(message._id);
  const existingIndex = current.findIndex(item => String(item._id) === id);
  if (existingIndex !== -1) {
    // A socket echo/ack for an existing message normally keeps the same date.
    // If the date changes, use the full stable merge to preserve tie order.
    if (timestamp !== timestampOf(current[existingIndex])) return null;
    const next = current.slice();
    next[existingIndex] = message;
    return rememberOrdered(next);
  }

  // Most messages arrive in order. For older arrivals (including fetched
  // reply sources), find the upper bound so same-instant ties remain stable.
  let index = current.length;
  if (index && timestamp < timestampOf(current[index - 1])) {
    let low = 0;
    let high = index;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (timestampOf(current[mid]) <= timestamp) low = mid + 1;
      else high = mid;
    }
    index = low;
  }

  // Preserve the original latest-250 cap, including when an older fetched
  // message would immediately fall outside the retained window.
  const drop = current.length === LIMIT ? 1 : 0;
  if (drop && index === 0) return rememberOrdered(current.slice());
  const next = current.slice(drop);
  next.splice(index - drop, 0, message);
  return rememberOrdered(next);
}

export function mergeMessages(current, incoming) {
  if (incoming.length === 1 && orderedHistories.has(current)) {
    const next = mergeOne(current, incoming[0]);
    if (next) return next;
  }

  // Bulk loads and immutable arrays created by unrelated state changes
  // (unsend, delete, reply updates) re-establish the ordering invariant.
  // Keep the original Map's stable first-position/last-value semantics.
  const byId = new Map();
  for (const messages of [current, incoming]) {
    for (const message of messages) {
      if (message?._id) byId.set(String(message._id), message);
    }
  }

  let valid = true;
  const entries = Array.from(byId.values(), message => {
    const timestamp = timestampOf(message);
    if (!Number.isFinite(timestamp)) valid = false;
    return { message, timestamp };
  });
  // Keep invalid-date behavior of the old native stable sort. Invalid
  // timestamps can make its comparator non-transitive, so don't fast-path it.
  entries.sort((a, b) => a.timestamp - b.timestamp);
  const result = entries.slice(-LIMIT).map(entry => entry.message);
  return valid ? rememberOrdered(result) : result;
}

// A history response is a snapshot, not a replacement for events delivered
// while the request was in flight. Record only updates from this load's room;
// never merge the previous cached history (it may contain deleted messages).
export function createChatHistoryLoad() {
  let pending = null;
  return {
    begin(groupId) {
      pending = { groupId: String(groupId), updates: [] };
      return pending;
    },
    record(groupId, update, terminal = false) {
      if (pending?.groupId === String(groupId)) pending.updates.push({ update, terminal });
    },
    resolve(request, snapshot) {
      if (pending !== request) return null;
      pending = null;
      // Redactions and local deletions are irreversible. Apply them once more
      // after replay so an old reply fetch or duplicate ACK cannot restore text
      // or a deleted message that was not yet present when the event arrived.
      const history = request.updates.reduce((rows, event) => event.update(rows), mergeMessages([], snapshot));
      return request.updates.reduce((rows, event) => event.terminal ? event.update(rows) : rows, history);
    },
    cancel(request = pending) {
      if (pending === request) pending = null;
    },
  };
}

export function applyUnsentMessageUpdate(messages, update) {
  const id = String(update._id);
  return messages.map(message => {
    if (String(message._id) === id) {
      return { ...message, ...update, message: null, isUnsent: true,
        attachments: [], reactions: [], replyTo: null };
    }
    if (String(message.replyTo?.messageId || "") === id) {
      return { ...message, replyTo: { ...message.replyTo, message: null,
        attachmentCount: 0, firstAttachmentName: null } };
    }
    return message;
  });
}

export function applyReactionUpdate(messages, update) {
  if (!update?.messageId) return messages;
  return messages.map(message =>
    String(message._id) === String(update.messageId) && !message.isUnsent
      ? { ...message, reactions: Array.isArray(update.reactions) ? update.reactions : [] }
      : message
  );
}

// A creation event may already be in the HTTP snapshot with newer fields.
// On replay, insert only if missing; in live state, preserve an unsent row.
export function mergeChatArrival(messages, message, replay = false) {
  if (messages.some(item => String(item._id) === String(message._id) && (replay || item.isUnsent))) {
    return messages;
  }
  return mergeMessages(messages, [message]);
}
