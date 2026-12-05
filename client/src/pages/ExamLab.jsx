import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { workspaceScope } from "../services/workspaceSearch.mjs";
import { useAuth } from "../context/AuthContext";
import { GUEST_DRAFT_SCOPE } from "../services/noteDrafts";
import { examMemory } from "../services/examMemory.mjs";
import { createDeck, getDeck, listDecks } from "../services/flashcards";
import { createLocalId } from "../services/localDb";
import { auth } from "../firebase";
import { EXAM_COUNTS, EXAM_TIMES, makeExam, updateAttempt, answeredCount, hasResponse, remainingSeconds, exactTextMatch, examReport, retryExam, practiceDeckIntent } from "../services/examLab.mjs";
import { ArrowLeft, ArrowRight, BookOpen, Cards, Check, CheckCircle2, CheckSquare, Clock3, Flag, RefreshCw, Target, X } from "../components/icons";
import DialogSurface from "../components/DialogSurface";
import { WorkspaceSkeleton } from "../components/WorkspaceStates";
import "../styles/exam-lab.css";

const DEFAULTS = { count: 10, minutes: 0, mode: "mixed", strategy: "balanced" };
const MAX_SELECTED = 8;
const MODES = [
  ["mixed", "Mixed", "A blend of recognition and recall"],
  ["written", "Written recall", "Recall answers without hints"],
  ["choice", "Multiple choice", "Choose from four deck answers"],
];
const STRATEGIES = [
  ["balanced", "Balanced", "Cover your selected decks evenly"],
  ["weak", "Weak-first", "Prioritize lapses, learning and overdue cards"],
];
const timeLabel = seconds => seconds == null ? "Untimed" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const gradesCount = attempt => Object.keys(attempt.grades).length;
const responseText = (q, response) => !hasResponse(q, response) ? "Unanswered" : q.type === "choice" ? q.options[response] : response;

function ChoiceTiles({ items, current, onChange, label }) {
  return <div className="el-tiles" role="group" aria-label={label}>{items.map(([value, title, description]) =>
    <button key={value} className={"el-tile" + (current === value ? " selected" : "")} type="button"
      aria-pressed={current === value} onClick={() => onChange(value)}>
      <span className="el-tile-title">{title}{current === value && <Check size={15} aria-hidden="true" />}</span>
      <span className="el-tile-description">{description}</span>
    </button>)}</div>;
}

function Picker({ options, current, onChange, label, render }) {
  return <div className="el-picker" role="group" aria-label={label}>{options.map(value =>
    <button key={value} type="button" aria-pressed={current === value} onClick={() => onChange(value)}>{render(value)}</button>)}</div>;
}

function ExamSetup({ guest, scope, onStart }) {
  const location = useLocation();
  const requested = location.state?.examDeck;
  const requestedId = requested?.scope === workspaceScope(guest, scope) ? requested.id : null;
  const [decks, setDecks] = useState(null);
  const [selected, setSelected] = useState(() => requestedId ? [requestedId] : []);
  const [settings, setSettings] = useState(DEFAULTS);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [starting, setStarting] = useState(false);
  const mounted = useRef(true);
  const lock = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    listDecks(guest).then(data => {
      if (cancelled) return;
      setDecks(data);
      setSelected(current => {
        const eligible = data.filter(d => d.stats.total > 0);
        const kept = current.filter(id => eligible.some(d => d._id === id));
        return kept.length ? kept : eligible.slice(0, 1).map(d => d._id);
      });
    }).catch(() => {
      if (!cancelled) setError("Your deck library couldn't load. Try again.");
    });
    return () => { cancelled = true; };
  }, [guest, reload]);
  const eligible = useMemo(() => (decks || []).filter(d => d.stats.total > 0), [decks]);
  const selectedDecks = eligible.filter(deck => selected.includes(deck._id));
  const total = selectedDecks.reduce((sum, deck) => sum + deck.stats.total, 0);
  const actualCount = Math.min(settings.count, total);
  const visibleDecks = eligible.filter(deck => deck.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const change = (key, value) => setSettings(previous => ({ ...previous, [key]: value }));

  async function start() {
    if (!selectedDecks.length || lock.current) return;
    lock.current = true;
    setStarting(true); setError("");
    try {
      // No deck bodies are loaded merely to render the setup. Fetch only the
      // deliberately selected libraries, max eight, when Start is pressed.
      const loaded = await Promise.all(selectedDecks.map(deck => getDeck(guest, deck._id)));
      if (!mounted.current) return;
      const attempt = makeExam(loaded, settings);
      if (!attempt.questions.length) { setError("These decks no longer have cards. Refresh the library."); return; }
      if (examMemory.write(scope, attempt)) onStart(attempt);
    } catch {
      if (mounted.current) setError("One or more decks couldn't load. Your setup is unchanged; retry.");
    } finally {
      lock.current = false;
      if (mounted.current) setStarting(false);
    }
  }

  return <>
    <div className="el-intro">
      <div className="el-intro-copy"><span className="el-eyebrow"><Target size={16} /> ACTIVE RECALL LAB</span>
        <h1>Know it.<br /><span>Prove it.</span></h1>
        <p>Turn your own flashcards into a real practice exam. No hints until submission, no fabricated questions, just what you need to remember.</p>
      </div>
      <div className="el-intro-steps" aria-label="How Exam Lab works">
        <div><span>01</span><strong>Choose your material</strong><small>One or more decks</small></div>
        <div><span>02</span><strong>Test from memory</strong><small>With or without a timer</small></div>
        <div><span>03</span><strong>Find the gaps</strong><small>Review and retest mistakes</small></div>
      </div>
    </div>
    <div className="el-setup-grid" aria-busy={starting}>
      <section className="el-panel el-source" aria-labelledby="el-material">
        <div className="el-panel-heading"><div><span className="el-step">01 / MATERIAL</span><h2 id="el-material">Your study material</h2><p>Select up to {MAX_SELECTED} decks for this exam.</p></div><span className="el-icon-mark"><Cards size={24} /></span></div>
        {!decks && !error ? <WorkspaceSkeleton label="Loading decks" count={4} /> :
          !eligible.length && decks ? <div className="el-empty"><Cards size={32} /><strong>No cards to test yet</strong><p>Create flashcards or turn a note into a deck first.</p><Link className="el-button primary" to="/app/flashcards">Open flashcards <ArrowRight size={17} /></Link></div> :
          decks && <>
            {eligible.length > 5 && <input className="el-deck-search" type="search" aria-label="Find a deck" placeholder="Find a deck…" value={search} onChange={event => setSearch(event.target.value)} disabled={starting} />}
            <div className="el-source-summary"><span>{selected.length} selected</span><strong>{total} cards available</strong></div>
            <div className="el-deck-list">
              {visibleDecks.map(deck => {
                const checked = selected.includes(deck._id);
                return <label key={deck._id} className={"el-deck-row" + (checked ? " selected" : "")}>
                  <input type="checkbox" checked={checked} disabled={starting || !checked && selected.length >= MAX_SELECTED}
                    onChange={() => setSelected(current => checked ? current.filter(id => id !== deck._id) : [...current, deck._id])} />
                  <span className="el-deck-copy"><strong>{deck.name}</strong><small>{deck.stats.total} cards · {deck.stats.due + deck.stats.new} ready to review</small></span>
                  <span className="el-deck-mark"><Cards size={19} aria-hidden="true" /></span>
                </label>;
              })}
              {!visibleDecks.length && <p className="el-small">No decks match your search.</p>}
            </div>
            {selected.length >= MAX_SELECTED && <p className="el-small">Eight-deck limit reached. Deselect a deck to add another.</p>}
          </>}
      </section>
      <section className="el-panel el-config" aria-labelledby="el-settings">
        <div className="el-panel-heading"><div><span className="el-step">02 / FORMAT</span><h2 id="el-settings">Build your exam</h2><p>Make the challenge fit today's study session.</p></div><span className="el-icon-mark orange"><Clock3 size={24} /></span></div>
        <fieldset disabled={starting} className="el-fields">
          <legend className="el-sr-only">Exam configuration</legend>
          <label className="el-label">Question format</label>
          <ChoiceTiles items={MODES} current={settings.mode} label="Question format" onChange={value => change("mode", value)} />
          <label className="el-label">Question count</label>
          <Picker options={EXAM_COUNTS} current={settings.count} label="Question count" onChange={value => change("count", value)} render={value => value} />
          <label className="el-label">Time limit</label>
          <Picker options={EXAM_TIMES} current={settings.minutes} label="Time limit" onChange={value => change("minutes", value)} render={value => value ? value + "m" : "None"} />
          <label className="el-label">Question selection</label>
          <ChoiceTiles items={STRATEGIES} current={settings.strategy} label="Question selection" onChange={value => change("strategy", value)} />
        </fieldset>
        <p className="el-small">Multiple choice uses answers from the same deck. If there aren't three distinct alternatives, you'll get written recall instead.</p>
      </section>
      <div className="el-start-bar">
        <div><strong>{actualCount} questions <span>·</span> {settings.minutes ? settings.minutes + " min" : "Untimed"}</strong><small>Questions stay in this tab. Exams never change your review schedule or award XP.</small></div>
        <button type="button" className="el-button primary" disabled={!actualCount || starting} onClick={start}>{starting ? "Preparing exam…" : "Begin exam"} <ArrowRight size={19} /></button>
      </div>
    </div>
    {error && <div className="el-notice" role="alert">{error}<button type="button" className="el-button" onClick={() => { setError(""); setDecks(null); setReload(value => value + 1); }}>Refresh library</button></div>}
  </>;
}

function QuestionMap({ attempt, dispatch }) {
  return <section className="el-panel el-map" aria-label="Question map">
    <div className="el-map-head"><h2>Questions</h2><span>{answeredCount(attempt)}/{attempt.questions.length} answered</span></div>
    <div className="el-map-grid">{attempt.questions.map((q, index) => {
      const filled = hasResponse(q, attempt.responses[q.id]);
      const flagged = Boolean(attempt.flagged[q.id]);
      return <button className={"el-map-button" + (filled ? " answered" : "") + (flagged ? " flagged" : "") + (attempt.current === index ? " current" : "")}
        aria-label={`Question ${index + 1}${filled ? ", answered" : ", unanswered"}${flagged ? ", flagged" : ""}`}
        aria-current={attempt.current === index ? "step" : undefined} key={q.id} type="button"
        onClick={() => dispatch({ type: "jump", index })}>{index + 1}{flagged && <span aria-hidden="true" />}</button>;
    })}</div>
    <div className="el-map-legend"><span><i className="answered" /> Answered</span><span><i className="flagged" /> Flagged</span></div>
  </section>;
}

function ExamTaking({ attempt, dispatch, now }) {
  const [confirm, setConfirm] = useState(false);
  const question = attempt.questions[attempt.current];
  const titleRef = useRef(null);
  const seconds = remainingSeconds(attempt, now);
  const answered = answeredCount(attempt);
  const flagged = Boolean(attempt.flagged[question.id]);
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }); }, [attempt.current]);
  const submit = () => answered < attempt.questions.length ? setConfirm(true) : dispatch({ type: "submit" });
  return <>
    <header className="el-run-header"><div><span className="el-eyebrow"><Target size={16} /> EXAM IN PROGRESS</span><h1>Practice exam</h1></div><div className={"el-timer" + (seconds !== null && seconds <= 60 ? " urgent" : "")} role="timer" aria-label={seconds == null ? "Untimed" : "Time remaining " + timeLabel(seconds)}><Clock3 size={22} /><strong>{timeLabel(seconds)}</strong><span>{seconds == null ? "at your pace" : "remaining"}</span></div></header>
    <div className="el-progress-line"><span style={{ width: `${answered / attempt.questions.length * 100}%` }} /></div>
    <div className="el-run-grid">
      <section className="el-panel el-question">
        <div className="el-question-top"><span className="el-chip">{question.deckName}</span><span>{question.type === "choice" ? "Multiple choice" : "Written recall"} · {attempt.current + 1} of {attempt.questions.length}</span></div>
        <h2 tabIndex={-1} ref={titleRef} lang={question.language || undefined}>{question.front}</h2>
        {question.type === "choice" ? <div className="el-options" role="group" aria-label="Answer choices">
          {question.options.map((option, index) => <button key={index} type="button" className={attempt.responses[question.id] === index ? "selected" : ""}
            aria-pressed={attempt.responses[question.id] === index} onClick={() => dispatch({ type: "answer", id: question.id, value: index })}>
            <span className="el-letter">{String.fromCharCode(65 + index)}</span><span lang={question.language || undefined}>{option}</span>{attempt.responses[question.id] === index && <CheckCircle2 size={20} />}
          </button>)}
        </div> : <label className="el-response"><span>Write your answer</span><textarea aria-label="Your answer" placeholder="Recall the answer in your own words…" maxLength={1200} rows={5}
          value={attempt.responses[question.id] || ""} onChange={event => dispatch({ type: "answer", id: question.id, value: event.target.value })} />
          <small>{(attempt.responses[question.id] || "").length}/1200 · You'll self-mark this against the source answer after submission.</small></label>}
        <button className={"el-flag" + (flagged ? " selected" : "")} aria-pressed={flagged} type="button" onClick={() => dispatch({ type: "flag", id: question.id })}><Flag size={18} /> {flagged ? "Flagged for review" : "I'm unsure — flag this"}</button>
        <div className="el-question-nav"><button type="button" className="el-button" disabled={attempt.current === 0} onClick={() => dispatch({ type: "jump", index: attempt.current - 1 })}><ArrowLeft size={17} /> Previous</button>
          {attempt.current < attempt.questions.length - 1 ? <button type="button" className="el-button primary" onClick={() => dispatch({ type: "jump", index: attempt.current + 1 })}>Next question <ArrowRight size={17} /></button>
            : <button type="button" className="el-button primary" onClick={submit}>Submit exam <Check size={17} /></button>}
        </div>
      </section>
      <aside className="el-run-aside"><QuestionMap attempt={attempt} dispatch={dispatch} />
        <button type="button" className="el-button submit" onClick={submit}>Submit exam <ArrowRight size={17} /></button>
        <p className="el-small">You can leave this page and resume in this tab. Timed exams continue counting down. Reloading or signing out discards the attempt.</p>
      </aside>
    </div>
    {confirm && <div className="el-backdrop" data-dialog-backdrop onClick={() => setConfirm(false)}>
      <DialogSurface className="el-dialog" aria-labelledby="el-submit-title" onDismiss={() => setConfirm(false)} onClick={event => event.stopPropagation()}>
        <h2 id="el-submit-title">Submit this exam?</h2><p>{attempt.questions.length - answered} questions are unanswered and will count as incorrect. You can return to finish them.</p>
        <div className="el-dialog-actions"><button type="button" className="el-button" onClick={() => setConfirm(false)}>Cancel</button><button type="button" className="el-button primary" onClick={() => dispatch({ type: "submit" })}>Submit anyway</button></div>
      </DialogSurface>
    </div>}
  </>;
}

function ExamGrading({ attempt, dispatch }) {
  const question = attempt.questions.find(q => !Object.hasOwn(attempt.grades, q.id));
  const title = useRef(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [question?.id]);
  if (!question) return null;
  const response = attempt.responses[question.id];
  return <>
    <header className="el-run-header"><div><span className="el-eyebrow"><CheckCircle2 size={16} /> EXAM SUBMITTED</span><h1>Mark your recall</h1><p>Be honest with yourself. You know whether your own wording matches the idea.</p></div><div className="el-timer"><CheckSquare size={22} /><strong>{gradesCount(attempt)}/{attempt.questions.length}</strong><span>marked</span></div></header>
    {attempt.timedOut && <p className="el-notice">Time is up. Answers have been locked.</p>}
    <div className="el-progress-line"><span style={{ width: `${gradesCount(attempt) / attempt.questions.length * 100}%` }} /></div>
    <section className="el-panel el-grading">
      <span className="el-chip">{question.deckName} · Written recall</span>
      <h2 ref={title} tabIndex={-1}>{question.front}</h2>
      <div className="el-compare"><div><span>YOUR ANSWER</span><p>{responseText(question, response)}</p></div>
        <div className="expected"><span>SOURCE ANSWER</span><p>{question.answer}</p>{question.reading && <small>{question.reading}</small>}{question.example && <small>{question.example}</small>}</div></div>
      {exactTextMatch(question, response) && <p className="el-match"><CheckCircle2 size={17} /> Exact text match. Still confirm your understanding.</p>}
      <p className="el-small">Mark correct only if your answer expresses the complete idea. StudyOS does not use AI to judge written meaning.</p>
      <div className="el-mark-actions"><button type="button" className="el-button el-missed" onClick={() => dispatch({ type: "grade", id: question.id, correct: false })}><X size={19} /> Needs review</button>
        <button type="button" className="el-button primary" onClick={() => dispatch({ type: "grade", id: question.id, correct: true })}><Check size={19} /> I got it right</button></div>
    </section>
  </>;
}

function ResultRow({ question, attempt, dispatch }) {
  const correct = attempt.grades[question.id] === true;
  const flagged = Boolean(attempt.flagged[question.id]);
  return <details className={"el-review-row" + (correct && !flagged ? " right" : " weak")}>
    <summary><span className="el-result-mark">{correct ? <CheckCircle2 size={20} /> : <X size={20} />}</span><span><strong>{question.front}</strong><small>{question.deckName} · {correct ? "Correct" : "Needs review"}{flagged ? " · Flagged" : ""}</small></span><span className="el-expand">+</span></summary>
    <div className="el-compare"><div><span>YOUR ANSWER</span><p>{responseText(question, attempt.responses[question.id])}</p></div><div className="expected"><span>SOURCE ANSWER</span><p>{question.answer}</p>{question.reading && <small>{question.reading}</small>}{question.example && <small>{question.example}</small>}</div></div>
    {question.type === "written" && hasResponse(question, attempt.responses[question.id]) && <button type="button" className="el-button el-correct-mark" onClick={() => dispatch({ type: "grade", id: question.id, correct: !correct })}>Change self-mark to {correct ? "needs review" : "correct"}</button>}
  </details>;
}

function SavePracticeDeck({ attempt, guest, scope, commit, weak }) {
  const saved = attempt.practiceDeck;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(() => saved?.name || "Exam review · " + new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const dismiss = () => { if (!lock.current) setOpen(false); };

  async function save(event) {
    event.preventDefault();
    if (lock.current || (!guest && auth.currentUser !== scope)) return;
    const current = examMemory.read(scope);
    if (!current || current.questions !== attempt.questions || current.phase !== "results") return;
    // An intent is frozen before the request. A lost response may already
    // have created a deck, so retries use the same ID, name and card snapshot.
    const intent = practiceDeckIntent(current, name, createLocalId);
    if (!intent) return;
    const payload = { _id: intent.id, name: intent.name, cards: intent.cards, language: intent.language };
    if (new TextEncoder().encode(JSON.stringify(payload)).length > 90_000) {
      setError("This practice set is too large to save as a single deck. You can still retry it in Exam Lab.");
      return;
    }
    if (!current.practiceDeck && !commit({ ...current, practiceDeck: intent })) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const created = await createDeck(guest, payload);
      const latest = examMemory.read(scope);
      if (latest?.questions === attempt.questions && latest.practiceDeck?.id === intent.id) {
        commit({ ...latest, practiceDeck: { ...intent, complete: true, name: created.name } });
        setOpen(false);
      }
    } catch {
      setError("Couldn't confirm the practice deck was saved. Retry safely with the same deck ID, or close.");
    } finally { lock.current = false; setBusy(false); }
  }

  if (saved?.complete) return <><Link className="el-button el-save-practice" to="/app/flashcards" state={{ workspaceSearch: { scope: workspaceScope(guest, scope), kind: "deck", id: saved.id } }}><CheckCircle2 size={17} /> Open saved practice deck <ArrowRight size={16} /></Link><p className="el-small">Saved as a separate snapshot; changing self-marks doesn't edit it.</p></>;
  if (!weak.length && !saved) return null;
  return <>
    <button type="button" className="el-button el-save-practice" onClick={() => setOpen(true)}><Cards size={17} /> {saved ? "Retry saving practice deck" : "Save as practice deck"}</button>
    {open && <div className="el-backdrop" data-dialog-backdrop onClick={dismiss}><DialogSurface className="el-dialog" aria-labelledby="el-save-title" onDismiss={dismiss} initialFocus="#el-practice-name" onClick={event => event.stopPropagation()}>
      <h2 id="el-save-title">Save a practice deck</h2><p>Copy {saved?.cards.length || weak.length} missed or uncertain source cards into a new deck. Your original cards and review history stay unchanged.</p>
      <form onSubmit={save}>
        <label className="el-label" htmlFor="el-practice-name">Deck name</label>
        <input className="el-deck-search" id="el-practice-name" value={saved?.name || name} onChange={event => setName(event.target.value)} maxLength={80} required disabled={busy || Boolean(saved)} />
        {error && <p className="el-notice" role="alert">{error}</p>}
        <div className="el-dialog-actions"><button type="button" className="el-button" onClick={dismiss} disabled={busy}>Cancel</button><button type="submit" className="el-button primary" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Create practice deck"}</button></div>
      </form>
    </DialogSurface></div>}
  </>;
}

function ExamResults({ attempt, dispatch, onRetry, onReset, guest, scope, commit }) {
  const report = useMemo(() => examReport(attempt), [attempt]);
  const missed = report.weak.length;
  const weakIds = new Set(report.weak.map(q => q.id));
  const ordered = [...report.weak, ...attempt.questions.filter(q => !weakIds.has(q.id))];
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? ordered : report.weak.slice(0, 5);
  return <>
    <header className="el-run-header"><div><span className="el-eyebrow"><CheckCircle2 size={16} /> EXAM COMPLETE</span><h1>Your recall report</h1><p>{attempt.timedOut ? "Time expired; unanswered questions counted as incorrect." : "A snapshot of what you recalled, not a prediction of an external exam score."}</p></div><button type="button" className="el-button" onClick={onReset}><RefreshCw size={17} /> New exam</button></header>
    <div className="el-scoreboard">
      <section className="el-score-card main"><span className="el-step">ACCURACY</span><strong>{report.accuracy}<small>%</small></strong><div className="el-progress-line"><span style={{ width: report.accuracy + "%" }} /></div><p>{report.correct} of {report.total} correct</p></section>
      <section className="el-score-card"><span className="el-step">NEEDS REVIEW</span><strong>{missed}</strong><p>{report.incorrect} incorrect · {report.correctFlagged} correct but unsure</p></section>
      <section className="el-score-card"><span className="el-step">TIME SPENT</span><strong>{timeLabel(report.elapsedSeconds)}</strong><p>{report.unanswered} unanswered</p></section>
    </div>
    <div className="el-report-grid">
      <section className="el-panel"><div className="el-panel-heading"><div><span className="el-step">WHERE TO IMPROVE</span><h2>Recall by deck</h2><p>Lowest accuracy first.</p></div><span className="el-icon-mark"><BookOpen size={22} /></span></div>
        <div className="el-topic-list">{report.topics.map(topic => <div className="el-topic" key={topic.deckId}><div><strong>{topic.name}</strong><span>{topic.correct}/{topic.total}</span></div><progress max={topic.total} value={topic.correct} aria-label={topic.name + " recall accuracy"} /><small>{topic.flagged ? topic.flagged + " flagged · " : ""}{Math.round(topic.correct / topic.total * 100)}% recalled</small></div>)}</div>
      </section>
      <section className="el-panel el-retry-panel"><span className="el-step">YOUR NEXT MOVE</span><h2>{missed ? "Turn mistakes into memory." : "Clean sweep."}</h2><p>{missed ? `Retest ${missed} missed or uncertain question${missed === 1 ? "" : "s"} with written recall and no multiple-choice cues. No timer this time.` : "You've recalled every question without flagging uncertainty. Try a different set of cards or return to scheduled reviews."}</p>
        {missed ? <button type="button" className="el-button primary" onClick={onRetry}>Retry weak questions <ArrowRight size={18} /></button>
          : <Link className="el-button primary" to="/app/flashcards">Review flashcards <ArrowRight size={18} /></Link>}
        <SavePracticeDeck attempt={attempt} guest={guest} scope={scope} commit={commit} weak={report.weak} />
        <p className="el-small">Results combine automatically scored choices and your written self-marks. Your spaced-repetition schedule remains unchanged.</p>
      </section>
    </div>
    <section className="el-panel el-review"><div className="el-panel-heading"><div><span className="el-step">ANSWER REVIEW</span><h2>{missed ? "Mistake journal" : "Review your answers"}</h2><p>Open any question to compare your answer with the source.</p></div><button type="button" className="el-button" onClick={() => setShowAll(value => !value)}>{showAll ? "Weak only" : "Show all answers"}</button></div>
      {!shown.length && <p className="el-small">No weak questions in this attempt. Show all answers to double-check.</p>}
      {shown.map(question => <ResultRow key={question.id} question={question} attempt={attempt} dispatch={dispatch} />)}
      {!showAll && missed > 5 && <button type="button" className="el-button el-show-more" onClick={() => setShowAll(true)}>Show {report.total - 5} more answers</button>}
    </section>
  </>;
}

function ExamWorkspace({ guest, scope }) {
  const [attempt, setAttempt] = useState(() => examMemory.read(scope));
  const [now, setNow] = useState(Date.now);
  const [confirmReset, setConfirmReset] = useState(false);
  const commit = useCallback(next => {
    if (!examMemory.write(scope, next)) return false;
    setAttempt(next); return true;
  }, [scope]);
  const dispatch = useCallback(action => {
    const current = examMemory.read(scope);
    if (!current) return;
    const timestamp = Date.now();
    const next = updateAttempt(current, action, timestamp);
    setNow(timestamp);
    if (next !== current) commit(next);
  }, [scope, commit]);
  useEffect(() => {
    if (attempt?.phase !== "taking" || attempt.deadline == null) return;
    const update = () => {
      const timestamp = Date.now();
      setNow(timestamp);
      if (timestamp >= attempt.deadline) dispatch({ type: "submit" });
    };
    update();
    const interval = window.setInterval(update, 250);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", update); window.removeEventListener("focus", update); };
  }, [attempt?.phase, attempt?.deadline, dispatch]);
  function reset() { examMemory.clear(scope); setAttempt(null); setConfirmReset(false); }
  const onStart = value => { setNow(Date.now()); setAttempt(value); };
  return <div className="el-page">
    {!attempt ? <ExamSetup guest={guest} scope={scope} onStart={onStart} /> : <>
      {attempt.phase !== "results" && <div className="el-topline"><span>EXAM LAB</span><button type="button" className="el-text-button" onClick={() => setConfirmReset(true)}>Discard attempt <X size={15} /></button></div>}
      {attempt.phase === "taking" && <ExamTaking attempt={attempt} dispatch={dispatch} now={now} />}
      {attempt.phase === "grading" && <ExamGrading attempt={attempt} dispatch={dispatch} />}
      {attempt.phase === "results" && <ExamResults attempt={attempt} dispatch={dispatch} guest={guest} scope={scope} commit={commit} onReset={reset} onRetry={() => { const retry = retryExam(attempt); if (retry) { setNow(Date.now()); commit(retry); } }} />}
    </>}
    {confirmReset && <div className="el-backdrop" data-dialog-backdrop onClick={() => setConfirmReset(false)}><DialogSurface className="el-dialog" aria-labelledby="el-discard-title" onDismiss={() => setConfirmReset(false)} onClick={event => event.stopPropagation()}>
      <h2 id="el-discard-title">Discard this attempt?</h2><p>Your answers and marks will be lost. Your original flashcards and review schedule will not change.</p>
      <div className="el-dialog-actions"><button type="button" className="el-button" onClick={() => setConfirmReset(false)}>Cancel</button><button type="button" className="el-button el-missed" onClick={reset}>Discard attempt</button></div>
    </DialogSurface></div>}
  </div>;
}

export default function ExamLab() {
  const { isGuest, firebaseUser } = useAuth();
  const scope = isGuest ? GUEST_DRAFT_SCOPE : firebaseUser;
  return scope ? <ExamWorkspace key={examMemory.key(scope)} guest={isGuest} scope={scope} /> : null;
}
