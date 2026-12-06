// Synthetic maximum-size message history: isolates formatting, not React/DOM
// or network performance. Alternate order after warmup to reduce timing bias.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createChatDateFormatters, formatDayLabel, formatMessageTime } from "../src/services/chatMessagePresentation.js";

const today = new Date(2026, 0, 2).getTime();
const messages = Array.from({ length: 250 }, (_, index) => new Date(today - index * 5 * 60 * 60 * 1000).toISOString());
const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
const shared = createChatDateFormatters(locale, timeZone);
for (const date of messages) {
  assert.equal(formatMessageTime(date, shared), formatMessageTime(date));
  assert.equal(formatDayLabel(date, today, shared), formatDayLabel(date, today));
}

function run(reuse) {
  const start = performance.now();
  let characters = 0;
  for (let i = 0; i < 20; i++) {
    // Simulate a new list for each history with shared formatting context.
    const formatters = reuse ? createChatDateFormatters(locale, timeZone) : undefined;
    for (const date of messages) {
      characters += formatMessageTime(date, formatters).length + formatDayLabel(date, today, formatters).length;
    }
  }
  return { ms: performance.now() - start, characters };
}

run(false); run(true);
const samples = [[], []];
for (let i = 0; i < 5; i++) {
  const first = i % 2;
  const a = run(Boolean(first)), b = run(!first);
  assert.equal(a.characters, b.characters);
  samples[first].push(a.ms);
  samples[1 - first].push(b.ms);
}
const median = values => values.sort((a, b) => a - b)[2];
console.log(JSON.stringify({ locale, timeZone, historiesPerSample: 20, messagesPerHistory: 250,
  baselineMedianMs: median(samples[0]), sharedMedianMs: median(samples[1]), samples }, null, 2));
