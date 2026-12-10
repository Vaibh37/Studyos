export const idOf = (value) =>
  value && typeof value === "object"
    ? String(value._id || value.id || "")
    : String(value || "");

export function words(text) {
  const value = String(text || "");
  // Count non-whitespace runs without allocating a string and array entry for
  // every word. RegExp.test retains ECMAScript's exact whitespace semantics
  // without producing match arrays or trimming/copying the note body.
  const word = /\S+/g;
  let count = 0;
  while (word.test(value)) count++;
  return count;
}

export const dated = (value) => new Date(value || 0).getTime() || 0;

function relativeNoteLabel(time, now) {
  if (!time) return "Recently";
  const elapsed = Math.max(0, now - time);
  if (elapsed < 60_000) return "Just now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  if (elapsed < 604_800_000) return `${Math.floor(elapsed / 86_400_000)}d ago`;
  return null;
}

function absoluteNoteLabel(time, timeZone) {
  return new Date(time).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", timeZone,
  });
}

export function updatedNoteLabel(value, now = Date.now()) {
  const time = dated(value);
  return relativeNoteLabel(time, now) ?? absoluteNoteLabel(time);
}

// Note records are immutable within the library. Cache only their date
// metadata (weak keys do not retain deleted notes); recompute relative labels
// against the current time whenever the existing library renders.
export function createNoteTileDateLabeler() {
  const dates = new WeakMap();
  let formatter, formatterZone;
  return (note, now, timeZone) => {
    let entry = dates.get(note);
    if (!entry) {
      entry = { time: dated(note.updatedAt || note.createdAt) };
      dates.set(note, entry);
    }
    const relative = relativeNoteLabel(entry.time, now);
    if (relative !== null) return relative;
    // Absolute dates need formatting once per immutable record/timezone, not
    // on every selection, search refinement or edit to another note.
    if (entry.absolute === undefined || entry.timeZone !== timeZone) {
      if (typeof timeZone === "string") {
        if (!formatter || formatterZone !== timeZone) {
          formatter = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone });
          formatterZone = timeZone;
        }
        entry.absolute = formatter.format(entry.time);
      } else entry.absolute = absoluteNoteLabel(entry.time, timeZone);
      entry.timeZone = timeZone;
    }
    return entry.absolute;
  };
}

// A library belongs to one immutable Notes snapshot. Compute expensive fields
// only when a search/sort needs them and reuse them across successive filters.
// Limit retained lowercase bodies (UTF-16 code units, at most ~8 MB of text)
// so very large libraries don't keep an unbounded second copy of their notes.
const MAX_CACHED_BODY_CHARS = 4_000_000;
const lower = value => String(value || "").toLowerCase();

export function buildNoteLibrary(notes, subjectsById, { maxCachedBodyChars = MAX_CACHED_BODY_CHARS } = {}) {
  const entries = notes.map(note => ({ note, sid: idOf(note.subjectId) }));
  let cachedBodyChars = 0;
  // Keep at most one sorted candidate view per supported sort mode. Filtering
  // a stable order is equivalent to sorting the subset for proper booleans.
  // Legacy mixed/missing pin values can produce a non-transitive comparator;
  // keep their original filter-then-sort behavior instead.
  const canReuseOrder = entries.every(({ note }) => typeof note.pinned === "boolean");
  const sortedViews = new Map();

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
      const mode = ["words", "title", "created"].includes(sortBy) ? sortBy : "updated";
      const passes = entry => {
        const { sid } = entry;
        if (subjectFilter === "none" && sid) return false;
        if (subjectFilter !== "all" && subjectFilter !== "none" && sid !== subjectFilter) return false;
        return !query || matches(entry, query);
      };

      const cached = sortedViews.get(mode);
      // A longer literal query can only narrow its previous results. A
      // subject filter can likewise narrow an all-subjects view. Keep the
      // broadest cached order when filtering so clearing a query is cheap too.
      if (cached && query.includes(cached.query) &&
          (cached.subjectFilter === "all" || cached.subjectFilter === subjectFilter)) {
        const result = [];
        for (const entry of cached.ordered) {
          if (passes(entry)) result.push(entry.note);
        }
        return result;
      }

      // Do not scan the word counts of filtered-out notes merely to cache an
      // order. Sort only the candidates the user actually requested.
      const ordered = entries.filter(passes)
        .map(entry => ({ entry, key: sortKey(entry, mode) }))
        .sort((a, b) => {
          if (a.entry.note.pinned !== b.entry.note.pinned) {
            return Number(b.entry.note.pinned) - Number(a.entry.note.pinned);
          }
          return mode === "title" ? a.key.localeCompare(b.key) : b.key - a.key;
        })
        .map(({ entry }) => entry);
      if (canReuseOrder) sortedViews.set(mode, { query, subjectFilter, ordered });
      return ordered.map(entry => entry.note);
    },
  };
}
