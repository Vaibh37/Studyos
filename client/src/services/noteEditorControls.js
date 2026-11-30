// Select only the values represented by the visible formatting controls.
// TipTap compares this snapshot by value across transactions; selection
// positions, document contents and transaction numbers must not be included.
export function selectNoteEditorControls({ editor }) {
  return {
    paragraph: editor.isActive("paragraph"),
    heading1: editor.isActive("heading", { level: 1 }),
    heading2: editor.isActive("heading", { level: 2 }),
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    strike: editor.isActive("strike"),
    bulletList: editor.isActive("bulletList"),
    orderedList: editor.isActive("orderedList"),
    taskList: editor.isActive("taskList"),
    code: editor.isActive("code"),
    codeBlock: editor.isActive("codeBlock"),
    blockquote: editor.isActive("blockquote"),
    link: editor.isActive("link"),
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
  };
}
