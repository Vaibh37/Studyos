import { useRef, useState } from "react";
import { Link } from "react-router";
import { auth } from "../firebase";
import { createDeck } from "../services/flashcards";
import { normalizeCard } from "../services/flashcardCore.mjs";
import { createLocalId } from "../services/localDb";
import { suggestRecallCards, MAX_RECALL_CARDS } from "../services/noteRecall";
import DialogSurface from "./DialogSurface";
import { Cards, Plus, X, CheckCircle2, ArrowRight } from "./icons";
import "../styles/note-recall.css";

const blank = () => ({ id: createLocalId(), front: "", back: "", include: true });

export default function NoteRecallDialog({ title, content, guest, uid, onClose }) {
  const [name, setName] = useState(() => (title.trim() || "Untitled note").slice(0, 70) + " · Recall");
  const [rows, setRows] = useState(() => {
    const suggestions = suggestRecallCards(content);
    return suggestions.length ? suggestions.map(card => ({ ...card, id: createLocalId(), include: true })) : [blank()];
  });
  const [deckId] = useState(createLocalId);
  const [expandedId, setExpandedId] = useState(() => rows[0]?.id);
  const [busy, setBusy] = useState(false);
  const [retryOnly, setRetryOnly] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(null);
  const locked = useRef(false);
  const count = rows.filter(row => row.include).length;
  const ready = count > 0 && name.trim() && rows.every(row => !row.include || (row.front.trim() && row.back.trim()));
  const update = (id, field, value) => setRows(current => current.map(row => row.id === id ? { ...row, [field]: value } : row));
  const dismiss = () => { if (!locked.current) onClose(); };

  async function save(event) {
    event.preventDefault();
    if (locked.current || !ready || saved) return;
    if (guest ? Boolean(auth.currentUser) : !uid || auth.currentUser?.uid !== uid) {
      setError("Your sign-in changed. Close this dialog and try again."); return;
    }
    locked.current = true; setBusy(true); setError("");
    try {
      const cards = rows.filter(row => row.include).map(row => normalizeCard(row));
      const deck = await createDeck(guest, { _id: deckId, name: name.trim(), cards });
      if ((guest ? Boolean(auth.currentUser) : auth.currentUser?.uid !== uid)) {
        setError("Your sign-in changed. Check Flashcards in the original workspace."); return;
      }
      if (deck._id !== deckId || deck.name !== name.trim() || deck.cards.length !== cards.length ||
          cards.some(card => !deck.cards.some(item => item.id === card.id && item.front === card.front && item.back === card.back))) {
        setRetryOnly(true);
        setError("A deck may already exist with different content. Check your Flashcards before creating another deck.");
        return;
      }
      setSaved(deck);
    } catch (cause) {
      // A timeout may have committed. Keep the same deck and card IDs and
      // disable edits until retry confirms the exact payload, avoiding duplicates.
      if (cause?.uncertain) setRetryOnly(true);
      setError(cause?.message || "Could not create the deck. Try again.");
    } finally { locked.current = false; setBusy(false); }
  }
  return <div className="n3-confirm-overlay note-recall-overlay">
    <DialogSurface as="section" className="note-recall-dialog" aria-labelledby="note-recall-title" onDismiss={dismiss}>
      <header className="note-recall-header">
        <div><span><Cards size={17} /> Active recall</span><h2 id="note-recall-title">Turn notes into flashcards</h2></div>
        <button type="button" className="note-recall-icon" aria-label="Close recall builder" onClick={dismiss} disabled={busy}><X size={20} /></button>
      </header>
      {saved ? <div className="note-recall-success" role="status"><CheckCircle2 size={36} /><h3>Deck created</h3><p>{saved.cards.length} cards in “{saved.name}”. Study them with spaced repetition in Flashcards.</p><div><button type="button" onClick={dismiss}>Back to note</button><Link to="/app/flashcards">Open Flashcards <ArrowRight size={15} /></Link></div></div> :
        <form className="note-recall-form" onSubmit={save}>
          <p className="note-recall-description">Draft prompts from your note's headings, definitions and question–answer pairs. Review or edit every card before saving. No AI service receives your notes.</p>
          <label className="note-recall-name">Deck name<input value={name} onChange={e => setName(e.target.value)} maxLength={80} required disabled={busy || retryOnly} /></label>
          <div className="note-recall-list">
            {rows.map((row, index) => <fieldset className="note-recall-card" key={row.id} disabled={busy || retryOnly}>
              <div className="note-recall-row">
                <input type="checkbox" checked={row.include} aria-label={`Include card ${index + 1}`} onChange={e => update(row.id, "include", e.target.checked)} />
                <button type="button" className="note-recall-expand" aria-expanded={expandedId === row.id} aria-controls={`recall-card-${row.id}`}
                  aria-label={`Edit card ${index + 1}`} onClick={() => setExpandedId(value => value === row.id ? null : row.id)}>
                  <span><small>Card {index + 1}</small><strong>{row.front || "New card"}</strong>{expandedId !== row.id && <small className="note-recall-preview">{row.back || "No answer yet"}</small>}</span><span aria-hidden="true">{expandedId === row.id ? "−" : "+"}</span>
                </button>
              </div>
              {expandedId === row.id && <div id={`recall-card-${row.id}`} className="note-recall-fields">
                <label>Question<textarea rows={2} maxLength={240} value={row.front} onChange={e => update(row.id, "front", e.target.value)} disabled={!row.include} aria-label={`Question ${index + 1}`} /></label>
                <label>Answer<textarea rows={3} maxLength={400} value={row.back} onChange={e => update(row.id, "back", e.target.value)} disabled={!row.include} aria-label={`Answer ${index + 1}`} /></label>
              </div>}
            </fieldset>)}
          </div>
          {error && <p className="note-recall-error" role="alert">{error}</p>}
          <footer className="note-recall-footer">
            <button type="button" onClick={() => { const row = blank(); setRows(current => [...current, row]); setExpandedId(row.id); }} disabled={busy || retryOnly || rows.length >= MAX_RECALL_CARDS}><Plus size={17} /> Add card</button>
            <span>{count} selected</span>
            <button className="note-recall-primary" type="submit" disabled={!ready || busy}>{busy ? "Saving…" : retryOnly ? "Retry same deck" : "Create deck"}</button>
          </footer>
        </form>}
    </DialogSurface>
  </div>;
}
