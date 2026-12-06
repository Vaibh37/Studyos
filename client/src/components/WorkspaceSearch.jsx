import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import DialogSurface from "./DialogSurface";
import { ArrowRight, BookOpen, Cards, CheckSquare, FileText, Search, X } from "./icons";
import { localDb } from "../services/localDb";
import { readStudyData } from "../services/api";
import { listDecks } from "../services/flashcards";
import { indexStudyRecords, createWorkspaceSearchIndex, searchIntent, workspaceScope, searchKinds } from "../services/workspaceSearch.mjs";
import "../styles/workspace-search.css";

const icons = { page: ArrowRight, task: CheckSquare, note: FileText, subject: BookOpen, deck: Cards };
const resultKey = item => item.kind + ":" + (item.id || item.page);

export default function WorkspaceSearch({ guest, user, onClose }) {
  const navigate = useNavigate();
  const scope = workspaceScope(guest, user);
  const [query, setQuery] = useState("");
  const [started, setStarted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState({ records: [], failed: 0, loading: false });
  const [active, setActive] = useState(0);
  const list = useRef(null);
  const searchIndex = useMemo(() => createWorkspaceSearchIndex(data.records), [data.records]);
  const results = useMemo(() => searchIndex.match(query), [query, searchIndex]);
  const index = Math.min(active, Math.max(0, results.length - 1));

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    if (!started || !scope) return;
    let cancelled = false;
    setData({ records: [], failed: 0, loading: true });
    // Only open the existing private libraries once the user actually searches.
    // Notes use the existing editor read; only titles survive in this index.
    Promise.allSettled(searchKinds.map(async ({ kind, page }) => indexStudyRecords(kind,
      kind === "deck" ? await listDecks(guest)
        : guest ? await localDb.getAll(page) : await readStudyData("/api/" + page, { fresh: attempt > 0 })
    ))).then(outcomes => {
      if (cancelled) return;
      setData({
        records: outcomes.flatMap(result => result.status === "fulfilled" ? result.value : []),
        failed: outcomes.filter(result => result.status === "rejected").length,
        loading: false,
      });
    });
    return () => { cancelled = true; };
  }, [started, scope, guest, attempt]);

  function choose(item) {
    if (!item) return;
    onClose();
    navigate("/app/" + item.page, { state: searchIntent(scope, item) });
  }

  function keyDown(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!results.length) return;
      const next = (index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
      setActive(next);
      list.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && results[index]) {
      event.preventDefault();
      choose(results[index]);
    }
  }

  const searching = Boolean(query.trim());
  return <div className="workspace-search-overlay" data-dialog-backdrop onClick={onClose}>
    <DialogSurface className="workspace-search" aria-labelledby="workspace-search-title" onDismiss={onClose}
      initialFocus="#workspace-search-input" onClick={event => event.stopPropagation()}>
      <header className="workspace-search-header">
        <div><span className="workspace-search-eyebrow">YOUR WORKSPACE</span><h2 id="workspace-search-title">Find anything</h2></div>
        <button type="button" className="workspace-search-close" aria-label="Close search" onClick={onClose}><X size={21} /></button>
      </header>
      <div className="workspace-search-input">
        <Search size={21} aria-hidden="true" />
        <input id="workspace-search-input" role="combobox" aria-label="Search workspace" aria-expanded={true}
          aria-autocomplete="list" aria-controls="workspace-search-results"
          aria-activedescendant={results.length ? "workspace-search-result-" + index : undefined}
          autoComplete="off" spellCheck={false} placeholder="Pages, tasks, notes, decks..."
          value={query} onKeyDown={keyDown} onChange={event => {
            setQuery(event.target.value); setActive(0);
            if (event.target.value.trim()) setStarted(true);
          }} />
      </div>
      <div className="workspace-search-section">
        <span>{searching ? "SEARCH RESULTS" : "JUMP TO A PAGE"}</span>
        <span aria-live="polite">{searching && data.loading ? "Searching…" : results.length + " results"}</span>
      </div>
      <div id="workspace-search-results" role="listbox" aria-label="Workspace matches" className="workspace-search-results" ref={list}>
        {results.map((item, i) => {
          const Icon = icons[item.kind];
          const type = item.kind === "page" ? "Page" : searchKinds.find(spec => spec.kind === item.kind)?.label;
          return <div key={resultKey(item)} id={"workspace-search-result-" + i} role="option" aria-selected={index === i}
            className={"workspace-search-result" + (index === i ? " is-active" : "")}
            onMouseMove={() => setActive(i)} onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
            <span className={"workspace-search-icon " + item.kind}><Icon size={20} aria-hidden="true" /></span>
            <span className="workspace-search-label">{item.label}<small>{type}</small></span>
            <ArrowRight className="workspace-search-arrow" size={17} aria-hidden="true" />
          </div>;
        })}
      </div>
      {searching && !data.loading && !results.length && <p className="workspace-search-empty">No matches yet. Try another title or page name.</p>}
      {searching && data.failed > 0 && <div className="workspace-search-warning" role="status">Some libraries couldn't load. <button type="button" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>}
      <footer className="workspace-search-footer"><span>Search stays in your workspace.</span><span className="workspace-search-keys">↑ ↓ Navigate <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close</span></footer>
    </DialogSurface>
  </div>;
}
