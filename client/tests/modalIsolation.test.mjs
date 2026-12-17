import test from "node:test";
import assert from "node:assert/strict";
import { createModalIsolation } from "../src/services/modalIsolation.js";

function element({ inert = false, backdrop = false } = {}) {
  return { inert, children: [], parentElement: null, hasAttribute(name) { return name === "data-dialog-backdrop" && backdrop; } };
}
function append(parent, ...children) {
  for (const child of children) { child.parentElement = parent; parent.children.push(child); }
}
function fixture() {
  const body = element(), app = element(), sidebar = element(), workspace = element();
  const library = element(), editor = element(), external = element({ inert: true }), backdrop = element({ backdrop: true });
  append(body, app, external);
  append(app, sidebar, workspace, backdrop);
  append(workspace, library, editor);
  const isolation = createModalIsolation({ isElement: () => true, body: () => body });
  return { body, app, sidebar, workspace, library, editor, external, backdrop, isolation };
}
test("an upper modal retains all background isolation when an underlying responsive editor deactivates", () => {
  const f = fixture(), top = element();
  const editorEntry = f.isolation.add(f.editor);
  assert.equal(f.sidebar.inert, true);
  assert.equal(f.library.inert, true);
  append(f.app, top);
  const topEntry = f.isolation.add(top);
  assert.equal(f.workspace.inert, true);
  assert.equal(f.library.inert, false, "redundant child ownership is released");
  assert.equal(f.isolation.remove(editorEntry), false);
  assert.equal(f.sidebar.inert, true);
  assert.equal(f.workspace.inert, true);
  assert.equal(f.isolation.top(), topEntry);
  assert.equal(top.inert, false);
  assert.equal(f.isolation.remove(topEntry), true);
  assert.equal(f.sidebar.inert, false);
  assert.equal(f.workspace.inert, false);
  assert.equal(f.external.inert, true, "must not clear pre-existing inert");
  assert.equal(f.backdrop.inert, false);
});
test("reactivating the blocked underlying editor does not steal the top modal", () => {
  const f = fixture(), top = element();
  const editorEntry = f.isolation.add(f.editor);
  append(f.app, top);
  const topEntry = f.isolation.add(top);
  f.isolation.remove(editorEntry);
  const reopened = f.isolation.add(f.editor);
  assert.equal(f.isolation.top(), topEntry);
  assert.equal(top.inert, false);
  assert.equal(f.workspace.inert, true);
  f.isolation.remove(topEntry);
  assert.equal(f.isolation.top(), reopened);
  assert.equal(f.workspace.inert, false);
  assert.equal(f.editor.inert, false);
  assert.equal(f.library.inert, true);
  f.isolation.remove(reopened);
  assert.equal(f.sidebar.inert, false);
  assert.equal(f.library.inert, false);
});
test("a new nested surface can open inside an inert branch and restore the previous top on close", () => {
  const f = fixture(), nested = element();
  const editorEntry = f.isolation.add(f.editor);
  append(f.library, nested);
  const next = f.isolation.add(nested);
  assert.equal(f.isolation.top(), next);
  assert.equal(f.library.inert, false);
  assert.equal(f.editor.inert, true);
  f.isolation.remove(next);
  assert.equal(f.isolation.top(), editorEntry);
  assert.equal(f.editor.inert, false);
  assert.equal(f.library.inert, true);
  f.isolation.remove(editorEntry);
  assert.equal(f.library.inert, false);
});
test("a remounted top surface remains top instead of being misclassified as an underlying editor", () => {
  const f = fixture(), nested = element();
  const editorEntry = f.isolation.add(f.editor);
  append(f.library, nested);
  const first = f.isolation.add(nested);
  f.isolation.remove(first);
  const second = f.isolation.add(nested);
  assert.equal(f.isolation.top(), second);
  assert.equal(f.library.inert, false);
  f.isolation.remove(second);
  f.isolation.remove(editorEntry);
});

test("duplicate modal cleanup preserves pre-existing inert background elements", async () => {
  const { createModalIsolation } = await import("../src/services/modalIsolation.js");
  const body={children:[],parentElement:null};const node=inert=>({inert,children:[],parentElement:body,hasAttribute:()=>false});
  const surface=node(false),background=node(false),external=node(true);body.children=[surface,background,external];
  const isolation=createModalIsolation({body:()=>body,isElement:()=>true});
  const entry=isolation.add(surface);assert.equal(background.inert,true);assert.equal(isolation.remove(entry),true);assert.equal(isolation.remove(entry),false);
  assert.equal(background.inert,false);assert.equal(external.inert,true);assert.equal(isolation.top(),undefined);
});

test("leave backdrop controls interactive while opening and closing a dialog", async () => {
  const f=fixture();const entry=f.isolation.add(f.editor);
  assert.equal(f.backdrop.inert,false);assert.equal(f.sidebar.inert,true);
  f.isolation.remove(entry);assert.equal(f.backdrop.inert,false);assert.equal(f.sidebar.inert,false);
});

test("ignore unrelated modal cleanup without changing top isolation", async () => {
  const f=fixture();const entry=f.isolation.add(f.editor);
  assert.equal(f.isolation.remove({surface:f.editor}),false);
  assert.equal(f.isolation.top(),entry);assert.equal(f.library.inert,true);
  f.isolation.remove(entry);assert.equal(f.library.inert,false);
});
