import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, Play } from "./icons";
import { buildStudyPlan, defaultPlanBudget, makePlanFocusIntent, PLAN_BUDGETS } from "../services/studyPlan";
import { watchFocusTimerTitle } from "../services/focusTimerTitle";
import "../styles/study-plan.css";

export default function StudyPlan({ tasks, today, remainingMinutes, owner }) {
  const [override, setOverride] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [timer, setTimer] = useState(null);
  useEffect(() => {
    if (!owner) return;
    return watchFocusTimerTitle("studyos_active_focus_timer:" + owner, { manageTitle: false, onUpdate: setTimer });
  }, [owner]);
  const budget = override ?? defaultPlanBudget(remainingMinutes);
  const plan = useMemo(() => buildStudyPlan(tasks, today, budget), [tasks, today, budget]);
  const next = plan.blocks[0];
  const activeTask = timer?.taskId ? tasks.find(task => task && String(task._id || task.id) === timer.taskId) : null;
  const hasTasks = tasks.some(task => task && !task.completed && typeof task.title === "string" && task.title.trim());
  return <section className="study-plan" aria-labelledby="study-plan-heading">
    <h2 id="study-plan-heading">Your next move</h2>
    {timer ? <div className="study-plan-next study-plan-active">
      <div className="study-plan-copy">
        <span className="study-plan-reason"><i aria-hidden="true" />{timer.seconds === 0 ? "Focus ended" : timer.status === "paused" ? "Focus paused" : "Focus in progress"}</span>
        <strong>{activeTask?.title || "Your focus session"}</strong>
        <span className="study-plan-countdown" role="timer" aria-live="off">{timer.display}</span>
      </div>
      <Link className="study-plan-action" to="/app/focus">{timer.seconds === 0 ? "Finish session" : "Return to focus"} <ArrowRight size={15} /></Link>
    </div> : !hasTasks ? <div className="study-plan-next">
      <div className="study-plan-copy"><strong>{remainingMinutes ? "No pending tasks" : "Daily goal reached"}</strong>
        <span className="study-plan-detail">{remainingMinutes ? "Start an open session or add a task below." : "You've met today's focus target."}</span></div>
      <Link className="study-plan-action" to="/app/focus"><Play size={15} weight="fill" /> Start focus</Link>
    </div> : <>
    <div className="study-plan-budget" role="group" aria-label="Available study time">
      <span>Time available</span>
      <button type="button" aria-pressed={override === null} onClick={() => setOverride(null)}>Auto</button>
      {PLAN_BUDGETS.map(minutes => <button type="button" key={minutes}
        aria-pressed={override === minutes} onClick={() => setOverride(minutes)}>{minutes}m</button>)}
    </div>
    {next ? <>
      <div className="study-plan-next">
        <div className="study-plan-copy">
          <span className="study-plan-reason">{next.reason} · {next.subjectName}</span>
          <strong>{next.title}</strong>
          <span className="study-plan-detail">{next.minutes} min focus{plan.blocks.length > 1 ? ` · ${plan.blocks.length - 1} more in your plan` : ""}</span>
        </div>
        <Link className="study-plan-action" to="/app/focus" state={makePlanFocusIntent(next, owner)}>
          <Play weight="fill" size={15} /> Open focus <span className="study-plan-action-time">{next.minutes}m</span>
        </Link>
      </div>
      <div className="study-plan-footer">
        <span>{plan.focusMinutes}m focus{plan.breakMinutes ? ` + ${plan.breakMinutes}m breaks` : ""}{plan.unusedMinutes ? ` · ${plan.unusedMinutes}m free` : ""}</span>
        {plan.blocks.length > 1 && <button type="button" onClick={() => setExpanded(value => !value)}
          aria-expanded={expanded} aria-controls="study-plan-blocks">{expanded ? "Hide plan" : "View full plan"} <span aria-hidden="true">{expanded ? "−" : "+"}</span></button>}
      </div>
      {expanded && plan.blocks.length > 1 && <ol id="study-plan-blocks" className="study-plan-blocks">
        {plan.blocks.slice(1).map((block, index) => <li key={block.id}>
          <span className="study-plan-block-number">{String(index + 2).padStart(2, "0")}</span>
          <div><small>{block.breakBefore}m break before · {block.reason}</small><strong>{block.title}</strong></div>
          <Link to="/app/focus" state={makePlanFocusIntent(block, owner)} aria-label={`Open ${block.minutes} minute focus for ${block.title}`}>{block.minutes}m <ArrowRight size={14} /></Link>
        </li>)}
      </ol>}
    </> : <div className="study-plan-rest"><strong>You've reached your focus goal.</strong><p>Take a break, review your cards, or choose extra study time above if you want to continue.</p></div>}
    </>}
  </section>;
}
