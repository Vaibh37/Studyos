// Storage events fire in *other* tabs only. Notify this tab after a successful
// persistence operation so idle workspaces never need a storage polling loop.
export const FOCUS_TIMER_EVENT = "studyos-focus-timer-changed";

export function writeFocusTimerStorage(key, value) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT, { detail: key }));
}

export function removeFocusTimerStorage(key) {
  localStorage.removeItem(key);
  window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT, { detail: key }));
}

// Only a running countdown needs a scheduled update. Paused/missing timers
// wait for a change event; use the absolute target so throttling cannot drift.
export function watchFocusTimerTitle(key, {
  win = window, doc = document, storage, now = Date.now, onChange = () => {}, onUpdate, manageTitle = true,
} = {}) {
  let timeout = null;
  let disposed = false;
  let ownedTitle = null;
  let originalTitle = doc.title;
  let snapshot = null;

  const restore = () => {
    if (ownedTitle !== null && doc.title === ownedTitle) doc.title = originalTitle;
    ownedTitle = null;
  };
  const stop = () => {
    if (timeout !== null) win.clearTimeout(timeout);
    timeout = null;
  };
  const tick = () => {
    if (disposed) return;
    stop();
    if (!snapshot || !["running", "paused"].includes(snapshot.status)) {
      restore();
      onChange(null);
      onUpdate?.(null);
      return;
    }
    const running = snapshot.status === "running";
    const remainingMs = Number(snapshot.targetEndAt) - now();
    const seconds = running ? Math.ceil(remainingMs / 1000) : Number(snapshot.remainingSeconds);
    if (!Number.isFinite(seconds)) { restore(); onChange(null); onUpdate?.(null); return; }
    const safe = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(safe / 3600);
    const minutes = String(Math.floor(safe % 3600 / 60)).padStart(2, "0");
    const secs = String(safe % 60).padStart(2, "0");
    const display = (hours ? hours + ":" : "") + minutes + ":" + secs;
    onChange({ status: safe === 0 ? "complete" : snapshot.status, label: safe === 0 ? "Finish" : display, description: safe === 0 ? "Open Focus to check completion" : (running ? "Focus running" : "Focus paused") + " · " + display });
    if (disposed) return;
    onUpdate?.({ status: snapshot.status, seconds: safe, display, taskId: typeof snapshot.taskId === "string" ? snapshot.taskId : null });
    if (disposed) return;
    if (manageTitle) {
      if (ownedTitle === null || doc.title !== ownedTitle) originalTitle = doc.title;
      ownedTitle = safe === 0 ? "Focus complete — StudyOS" : display + (running ? "" : " · Paused") + " — StudyOS";
      if (doc.title !== ownedTitle) doc.title = ownedTitle;
    }
    // Update at the next second boundary, not four times per second.
    if (running && safe > 0) {
      timeout = win.setTimeout(tick, Math.max(16, Math.min(1000, remainingMs - (safe - 1) * 1000)));
    }
  };
  const refresh = () => {
    try { snapshot = JSON.parse((storage ?? win.localStorage).getItem(key) || "null"); }
    catch { snapshot = null; }
    tick();
  };
  const onStorage = event => {
    if (event.key === key || event.key === null) refresh();
  };
  const onLocalChange = event => {
    if (event.detail === key) refresh();
  };
  win.addEventListener("storage", onStorage);
  win.addEventListener(FOCUS_TIMER_EVENT, onLocalChange);
  doc.addEventListener("visibilitychange", refresh);
  refresh();
  return () => {
    if (disposed) return;
    disposed = true;
    stop();
    win.removeEventListener("storage", onStorage);
    win.removeEventListener(FOCUS_TIMER_EVENT, onLocalChange);
    doc.removeEventListener("visibilitychange", refresh);
    restore(); onChange(null);
  };
}

// Only navigation status subscribers rerender on a countdown tick.
export function createFocusIndicator() {
  let snapshot = null;
  const subscribers = new Set();
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => { subscribers.add(listener); return () => subscribers.delete(listener); },
    publish: value => {
      if (snapshot?.status === value?.status && snapshot?.label === value?.label) return;
      snapshot = value;
      for (const listener of subscribers) listener();
    },
  };
}
export function hasStoredFocusTimer(key, storage) {
  try {
    const value = JSON.parse((storage ?? localStorage).getItem(key) || "null");
    return Boolean(value && (value.status === "paused" && Number.isFinite(value.remainingSeconds) ||
      value.status === "running" && Number.isFinite(value.targetEndAt)));
  } catch { return false; }
}
