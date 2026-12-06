import { useEffect, useState } from "react";
import { readFocusTask } from "../services/focusTaskLink";

export default function useFocusTask(guest, user, taskId) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    readFocusTask(guest, user, taskId).then(task => {
      if (!cancelled) setResult({ taskId, guest, user, task });
    }).catch(() => { if (!cancelled) setResult({ taskId, guest, user, error: true }); });
    return () => { cancelled = true; };
  }, [guest, user, taskId]);
  return result?.taskId === taskId && result.guest === guest && result.user === user ? result : null;
}
