import { useEffect, useMemo, useRef, useState } from "react";
import DialogSurface from "./DialogSurface";
import { ArrowRight, BookOpen, CheckCircle2, Clock3, X, Lightbulb, RefreshCw } from "./icons";
import { getNoteLearning, learningQueue, formatReviewTime, nextMemory, evidenceTerms } from "../services/noteLearningCore.mjs";
import { saveLearningReview } from "../services/noteLearning";
import { localAIAvailability, localLearningFeedback } from "../services/localLearningAI.mjs";
import useSemanticLearning from "../services/useSemanticLearning";
import "../styles/note-learning.css";

const LABELS = { forgot: "Not yet", partial: "Partly", recalled: "Recalled" };
const GRADES = ["forgot", "partial", "recalled"];
const newAttempt = () => globalThis.crypto?.randomUUID?.() || ("attempt-" + Date.now() + "-" + Math.random().toString(36).slice(2));
const keyOf = entry => entry.noteId + ":" + entry.id;
function initialSession(notes, dueOnly) {
  const entries = [], versions = Object.create(null);
  let limited = 0;
  for (const note of notes) {
    const map = getNoteLearning(note);
    const noteId = String(note._id);
    versions[noteId] = map.learning;
    limited += Number(map.limited);
    entries.push(...map.concepts.filter(concept => !dueOnly || concept.memory && concept.memory.dueAt <= Date.now()).map(concept => ({ ...concept, noteId, noteTitle: note.title || "Untitled note" })));
  }
  const queue = learningQueue(entries, Date.now(), 8, dueOnly);
  return { entries, versions, queue, outcomes: [], index: 0, repeated: new Set(), limited };
}
function statusOf(state, now) {
  if (!state) return { text: "New", tone: "new" };
  return state.dueAt <= now ? { text: "Due", tone: "due" } : { text: formatReviewTime(state.dueAt - now), tone: "ready" };
}

export default function NoteLearningDialog({ notes, dueOnly, guest, user, onReview, onClose }) {
  const semantic = useSemanticLearning();
  const [run, setRun] = useState(() => initialSession(notes, dueOnly));
  const [answer, setAnswer] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [hint, setHint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [aiStatus, setAIStatus] = useState("checking");
  const [aiFeedback, setAIFeedback] = useState(null);
  const [aiBusy, setAIBusy] = useState(false);
  const [aiError, setAIError] = useState("");
  const [download, setDownload] = useState(null);
  const aiAbort = useRef(null);
  const writeLock = useRef(false);
  const mounted = useRef(true);
  const answerRef = useRef(null);
  const headingRef = useRef(null);
  const sourceRef = useRef(null);
  const current = run.queue[run.index];
  const now = Date.now();
  const states = useMemo(() => new Map(Object.entries(run.versions).flatMap(([id, version]) =>
    version.concepts.map(memory => [id + ":" + memory.id, memory]))), [run.versions]);
  const memory = current ? states.get(keyOf(current)) : null;
  const reviewed = run.outcomes.filter(outcome => outcome.grade !== "skip");
  const counts = Object.fromEntries(GRADES.map(grade => [grade, reviewed.filter(o => o.grade === grade).length]));
  const uniqueReviewed = new Set(reviewed.map(o => o.key)).size;
  const all = run.entries.map(entry => ({ ...entry, memory: states.get(keyOf(entry)) || null }));
  const remaining = learningQueue(all.filter(entry => !run.outcomes.some(o => o.key === keyOf(entry))), now, 8, dueOnly);
  const missingTerms = current && revealed ? evidenceTerms(current, answer) : [];
  const closed = !current;

  useEffect(() => {
    mounted.current = true;
    localAIAvailability().then(status => { if (mounted.current) setAIStatus(status); });
    return () => { mounted.current = false; aiAbort.current?.abort(); };
  }, []);
  useEffect(() => {
    if (current) headingRef.current?.focus({ preventScroll: true });
  }, [current]);
  useEffect(() => { if (revealed) sourceRef.current?.focus({ preventScroll: true }); }, [revealed]);
  const stopAI = () => { aiAbort.current?.abort(); aiAbort.current = null; setAIBusy(false); setDownload(null); };
  const clearAnswer = () => {
    stopAI(); semantic.reset(); setAnswer(""); setRevealed(false); setHint(false); setAIFeedback(null); setAIError(""); setError(""); setPending(null);
  };
  const dismiss = () => { if (!writeLock.current) { stopAI(); semantic.cancel(); onClose(conflict); } };

  async function askAI() {
    if (!current || !answer.trim() || aiAbort.current) return;
    const abort = new AbortController();
    aiAbort.current = abort;
    setAIBusy(true); setAIError(""); setAIFeedback(null); setDownload(aiStatus === "available" ? null : 0);
    const timer = setTimeout(() => abort.abort(), aiStatus === "available" ? 60_000 : 600_000);
    try {
      const feedback = await localLearningFeedback({ evidence: current.evidence, prompt: current.prompt, answer,
        signal: abort.signal, onDownload: value => { if (aiAbort.current === abort) setDownload(value); } });
      if (aiAbort.current === abort && mounted.current) { setAIFeedback(feedback); setAIStatus("available"); }
    } catch (cause) {
      if (mounted.current && aiAbort.current === abort) setAIError(abort.signal.aborted ? "Local AI timed out. You can still compare with your note." : cause?.message || "Local AI unavailable. Compare with your note instead.");
    } finally {
      clearTimeout(timer);
      if (aiAbort.current === abort) { aiAbort.current = null; if (mounted.current) { setAIBusy(false); setDownload(null); } }
    }
  }
  function advance(grade, learning) {
    setRun(previous => {
      const key = keyOf(current);
      const queue = previous.queue.slice();
      const repeated = new Set(previous.repeated);
      // Interleave a maximum of two missed/partly remembered concepts after
      // other material, not immediately after showing the answer.
      if ((grade === "forgot" || grade === "partial") && !repeated.has(key) && repeated.size < 2 && previous.index + 1 < queue.length) {
        repeated.add(key);
        queue.push(current);
      }
      return { ...previous, queue, repeated, index: previous.index + 1,
        versions: learning ? { ...previous.versions, [current.noteId]: learning } : previous.versions,
        outcomes: [...previous.outcomes, { key, noteId: current.noteId, id: current.id, title: current.title, grade }] };
    });
    clearAnswer();
  }
  async function gradeReview(grade) {
    if (!current || !revealed || writeLock.current || (pending && pending.grade !== grade)) return;
    const payload = pending || {
      conceptId: current.id, grade, attemptId: newAttempt(), revision: run.versions[current.noteId].revision,
    };
    writeLock.current = true; setPending(payload); setBusy(true); setError(""); stopAI(); semantic.reset();
    try {
      const learning = await saveLearningReview({ guest, user, noteId: current.noteId, payload });
      if (!mounted.current) return;
      onReview(current.noteId, learning);
      advance(grade, learning);
    } catch (cause) {
      if (mounted.current) {
        if (cause?.status === 409) setConflict(true);
        if (cause?.status === 404 && !guest) setError("Study sync couldn't reach this note. The backend may need the learning update; reopen after updating or try guest mode.");
        else setError(cause?.message || "Couldn't save your review. Retry the same rating.");
      }
    } finally { writeLock.current = false; if (mounted.current) setBusy(false); }
  }
  function more() {
    setRun(previous => ({ ...previous, queue: remaining, index: 0, repeated: new Set(), outcomes: previous.outcomes }));
    clearAnswer();
  }
  return <div className="n3-confirm-overlay nl-overlay">
    <DialogSurface as="section" className={"nl-dialog" + (!current ? " is-summary" : "")} aria-labelledby="nl-title" onDismiss={dismiss} initialFocus=".nl-close">
      <header className="nl-header">
        <div className="nl-identity"><span className="nl-mark"><BookOpen size={21} weight="duotone" /></span><div><h2 id="nl-title">Study mode</h2><p>{dueOnly ? "Review concepts from your notes" : notes[0]?.title || "Untitled note"}</p></div></div>
        <div className="nl-header-right"><span className="nl-private"><span /> {guest ? "Saved on this device" : "Private study progress"}</span><button type="button" className="nl-close" aria-label="Close study mode" onClick={dismiss} disabled={busy}><X size={21} /></button></div>
      </header>
      {!run.entries.length || (dueOnly && !run.queue.length) ? <div className="nl-empty"><BookOpen size={36} weight="thin" /><h3>{dueOnly ? "You're caught up" : "Add something worth learning"}</h3><p>{dueOnly ? "No concepts from these notes are currently due." : "Write a few sentences, definitions, questions or a code example in the note. Study mode will use your actual text."}</p><button className="nl-primary" onClick={dismiss}>Back to notes</button></div> :
      closed ? <div className="nl-finish">
        <CheckCircle2 size={37} weight="duotone" /><h3>Study session complete</h3><p>{uniqueReviewed} distinct concepts reviewed across {reviewed.length} recall attempts. {guest ? "Progress is stored on this device." : "Progress is saved to your account."}</p>
        <div className="nl-result-grid">{GRADES.map(grade => <div key={grade}><span className={"nl-grade-dot " + grade} />{LABELS[grade]}<strong>{counts[grade]}</strong></div>)}</div>
        <div className="nl-finish-list"><h4>What to revisit</h4>{all.filter(entry => run.outcomes.some(o => o.key === keyOf(entry) && o.grade !== "skip")).sort((a, b) => (a.memory?.dueAt ?? 0) - (b.memory?.dueAt ?? 0)).map(entry =>
          <div key={keyOf(entry)}><span><strong>{entry.title}</strong><small>{entry.noteTitle}</small></span><span className={"nl-status " + statusOf(entry.memory, now).tone}>{statusOf(entry.memory, now).text}</span></div>)}
          {!reviewed.length && <p>No recall ratings were recorded.</p>}
        </div>
        <div className="nl-finish-actions"><button className="nl-secondary" onClick={dismiss}>Back to notes</button>{remaining.length > 0 && <button className="nl-primary" onClick={more}>Study next concepts <ArrowRight size={16} /></button>}</div>
      </div> : <div className="nl-workspace">
        <aside className="nl-map" aria-label="Concept map">
          <div className="nl-map-top"><h3>Concepts</h3><span>{run.entries.length}</span></div>
          <div className="nl-map-metrics"><strong>{all.filter(entry => entry.memory).length}<small>/{all.length}</small></strong><span>attempted</span></div>
          <div className="nl-map-track"><span style={{ width: (all.filter(entry => entry.memory).length / all.length * 100) + "%" }} /></div>
          <div className="nl-map-list">{all.filter(entry => !dueOnly || run.queue.some(item => keyOf(item) === keyOf(entry))).map(entry => { const status = statusOf(entry.memory, now); return <div className={keyOf(entry) === keyOf(current) ? "is-current" : ""} key={keyOf(entry)}><i className={"nl-dot " + status.tone} /><span><strong>{entry.title}</strong>{dueOnly && <small>{entry.noteTitle}</small>}</span><small>{status.text}</small></div>; })}</div>
          {run.limited > 0 && <p>Long notes are split into up to 48 concepts per note. Start with these passages.</p>}
          <p>Review timing adapts to your ratings, not to a generated score.</p>
        </aside>
        <section className="nl-main" aria-label="Current concept">
          <div className="nl-progress"><span>Concept {run.index + 1} of {run.queue.length}</span><span>{run.repeated.has(keyOf(current)) && run.outcomes.some(o => o.key === keyOf(current)) ? "Revisit" : memory ? "Scheduled practice" : "First attempt"}</span></div>
          <div className="nl-segments" aria-hidden="true">{run.queue.map((entry, index) => <span key={keyOf(entry) + ":" + index} className={index < run.index ? "done" : index === run.index ? "current" : ""} />)}</div>
          <div className="nl-current"><span className="nl-topic">{current.noteTitle}{current.title !== current.noteTitle ? " / " + current.title : ""}</span><h3 ref={headingRef} tabIndex={-1}>{current.prompt}</h3>
            {memory && <span className="nl-memory"><Clock3 size={14} /> Last recall: {LABELS[memory.lastGrade]} · {formatReviewTime(memory.dueAt - now)}</span>}
          </div>
          {!revealed ? <div className="nl-answer">
            <label htmlFor="nl-answer">Explain it without looking at the note.</label>
            <textarea ref={answerRef} id="nl-answer" value={answer} onChange={event => setAnswer(event.target.value)} maxLength={3000} placeholder="Write what you remember in your own words…" />
            <div className="nl-answer-meta"><span>Spelling and wording don't determine your rating.</span><span>{answer.length}/3000</span></div>
            {hint && <div className="nl-hint"><strong>Memory cue</strong><span>{current.terms.slice(0, 4).join(" · ") || current.title}</span></div>}
            <div className="nl-answer-actions"><button className="nl-secondary" onClick={() => setHint(value => !value)}>{hint ? "Hide hint" : "Need a hint?"}</button><button className="nl-text" onClick={() => setRevealed(true)}>Can't recall</button><button className="nl-primary" disabled={!answer.trim()} onClick={() => setRevealed(true)}>Compare with note <ArrowRight size={16} /></button></div>
            <button className="nl-skip" onClick={() => advance("skip", null)}>Skip concept</button>
          </div> : <div className="nl-feedback">
            <div className="nl-comparison"><section><h4>Your explanation</h4><div className="nl-explanation">{answer.trim() || "No explanation yet."}</div></section><section className="nl-evidence"><h4 ref={sourceRef} tabIndex={-1}><BookOpen size={15} /> Source excerpt</h4><div className={"nl-excerpt" + (current.kind === "code" ? " is-code" : "")}>{current.evidence}</div></section></div>
            {missingTerms.length > 0 && answer.trim() && <div className="nl-terms"><strong>Ideas to check in the source</strong><div>{missingTerms.map(term => <span key={term}>{term}</span>)}</div><small>Word cues only — your answer may express the same idea differently.</small></div>}
            {semantic.available && current.kind !== "code" && answer.trim().length >= 8 && <div className="nl-ai nl-semantic">
              <div className="nl-ai-top"><span><Lightbulb size={17} /> Semantic feedback</span>
                {!semantic.state?.busy && !semantic.state?.passages && <button type="button" className="nl-secondary" onClick={() => semantic.analyze(current.evidence, answer)}>Check meaning</button>}
                {semantic.state?.busy && <button type="button" className="nl-text" onClick={semantic.cancel}>Cancel</button>}
              </div>
              {!semantic.state && <p>Optional local AI · first use downloads a 23 MB English text model plus inference runtime. Your explanation stays on this device.</p>}
              {semantic.state?.busy && <div role="status"><p>{semantic.state.message}{semantic.state.progress != null ? " · " + Math.round(semantic.state.progress * 100) + "%" : ""}</p>{semantic.state.progress != null && <progress max={1} value={semantic.state.progress} />}</div>}
              {semantic.state?.error && <p role="status">{semantic.state.error}</p>}
              {semantic.state?.passages && <div className="nl-ai-result"><p>Source passages to compare with your explanation:</p>{semantic.state.passages.map((item, index) => <div key={index}><blockquote>{item.source}</blockquote><p><b>Closest part of your answer:</b> {item.nearest}</p></div>)}<small>MiniLM compares semantic similarity, not correctness. Contradictions may still match, so use your own recall rating.</small></div>}
            </div>}
            {aiStatus !== "unavailable" && aiStatus !== "checking" && answer.trim() && <div className="nl-ai">
              <div className="nl-ai-top"><span><Lightbulb size={17} /> Local AI feedback</span>{!aiFeedback && !aiBusy && <button className="nl-secondary" onClick={askAI}>{aiStatus === "available" ? "Get feedback" : "Enable local AI"}</button>}{aiBusy && <button className="nl-text" onClick={stopAI}>Cancel</button>}</div>
              {aiStatus !== "available" && !aiBusy && !aiFeedback && <p>Optional browser model download. It may be large; your notes and answers stay on your device.</p>}
              {aiBusy && <div role="status"><p>{download !== null && download < 1 ? `Preparing local model · ${Math.round(download * 100)}%` : "Comparing with the source…"}</p>{download !== null && <progress max={1} value={download} />}</div>}
              {aiError && <p role="status">{aiError}</p>}
              {aiFeedback && <div className="nl-ai-result"><p><b>What worked:</b> {aiFeedback.strength}</p><p><b>Consider:</b> {aiFeedback.gap}</p><blockquote>{aiFeedback.quote}</blockquote><p><b>Follow-up:</b> {aiFeedback.followUp}</p><small>AI suggestions can be wrong. Compare them with the source and choose your own rating.</small></div>}
            </div>}
            <div className="nl-rate"><h4>How well did you recall it?</h4><p>Your rating determines when you'll review this concept again.</p>
              <div className="nl-grades">{GRADES.map(grade => <button className={"nl-grade " + grade} type="button" key={grade} disabled={busy || conflict || Boolean(pending && pending.grade !== grade)} onClick={() => gradeReview(grade)}><strong>{busy && pending?.grade === grade ? "Saving…" : pending?.grade === grade ? "Retry save" : LABELS[grade]}</strong><small>{formatReviewTime(nextMemory(memory, current.id, grade, "preview-attempt", now).dueAt - now)}</small></button>)}</div>
            </div>
            {error && <p className="nl-error" role="alert">{error} {conflict ? "Close study mode to refresh your note and progress." : pending && "You may retry the same rating or close and reopen the session."}</p>}
          </div>}
        </section>
      </div>}
      <footer className="nl-footer"><span>Generated from your saved notes · answers are not stored{aiStatus === "unavailable" ? " · Generative coach not supported here" : ""}</span><span><RefreshCw size={13} /> Adaptive review schedule</span></footer>
    </DialogSurface>
  </div>;
}
