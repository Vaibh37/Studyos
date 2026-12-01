import { localDb } from "./localDb";

// Only task deadlines require inspecting records. The other stored data
// can be counted directly, with no rich-note or history bodies cloned.
export async function readGuestStudyCounts() {
  const [tasks, counts] = await Promise.all([
    localDb.getAll("tasks"),
    localDb.getCounts(["subjects", "notes", "events", "studySessions"]),
  ]);
  const deadlines = tasks.filter(task => Boolean(task.dueDate) && !task.completed).length;
  return { tasks: tasks.length, subjects: counts.subjects, notes: counts.notes,
    events: counts.events + deadlines, sessions: counts.studySessions };
}
