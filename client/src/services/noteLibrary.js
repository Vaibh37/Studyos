export const idOf = (value) =>
  value && typeof value === "object"
    ? String(value._id || value.id || "")
    : String(value || "");

export const words = (text) =>
  String(text || "").trim().split(/\s+/).filter(Boolean).length;

export const dated = (value) => new Date(value || 0).getTime() || 0;

// Compute each note's expensive sort key once, never inside the comparator.
// A search keeps the same literal, case-insensitive note/subject matching.
export function filterAndSortNotes(notes, { search, subjectFilter, sortBy, subjectsById }) {
  const query = search.trim().toLowerCase();
  const keyFor = sortBy === "words" ? note => words(note.content)
    : sortBy === "title" ? note => String(note.title || "")
    : sortBy === "created" ? note => dated(note.createdAt)
    : note => dated(note.updatedAt || note.createdAt);

  return notes.filter(note => {
    const sid = idOf(note.subjectId);
    if (subjectFilter === "none" && sid) return false;
    if (subjectFilter !== "all" && subjectFilter !== "none" && sid !== subjectFilter) return false;
    if (!query) return true;
    return [note.title, note.content, subjectsById.get(sid)?.name, note.subjectName]
      .some(value => String(value || "").toLowerCase().includes(query));
  }).map(note => ({ note, key: keyFor(note) }))
    .sort((a, b) => {
      if (a.note.pinned !== b.note.pinned) return Number(b.note.pinned) - Number(a.note.pinned);
      return sortBy === "title" ? a.key.localeCompare(b.key) : b.key - a.key;
    })
    .map(({ note }) => note);
}
