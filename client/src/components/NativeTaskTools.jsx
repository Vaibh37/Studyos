import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Ellipsis, LayoutDashboard, Pencil, Search, Trash2, X } from "./icons";
import DialogSurface from "./DialogSurface";
import StudySelect from "./StudySelect";
import "./NativeTaskTools.css";

function TaskSheet({ title, eyebrow = "TASK WORKSPACE", id, onClose, children }) {
  return createPortal(
    <div className="native-task-backdrop" data-dialog-backdrop="" onClick={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <DialogSurface id={id} className="native-task-sheet" aria-labelledby={id + "-title"} onDismiss={onClose}>
        <header className="native-task-sheet-header">
          <div><span>{eyebrow}</span><h2 id={id + "-title"}>{title}</h2></div>
          <button type="button" className="native-task-close" aria-label="Close task tools" onClick={onClose}><X size={21} /></button>
        </header>
        {children}
      </DialogSurface>
    </div>, document.body
  );
}

export default function NativeTaskTools({ search, setSearch, priority, setPriority, subject, setSubject, subjects, count, loading, onClear }) {
  const [slot, setSlot] = useState(null);
  const [open, setOpen] = useState(false);
  const activeCount = [!!search.trim(), priority !== "all", subject !== "all"].filter(Boolean).length;
  const countLabel = loading ? "Loading tasks…" : count + (count === 1 ? " task" : " tasks");
  useLayoutEffect(() => { setSlot(document.getElementById("native-task-tools-slot")); }, []);
  const launcher = <button type="button" className="native-icon-button native-task-launcher"
    aria-label={activeCount ? "Task tools, " + activeCount + " active filters" : "Task tools"}
    aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? "native-task-tools-dialog" : undefined}
    title="Search and filter tasks" onClick={() => setOpen(true)}>
    <LayoutDashboard size={24} weight="regular" aria-hidden="true" />
    {activeCount > 0 && <span className="native-task-filter-dot" aria-hidden="true" />}
  </button>;
  return <>
    {slot ? createPortal(launcher, slot) : launcher}
    <div className="native-tasks-summary">
      <span aria-live="polite">{countLabel}</span>
      {!!activeCount && <div className="native-task-active-filters">
        <button type="button" onClick={() => setOpen(true)}>{activeCount} {activeCount === 1 ? "filter" : "filters"} active</button>
        <button type="button" aria-label="Clear active filters" onClick={onClear}><X size={14} /></button>
      </div>}
    </div>
    {open && <TaskSheet id="native-task-tools-dialog" title="Search & filters" onClose={() => setOpen(false)}>
      <p className="native-task-sheet-description">Find the tasks you want to work on.</p>
      <label className="native-task-filter-label" htmlFor="native-task-search">Search tasks</label>
      <div className="native-task-search">
        <Search size={18} aria-hidden="true" />
        <input id="native-task-search" type="search" placeholder="Search by task name…" value={search} onChange={e => setSearch(e.target.value)} autoComplete="off" />
      </div>
      <span className="native-task-filter-label" id="native-task-priority-label">Priority</span>
      <div className="native-task-priorities" role="group" aria-labelledby="native-task-priority-label">
        {["all", "high", "medium", "low"].map(value => <button key={value} type="button" aria-pressed={value === priority}
          className={"native-task-priority-" + value} onClick={() => setPriority(value)}>
          {value === "all" ? "Any" : value[0].toUpperCase()+value.slice(1)}
        </button>)}
      </div>
      <span className="native-task-filter-label">Subject</span>
      <StudySelect value={subject} onChange={setSubject} options={subjects} ariaLabel="Filter by subject" className="native-task-subject" placeholder="All subjects" />
      <footer className="native-task-sheet-actions">
        <button type="button" className="native-task-secondary" onClick={onClear} disabled={!activeCount}>Clear filters</button>
        <button type="button" className="native-task-primary" onClick={() => setOpen(false)}>{loading ? "Done" : "Show " + countLabel}</button>
      </footer>
    </TaskSheet>}
  </>;
}

export function NativeTaskRowActions({ title, disabled, onEdit, onDelete }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <button type="button" className="native-task-row-menu" disabled={disabled} aria-label={"Options for " + title}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><Ellipsis size={22} /></button>
    {open && <TaskSheet id="native-task-row-dialog" title="Task options" eyebrow="MANAGE TASK" onClose={close}>
      <p className="native-task-sheet-description native-task-row-name">{title}</p>
      <div className="native-task-row-options">
        <button type="button" onClick={() => { close(); onEdit(); }}><Pencil size={19} /> Edit task</button>
        <button type="button" className="native-task-delete-option" onClick={() => { close(); onDelete(); }}><Trash2 size={19} /> Delete task</button>
      </div>
    </TaskSheet>}
  </>;
}
