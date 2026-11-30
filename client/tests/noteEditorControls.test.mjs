import test from "node:test";
import assert from "node:assert/strict";
import { selectNoteEditorControls } from "../src/services/noteEditorControls.js";

const activeControls = {
  paragraph: ["paragraph"], heading1: ["heading", { level: 1 }], heading2: ["heading", { level: 2 }],
  bold: ["bold"], italic: ["italic"], strike: ["strike"], bulletList: ["bulletList"],
  orderedList: ["orderedList"], taskList: ["taskList"], code: ["code"], codeBlock: ["codeBlock"],
  blockquote: ["blockquote"], link: ["link"],
};

function fakeEditor() {
  const active = new Set(), history = { undo: false, redo: false };
  const key = (name, attributes) => JSON.stringify([name, attributes ?? null]);
  return {
    state: { selection: { from: 1, to: 1 }, doc: "hello" },
    isActive: (name, attributes) => active.has(key(name, attributes)),
    can: () => ({ undo: () => history.undo, redo: () => history.redo }),
    setActive: (...args) => active.add(key(...args)),
    clear: () => active.clear(),
    history,
  };
}

test("selector maps all thirteen visible marks/nodes and both history controls exactly", () => {
  const editor = fakeEditor();
  const allOff = Object.fromEntries([...Object.keys(activeControls), "canUndo", "canRedo"].map(key => [key, false]));
  assert.deepEqual(selectNoteEditorControls({ editor }), allOff);
  for (const [control, args] of Object.entries(activeControls)) {
    editor.clear();
    editor.setActive(...args);
    assert.deepEqual(selectNoteEditorControls({ editor }), { ...allOff, [control]: true }, control);
  }
  editor.history.undo = true; editor.history.redo = true;
  assert.deepEqual(selectNoteEditorControls({ editor }), { ...allOff, link: true, canUndo: true, canRedo: true });
});

test("same visible formatting/history produces equal snapshots across cursor moves, typing and transactions", () => {
  const editor = fakeEditor();
  editor.setActive("paragraph"); editor.history.undo = true;
  const before = selectNoteEditorControls({ editor, transactionNumber: 0 });
  for (let pos = 1; pos <= 100; pos++) {
    editor.state.selection = { from: pos, to: pos };
    editor.state.doc += "a";
    assert.deepEqual(selectNoteEditorControls({ editor, transactionNumber: pos }), before);
  }
  editor.setActive("bold");
  assert.deepEqual(selectNoteEditorControls({ editor }), { ...before, bold: true });
  editor.clear(); editor.setActive("paragraph"); editor.history.undo = false; editor.history.redo = true;
  assert.deepEqual(selectNoteEditorControls({ editor }), { ...before, canUndo: false, canRedo: true });
});
