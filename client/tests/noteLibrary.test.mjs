import test from "node:test";
import assert from "node:assert/strict";
import { buildNoteLibrary, words as countWords } from "../src/services/noteLibrary.js";

const id = value => value && typeof value === "object" ? String(value._id || value.id || "") : String(value || "");
const words = value => String(value || "").trim().split(/\s+/).filter(Boolean).length;
const date = value => new Date(value || 0).getTime() || 0;

test("word counts preserve split semantics for empty, legacy and multilingual note bodies", () => {
  const fixtures = [
    "", null, undefined, false, 0, 123, ["a", "b c"], "  \n\t ", "word",
    "  hello  world\nnext\tline  ", "भाषा का अभ्यास\u00a0日本語\u2028🙂",
    "a\u200bb\u0085c\u180ed", "word ".repeat(40_000),
    "x".repeat(200_000), "\u3000".repeat(200_000),
  ];
  for (const value of fixtures) assert.equal(countWords(value), words(value));
  // Compare each UTF-16 code unit when it falls between two words, including
  // every Unicode whitespace character and the look-alikes that are not space.
  for (let code = 0; code <= 0xffff; code++) {
    const char = String.fromCharCode(code);
    const value = `a${char}b`;
    assert.equal(countWords(value), words(value), `U+${code.toString(16)}`);
  }
});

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
  const library = buildNoteLibrary(notes, subjectsById);
  for (const search of ["", "  A  ", "chemistry", "beta", ".*", "no result"])
    for (const subjectFilter of ["all", "none", "math", "chem", "missing"])
      for (const sortBy of ["updated", "created", "title", "words"]) {
        const options = {search, subjectFilter, sortBy, subjectsById};
        const actual = library.filterAndSort(options);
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
  const indexed = buildNoteLibrary(library, subjectsById);
  const actual = indexed.filterAndSort(opts).map(note => note._id);
  assert.deepEqual(actual, expected);
  console.info(`Word sort (250 long notes): ${before} -> ${scans} note-content scans`);
  assert.equal(scans, library.length);
  assert(scans < before / 5, "Require at least 80% fewer content scans on the fixture");
  scans = 0;
  indexed.filterAndSort({...opts, subjectFilter: "math"});
  assert.equal(scans, 0, "Reuse counts after a filter change");
  buildNoteLibrary(library, subjectsById).filterAndSort({...opts, subjectFilter: "math"});
  assert.equal(scans, 125, "Do not count filtered-out note content");
  scans = 0;
  buildNoteLibrary(library, subjectsById).filterAndSort({...opts, sortBy: "created"});
  assert.equal(scans, 0, "Other sorts should never scan note bodies");
});

// Immediately preceding implementation, which computed a key once per match
// but repeated all text normalization and key extraction on every interaction.
function priorInteraction(notes, { search, subjectFilter, sortBy, subjectsById }) {
  const query = search.trim().toLowerCase();
  const keyFor = sortBy === "words" ? note => words(note.content)
    : sortBy === "title" ? note => String(note.title || "")
    : sortBy === "created" ? note => date(note.createdAt)
    : note => date(note.updatedAt || note.createdAt);
  return notes.filter(note => {
    const sid = id(note.subjectId);
    if (subjectFilter === "none" && sid) return false;
    if (subjectFilter !== "all" && subjectFilter !== "none" && sid !== subjectFilter) return false;
    if (!query) return true;
    return [note.title, note.content, subjectsById.get(sid)?.name, note.subjectName]
      .some(value => String(value || "").toLowerCase().includes(query));
  }).map(note => ({ note, key: keyFor(note) })).sort((a, b) => {
    if (a.note.pinned !== b.note.pinned) return Number(b.note.pinned) - Number(a.note.pinned);
    return sortBy === "title" ? a.key.localeCompare(b.key) : b.key - a.key;
  }).map(({ note }) => note);
}

test("successive long-note searches and word sorts normalize/read each body at most twice", () => {
  let reads = 0;
  const rows = Array.from({ length: 200 }, (_, i) => {
    const text = "MOLECULE Sodium Potassium ".repeat(400 + (i * 29) % 100);
    return { _id: String(i), title: `Unit ${i}`, pinned: i % 17 === 0, subjectId: i % 2 ? "chem" : "math",
      get content() { reads++; return text; } };
  });
  const library = buildNoteLibrary(rows, subjectsById);
  assert.equal(reads, 0, "Construction does not read a single note body");
  const queries = ["m", "mo", "mol", "mole", "molec", "molecu", "molecul", "molecule"];
  const opts = { sortBy: "words", subjectFilter: "all", subjectsById };
  const expected = queries.map(search => priorInteraction(rows, { ...opts, search }));
  const before = reads;
  reads = 0;
  assert.deepEqual(queries.map(search => library.filterAndSort({ ...opts, search })), expected);
  console.info(`Long-note keystrokes (${rows.length} notes, ${queries.length} queries): ${before} -> ${reads} body reads`);
  assert.equal(before, 3200);
  assert.equal(reads, 400, "One normalized body and one word count per matched note");
  reads = 0;
  library.filterAndSort({ ...opts, search: "molecule", subjectFilter: "chem" });
  assert.equal(reads, 0, "Changing a subject filter reuses the already computed fields");
});

test("case normalization is lazy and bounded; uncached bodies still search exactly", () => {
  let reads = [0, 0, 0];
  const rows = ["ABCDEF", "HIJKLM", "İ😃"].map((body, i) => ({
    _id: String(i), title: "Title", pinned: false, subjectId: i === 2 ? "math" : "chem",
    get content() { reads[i]++; return body; },
  }));
  const library = buildNoteLibrary(rows, subjectsById, { maxCachedBodyChars: 6 });
  const opts = { sortBy: "updated", subjectFilter: "all" };
  assert.deepEqual(library.filterAndSort({ ...opts, search: "" }), rows);
  assert.deepEqual(library.filterAndSort({ ...opts, search: "title" }), rows);
  assert.deepEqual(reads, [0, 0, 0], "Do not read bodies for empty and title-only matches");
  assert.deepEqual(library.filterAndSort({ ...opts, search: "abc" }), [rows[0]]);
  assert.deepEqual(library.filterAndSort({ ...opts, search: "HIJ" }), [rows[1]]);
  assert.deepEqual(library.filterAndSort({ ...opts, search: "i\u0307😃" }), [rows[2]]);
  assert.deepEqual(reads, [1, 3, 3], "Only the first six code units were retained");
  assert.deepEqual(library.filterAndSort({ ...opts, search: "titleabc" }), [], "Never match across field boundaries");
});

test("new note or subject snapshots cannot inherit stale text or sort keys", () => {
  const oldRows = [{ _id: "1", title: "Old", content: "former", pinned: false, subjectId: "chem" },
    { _id: "2", title: "Second", content: "two words", pinned: false }];
  const opts = { sortBy: "words", subjectFilter: "all" };
  const oldLibrary = buildNoteLibrary(oldRows, subjectsById);
  assert.deepEqual(oldLibrary.filterAndSort({ ...opts, search: "former" }), [oldRows[0]]);
  assert.deepEqual(oldLibrary.filterAndSort({ ...opts, search: "chemistry" }), [oldRows[0]]);
  assert.deepEqual(oldLibrary.filterAndSort({ ...opts, search: "" }), [oldRows[1], oldRows[0]]);
  const newRows = [{ ...oldRows[0], title: "New", content: "three updated words" }, oldRows[1]];
  const newLibrary = buildNoteLibrary(newRows, new Map([["chem", { name: "Biology" }]]));
  assert.deepEqual(newLibrary.filterAndSort({ ...opts, search: "former" }), []);
  assert.deepEqual(newLibrary.filterAndSort({ ...opts, search: "chemistry" }), []);
  assert.deepEqual(newLibrary.filterAndSort({ ...opts, search: "biology" }), [newRows[0]]);
  assert.deepEqual(newLibrary.filterAndSort({ ...opts, search: "updated" }), [newRows[0]]);
  assert.deepEqual(newLibrary.filterAndSort({ ...opts, search: "" }), newRows);
});

test("successive note searches and subject filters reuse each sorted mode without comparisons", () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    _id: String(i), title: `Study note ${String((i * 337) % 1000).padStart(4, "0")}`,
    pinned: i % 13 === 0, subjectId: i % 2 ? "math" : "chem", content: "chapter",
  }));
  const options = { search: "", subjectFilter: "all", sortBy: "title", subjectsById };
  const queries = ["", "s", "st", "stu", "study", "study note", "study note 0", "study note", ""];
  const states = queries.map(search => ({ ...options, search }));
  states.push({ ...options, subjectFilter: "chem" }, { ...options, subjectFilter: "math" });
  let comparisons = 0;
  const original = String.prototype.localeCompare;
  String.prototype.localeCompare = function (...args) {
    if (String(this).startsWith("Study note ")) comparisons++;
    return original.apply(this, args);
  };
  try {
    const expected = states.map(state => previous(rows, state));
    const before = comparisons;
    comparisons = 0;
    const view = buildNoteLibrary(rows, subjectsById);
    assert.deepEqual(view.filterAndSort(states[0]), expected[0]);
    const initial = comparisons;
    assert.deepEqual(states.slice(1).map(state => view.filterAndSort(state)), expected.slice(1));
    assert.equal(comparisons, initial, "No title comparisons after the initial sort");
    console.info(`Note library (1,000 notes, ${states.length} views): ${before} -> ${comparisons} comparisons`);
    assert(comparisons < before / 5);
    // Returned arrays are not the cached internal order.
    view.filterAndSort(options).reverse();
    assert.deepEqual(view.filterAndSort(options), expected[0]);
  } finally { String.prototype.localeCompare = original; }
});

test("partial word order is lazy, widens correctly, and remains separate from other modes", () => {
  let reads = [0, 0, 0];
  const rows = ["three words here", "one", "two words"].map((body, i) => ({
    _id: String(i), title: `Note ${i}`, pinned: false, subjectId: i === 1 ? "math" : "chem",
    get content() { reads[i]++; return body; },
  }));
  const view = buildNoteLibrary(rows, subjectsById);
  const opts = { search: "note", subjectFilter: "chem", sortBy: "words" };
  assert.deepEqual(view.filterAndSort(opts), [rows[0], rows[2]]);
  assert.deepEqual(reads, [1, 0, 1], "Do not read filtered-out words");
  assert.deepEqual(view.filterAndSort({ ...opts, search: "note 2" }), [rows[2]]);
  assert.deepEqual(reads, [2, 0, 1], "Only the nonmatching title needs a body search; word counts are reused");
  assert.deepEqual(view.filterAndSort({ ...opts, subjectFilter: "all" }), [rows[0], rows[2], rows[1]]);
  assert.deepEqual(reads, [2, 1, 1]);
  assert.deepEqual(view.filterAndSort({ ...opts, subjectFilter: "all", sortBy: "title" }), rows);
  assert.deepEqual(view.filterAndSort({ ...opts, subjectFilter: "all", search: "" }), [rows[0], rows[2], rows[1]]);
  assert.deepEqual(reads, [2, 1, 1]);
});

test("legacy mixed pin values retain filter-before-sort semantics", () => {
  const legacy = [...notes, { _id: "legacy", title: "First", content: "one two", subjectId: "math" },
    { _id: "numeric", title: "Z", pinned: 1, subjectId: "chem" },
    { _id: "null", title: "B", pinned: null, subjectId: "math" }];
  for (const sortBy of ["updated", "created", "title", "words"]) {
    const view = buildNoteLibrary(legacy, subjectsById);
    for (const subjectFilter of ["all", "math", "none", "chem"])
      for (const search of ["", "a", "one", "first", "", "missing"]) {
        const options = { sortBy, search, subjectFilter, subjectsById };
        assert.deepEqual(view.filterAndSort(options), previous(legacy, options));
      }
  }
});

test("note timestamps switch labels at exact relative-time thresholds", async () => {
  const { updatedNoteLabel } = await import("../src/services/noteLibrary.js");
  const stamp=Date.parse("2026-12-01T12:00:00Z");
  for(const [elapsed,label] of [[-1,"Just now"],[59999,"Just now"],[60000,"1m ago"],[3599999,"59m ago"],[3600000,"1h ago"],[86400000,"1d ago"],[604799999,"6d ago"]]) assert.equal(updatedNoteLabel(stamp,stamp+elapsed),label);
  assert.equal(updatedNoteLabel("invalid",stamp),"Recently");
});
