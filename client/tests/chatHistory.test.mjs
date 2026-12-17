import test from "node:test";
import assert from "node:assert/strict";
import { mergeMessages } from "../src/services/chatHistory.js";

// Previous Chats merge, retained as the ordering and deduplication oracle.
function previous(current, incoming) {
  const byId = new Map();
  for (const message of [...current, ...incoming]) {
    if (message?._id) byId.set(String(message._id), message);
  }
  return [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).slice(-250);
}

const base = Date.UTC(2026, 11, 1);
const message = (id, date, extra = {}) => ({ _id: id, createdAt: new Date(base + date * 1000).toISOString(), ...extra });

function assertSame(actual, expected) {
  assert.deepEqual(actual, expected);
  actual.forEach((item, i) => assert.strictEqual(item, expected[i], "retain the exact winning message"));
}

test("history loads preserve stable ties, deduplicate IDs, skip missing IDs, and cap at 250", () => {
  const rows = Array.from({ length: 300 }, (_, i) => message(i + 1, (i * 37) % 97));
  const incoming = [null, {}, message("24", 50), message("new", 50), message("new", 52)];
  const expected = previous(rows, incoming);
  assertSame(mergeMessages(rows, incoming), expected);
  assert.equal(expected.length, 250);
  assert.equal(rows.length, 300);
});

test("single chat messages append, insert older arrivals, preserve equal-date order and replace duplicate echoes", () => {
  let actual = mergeMessages([], [message("a", 0), message(25, 2), message("c", 2), message("d", 4)]);
  let expected = [...actual];
  for (const item of [
    message("newest", 5), message("older", -1), message("middle", 1),
    message("tie", 2), message("25", 2, { message: "ack" }),
    // A duplicate's changed date may move it into a tie group on either side.
    message("older", 4), message("newest", 2), message("d", 0), {}, null,
  ]) {
    const old = actual;
    const snapshot = old.slice();
    expected = previous(expected, [item]);
    actual = mergeMessages(old, [item]);
    assertSame(actual, expected);
    assertSame(old, snapshot);
  }
});

test("older reply sources and ties at the 250-message boundary match the original trim", () => {
  let current = mergeMessages([], Array.from({ length: 250 }, (_, i) => message(String(i), i)));
  for (const incoming of [message("too-old", -1), message("tie-oldest", 0), message("middle", 100), message("new", 999)]) {
    const expected = previous(current, [incoming]);
    current = mergeMessages(current, [incoming]);
    assertSame(current, expected);
    assert.equal(current.length, 250);
  }
});

test("legacy invalid dates, unknown/reordered arrays and immutable unsend updates use safe full merge", () => {
  const legacy = [{ _id: "invalid", createdAt: "bad" }, message("c", 3), message("a", 1), { _id: "missing-date" }];
  let actual = mergeMessages([], legacy);
  let expected = previous([], legacy);
  for (const item of [message("b", 2), message("invalid", 0), message("missing-date", 4), message("tail", 5)]) {
    expected = previous(expected, [item]);
    actual = mergeMessages(actual, [item]);
    assertSame(actual, expected);
  }
  // Other state updates can create new arrays or replace records. Don't
  // assume they were returned by mergeMessages or still have sorted dates.
  const changed = actual.map((row, i) => i === 0 ? { ...row, createdAt: "2026-12-02", isUnsent: true } : row).reverse();
  const fresh = message("fresh", 3);
  assertSame(mergeMessages(changed, [fresh]), previous(changed, [fresh]));
});

test("mixed live deliveries, reordered acks and bulk refreshes match exact reference history", () => {
  let seed = 123456;
  const random = max => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % max);
  let actual = [], expected = [];
  for (let i = 0; i < 800; i++) {
    const count = i % 31 === 0 ? 12 : 1;
    const incoming = Array.from({ length: count }, () => message(String(random(500)), random(91), { message: String(i) }));
    if (i % 29 === 0) {
      actual = actual.filter((_, j) => j % 7 !== 0);
      expected = expected.filter((_, j) => j % 7 !== 0);
    }
    actual = mergeMessages(actual, incoming);
    expected = previous(expected, incoming);
    assertSame(actual, expected);
  }
});

test("live append and echo avoid re-sorting or re-parsing the retained history", () => {
  let reads = 0;
  const counted = (id, date) => {
    const timestamp = new Date(base + date * 1000).toISOString();
    return { _id: String(id), get createdAt() { reads++; return timestamp; } };
  };
  const initial = Array.from({ length: 250 }, (_, i) => counted(i, i));
  const incoming = Array.from({ length: 100 }, (_, i) => [counted(250 + i, 250 + i), counted(250 + i, 250 + i)]);
  let expected = previous([], initial);
  reads = 0;
  for (const pair of incoming) for (const item of pair) expected = previous(expected, [item]);
  const before = reads;
  let actual = mergeMessages([], initial);
  reads = 0;
  for (const pair of incoming) for (const item of pair) actual = mergeMessages(actual, [item]);
  assertSame(actual, expected);
  const after = reads;
  console.info(`250-message window, 100 arrivals + 100 echoes: ${before} -> ${after} timestamp reads`);
  assert.equal(after, 400, "Only the new and tail/existing timestamps are read per delivery");
  assert(after < before / 100);
});

test("isolate pending history replay from a previously selected group", async () => {
  const { createChatHistoryLoad } = await import("../src/services/chatHistory.js");
  const tracker = createChatHistoryLoad();
  const old = tracker.begin("old"), current = tracker.begin("current");
  tracker.record("old", () => { throw Error("stale update applied"); });
  tracker.cancel(old); assert.equal(tracker.resolve(old, []), null);
  tracker.record("current", rows => [...rows, { _id: "live" }]);
  assert.deepEqual(tracker.resolve(current, []), [{ _id: "live" }]);
});

test("ignore delayed reactions for redacted chat messages", async () => {
  const { applyReactionUpdate } = await import("../src/services/chatHistory.js");
  const redacted = Object.freeze({ _id: "redacted", isUnsent: true, reactions: [] });
  const other = Object.freeze({ _id: "other", reactions: [] });
  const messages = [redacted, other];
  assert.equal(applyReactionUpdate(messages, null), messages);
  const result = applyReactionUpdate(messages, { messageId: "redacted", reactions: [{ emoji: "👍" }] });
  assert.equal(result[0], redacted); assert.equal(result[1], other);
});
