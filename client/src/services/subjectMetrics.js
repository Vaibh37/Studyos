// Aggregate subject cards in one pass over each collection. Older sessions and
// notes without an ID still match every subject with the same normalized name.
const getSubjectId = (value) => {
  if (!value) return "";
  if (typeof value === "object") return String(value._id || value.id || "");
  return String(value);
};

const normalizeName = (value) => value.trim().toLowerCase();

export function buildSubjectMetrics(subjects, tasks, sessions, notes, now = new Date()) {
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  weekStart.setHours(0, 0, 0, 0);

  // The previous Map-based result also kept the last subject for duplicate IDs.
  const subjectsById = new Map(subjects.map(subject => [String(subject._id), subject]));
  const metricsById = new Map();
  const targetsById = new Map();
  const targetsByName = new Map();
  for (const [id, subject] of subjectsById) {
    const metrics = {
      taskCount: 0,
      completedTasks: 0,
      pendingTasks: 0,
      completionRate: 0,
      sessionCount: 0,
      noteCount: 0,
      totalFocusSeconds: 0,
      weekFocusSeconds: 0,
      lastStudiedAt: null,
    };
    metricsById.set(id, metrics);
    targetsById.set(id, [metrics]);
    if (typeof subject.name === "string" && subject.name) {
      const name = normalizeName(subject.name);
      const targets = targetsByName.get(name);
      if (targets) targets.push(metrics);
      else targetsByName.set(name, [metrics]);
    }
  }

  if (!metricsById.size) return metricsById;

  const getTargets = (item) => {
    const id = getSubjectId(item.subjectId);
    // Explicit IDs take precedence, even if the ID is stale or unknown.
    if (id) return targetsById.get(id);
    if (typeof item.subjectName === "string" && item.subjectName) return targetsByName.get(normalizeName(item.subjectName));
    return undefined;
  };

  for (const task of tasks) {
    const metrics = metricsById.get(getSubjectId(task.subjectId));
    if (!metrics) continue;
    metrics.taskCount++;
    if (task.completed) metrics.completedTasks++;
    else metrics.pendingTasks++;
  }

  for (const session of sessions) {
    const targets = getTargets(session);
    if (!targets) continue;
    const seconds = Math.max(0, Number(session.durationSeconds) || 0);
    const rawDate = session.startedAt || session.endedAt || session.createdAt;
    const date = rawDate ? new Date(rawDate) : null;
    const validDate = date && !Number.isNaN(date.getTime());
    for (const metrics of targets) {
      metrics.sessionCount++;
      metrics.totalFocusSeconds += seconds;
      if (!validDate) continue;
      if (date >= weekStart) metrics.weekFocusSeconds += seconds;
      if (!metrics.lastStudiedAt || date > metrics.lastStudiedAt) {
        metrics.lastStudiedAt = date;
      }
    }
  }

  for (const note of notes) {
    const targets = getTargets(note);
    if (!targets) continue;
    for (const metrics of targets) metrics.noteCount++;
  }

  for (const metrics of metricsById.values()) {
    if (metrics.taskCount) {
      metrics.completionRate = Math.round(metrics.completedTasks / metrics.taskCount * 100);
    }
  }

  return metricsById;
}
