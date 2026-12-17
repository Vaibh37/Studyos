import test from "node:test";
import assert from "node:assert/strict";
import { createNoteDraftStore, noteFields } from "../src/services/noteDrafts.js";

const alice = {}, bob = {};
const a = { _id: "a", title: "A", content: "original A" };
const b = { _id: "b", title: "B", content: "original B" };
const edit = (note, content) => ({ ...noteFields(note), content });

test("recovery selects the most recently edited unsaved note, not the most recently created draft", () => {
  const store = createNoteDraftStore();
  store.activate(alice);
  store.remember(alice, a, edit(a, "first edit"));
  store.remember(alice, b, edit(b, "second draft"));
  assert.equal(store.latestId(alice), "b");
  store.remember(alice, a, edit(a, "latest edit"));
  assert.equal(store.latestId(alice), "a");
  assert.deepEqual(store.recover(alice, a), { fields: edit(a, "latest edit"), conflict: false });
  assert.equal(store.recover(alice, { ...a, content: "remote edit" }).conflict, true);
  store.remember(alice, a, noteFields(a));
  assert.equal(store.latestId(alice), "b");
  assert.equal(store.latestId(bob), "");
  store.activate(bob);
  assert.equal(store.latestId(bob), "");
});

test("a late save acknowledgement updates the original base without promoting an older draft", () => {
  const store = createNoteDraftStore();
  store.activate(alice);
  const submitted = edit(a, "submitted edit");
  store.remember(alice, a, submitted, { pendingSave: true });
  store.remember(alice, a, edit(a, "unsaved follow-up"));
  store.remember(alice, b, edit(b, "more recent draft"));
  const updated = { ...a, ...submitted };
  store.commit(alice, a, submitted, updated);
  assert.equal(store.latestId(alice), "b");
  assert.deepEqual(store.recover(alice, updated), { fields: edit(a, "unsaved follow-up"), conflict: false });
});

test("account switches discard unsaved note drafts and ignore stale save acknowledgements", async () => {
  const { createNoteDraftStore, noteFields } = await import("../src/services/noteDrafts.js");
  const store=createNoteDraftStore(), note={_id:"shared-id",title:"A",content:"base"}, fields={...noteFields(note),content:"private"};
  store.activate("alice");store.remember("alice",note,fields);assert(store.hasUnsaved("alice"));
  store.activate("bob");store.remember("alice",note,fields);
  assert.equal(store.recover("bob",note),null);assert.equal(store.latestId("bob"),"");
  store.remember("bob",note,{...fields,content:"bob draft"});store.commit("alice",note,fields,{...note,content:"private"});
  assert.equal(store.recover("bob",note).fields.content,"bob draft");
});

test("isolate recovered note draft fields from caller mutation", async () => {
  const store=createNoteDraftStore();store.activate(alice);const changed=edit(a,"original draft");
  store.remember(alice,a,changed);changed.content="outside mutation";
  const recovered=store.recover(alice,a);recovered.fields.content="another mutation";
  assert.equal(store.recover(alice,a).fields.content,"original draft");
});

test("reject note draft deletion and clearing from a different scope", async () => {
  const store=createNoteDraftStore();store.activate(alice);
  store.remember(alice,a,edit(a,"secret"));store.remove(bob,"a");store.clear(bob);
  assert.ok(store.hasUnsaved(alice));assert.equal(store.recover(bob,a),null);
  store.clear(alice);assert.equal(store.hasUnsaved(alice),false);
});

test("remove a recovered draft already matching an authoritative save", async () => {
  const notifications=[];const store=createNoteDraftStore({onDirtyChange:v=>notifications.push(v)});store.activate(alice);
  const changed=edit(a,"saved elsewhere");store.remember(alice,a,changed);
  assert.equal(store.recover(alice,{...a,...changed}),null);
  assert.equal(store.hasUnsaved(alice),false);assert.equal(notifications.at(-1),false);
});

test("keep draft subject references opaque for both populated ID shapes", async () => {
  assert.equal(noteFields({subjectId:{_id:"subject-id",name:"Private"}}).subjectId,"subject-id");
  assert.equal(noteFields({subjectId:{id:"legacy-id",name:"Private"}}).subjectId,"legacy-id");
  assert.equal(noteFields({subjectId:{name:"Private"}}).subjectId,"");
});

test("do not create a draft until a note has a stable identifier", async () => {
  const store=createNoteDraftStore();store.activate(alice);
  store.remember(alice,{title:"Unsaved creation"},edit(a,"draft"));
  assert.equal(store.hasUnsaved(alice),false);assert.equal(store.latestId(alice),"");
});
