// Browser/server contract. The engine works on the student's saved Markdown,
// not generated facts, and stores only bounded memory statistics, never answers.
export const MAX_CONCEPTS = 48;
export const MAX_NOTE_LENGTH = 200_000;
export const GRADES = ["forgot", "partial", "recalled"];
const MINUTE = 60_000, DAY = 86_400_000;
const MIN_HALF = 10 * MINUTE, MAX_HALF = 365 * DAY;
const MAX_SOURCE = 900;
const ID = /^[a-f0-9]{16}$/;
const ATTEMPT = /^[a-zA-Z0-9_-]{8,80}$/;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const clean = text => String(text || "").replace(/\r\n?/g, "\n").trim();
const compact = text => clean(text).replace(/\s+/g, " ");
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

// Stable, non-secret content identifiers. Including both the heading and exact
// source means edits re-learn affected concepts, while reordering keeps history.
function fingerprint(text) {
  let a = 2166136261, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b ^ c, 2246822519);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}
const plain = value => compact(value).replace(/^[-*+]\s+|^\d+\.\s+/, "")
  .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => a || b).replace(/`([^`]+)`/g, "$1");
const stop = new Set("a an the of in on at to for from that this these those which who what why how when where is are be been being was were it its as or and but if by not with can could should would will has have had do does did into also than then such your you their they them we our all any some using use used more most about each very only there here other may might".split(" "));
export function sourceTerms(source) {
  const counts = new Map();
  for (const token of String(source).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) || []) {
    if (!stop.has(token)) counts.set(token, (counts.get(token) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0], "en")).slice(0, 8).map(([token]) => token);
}
function splitPassage(value) {
  let rest = clean(value);
  const result = [];
  while (rest.length > MAX_SOURCE) {
    const edge = rest.slice(0, MAX_SOURCE + 1);
    const boundary = Math.max(edge.lastIndexOf("\n"), edge.lastIndexOf(". "), edge.lastIndexOf("; "), edge.lastIndexOf(" "));
    const end = boundary > 200 ? boundary + 1 : MAX_SOURCE;
    result.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) result.push(rest);
  return result;
}

// Extract complete passages, explicit Q/A and definitions. The evidence is
// always a substring of the student's normalized note. No LLM is required.
export function extractConcepts(markdown) {
  const source = clean(markdown).slice(0, MAX_NOTE_LENGTH);
  const concepts = [], seen = new Set();
  let heading = "", lines = [], question = "", fence = null, code = [];
  let total = 0;
  const add = (raw, kind = "passage", prompt = "", label = heading) => {
    for (const evidence of splitPassage(raw)) {
      if (!/[\p{L}\p{N}]/u.test(evidence) || evidence.length < 8) continue;
      const id = fingerprint(label + "\u0000" + evidence + "\u0000" + prompt);
      if (seen.has(id)) continue;
      seen.add(id); total++;
      if (concepts.length >= MAX_CONCEPTS) continue;
      const terms = sourceTerms(evidence);
      const cue = terms.slice(0, 2).join(" and ");
      const title = (label || plain(evidence).split(/\s+/).slice(0, 5).join(" ")).slice(0, 92);
      concepts.push({ id, title, kind, evidence, terms,
        prompt: (prompt || (kind === "code" ? "Explain what this code does and why it works." :
          label ? `Explain ${label.slice(0, 100)} in your own words.${cue ? ` Include the role of ${cue}.` : ""}` :
          cue ? `Explain how ${cue} relate to the ideas in this passage.` :
          "Recall the key idea of this passage in your own words.")).slice(0, 240) });
    }
  };
  const flush = () => { if (lines.length) add(lines.join("\n")); lines = []; question = ""; };
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    const marker = line.match(/^(`{3,}|~{3,})/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) {
        add(code.join("\n"), "code", heading ? `Explain the code in ${heading.slice(0, 100)}.` : "", heading);
        fence = null; code = [];
      } else code.push(raw);
      continue;
    }
    if (marker) { flush(); fence = marker[1]; code = []; continue; }
    const h = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (h) { flush(); heading = plain(h[1]).slice(0, 120); continue; }
    if (!line) { if (!question) flush(); continue; }
    // Skip rows consisting solely of image/link markup; never fetch URLs.
    if (/^!\[.*\]\(.*\)$/.test(line) || /^https?:\/\/\S+$/.test(line) || /^\|?\s*[:-]+(?:\s*\|\s*[:-]+)+\s*\|?$/.test(line)) continue;
    const q = line.match(/^(?:Q|Question)\s*:\s*(.+)$/i);
    const answer = line.match(/^(?:A|Answer)\s*:\s*(.+)$/i);
    if (q) { flush(); question = plain(q[1]).slice(0, 240); continue; }
    if (question && answer) { add(answer[1], "question", question, heading || question); question = ""; continue; }
    if (question) { lines.push(question); question = ""; }
    const def = line.match(/^(?:[-*+]\s+)?([^:—?=<>]{2,70})\s*(?::|\s—\s)\s*(\S.{6,})$/);
    if (def && !/https?:$/i.test(def[1]) && !/^\|/.test(line)) {
      flush(); const term = plain(def[1]);
      add(def[2], "definition", `Explain ${term}.`, heading ? `${heading} / ${term}` : term);
    } else lines.push(raw);
    if (lines.join("\n").length >= MAX_SOURCE) flush();
  }
  // An unfinished fenced block still represents actual note text.
  if (fence && code.length) add(code.join("\n"), "code", "", heading);
  flush();
  return { concepts, total, limited: total > concepts.length || String(markdown || "").length > MAX_NOTE_LENGTH };
}

export function emptyLearning() { return { revision: 0, concepts: [] }; }
function validState(value) {
  return value && typeof value.id === "string" && ID.test(value.id) && Number.isSafeInteger(value.attempts) && value.attempts > 0 && value.attempts <= 100_000 &&
    Number.isSafeInteger(value.recalled) && value.recalled >= 0 && value.recalled <= value.attempts &&
    Number.isSafeInteger(value.lastReviewedAt) && value.lastReviewedAt > 0 && value.lastReviewedAt <= 253402300799999 &&
    Number.isSafeInteger(value.halfLifeMs) && value.halfLifeMs >= MIN_HALF && value.halfLifeMs <= MAX_HALF &&
    Number.isSafeInteger(value.dueAt) && value.dueAt >= value.lastReviewedAt && value.dueAt <= value.lastReviewedAt + MAX_HALF &&
    GRADES.includes(value.lastGrade) && typeof value.lastAttemptId === "string" && ATTEMPT.test(value.lastAttemptId);
}
export function cleanLearning(raw, validIds) {
  if (!raw || !Array.isArray(raw.concepts)) return emptyLearning();
  const seen = new Set();
  const concepts = [];
  for (const state of raw.concepts.slice(0, MAX_CONCEPTS)) {
    if (!validState(state) || seen.has(state.id) || (validIds && !validIds.has(state.id))) continue;
    seen.add(state.id);
    const { id, attempts, recalled, lastReviewedAt, halfLifeMs, dueAt, lastGrade, lastAttemptId } = state;
    concepts.push({ id, attempts, recalled, lastReviewedAt, halfLifeMs, dueAt, lastGrade, lastAttemptId });
  }
  return { revision: Number.isSafeInteger(raw.revision) && raw.revision >= 0 && raw.revision < 2_000_000_000 ? raw.revision : 0, concepts };
}
export function restoreLearning(content, raw, now = Date.now()) {
  if (!raw) return emptyLearning();
  const ids = new Set(extractConcepts(content).concepts.map(concept => concept.id));
  // A restored note has its own independent review version.
  const cleaned = cleanLearning(raw, ids, now);
  return { revision: 0, concepts: cleaned.concepts.filter(c => c.lastReviewedAt <= now + 5 * MINUTE) };
}

// Exponential forgetting curve with a per-concept, online updated half-life.
// This is a deliberately small uncalibrated model, not FSRS or a validated exam
// score. Inspired by half-life regression (Settles & Meeder, ACL 2016).
export function predictedRecall(state, now = Date.now()) {
  if (!state) return null;
  const baseline = state.lastGrade === "recalled" ? 0.98 : state.lastGrade === "partial" ? 0.65 : 0.3;
  return baseline * Math.pow(2, -Math.max(0, now - state.lastReviewedAt) / state.halfLifeMs);
}
export function nextMemory(previous, id, grade, attemptId, now = Date.now()) {
  now = Math.max(now, previous?.lastReviewedAt ?? now);
  const y = grade === "recalled" ? 1 : grade === "partial" ? 0.5 : 0;
  let halfLife = grade === "recalled" ? 2 * DAY : grade === "partial" ? 4 * 60 * MINUTE : 30 * MINUTE;
  if (previous) {
    const lag = Math.max(0, now - previous.lastReviewedAt);
    const z = Math.LN2 * lag / previous.halfLifeMs;
    const p = predictedRecall(previous, now);
    // Bounded log-loss gradient on log half-life, plus conservative
    // reinforcement. Immediate retries cannot inflate stability dramatically.
    const gradient = clamp((y - p) * z / Math.max(0.05, 1 - p), -2, 2);
    const gain = grade === "recalled" ? 1 + 0.65 * clamp(lag / previous.halfLifeMs, 0, 1) :
      grade === "partial" ? 0.85 : 0.35;
    halfLife = previous.halfLifeMs * Math.exp(0.28 * gradient) * gain;
    if (grade === "forgot") halfLife = Math.min(halfLife, 2 * 60 * MINUTE);
  }
  halfLife = Math.round(clamp(halfLife, MIN_HALF, MAX_HALF));
  const scheduled = grade === "forgot" ? 2 * MINUTE : grade === "partial" ? Math.min(30 * MINUTE, halfLife * 0.23) :
    clamp(-Math.log2(0.85 / 0.98) * halfLife, 10 * MINUTE, 90 * DAY);
  return { id, attempts: Math.min(100_000, (previous?.attempts || 0) + 1),
    recalled: Math.min(100_000, (previous?.recalled || 0) + Number(grade === "recalled")),
    lastReviewedAt: now, halfLifeMs: halfLife, dueAt: now + Math.round(scheduled), lastGrade: grade, lastAttemptId: attemptId };
}
export function applyLearningReview(content, raw, payload, now = Date.now()) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).some(k => !["conceptId", "grade", "attemptId", "revision"].includes(k)) ||
      typeof payload.conceptId !== "string" || !ID.test(payload.conceptId) || !GRADES.includes(payload.grade) || typeof payload.attemptId !== "string" || !ATTEMPT.test(payload.attemptId) ||
      !Number.isSafeInteger(payload.revision) || payload.revision < 0) fail("Invalid learning review.");
  const ids = new Set(extractConcepts(content).concepts.map(concept => concept.id));
  if (!ids.has(payload.conceptId)) fail("This part of the note changed. Reopen the study session.", 409);
  const learning = cleanLearning(raw, ids, now);
  const previous = learning.concepts.find(c => c.id === payload.conceptId);
  if (previous?.lastAttemptId === payload.attemptId) {
    if (previous.lastGrade !== payload.grade) fail("This review was already recorded with a different rating.", 409);
    return { learning, replayed: true };
  }
  if (learning.revision !== payload.revision) fail("Study progress changed in another tab or device. Reopen the session.", 409);
  const next = nextMemory(previous, payload.conceptId, payload.grade, payload.attemptId, now);
  return { learning: { revision: learning.revision + 1, concepts: [...learning.concepts.filter(c => c.id !== next.id), next] }, replayed: false };
}
export function getNoteLearning(note, now = Date.now()) {
  const extracted = extractConcepts(note?.content);
  const learning = cleanLearning(note?.learning, new Set(extracted.concepts.map(c => c.id)), now);
  const states = new Map(learning.concepts.map(c => [c.id, c]));
  return { ...extracted, learning, concepts: extracted.concepts.map(concept => ({ ...concept, memory: states.get(concept.id) || null })) };
}
export function learningSummary(concepts, now = Date.now()) {
  return concepts.reduce((stats, c) => {
    if (!c.memory) stats.unseen++;
    else { stats.reviewed++; if (c.memory.dueAt <= now) stats.due++; else stats.nextDue = Math.min(stats.nextDue ?? Infinity, c.memory.dueAt); }
    return stats;
  }, { total: concepts.length, unseen: 0, reviewed: 0, due: 0, nextDue: null });
}
export function learningQueue(entries, now = Date.now(), limit = 8, dueOnly = false) {
  const rank = entry => entry.memory ? (entry.memory.dueAt <= now ? 0 : 2) : 1;
  return entries.filter(entry => !dueOnly || entry.memory && entry.memory.dueAt <= now).slice().sort((a, b) => {
    const delta = rank(a) - rank(b);
    if (delta) return delta;
    const weakness = (predictedRecall(a.memory, now) ?? 1) - (predictedRecall(b.memory, now) ?? 1);
    return weakness || (a.memory?.dueAt ?? 0) - (b.memory?.dueAt ?? 0);
  }).slice(0, Math.min(12, Math.max(1, limit)));
}
export function evidenceTerms(concept, answer) {
  const normalized = new Set(String(answer || "").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) || []);
  return concept.terms.filter(term => !normalized.has(term)).slice(0, 4);
}
export function formatReviewTime(delta) {
  if (delta <= 0) return "Due now";
  if (delta < 60 * MINUTE) return `in ${Math.max(1, Math.ceil(delta / MINUTE))} min`;
  if (delta < DAY) return `in ${Math.ceil(delta / (60 * MINUTE))} hr`;
  return `in ${Math.ceil(delta / DAY)} day${Math.ceil(delta / DAY) === 1 ? "" : "s"}`;
}
