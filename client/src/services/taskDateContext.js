// All task rows share the same local day/formatting context, including the
// date zone used by the existing due-date labels.
export function getTaskDateContext(date = new Date()) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return { todayKey: `${date.getFullYear()}-${month}-${day}`, locale, timeZone };
}

export function sameTaskDateContext(a, b) {
  return a.todayKey === b.todayKey && a.locale === b.locale && a.timeZone === b.timeZone;
}

export function watchTaskDateContext(onSample, { win = window, doc = document, now = Date.now } = {}) {
  let timer = null;
  let stopped = false;
  let sampling = false;
  function clear() {
    if (timer !== null) win.clearTimeout(timer);
    timer = null;
  }
  function sample() {
    if (sampling) return;
    clear();
    if (stopped || doc.hidden) return;
    const current = new Date(now());
    sampling = true;
    try { onSample(getTaskDateContext(current)); }
    finally { sampling = false; }
    if (stopped || doc.hidden) return;
    const midnight = new Date(current);
    midnight.setHours(24, 0, 0, 0);
    timer = win.setTimeout(sample, Math.max(1, midnight - current));
  }
  doc.addEventListener("visibilitychange", sample);
  win.addEventListener("focus", sample);
  win.addEventListener("pageshow", sample);
  win.addEventListener("languagechange", sample);
  sample();
  return () => {
    stopped = true;
    clear();
    doc.removeEventListener("visibilitychange", sample);
    win.removeEventListener("focus", sample);
    win.removeEventListener("pageshow", sample);
    win.removeEventListener("languagechange", sample);
  };
}
