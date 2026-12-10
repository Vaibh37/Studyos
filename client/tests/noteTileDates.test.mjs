import test from "node:test";
import assert from "node:assert/strict";
import { createNoteTileDateLabeler, updatedNoteLabel } from "../src/services/noteLibrary.js";

const start = Date.parse("2026-11-01T23:45:00Z");
const reference = (note, now, timeZone) => {
  const time = new Date(note.updatedAt || note.createdAt || 0).getTime() || 0;
  if (!time) return "Recently";
  const elapsed = Math.max(0, now - time);
  if (elapsed < 60_000) return "Just now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  if (elapsed < 604_800_000) return `${Math.floor(elapsed / 86_400_000)}d ago`;
  return new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone });
};

test("note tile labels preserve exact legacy date precedence and every elapsed boundary", () => {
  const label = createNoteTileDateLabeler();
  const notes = [
    { updatedAt: new Date(start).toISOString(), createdAt: "2024-01-01" },
    { updatedAt: "", createdAt: new Date(start) },
    { updatedAt: "invalid", createdAt: new Date(start) },
    {}, { updatedAt: 0, createdAt: "1970-01-01T00:00:00Z" },
    { updatedAt: new Date(start + 60_000) },
  ];
  const offsets = [-1000, 0, 59_999, 60_000, 3_599_999, 3_600_000, 86_399_999,
    86_400_000, 604_799_999, 604_800_000, 604_800_001];
  for (const offset of offsets) {
    for (const note of notes) {
      const now = start + offset;
      assert.equal(updatedNoteLabel(note.updatedAt || note.createdAt, now), reference(note, now));
    }
  }
  for (const zone of ["UTC", "Asia/Kolkata", "America/New_York"]) {
    for (const offset of offsets) {
      for (const note of notes) assert.equal(label(note, start + offset, zone), reference(note, start + offset, zone));
    }
  }
});

test("unchanged notes parse once and reuse absolute dates across selection and filtering; new records and zones refresh", () => {
  const label = createNoteTileDateLabeler();
  let reads = 0, formats = 0, constructions = 0;
  const note = { get updatedAt() { reads++; return new Date(start).toISOString(); } };
  const Original = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function (...args) {
    constructions++;
    const formatter = new Original(...args);
    return { format(value) { formats++; return formatter.format(value); } };
  };
  try {
    assert.equal(label(note, start, "UTC"), "Just now");
    assert.equal(label(note, start + 60_000, "UTC"), "1m ago");
    assert.equal(label(note, start + 604_800_000, "UTC"), "1 Nov");
    for (let i = 0; i < 100; i++) assert.equal(label(note, start + 604_800_000 + i, "UTC"), "1 Nov");
    assert.deepEqual([reads, formats], [1, 1]);
    assert.equal(label(note, start + 604_800_000, "Asia/Kolkata"), "2 Nov");
    assert.deepEqual([reads, formats], [1, 2]);
    assert.equal(label({...note, updatedAt: new Date(start + 604_800_000)}, start + 604_800_000, "Asia/Kolkata"), "Just now");
    assert.equal(formats, 2);
    assert.equal(constructions, 2);
    for (let i = 0; i < 100; i++) {
      assert.equal(label({ updatedAt: new Date(start) }, start + 604_800_000, "Asia/Kolkata"), "2 Nov");
    }
    assert.equal(formats, 102);
    assert.equal(constructions, 2, "Reuse the formatter across different notes in the same zone");
  } finally { Intl.DateTimeFormat = Original; }
});
