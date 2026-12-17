// Keep the index deliberately small: no note bodies, card answers, or descriptions.
export const workspacePages = [
  ["dashboard", "Dashboard", "home overview today"],
  ["tasks", "Tasks", "todo assignments checklist homework"],
  ["subjects", "Subjects", "courses classes"],
  ["notes", "Notes", "notebook writing"],
  ["flashcards", "Flashcards", "recall revision decks cards"],
  ["calendar", "Calendar", "schedule deadlines dates"],
  ["focus", "Focus", "timer pomodoro session"],
  ["progress", "Progress", "analytics stats study history"],
  ["leaderboard", "Leaderboard", "rank competition"],
  ["study-rooms", "Study Rooms", "room together ambience"],
  ["groups", "Study Groups", "community friends"],
  ["chats", "Chats", "messages conversation"],
  ["settings", "Settings", "preferences account theme"],
].map(([page, label, keywords]) => ({ kind: "page", page, label, keywords }));

export const searchKinds = [
  { kind: "task", page: "tasks", field: "title", label: "Task" },
  { kind: "note", page: "notes", field: "title", label: "Note" },
  { kind: "subject", page: "subjects", field: "name", label: "Subject" },
  { kind: "deck", page: "flashcards", field: "name", label: "Flashcard deck" },
];

export const workspaceScope = (guest, user) => guest ? "guest" : user?.uid ? "account:" + user.uid : null;

export function indexStudyRecords(kind, rows) {
  const spec = searchKinds.find(item => item.kind === kind);
  if (!spec || !Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    const id = row?._id;
    const label = row?.[spec.field];
    return typeof id === "string" && id.trim() && typeof label === "string" && label.trim()
      ? [{ kind, page: spec.page, id, label: label.trim(), keywords: spec.label }]
      : [];
  });
}

const normalize = value => value.normalize("NFKC").toLowerCase().trim();
const MAX_RESULTS = 18;

// Keep only normalized title/alias strings from the existing title-only
// records. The index belongs to this one palette/snapshot, never to a global
// cache, and is dropped on unmount or library/account changes.
export function createWorkspaceSearchIndex(records = []) {
  let entries;
  return {
    match(query) {
      const term = normalize(query);
      if (!term) return workspacePages;
      // Opening the palette with no query still costs no normalization work.
      entries ??= [...workspacePages, ...records].map(item => ({
        item, label: normalize(item.label), keywords: normalize(item.keywords || ""),
      }));
      const words = term.split(/\s+/);
      // Scores are five discrete ranks. Keep only the first 18 per rank;
      // append in source order to preserve the stable sort's tie-breaker.
      const buckets = [[], [], [], [], []];
      for (const { item, label, keywords } of entries) {
        if (!words.every(word => label.includes(word) || keywords.includes(word))) continue;
        const score = label === term ? 0 : label.startsWith(term) ? 1 : label.includes(term) ? 2 :
          words.every(word => label.includes(word)) ? 3 : 4;
        const bucket = buckets[score];
        if (bucket.length < MAX_RESULTS) bucket.push(item);
        if (buckets[0].length === MAX_RESULTS) break;
      }
      return buckets.flat().slice(0, MAX_RESULTS);
    },
  };
}

export function matchWorkspace(query, records = []) {
  return createWorkspaceSearchIndex(records).match(query);
}

export function searchIntent(scope, item) {
  return scope && item.kind !== "page" ? { workspaceSearch: { scope, kind: item.kind, id: item.id } } : null;
}

export function resolveSearchIntent(state, scope, kind, rows) {
  const intent = state?.workspaceSearch;
  if (!scope || intent?.scope !== scope || intent.kind !== kind || typeof intent.id !== "string") return null;
  return rows.find(row => row._id === intent.id) || null;
}
