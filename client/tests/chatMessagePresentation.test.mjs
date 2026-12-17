import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createChatDateFormatters, formatDayLabel, formatMessageTime, getInitial, getReactionGroups, getReplyPreviewText,
  isSameMessageDay, shouldShowSender, REACTION_OPTIONS,
} from "../src/services/chatMessagePresentation.js";

test("chat labels respect the local day, year boundary and invalid timestamps", () => {
  const today = new Date(2026, 0, 1).getTime();
  const previous = new Date(2025, 11, 31, 23, 59);
  assert.equal(formatDayLabel(new Date(2026, 0, 1, 15), today), "Today");
  assert.equal(formatDayLabel(previous, today), "Yesterday");
  assert.equal(formatDayLabel(previous, new Date(2026, 0, 2).getTime()), previous.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }));
  assert.equal(formatDayLabel("invalid", today), "");
  assert.equal(formatMessageTime("invalid"), "");
  assert.equal(formatMessageTime(previous), previous.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }));
  assert.equal(getInitial("  alice "), "A");
  assert.equal(getInitial(""), "S");
  assert.equal(isSameMessageDay(previous, new Date(2025, 11, 31)), true);
  assert.equal(isSameMessageDay(previous, new Date(2026, 0, 1)), false);
  assert.equal(isSameMessageDay("invalid", "invalid"), false);
});

test("chat message grouping changes for other senders, unsent messages, invalid dates or more than five minutes", () => {
  const previous = { userId: "one", createdAt: "2026-11-30T00:00:00Z" };
  const current = { userId: "one", createdAt: "2026-11-30T00:05:00Z" };
  assert.equal(shouldShowSender(current, null), true);
  assert.equal(shouldShowSender(current, previous), false);
  assert.equal(shouldShowSender({ ...current, createdAt: "2026-11-30T00:05:01Z" }, previous), true);
  assert.equal(shouldShowSender({ ...current, userId: "two" }, previous), true);
  assert.equal(shouldShowSender({ ...current, isUnsent: true }, previous), true);
  assert.equal(shouldShowSender(current, { ...previous, isUnsent: true }), true);
  assert.equal(shouldShowSender({ ...current, createdAt: "invalid" }, previous), true);
});

test("chat reactions retain picker order, duplicate-name handling, counts and own-user flags", () => {
  const [thumb, heart] = REACTION_OPTIONS;
  assert.deepEqual(getReactionGroups([
    { emoji: heart, userId: "other", displayName: " Bea " },
    { emoji: thumb, userId: "me", displayName: "Alice" },
    { emoji: thumb, userId: "other", displayName: "Alice" },
    { emoji: " 🥳 ", userId: "other", displayName: "" },
    { emoji: "", userId: "me" },
    { emoji: heart, userId: "third", displayName: "Cara" },
  ], "me"), [
    { emoji: thumb, count: 2, reactedByMe: true, names: ["Alice"] },
    { emoji: heart, count: 2, reactedByMe: false, names: ["Bea", "Cara"] },
    { emoji: "🥳", count: 1, reactedByMe: false, names: [] },
  ]);
  assert.deepEqual(getReactionGroups(null, "me"), []);
});

test("reply previews retain text, attachment names, counts and missing-message fallback", () => {
  assert.equal(getReplyPreviewText({ message: "  Text  " }), "Text");
  assert.equal(getReplyPreviewText({ attachments: [{ fileName: "notes.pdf" }, { fileName: "photo.png" }] }), "notes.pdf +1");
  assert.equal(getReplyPreviewText({ attachmentCount: 1 }), "Attachment");
  assert.equal(getReplyPreviewText({ attachmentCount: 3 }), "3 attachments");
  assert.equal(getReplyPreviewText({ messageId: "missing" }), "Message unavailable");
  assert.equal(getReplyPreviewText(null), "Message");
});

test("shared formatters preserve localized dates, relative labels and invalid values", () => {
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const formatters = createChatDateFormatters(locale, timeZone);
  const today = new Date(2026, 0, 2).getTime();
  const dates = [
    new Date(2026, 0, 2, 15), new Date(2026, 0, 1, 23, 59),
    new Date(2025, 11, 31, 23, 59), new Date(2026, 0, 10, 0),
    "2026-03-08T07:30:00Z", "2026-11-01T06:30:00Z", "invalid", null,
  ];
  for (const date of dates) {
    assert.equal(formatMessageTime(date, formatters), formatMessageTime(date));
    assert.equal(formatDayLabel(date, today, formatters), formatDayLabel(date, today));
  }
  const indian = createChatDateFormatters("en-GB", "Asia/Kolkata");
  assert.equal(formatMessageTime("2026-01-01T12:00:00Z", indian), "17:30");
});

test("preserve Unicode code points in chat and group initials", async () => {
  const chat = await import("../src/services/chatMessagePresentation.js");
  const group = await import("../src/services/groupPresentation.js");
  for (const getInitial of [chat.getInitial, group.getInitial]) {
    assert.equal(getInitial("  🦊 fox"), "🦊");
    assert.equal(getInitial("  élan"), "É");
    assert.equal(getInitial("   "), "S");
  }
});
