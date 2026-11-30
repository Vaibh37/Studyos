import test from "node:test";
import assert from "node:assert/strict";
import { filterAndSortNotes } from "../src/services/noteLibrary.js";

const id = value => value && typeof value === "object" ? String(value._id || value.id || "") : String(value || "");
const words = value => String(value || "").trim().split(/\s+/).filter(Boolean).length;
const date = value => new Date(value || 0).getTime() || 0;

// The old comparator is retained as a small oracle for ordering and scan count.
function previous(notes, { search, subjectFilter, sortBy, subjectsById }) {
  const query = search.trim().toLowerCase();
  return notes.filter(note => {
    const sid = id(note.subjectId);
    if (subjectFilter === "none" && sid) return false;
    if (subjectFilter !== "all" && subjectFilter !== "none" && sid !== subjectFilter) return false;
    if (!query) return true;
    return [note.title, note.content, subjectsById.get(sid)?.name, note.subjectName]
      .some(value => String(value || "").toLowerCase().includes(query));
  }).sort((a, b) => {
    if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
    if (sortBy === "title") return String(a.title || "").localeCompare(String(b.title || ""));
    if (sortBy === "created") return date(b.createdAt) - date(a.createdAt);
    if (sortBy === "words") return words(b.content) - words(a.content);
    return date(b.updatedAt || b.createdAt) - date(a.updatedAt || a.createdAt);
  });
}

const subjectsById = new Map([["chem", {name: "Chemistry"}], ["math", {name: "Mathematics"}]]);
const notes = [
  {_id: "1", title: "z Notes", pinned: false, subjectId: null, content: "two words", createdAt: "2026-11-22", updatedAt: "2026-11-30"},
  {_id: "2", title: "A", pinned: true, subjectId: { _id: "math" }, content: "\t  one\nword\u00a0three ", createdAt: "2026-11-24"},
  {_id: "3", title: "A", pinned: true, subjectId: "chem", subjectName: "Old chemistry", content: "beta words", createdAt: "2026-11-24", updatedAt: "invalid-date"},
  {_id: "4", title: "Literal .*", pinned: false, subjectId: "math", content: "one\nword", createdAt: "2026-11-23"},
  {_id: "5", title: "Empty", pinned: false, content: "   \n", createdAt: "invalid-date"},
  {_id: "6", title: "Same length", pinned: false, content: "one two", subjectId: { id: "chem" }, createdAt: "2026-11-22"},
];

test("note sort and search preserve existing order, literal matching, subject links and pinning", () => {
  const original = notes.slice();
  for (const search of ["", "  A  ", "chemistry", "beta", ".*", "no result"])
    for (const subjectFilter of ["all", "none", "math", "chem", "missing"])
      for (const sortBy of ["updated", "created", "title", "words"]) {
        const options = {search, subjectFilter, sortBy, subjectsById};
        const actual = filterAndSortNotes(notes, options);
        const expected = previous(notes, options);
        assert.deepEqual(actual, expected, JSON.stringify({search, subjectFilter, sortBy}));
        assert(actual.every(note => original.includes(note)), "Keep the original note records for editing");
      }
  assert.deepEqual(notes, original, "Never mutate the source library");
});

test("word sort reads every candidate's long content only once", () => {
  let scans = 0;
  // Distinct deterministic word counts in an unsorted 250-note library.
  const library = Array.from({ length: 250 }, (_, i) => {
    const text = "word ".repeat(1000 + ((i * 113) % 251) * 12);
    return {_id: String(i), pinned: i % 7 === 0, subjectId: i % 2 ? "math" : "chem", get content() { scans++; return text; }};
  });
  const opts = {search: "", subjectFilter: "all", sortBy: "words", subjectsById};
  const expected = previous(library, opts).map(note => note._id);
  const before = scans;
  scans = 0;
  const actual = filterAndSortNotes(library, opts).map(note => note._id);
  assert.deepEqual(actual, expected);
  console.info(`Word sort (250 long notes): ${before} -> ${scans} note-content scans`);
  assert.equal(scans, library.length);
  assert(scans < before / 5, "Require at least 80% fewer content scans on the fixture");
  scans = 0;
  filterAndSortNotes(library, {...opts, subjectFilter: "math"});
  assert.equal(scans, 125, "Do not count filtered-out note content");
  scans = 0;
  filterAndSortNotes(library, {...opts, sortBy: "created"});
  assert.equal(scans, 0, "Other sorts should never scan note bodies");
});
