import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, Play, Plus, RefreshCw, X } from "./icons";
import DialogSurface from "./DialogSurface";
import apiRequest, { readStudyData } from "../services/api";
import { createLocalId, localDb } from "../services/localDb";
import { buildExamItems, dateKey, dayNumber, groupExamPlans, parseTopics, scheduleExam, taskDay } from "../services/examPlan.mjs";
import { makePlanFocusIntent } from "../services/studyPlan";
import { getTaskSubjectId } from "../services/taskLibrary";
import "./ExamPlanner.css";

const formatDate = key => new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(key + "T00:00:00Z"));
const minutesLabel = n => n >= 60 ? [Math.floor(n/60) + "h", n%60 ? n%60 + "m" : ""].filter(Boolean).join(" ") : n + "m";
const future = (today, n) => new Date((dayNumber(today) + n) * 86400000).toISOString().slice(0,10);
const notifyTasks = () => window.dispatchEvent(new Event("studyos-tasks-updated"));

function Schedule({ result }) {
  return <div className="ep-schedule">
    <div className="ep-totals">
      <div><strong>{result.scheduled.length + result.unscheduled.length}</strong><span>study & recall tasks</span></div>
      <div><strong>{minutesLabel(result.totalMinutes)}</strong><span>work needed</span></div>
      <div><strong>{result.daysRemaining}</strong><span>days before exam</span></div>
    </div>
    {result.unscheduled.length > 0 ? <div role="alert" className="ep-warning">
      <strong>{result.unscheduled.length} tasks don't fit.</strong>
      <p>Increase the time you can genuinely spend, shorten the topic estimates, or reduce scope. Nothing will be saved until every task fits.</p>
      <ul>{result.unscheduled.slice(0,8).map(r => <li key={r.examPlan.item}>{r.title}</li>)}</ul>
      {result.unscheduled.length > 8 && <small>And {result.unscheduled.length - 8} more.</small>}
    </div> : <div className="ep-fit"><CheckCircle2 size={17}/> All work fits within your daily budget. {result.availableMinutes > result.totalMinutes && `${minutesLabel(result.availableMinutes - result.totalMinutes)} spare time.`}</div>}
    {result.sameDayReviews > 0 && <p className="ep-info">{result.sameDayReviews} recall {result.sameDayReviews === 1 ? "task is" : "tasks are"} on the same day as learning because the deadline is close. Allow more time for spaced practice if you can.</p>}
    <div className="ep-days" aria-label="Study schedule">
      {result.days.map(day => <section key={day.date} className="ep-day">
        <div className="ep-day-heading"><strong>{formatDate(day.date)}</strong><span>{minutesLabel(day.minutes)}</span></div>
        {day.items.map(row => <div className="ep-row" key={row.examPlan.item}>
          <span className={"ep-kind " + row.examPlan.kind}>{row.examPlan.kind === "learn" ? "Study" : "Recall"}</span>
          <span>{row.title.replace(/^(Study|Recall): /, "").replace(/ · \d+m$/, "")}</span>
          <small>{row.examPlan.minutes}m</small>
        </div>)}
      </section>)}
    </div>
  </div>;
}

export default function ExamPlanner({ tasks, subjects, isGuest, owner, onClose }) {
  const today = dateKey(new Date());
  const [rows, setRows] = useState(tasks);
  const plans = useMemo(() => groupExamPlans(rows), [rows]);
  const [selected, setSelected] = useState(() => groupExamPlans(tasks)[0]?.planId || "");
  const [mode, setMode] = useState(() => groupExamPlans(tasks).length ? "existing" : "new");
  const [name,setName] = useState("");
  const [subjectId,setSubjectId] = useState("");
  const [examDate,setExamDate] = useState(future(today, 7));
  const [daily,setDaily] = useState("90");
  const [perTopic,setPerTopic] = useState("40");
  const [syllabus,setSyllabus] = useState("");
  const [preview,setPreview] = useState(null);
  const [recoveryDaily, setRecoveryDaily] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");
  const [ready,setReady] = useState(false);
  const [attempted,setAttempted] = useState(false);
  const locked = useRef(false);
  const draftId = useRef(createLocalId());
  const read = () => isGuest ? localDb.getAll("tasks") : readStudyData("/api/tasks", { fresh: true });
  useEffect(() => {
    let live = true;
    read().then(data => {
      if (live) { setRows(data); setReady(true); }
    }).catch(e => { if (live) setError(e.message || "Could not refresh tasks."); });
    return () => { live = false; };
  }, [isGuest]);
  const plan = plans.find(p => p.planId === selected);
  const pending = plan?.tasks.filter(r => !r.completed) || [];
  const missed = pending.filter(r => taskDay(r.dueDate) && taskDay(r.dueDate) < today);
  const completed = plan ? plan.tasks.length - pending.length : 0;
  const dueToday = pending.filter(r => taskDay(r.dueDate) <= today && taskDay(r.dueDate)).sort((a,b)=>a.examPlan.item-b.examPlan.item);
  const rest = pending.filter(r => !dueToday.includes(r)).sort((a,b)=>taskDay(a.dueDate).localeCompare(taskDay(b.dueDate)) || a.examPlan.item-b.examPlan.item);
  const close = () => { if (!locked.current) onClose(); };
  function goNew() {
    setError(""); setMessage(""); setPreview(null); setAttempted(false); draftId.current = createLocalId(); setMode("new");
  }
  function generate(e) {
    e.preventDefault(); setError(""); setMessage("");
    try {
      if (!name.trim() || name.trim().length > 100) throw Error("Enter an exam name (up to 100 characters).");
      const topics = parseTopics(syllabus, Number(perTopic));
      const meta = { planId: draftId.current, name: name.trim(), examDate, dailyMinutes: Number(daily) };
      const items = buildExamItems(topics, meta);
      setPreview(scheduleExam(items, { today, examDate, dailyMinutes: Number(daily) }));
      setMode("preview");
    } catch (e) { setError(e.message); }
  }
  function recover() {
    setError(""); setMessage(""); setRecoveryDaily(String(plan.dailyMinutes));
    try {
      const result = scheduleExam(plan.tasks, { today, examDate: plan.examDate, dailyMinutes: plan.dailyMinutes });
      setPreview(result); setMode("recover");
    } catch (e) { setError(e.message); }
  }
  function adjustRecovery(e) {
    const value = e.target.value;
    setRecoveryDaily(value);
    setError("");
    try { setPreview(scheduleExam(plan.tasks, { today, examDate: plan.examDate, dailyMinutes: Number(value) })); }
    catch { setPreview(null); }
  }
  async function persist() {
    if (locked.current || !ready || !preview || preview.unscheduled.length) return;
    if (dateKey(new Date()) !== today || preview.scheduled.some(r => r.dueDate < dateKey(new Date()))) {
      setError("The day has changed. Go back and create a fresh schedule."); return;
    }
    locked.current = true; setBusy(true); setError(""); setMessage("");
    const recovery = mode === "recover";
    const target = recovery ? selected : draftId.current;
    if (!recovery) setAttempted(true);
    try {
      if (recovery) {
        const changes = preview.scheduled.flatMap(r => {
          const original = plan.tasks.find(item => item._id === r._id);
          if (taskDay(original.dueDate) === r.dueDate) return [];
          return [{ id: r._id, dueDate: r.dueDate, updatedAt: r.updatedAt, version: r.__v,
            ...(isGuest ? { expectedDueDate: original.dueDate ?? null } : {}) }];
        });
        if (changes.length) {
          if (isGuest) await localDb.recoverExamPlanTasks(target, changes);
          else await apiRequest("/api/tasks/exam-plan/" + encodeURIComponent(target), { method: "PATCH", body: JSON.stringify({ changes }) });
        }
      } else {
        if (isGuest) await localDb.createExamPlanTasks(preview.scheduled, subjectId || null);
        else {
          const result = await apiRequest("/api/tasks/exam-plan", { method: "POST", body: JSON.stringify({ subjectId: subjectId || null, items: preview.scheduled }) });
          if (!Array.isArray(result?.tasks) || result.tasks.length !== preview.scheduled.length) throw Error("Could not confirm all tasks were created. Retry this plan.");
        }
      }
      const fresh = await read(); setRows(fresh); setSelected(target); setMode("existing"); setPreview(null);
      setMessage(recovery ? "Dates updated. Completed work stayed untouched." : "Your plan is ready. All tasks are in Tasks and Calendar.");
      setAttempted(false); notifyTasks();
    } catch (e) {
      setError(recovery ? (e.message + " Refresh the plan before trying again.") : (e.message || "Could not save. Retry the same plan."));
      // Recovery may have partially applied on a concurrent cloud edit;
      // never submit a stale recovery again. A creation retry uses same ID.
      try {
        const fresh = await read(); setRows(fresh);
        if (recovery) { setMode("existing"); setPreview(null); }
        else if (fresh.filter(row => row.examPlan?.planId === target).length === preview.scheduled.length) {
          setSelected(target); setMode("existing"); setPreview(null); setAttempted(false); setError("");
          setMessage("Your plan is ready. All tasks are in Tasks and Calendar.");
        }
      } catch { setReady(false); }
      notifyTasks();
    } finally { locked.current = false; setBusy(false); }
  }
  const [refreshing,setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true); setError("");
    try { setRows(await read()); setReady(true); }
    catch (err) { setError(err.message || "Could not load tasks."); setReady(false); }
    finally { setRefreshing(false); }
  }

  return createPortal(<div className="ep-overlay" data-dialog-backdrop onClick={e => { if(e.target===e.currentTarget) close(); }}>
    <DialogSurface className="ep-dialog" aria-labelledby="ep-heading" onDismiss={close} initialFocus="#ep-heading">
      <header className="ep-header">
        <div className="ep-heading-icon"><CalendarDays size={23}/></div>
        <div><div className="ep-kicker">EXAM PLAN</div><h2 id="ep-heading" tabIndex={-1}>{mode === "existing" ? "Your exam runway" : mode === "recover" ? "Get back on track" : mode === "preview" ? "Your study schedule" : "Plan an exam"}</h2></div>
        <button className="ep-icon" type="button" aria-label="Close exam plan" onClick={close} disabled={busy}><X size={22}/></button>
      </header>
      <main className="ep-main">
        {error && <div className="ep-warning" role="alert">{error} {!ready && <button className="ep-secondary" onClick={refresh} disabled={refreshing}>Refresh</button>}</div>}
        {message && <div className="ep-fit" role="status"><Check size={18}/>{message}</div>}
        {mode === "new" && <form id="ep-form" onSubmit={generate} className="ep-form">
          <p className="ep-intro">Paste the topics you need to cover. StudyOS turns them into daily study and recall tasks before your exam.</p>
          <div className="ep-fields">
            <label>Exam name<input autoComplete="off" required maxLength={100} placeholder="e.g. Data structures midterm" value={name} onChange={e => setName(e.target.value)}/></label>
            <label><div>Subject <span>(optional)</span></div><select value={subjectId} onChange={e => setSubjectId(e.target.value)}><option value="">No subject</option>{subjects.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}</select></label>
            <label>Exam date<input type="date" min={future(today,1)} max={future(today,90)} required value={examDate} onChange={e => setExamDate(e.target.value)}/></label>
            <label>Minutes per day<input type="number" min={20} max={240} step={1} required value={daily} onChange={e => setDaily(e.target.value)}/></label>
          </div>
          <label><div>Topics <span>· one per line</span></div><textarea required maxLength={5000} rows={7} placeholder={"Arrays and strings\nLinked lists\nTrees | 60\nGraphs | 90"} value={syllabus} onChange={e => setSyllabus(e.target.value)}/></label>
          <div className="ep-default"><label>Default minutes per topic<input type="number" required min={10} max={120} step={1} value={perTopic} onChange={e=>setPerTopic(e.target.value)}/></label><p>Add <code>| 60</code> after harder topics to give them more time. Each topic includes a 10-minute recall session.</p></div>
          <p className="ep-info">Use only time you can spend on this exam, after accounting for other commitments. Estimates can’t predict mastery.</p>
        </form>}
        {(mode === "preview" || mode === "recover") && <>
          <p className="ep-intro">{mode === "recover" ? "Preview new dates for your unfinished tasks. Completed tasks and tasks outside this exam will stay unchanged." : "Review the entire schedule before adding it to your workspace."}</p>
          {mode === "recover" && <div className="ep-default ep-recovery-budget"><label>Minutes per day<input type="number" min={20} max={240} step={1} value={recoveryDaily} onChange={adjustRecovery}/></label><p>Adjust available time for this recovery. Your original plan budget is unchanged.</p></div>}
          {preview ? <Schedule result={preview}/> : <p className="ep-warning">Enter 20–240 minutes per day to preview the new dates.</p>}
          {attempted && mode==="preview" && <p className="ep-info">Retry uses the same task IDs. If you close now, any tasks already saved remain in your workspace.</p>}
        </>}
        {mode === "existing" && <>
          <div className="ep-plan-picker">
            <label>Exam<select value={plan?.planId || ""} onChange={e=>{setSelected(e.target.value);setError("");setMessage("");}}><option value="" disabled>Select an exam</option>{plans.map(p=><option key={p.planId} value={p.planId}>{p.name}</option>)}</select></label>
            <button className="ep-secondary" onClick={goNew}><Plus size={16}/> New plan</button>
          </div>
          {plan ? <>
            <div className="ep-progress">
              <div><div className="ep-kicker">YOUR PROGRESS</div><h3>{plan.name}</h3><p>Exam {formatDate(plan.examDate)} · original budget {plan.dailyMinutes} min/day</p></div>
              <div className="ep-progress-count"><strong>{completed}<span>/{plan.tasks.length}</span></strong><small>tasks complete</small></div>
              <div className="ep-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={plan.tasks.length} aria-valuenow={completed} aria-label="Exam tasks complete"><div style={{width: (completed / plan.tasks.length *100)+"%"}}/></div>
            </div>
            {pending.length > 0 && plan.examDate > today && <div className={"ep-recovery"+(missed.length ? "" : " ep-replan-quiet")}><div><strong>{missed.length ? `${missed.length} ${missed.length === 1 ? "task is" : "tasks are"} overdue.` : "Schedule changed?"}</strong><p>{missed.length ? "Life happens. Redistribute remaining work before your exam." : "Rebuild dates for only your remaining tasks."}</p></div><button className={missed.length?"ep-primary":"ep-secondary"} disabled={!ready} onClick={recover}><RefreshCw size={16}/> Replan</button></div>}
            {pending.length === 0 ? <div className="ep-fit"><CheckCircle2 size={18}/> All remaining plan tasks are complete.</div> : <>
              {plan.examDate <= today && <p className="ep-info">The exam date has passed. Your tasks are still available.</p>}
              <div className="ep-next-heading"><h4 className="ep-section-label">Do next</h4>{owner && <Link className="ep-secondary" to="/app/focus" onClick={close}
                state={makePlanFocusIntent({ minutes: Math.min(40, ([...dueToday,...rest][0]).examPlan.minutes), subjectId: getTaskSubjectId(([...dueToday,...rest][0]).subjectId) }, owner)}><Play size={15}/> Open focus</Link>}</div>
              <div className="ep-next">{[...dueToday,...rest].slice(0,6).map(row=><div className="ep-row" key={row._id}>
                <span className={"ep-kind "+row.examPlan.kind}>{row.examPlan.kind==="learn"?"Study":"Recall"}</span><span>{row.title.replace(/^(Study|Recall): /,"").replace(/ · \d+m$/,"")}<small className="ep-due">{taskDay(row.dueDate) ? formatDate(taskDay(row.dueDate)) : "No date"}</small></span><small>{row.examPlan.minutes}m</small>
              </div>)}</div>
              <p className="ep-info">{pending.length > 6 ? `${pending.length-6} more tasks in your workspace. ` : ""}Finish tasks in Tasks to record progress. Focus opens a block of up to 40 minutes.</p>
            </>}
          </> : <p className="ep-intro">No saved plan yet. Create one to get started.</p>}
        </>}
      </main>
      <footer className="ep-footer">
        {mode === "new" ? <>
          <button className="ep-secondary" onClick={() => plans.length ? setMode("existing") : close()}>{plans.length ? "Back" : "Cancel"}</button>
          <button className="ep-primary" type="submit" form="ep-form" disabled={!ready}>Build schedule <ArrowRight size={17}/></button>
        </> : (mode === "preview" || mode === "recover") ? <>
          <button className="ep-secondary" disabled={busy || (attempted && mode==="preview")} onClick={() => { setError(""); setMode(mode==="recover"?"existing":"new"); }}><ArrowLeft size={16}/> Back</button>
          <button className="ep-primary" onClick={persist} disabled={busy || !ready || !preview || preview.unscheduled.length > 0}>{busy?"Saving…":mode==="recover"?"Update dates":attempted?"Retry save":`Add ${preview?.scheduled.length || 0} tasks`} <ArrowRight size={17}/></button>
        </> : <>
          <button className="ep-secondary" onClick={refresh} disabled={refreshing}><RefreshCw size={16}/>{refreshing?"Refreshing…":"Refresh"}</button>
          <Link to="/app/tasks" className="ep-primary" onClick={close}>Open tasks <ArrowRight size={17}/></Link>
        </>}
      </footer>
    </DialogSurface>
  </div>, document.body);
}
