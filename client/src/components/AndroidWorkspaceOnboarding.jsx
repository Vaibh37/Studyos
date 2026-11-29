import { useEffect, useRef, useState } from "react";
import DialogSurface from "./DialogSurface";
import "./AndroidWorkspaceOnboarding.css";

const DURATION = 5000;
const steps = [
  { name: "Plan", title: "Make a plan.", description: "Start with one clear task. Try checking off an item or adding your own." },
  { name: "Focus", title: "Find your focus.", description: "Give one thing your full attention. Try a five-second focus session." },
  { name: "Review", title: "See your progress.", description: "Every small action counts. Here's what you achieved in the tour." },
];
const initialTasks = [{ id: 1, title: "Review one topic", done: false }];

// Native-first UI: a single opaque screen, no images, canvas, SVG, filters,
// shadows or transition timelines. Only the countdown's whole seconds repaint.
export default function AndroidWorkspaceOnboarding({ onDismiss, onComplete, isGuest = true }) {
  const [index, setIndex] = useState(0);
  const [tasks, setTasks] = useState(initialTasks);
  const [draft, setDraft] = useState("");
  const nextId = useRef(2);
  const [clock, setClock] = useState({ elapsed: 0, startedAt: null });
  const [shownSeconds, setShownSeconds] = useState(0);
  const content = useRef(null);
  const heading = useRef(null);
  const [metric, setMetric] = useState("tasks");
  const step = steps[index];
  const completed = tasks.filter(task => task.done).length;
  const running = clock.startedAt !== null;
  const elapsedSeconds = running ? shownSeconds : Math.floor(clock.elapsed / 1000);
  const complete = clock.elapsed >= DURATION;

  useEffect(() => {
    if (clock.startedAt === null) return;
    let timeout;
    let active = true;
    const tick = () => {
      if (!active) return;
      const elapsed = Math.min(DURATION, clock.elapsed + Math.max(0, performance.now() - clock.startedAt));
      const seconds = Math.floor(elapsed / 1000);
      setShownSeconds(seconds);
      if (elapsed >= DURATION) {
        setClock(current => current.startedAt === clock.startedAt ? { elapsed: DURATION, startedAt: null } : current);
      } else {
        timeout = window.setTimeout(tick, Math.max(1, Math.min(DURATION - elapsed, 1000 - elapsed % 1000)));
      }
    };
    tick();
    const visible = () => {
      window.clearTimeout(timeout);
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", visible);
    return () => { active = false; window.clearTimeout(timeout); document.removeEventListener("visibilitychange", visible); };
  }, [clock]);

  function start() {
    setShownSeconds(Math.floor(clock.elapsed / 1000));
    setClock(current => current.startedAt === null && current.elapsed < DURATION ? { ...current, startedAt: performance.now() } : current);
  }
  function pause() {
    const now = performance.now();
    setClock(current => current.startedAt === null ? current : {
      elapsed: Math.min(DURATION, current.elapsed + Math.max(0, now - current.startedAt)), startedAt: null,
    });
  }
  function reset() { setClock({ elapsed: 0, startedAt: null }); setShownSeconds(0); }
  function changeChapter(next) {
    if (running) pause();
    setIndex(next);
    content.current?.scrollTo({ top: 0 });
  }
  function addTask(event) {
    event.preventDefault();
    const title = draft.trim();
    if (!title || tasks.length >= 4) return;
    const task = { id: nextId.current++, title, done: false };
    setTasks(current => current.length < 4 ? [...current, task] : current);
    setDraft("");
  }

  return (
    <DialogSurface className={`android-tour android-tour-step-${index}`} aria-labelledby="android-tour-title"
      aria-describedby="android-tour-description" onDismiss={() => index > 0 ? changeChapter(index - 1) : onDismiss()} initialFocus="#android-tour-title">
      <header className="android-tour-header">
        <div className="android-tour-brand"><span aria-hidden="true">S</span>StudyOS</div>
        <button type="button" className="android-tour-quiet" onClick={onDismiss}>Skip tour</button>
      </header>
      <div className="android-tour-body" ref={content}>
        <div className="android-tour-inner">
          <div className="android-tour-step-label"><span>0{index + 1} / 03</span><span>{step.name}</span></div>
          <div className="android-tour-steps" role="progressbar" aria-label="Tour progress" aria-valuemin={0} aria-valuemax={3} aria-valuenow={index + 1}>
            {steps.map((item, i) => <span key={item.name} className={i <= index ? "is-filled" : ""} />)}
          </div>
          <h1 id="android-tour-title" ref={heading} tabIndex={-1}>{step.title}</h1>
          <p id="android-tour-description" className="android-tour-description">{step.description}</p>
          {index === 0 && <section className="android-tour-card" aria-label="Practice task list">
            <header className="android-tour-card-heading"><h2>Your first plan</h2><span>{completed}/{tasks.length}</span></header>
            <div className="android-tour-meter" aria-hidden="true"><span style={{ width: `${completed / tasks.length * 100}%` }} /></div>
            <div className="android-tour-tasks">
              {tasks.map(task => <button key={task.id} type="button" className={`android-tour-task${task.done ? " is-done" : ""}`} aria-pressed={task.done}
                onClick={() => setTasks(items => items.map(item => item.id === task.id ? { ...item, done: !item.done } : item))}>
                <span className="android-tour-checkbox" aria-hidden="true">{task.done ? "✓" : ""}</span><span>{task.title}</span><small>{task.done ? "Done" : "To do"}</small>
              </button>)}
            </div>
            <form className="android-tour-add" onSubmit={addTask}>
              <input aria-label="Practice task title" placeholder="Add a practice task…" value={draft} maxLength={60} onChange={event => setDraft(event.target.value)} disabled={tasks.length >= 4} />
              <button type="submit" aria-label="Add practice task" disabled={!draft.trim() || tasks.length >= 4}>+</button>
            </form>
            <p className="android-tour-feedback" role="status">{completed ? `${completed} ${completed === 1 ? "task" : "tasks"} checked off. That's progress.` : "Try checking off the task above."}</p>
          </section>}
          {index === 1 && <section className="android-tour-card android-tour-focus" aria-label="Practice focus timer">
            <p className="android-tour-kicker">FOCUS SESSION</p>
            <strong className="android-tour-clock" role="timer" aria-label="Practice focus time remaining">{complete ? "00:00" : `00:0${5 - elapsedSeconds}`}</strong>
            <div className="android-tour-seconds" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => <span key={i} className={i < elapsedSeconds ? "is-filled" : ""} />)}</div>
            <p className="android-tour-feedback" role="status">{complete ? "Session complete" : running ? "You're focusing" : clock.elapsed ? "Paused" : "Ready when you are"}</p>
            <div className="android-tour-controls">
              <button type="button" className="android-tour-secondary" onClick={complete ? reset : running ? pause : start}>{complete ? "Try again" : running ? "Pause" : clock.elapsed ? "Resume" : "Start practice"}</button>
              {clock.elapsed > 0 && !complete && <button type="button" className="android-tour-quiet" onClick={reset}>Reset</button>}
            </div>
          </section>}
          {index === 2 && <section className="android-tour-card" aria-label="Your practice results">
            <p className="android-tour-kicker">YOUR RESULTS</p>
            <div className="android-tour-result"><strong>{metric === "tasks" ? `${completed}/${tasks.length}` : `${elapsedSeconds}s`}</strong><span>{metric === "tasks" ? "Tasks completed" : "Practice focus time"}</span></div>
            <div className="android-tour-result-metrics" role="group" aria-label="Choose a practice metric">
              <button type="button" aria-pressed={metric === "tasks"} onClick={() => setMetric("tasks")}><span>Tasks</span><strong>{completed}/{tasks.length}</strong><span className="android-tour-meter"><span style={{width:`${completed / tasks.length * 100}%`}} /></span></button>
              <button type="button" aria-pressed={metric === "focus"} onClick={() => setMetric("focus")}><span>Focus</span><strong>{elapsedSeconds}s</strong><span className="android-tour-meter"><span style={{width:`${elapsedSeconds / 5 * 100}%`}} /></span></button>
            </div>
            <p className="android-tour-feedback">{isGuest ? "Your guest data stays on this device. Export a backup before uninstalling." : "Your account keeps your study records synced. Sign in on another device to access them."}</p>
          </section>}
          <p className="android-tour-note">Practice only. Nothing here is saved to your study records.</p>
        </div>
      </div>
      <footer className="android-tour-footer">
        {index > 0 ? <button type="button" className="android-tour-quiet" onClick={() => changeChapter(index - 1)}>← Back</button> : <span>Your pace. Your space.</span>}
        <button type="button" className="android-tour-primary" onClick={() => index === 2 ? onComplete() : changeChapter(index + 1)}>{index === 2 ? "Done" : "Continue"}<span aria-hidden="true">{index === 2 ? "✓" : "→"}</span></button>
      </footer>
    </DialogSurface>
  );
}
