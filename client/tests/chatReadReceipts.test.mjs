import assert from "node:assert/strict";
import { test } from "node:test";
import { getSeenMessageIds, getSeenReaders } from "../src/services/chatMessagePresentation.js";

function previousReaders(messages, ownId, receipts, currentUserId) {
  if (!ownId) return [];
  const indexById = new Map();
  messages.forEach((message, index) => {
    if (message?._id) indexById.set(String(message._id), index);
  });
  const ownIndex = indexById.get(ownId);
  if (ownIndex === undefined) return [];
  return Object.values(receipts || {}).filter(receipt => {
    if (!receipt?.userId || !receipt?.messageId) return false;
    if (String(receipt.userId) === String(currentUserId)) return false;
    const index = indexById.get(String(receipt.messageId));
    return index !== undefined && index >= ownIndex;
  });
}

const seenReaders = (messages, ownId, receipts, uid) =>
  getSeenReaders(receipts, getSeenMessageIds(messages, ownId), uid);

test("seen receipts use the loaded suffix, preserve ordering and exclude the current user", () => {
  const messages = [{ _id: "older" }, { _id: "own" }, { _id: "newer", isUnsent: true }, { _id: 42 }];
  const receipts = {
    a: { userId: "a", messageId: "older" },
    b: { userId: "b", messageId: "own", displayName: "Bea" },
    c: { userId: "c", messageId: "newer" },
    d: { userId: "d", messageId: 42 },
    self: { userId: "me", messageId: "newer" },
    missing: { userId: "e", messageId: "evicted" },
    invalid: { userId: "f" },
    anonymous: { messageId: "own" },
    null: null,
  };
  assert.deepEqual(seenReaders(messages, "own", receipts, "me"), [receipts.b, receipts.c, receipts.d]);
  assert.deepEqual(seenReaders(messages, "", receipts, "me"), []);
  assert.deepEqual(seenReaders(messages, "not-loaded", receipts, "me"), []);
  assert.deepEqual(seenReaders(messages, "own", undefined, "me"), []);
});

test("suffix matches the old final-occurrence map with repeated, numeric and malformed IDs", () => {
  const messages = [null, { _id: "x" }, { _id: 7 }, {}, { _id: "own" }, { _id: "x" }, { _id: "7" }, { _id: "own" }, { _id: 9 }, { _id: "x" }];
  const receipts = Object.fromEntries(["x", "7", "own", 9, "absent", "", 0, null].map((messageId, index) => [index, { userId: index + 1, messageId }]));
  for (const ownId of ["", "x", "7", "own", "9", "absent"]) {
    for (const uid of [undefined, 1, "1", "me"]) {
      assert.deepEqual(seenReaders(messages, ownId, receipts, uid), previousReaders(messages, ownId, receipts, uid));
    }
  }
});

test("new messages, unsending the latest own message and history truncation recompute the correct suffix", () => {
  const messages = ["first", "second", "third"].map(_id => ({ _id }));
  const receipts = {
    a: { userId: "a", messageId: "first" },
    b: { userId: "b", messageId: "third" },
    c: { userId: "c", messageId: "fourth" },
  };
  for (const [history, ownId] of [
    [messages, "third"], [messages, "first"],
    [[...messages, { _id: "fourth" }], "third"],
    [[...messages.slice(1), { _id: "fourth" }], "first"],
    [[...messages.slice(1), { _id: "fourth" }], "fourth"],
  ]) {
    assert.deepEqual(seenReaders(history, ownId, receipts, "me"), previousReaders(history, ownId, receipts, "me"));
  }
});

test("receipt bursts do not reread message IDs after building the short suffix", () => {
  let reads = 0;
  const messages = Array.from({ length: 250 }, (_, index) => ({
    get _id() { reads++; return String(index); },
  }));
  const index = getSeenMessageIds(messages, "248");
  assert.equal(reads, 2);
  for (let i = 0; i < 100; i++) {
    const receipts = { peer: { userId: "peer", messageId: String(i % 2 ? 249 : 247) } };
    assert.equal(getSeenReaders(receipts, index, "me").length, i % 2);
  }
  assert.equal(reads, 2);
});

test("delayed receipt broadcasts, acknowledgements and hydration cannot replace a newer read", async () => {
  const { mergeChatReceipt } = await import("../src/services/chatReceipts.js");
  const base = { groupId: "group", userId: "reader", displayName: "Reader", picture: null };
  const original = { ...base, messageId: "older", readAt: new Date(5000).toISOString() };
  const current = { ...base, messageId: "newer", readAt: new Date(5001).toISOString() };
  const latest = mergeChatReceipt(undefined, current);
  assert.strictEqual(mergeChatReceipt(latest, original), latest);
  assert.strictEqual(mergeChatReceipt(latest, { ...current }), latest);
  assert.strictEqual(mergeChatReceipt(latest, { ...original, readAt: null }), latest);
  assert.strictEqual(mergeChatReceipt(latest, null), latest);
  assert.deepEqual(mergeChatReceipt(original, current), current);
  const other = { ...original, userId: "other" };
  assert.deepEqual(mergeChatReceipt(latest, other), other, "different reader is not compared against this receipt");
  const legacy = { ...original, readAt: null };
  assert.deepEqual(mergeChatReceipt(legacy, current), current);
  assert.deepEqual(mergeChatReceipt(original, { ...current, readAt: original.readAt }), { ...current, readAt: original.readAt });
});

test("receipt switches isolate groups and normalize transport IDs", async () => {
  const { mergeChatReceipt } = await import("../src/services/chatReceipts.js");
  const prior={groupId:"old",userId:"7",messageId:"3",displayName:"Old",readAt:"2026-12-17T12:00:00Z"};
  const next=mergeChatReceipt(prior,{groupId:"new",userId:7,messageId:9,readAt:"2026-12-16T12:00:00Z"});
  assert.deepEqual(next,{groupId:"new",userId:"7",messageId:"9",readAt:"2026-12-16T12:00:00Z"});
  assert.strictEqual(mergeChatReceipt(next,{groupId:"new",userId:7}),next);
});
