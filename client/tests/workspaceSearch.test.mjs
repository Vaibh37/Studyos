import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceSearchIndex, indexStudyRecords, matchWorkspace, resolveSearchIntent, searchIntent, workspaceScope, workspacePages } from "../src/services/workspaceSearch.mjs";

test("empty search offers page shortcuts without indexing or exposing private titles", () => {
  const records = indexStudyRecords("note", [{ _id: "note", title: "Cell biology", content: "private body" }]);
  assert.deepEqual(matchWorkspace("", records), workspacePages);
  assert.deepEqual(records, [{ kind: "note", page: "notes", id: "note", label: "Cell biology", keywords: "Note" }]);
  assert.deepEqual(matchWorkspace("private body", records), []);
});

test("search understands case, normalized accents, type words and page aliases", () => {
  const records = [
    ...indexStudyRecords("deck", [{ _id: "d", name: "Cell biology" }]),
    ...indexStudyRecords("task", [{ _id: "t", title: "Biology lab" }]),
    ...indexStudyRecords("note", [{ _id: "n", title: "Café notes" }]),
  ];
  assert.equal(matchWorkspace("BIOLOGY LAB", records)[0].id, "t");
  assert.equal(matchWorkspace("biology deck", records)[0].id, "d");
  assert.equal(matchWorkspace("cafe\u0301", records)[0].id, "n");
  assert.equal(matchWorkspace("pomodoro", records)[0].page, "focus");
  assert.equal(matchWorkspace("biology", records).length, 2);
});

test("search ranks an exact title above prefix, caps results and skips invalid records", () => {
  const records = indexStudyRecords("task", [
    { _id: "1", title: "Math worksheet" }, { _id: "2", title: "Math" }, { _id: "3", title: "Review math" },
    ...Array.from({ length: 40 }, (_, i) => ({ _id: "n" + i, title: "Math " + i })),
    { _id: "bad", title: "" }, { title: "missing ID" }, null,
  ]);
  assert.equal(records.length, 43);
  assert.equal(matchWorkspace("math", records)[0].id, "2");
  assert.equal(matchWorkspace("math", records).length, 18);
});

test("record intents contain no title and only resolve to matching owned library items", () => {
  const guest = workspaceScope(true, { uid: "alice" });
  const alice = workspaceScope(false, { uid: "alice" });
  const bob = workspaceScope(false, { uid: "bob" });
  const rows = [{ _id: "same", title: "Private title" }];
  const item = indexStudyRecords("note", rows)[0];
  const state = searchIntent(alice, item);
  assert.deepEqual(state, { workspaceSearch: { scope: "account:alice", kind: "note", id: "same" } });
  assert.equal(resolveSearchIntent(state, alice, "note", rows), rows[0]);
  for (const other of [guest, bob, null]) assert.equal(resolveSearchIntent(state, other, "note", rows), null);
  assert.equal(resolveSearchIntent(state, alice, "task", rows), null);
  assert.equal(resolveSearchIntent(state, alice, "note", []), null);
  assert.equal(searchIntent(alice, workspacePages[0]), null);
});

test("bounded search ranks preserve exact legacy ordering, ties, accents and page aliases", () => {
  const normalize = value => value.normalize("NFKC").toLowerCase().trim();
  function reference(query, records) {
    const term = normalize(query);
    if (!term) return workspacePages;
    const words = term.split(/\s+/);
    return [...workspacePages, ...records].flatMap((item, index) => {
      const label = normalize(item.label), keywords = normalize(item.keywords || "");
      if (!words.every(word => label.includes(word) || keywords.includes(word))) return [];
      const score = label === term ? 0 : label.startsWith(term) ? 1 : label.includes(term) ? 2 :
        words.every(word => label.includes(word)) ? 3 : 4;
      return [{ item, score, index }];
    }).sort((a, b) => a.score - b.score || a.index - b.index).slice(0, 18).map(entry => entry.item);
  }
  const records = [
    ...indexStudyRecords("task", Array.from({ length: 90 }, (_, i) => ({ _id: "p" + i, title: "Math " + i }))),
    ...indexStudyRecords("note", Array.from({ length: 40 }, (_, i) => ({ _id: "n" + i, title: "Review math" }))),
    ...indexStudyRecords("deck", Array.from({ length: 25 }, (_, i) => ({ _id: "d" + i, name: "Math" }))),
    ...indexStudyRecords("subject", [{ _id: "late", name: "Math" }, { _id: "accent", name: "Café" }]),
  ];
  const index = createWorkspaceSearchIndex(records);
  for (const query of ["", "math", "m", "Ｍａｔｈ", "Math 8", "math note", "review math", "cafe\u0301", "pomodoro", "unknown", "math   deck", "rank"]) {
    assert.deepEqual(index.match(query), reference(query, records), query);
  }
  const replacement = createWorkspaceSearchIndex(indexStudyRecords("note", [{ _id: "new", title: "New title" }]));
  assert.deepEqual(replacement.match("math"), []);
  assert.equal(replacement.match("new title")[0].id, "new");
});

test("workspace search indexes compatibility Unicode titles without private bodies", async () => {
  const { indexStudyRecords, matchWorkspace } = await import("../src/services/workspaceSearch.mjs");
  const rows=indexStudyRecords("note",[{_id:"n",title:"  ＡＢＣ  ",content:"private body keyword"}]);
  assert.equal(rows[0].label,"ＡＢＣ");assert.equal(matchWorkspace("abc",rows)[0].id,"n");
  assert.equal(matchWorkspace("private body keyword",rows).length,0);
});

test("exclude empty record IDs from the private search index", async () => {
  const { indexStudyRecords } = await import("../src/services/workspaceSearch.mjs");
  const result = indexStudyRecords("task", [{ _id: "", title: "Bad" }, { _id: "good", title: "Good" }]);
  assert.deepEqual(result.map(data=>data.id), ["good"]);
});

test("never index flashcard answers or note descriptions", async () => {
  const { indexStudyRecords, matchWorkspace }=await import("../src/services/workspaceSearch.mjs");
  const records=[...indexStudyRecords("note",[{_id:"n",title:"Biology",content:"confidentialneedle"}]),...indexStudyRecords("deck",[{_id:"d",name:"Physics",cards:[{back:"confidentialneedle"}]}])];
  assert.deepEqual(matchWorkspace("confidentialneedle",records),[]);
  assert.equal(matchWorkspace("physics",records)[0].id,"d");
});

test("do not resolve search intents against a different record kind", async () => {
  const { resolveSearchIntent }=await import("../src/services/workspaceSearch.mjs");
  const row={_id:"same"},state={workspaceSearch:{scope:"account:u",kind:"note",id:"same"}};
  assert.equal(resolveSearchIntent(state,"account:u","task",[row]),null);
  assert.equal(resolveSearchIntent(state,"account:u","note",[row]),row);
});
