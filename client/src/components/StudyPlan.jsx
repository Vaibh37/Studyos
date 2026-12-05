import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, Play, Cards, Timer } from "./icons";
import { buildStudyPlan, defaultPlanBudget, makePlanFocusIntent, PLAN_BUDGETS } from "../services/studyPlan";
import "../styles/study-plan.css";

export default function StudyPlan({ tasks, today, remainingMinutes, owner }) {
  const [override, setOverride] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const budget = override ?? defaultPlanBudget(remainingMinutes);
  const plan = useMemo(() => buildStudyPlan(tasks, today, budget), [tasks, today, budget]);
  const next = plan.blocks[0];
  return <section className="study-plan" aria-labelledby="study-plan-heading">
    <div className="study-plan-head">
      <div><div className="study-plan-kicker"><Timer size={16} /> Smart agenda</div>
        <h2 id="study-plan-heading">Your next move</h2></div>
      <Link className="study-plan-review" to="/app/flashcards"><Cards size={17} /> Review cards <ArrowRight size={14} /></Link>
    </div>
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
    <p className="study-plan-note">Suggestions only. Complete tasks yourself when ready.</p>
  </section>;
}
