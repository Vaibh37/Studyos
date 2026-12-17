import test from "node:test";
import assert from "node:assert/strict";
import { buildSubjectList } from "../src/services/subjectList.js";

const subjects = [
  { _id: "b", name: "Biology", code: "BIO", description: "Cell science", createdAt: "2026-11-01" },
  { _id: "a", name: "Algebra", code: "SCI 101", description: "Linear systems", createdAt: "2026-11-02" },
  { _id: "c", name: "Biology", code: "", description: "Marine science", createdAt: "invalid" },
  { _id: "d", name: "Data", createdAt: "2026-11-04" },
  { _id: 5, name: "Physics", description: "Linear motion", createdAt: "2026-11-05" },
];
const metrics = new Map([
  ["b", { totalFocusSeconds: 100, pendingTasks: 3, lastStudiedAt: new Date("2026-11-08") }],
  ["a", { totalFocusSeconds: 100, pendingTasks: 0, lastStudiedAt: null }],
  ["c", { totalFocusSeconds: 30, pendingTasks: 3, lastStudiedAt: new Date("invalid") }],
  ["5", { totalFocusSeconds: 120, pendingTasks: 3, lastStudiedAt: new Date("2026-11-08") }],
]);

function previous(search, sortBy) {
  const query = search.trim().toLowerCase();
  return subjects.filter(subject => !query || [subject.name, subject.code, subject.description]
    .filter(Boolean).some(value => String(value).toLowerCase().includes(query))).sort((a, b) => {
    const first = metrics.get(String(a._id));
    const second = metrics.get(String(b._id));
    if (sortBy === "name") return a.name.localeCompare(b.name);
    if (sortBy === "focus") return (second?.totalFocusSeconds || 0) - (first?.totalFocusSeconds || 0);
    if (sortBy === "tasks") return (second?.pendingTasks || 0) - (first?.pendingTasks || 0);
    const activity = (subject, metric) => metric?.lastStudiedAt?.getTime?.() ||
      (subject.createdAt ? new Date(subject.createdAt).getTime() : 0) || 0;
    return activity(b, second) - activity(a, first);
  });
}

test("subject list matches filter-then-sort for every mode, ties, and legacy dates", () => {
  for (const mode of ["activity", "name", "focus", "tasks"]) {
    const view = buildSubjectList(subjects, metrics, mode);
    for (const search of ["", "  ", "b", "BIO", " Science ", "linear", "sci 101", "data", "missing"]) {
      assert.deepEqual(view.filter(search), previous(search, mode), mode + ": " + search);
    }
    assert.strictEqual(view.filter("")[0], previous("", mode)[0]);
    assert.strictEqual(view.filter(""), view.filter("  "));
  }
  assert.deepEqual(buildSubjectList([], new Map(), "activity").filter("x"), []);
});

test("subject search does not rebuild activity keys or compare names again", () => {
  let dateReads = 0;
  let comparisons = 0;
  let fieldReads = 0;
  const names = ["Test D", "Test A", "Test C", "Test B"];
  const rows = names.map((name, index) => ({
    _id: index,
    get name() { fieldReads++; return name; },
    get createdAt() { dateReads++; return "2026-11-0" + (index + 1); },
  }));
  const original = String.prototype.localeCompare;
  String.prototype.localeCompare = function (...args) {
    if (String(this).startsWith("Test ")) comparisons++;
    return original.apply(this, args);
  };
  try {
    const nameView = buildSubjectList(rows, new Map(), "name");
    const activityView = buildSubjectList(rows, new Map(), "activity");
    assert(comparisons > 0);
    assert(dateReads > 0);
    const before = [dateReads, comparisons, fieldReads];
    for (const search of ["t", "te", "tes", "test", "test a", "test", "", "nope"]) {
      nameView.filter(search);
      activityView.filter(search);
    }
    assert.deepEqual([dateReads, comparisons, fieldReads], before);
  } finally {
    String.prototype.localeCompare = original;
  }
});

test("subject search matches literal punctuation in codes and descriptions", async () => {
  const { buildSubjectList } = await import("../src/services/subjectList.js");
  const rows=[{_id:"2",name:"Zoology",code:"BIO.1"},{_id:"1",name:"Algorithms",description:"C++ patterns"},{_id:"3",name:"Physics",code:"BIOX1"}];
  const list=buildSubjectList(rows,new Map(),"name");
  assert.deepEqual(list.filter(" bio.1 "),[rows[0]]);
  assert.deepEqual(list.filter("C++"),[rows[1]]);
  assert.deepEqual(list.filter(".*"),[]);
  assert.deepEqual(list.filter(""),[rows[1],rows[2],rows[0]]);
});

test("sort subject names safely when legacy labels are missing", async () => {
  const { buildSubjectList } = await import("../src/services/subjectList.js");
  const records = [{ _id: "missing" }, { _id: "z", name: "Z" }, { _id: "a", name: "A" }];
  assert.deepEqual(buildSubjectList(records, new Map(), "name").filter("").map(x => x._id), ["missing","a","z"]);
});

test("filter case-insensitive subject codes without modifying source records", async () => {
  const { buildSubjectList }=await import("../src/services/subjectList.js");
  const s=Object.freeze({_id:"s",name:"Math",code:"CS-101"});
  const rows=Object.freeze([s]);const index=buildSubjectList(rows,new Map(),"name");
  assert.deepEqual(index.filter(" cs-101 "),[s]);assert.deepEqual(index.filter("missing"),[]);
});

test("preserve original order for equally ranked focus totals", async () => {
  const {buildSubjectList}=await import("../src/services/subjectList.js");
  const rows=[{_id:"b",name:"B"},{_id:"a",name:"A"}],metrics=new Map(rows.map(x=>[x._id,{totalFocusSeconds:30}]));
  assert.deepEqual(buildSubjectList(rows,metrics,"focus").filter(""),rows);
});
