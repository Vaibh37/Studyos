import test from "node:test";
import assert from "node:assert/strict";
import {
  createChatHistoryLoad, mergeChatArrival, applyUnsentMessageUpdate, applyReactionUpdate,
} from "../src/services/chatHistory.js";

const row = (id, seconds, extra = {}) => ({
  _id: id, groupId: "a", createdAt: new Date(seconds * 1000).toISOString(),
  message: "Message " + id, attachments: [], reactions: [], ...extra,
});
const arrival = message => history => mergeChatArrival(history, message, true);
const unsend = message => history => applyUnsentMessageUpdate(history, message);
const remove = id => history => history.filter(message => message._id !== id);
const reaction = (id, reactions) => history => applyReactionUpdate(history, { messageId: id, reactions });

test("late history snapshot retains arrivals, deduplicates ACKs and does not keep stale cached rows", async () => {
  const loader = createChatHistoryLoad();
  const request = loader.begin("a");
  const first = row("first", 1);
  const latest = row("latest", 3);
  const current = row("existing", 2, { reactions: [{ emoji: "👍" }] });
  let release;
  const response = new Promise(resolve => { release = resolve; }).then(rows => loader.resolve(request, rows));
  loader.record("a", arrival(row("existing", 2)));
  loader.record("a", arrival(latest));
  loader.record("a", arrival(latest));
  loader.record("other", arrival(row("other-room", 4)));
  release([current, first]);
  assert.deepEqual(await response, [first, current, latest]);
});

test("unsend and reaction events received before initial history loads update source and quote", () => {
  const loader = createChatHistoryLoad();
  const request = loader.begin("a");
  const first = row("secret", 1, { attachments: [{ fileName: "private.txt" }], reactions: [{ emoji: "🔥" }] });
  const second = row("reply", 2, { replyTo: { messageId: "secret", message: first.message, attachmentCount: 1, firstAttachmentName: "private.txt" } });
  loader.record("a", unsend({ ...first, isUnsent: true }), true);
  loader.record("a", reaction("reply", [{ emoji: "👍" }]));
  loader.record("a", reaction("secret", [{ emoji: "👍" }]));
  const [redacted, reply] = loader.resolve(request, [first, second]);
  assert.deepEqual(redacted, { ...first, isUnsent: true, message: null, attachments: [], reactions: [], replyTo: null });
  assert.deepEqual(reply.replyTo, { messageId: "secret", message: null, attachmentCount: 0, firstAttachmentName: null });
  assert.deepEqual(reply.reactions, [{ emoji: "👍" }]);
  assert.equal(first.message, "Message secret", "do not mutate the snapshot");
});

test("redaction and delete-for-me survive late duplicate acknowledgments and stale reply fetches", () => {
  const loader = createChatHistoryLoad();
  const request = loader.begin("a");
  const secret = row("secret", 1);
  const deleted = row("deleted", 2);
  const reply = row("reply", 3, { replyTo: { messageId: "secret", message: secret.message } });
  loader.record("a", unsend({ ...secret, isUnsent: true }), true);
  loader.record("a", remove("deleted"), true);
  loader.record("a", arrival(secret));
  loader.record("a", arrival(deleted));
  loader.record("a", arrival(reply));
  const result = loader.resolve(request, []);
  assert.deepEqual(result.map(item => item._id), ["secret", "reply"]);
  assert.equal(result[0].message, null);
  assert.equal(result[1].replyTo.message, null);
});

test("an earlier new-message echo cannot replace a snapshot's already-unsent row", () => {
  const loader = createChatHistoryLoad();
  const request = loader.begin("a");
  const original = row("secret", 1);
  const redacted = { ...original, message: null, isUnsent: true };
  loader.record("a", arrival(original));
  const result = loader.resolve(request, [redacted]);
  assert.deepEqual(result, [redacted]);
  assert.strictEqual(mergeChatArrival(result, original), result);
});

test("superseded loads, room switches and failed requests cannot pollute a newer request", () => {
  const loader = createChatHistoryLoad();
  const a = loader.begin("a");
  loader.record("a", arrival(row("old-a", 1)));
  const b = loader.begin("b");
  loader.record("a", arrival(row("foreign", 2)));
  loader.record("b", arrival(row("new-b", 3, { groupId: "b" })));
  assert.equal(loader.resolve(a, [row("old-a", 1)]), null);
  loader.cancel(a);
  assert.deepEqual(loader.resolve(b, []).map(item => item._id), ["new-b"]);
  const failed = loader.begin("a");
  loader.record("a", arrival(row("failed", 4)));
  loader.cancel(failed);
  const refreshed = loader.begin("a");
  assert.equal(loader.resolve(failed, []), null);
  assert.deepEqual(loader.resolve(refreshed, []), []);
});

test("snapshot and concurrent arrivals preserve chronological order and the 250-message window", () => {
  const loader = createChatHistoryLoad();
  const request = loader.begin("a");
  const snapshot = Array.from({ length: 250 }, (_, index) => row(String(index), index));
  loader.record("a", arrival(row("new", 251)));
  loader.record("a", arrival(row("older", -1)));
  loader.record("a", arrival(row("new", 251)));
  const result = loader.resolve(request, snapshot);
  assert.equal(result.length, 250);
  assert.equal(result[0]._id, "1");
  assert.equal(result.at(-1)._id, "new");
});
