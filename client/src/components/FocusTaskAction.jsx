import { useEffect, useId, useRef, useState } from "react";
import { Check } from "./icons";
import useFocusTask from "../hooks/useFocusTask";
import { completeFocusTask } from "../services/focusTaskLink";

// Deliberate user action, only rendered by a successfully saved Focus receipt.
export default function FocusTaskAction({ guest, user, taskId }) {
  const result = useFocusTask(guest, user, taskId);
  const descriptionId = useId();
  const [status, setStatus] = useState("");
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function finish() {
    if (lock.current) return;
    lock.current = true;
    setStatus("Saving…");
    try {
      const saved = await completeFocusTask(guest, user, taskId);
      if (mounted.current) setStatus(saved.missing ? "Task no longer exists" : "Task completed");
    } catch {
      if (mounted.current) setStatus("Couldn't save — retry");
    } finally { lock.current = false; }
  }
  if (result?.task?.completed || status === "Task completed") return <span role="status" className="sc-task-status"><Check size={17} /> Task completed</span>;
  if ((result && !result.error && !result.task) || status === "Task no longer exists") return <span role="status" className="sc-task-status">Linked task unavailable</span>;
  return <div className="sc-task-action">
    {result?.task && <span id={descriptionId} title={result.task.title}>{result.task.title}</span>}
    <button type="button" aria-describedby={result?.task ? descriptionId : undefined} onClick={finish} disabled={!result || status === "Saving…"}>{status || (result ? "Mark task complete" : "Checking task…")}</button>
  </div>;
}
