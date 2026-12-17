// One immutable view per subject/metrics snapshot and sort mode. Search only
// filters the existing order; it never reparses activity dates or sorts again.
const activityOf = (subject, metrics) =>
  metrics?.lastStudiedAt?.getTime?.() ||
  (subject.createdAt ? new Date(subject.createdAt).getTime() : 0) || 0;

export function buildSubjectList(subjects, subjectMetrics, sortBy) {
  const entries = subjects.map(subject => {
    const metrics = subjectMetrics.get(String(subject._id));
    const key = sortBy === "name" ? String(subject.name ?? "")
      : sortBy === "focus" ? metrics?.totalFocusSeconds || 0
      : sortBy === "tasks" ? metrics?.pendingTasks || 0
      : activityOf(subject, metrics);
    const fields = [subject.name, subject.code, subject.description]
      .filter(Boolean).map(value => String(value).toLowerCase());
    return { subject, key, fields };
  });
  entries.sort((a, b) => sortBy === "name" ? a.key.localeCompare(b.key) : b.key - a.key);
  const ordered = entries.map(entry => entry.subject);

  return {
    filter(search) {
      const query = search.trim().toLowerCase();
      if (!query) return ordered;
      return entries.filter(entry => entry.fields.some(field => field.includes(query)))
        .map(entry => entry.subject);
    },
  };
}
