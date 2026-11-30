export const idOf = (value) =>
  value && typeof value === "object"
    ? String(value._id || value.id || "")
    : String(value || "");

export const words = (text) =>
  String(text || "").trim().split(/\s+/).filter(Boolean).length;

export const dated = (value) => new Date(value || 0).getTime() || 0;

// A library belongs to one immutable Notes snapshot. Compute expensive fields
// only when a search/sort needs them and reuse them across successive filters.
// Limit retained lowercase bodies (UTF-16 code units, at most ~8 MB of text)
// so very large libraries don't keep an unbounded second copy of their notes.
const MAX_CACHED_BODY_CHARS = 4_000_000;
const lower = value => String(value || "").toLowerCase();

export function buildNoteLibrary(notes, subjectsById, { maxCachedBodyChars = MAX_CACHED_BODY_CHARS } = {}) {
  const entries = notes.map(note => ({ note, sid: idOf(note.subjectId) }));
  let cachedBodyChars = 0;

  function matches(entry, query) {
    const { note, sid } = entry;
    entry.searchTitle ??= lower(note.title);
    if (entry.searchTitle.includes(query)) return true;

    const body = entry.searchBody ?? lower(note.content);
    if (entry.searchBody === undefined && body.length <= maxCachedBodyChars - cachedBodyChars) {
      entry.searchBody = body;
      cachedBodyChars += body.length;
    }
    if (body.includes(query)) return true;

    entry.searchSubject ??= lower(subjectsById.get(sid)?.name);
    entry.searchSnapshot ??= lower(note.subjectName);
    return entry.searchSubject.includes(query) || entry.searchSnapshot.includes(query);
  }

  function sortKey(entry, sortBy) {
    const { note } = entry;
    if (sortBy === "words") return entry.wordCount ??= words(note.content);
    if (sortBy === "title") return entry.title ??= String(note.title || "");
    if (sortBy === "created") return entry.created ??= dated(note.createdAt);
    return entry.updated ??= dated(note.updatedAt || note.createdAt);
  }

  return {
    filterAndSort({ search, subjectFilter, sortBy }) {
      const query = search.trim().toLowerCase();
      return entries.filter(entry => {
        const { sid } = entry;
        if (subjectFilter === "none" && sid) return false;
        if (subjectFilter !== "all" && subjectFilter !== "none" && sid !== subjectFilter) return false;
        return !query || matches(entry, query);
      }).map(entry => ({ note: entry.note, key: sortKey(entry, sortBy) }))
        .sort((a, b) => {
          if (a.note.pinned !== b.note.pinned) return Number(b.note.pinned) - Number(a.note.pinned);
          return sortBy === "title" ? a.key.localeCompare(b.key) : b.key - a.key;
        })
        .map(({ note }) => note);
    },
  };
}
