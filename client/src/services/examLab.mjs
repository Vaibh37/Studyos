// Practice is derived exclusively from the learner's existing cards. No
// generated facts, model-based grades, schedule mutation, or leaderboard XP.
export const EXAM_COUNTS = [5, 10, 20, 40];
export const EXAM_TIMES = [0, 5, 10, 20, 30];
export const EXAM_MODES = ["mixed", "written", "choice"];
export const EXAM_STRATEGIES = ["balanced", "weak"];
const norm = value => String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
const idFor = (deck, card) => JSON.stringify([deck._id, card.id]);

export function shuffle(items, random = Math.random) {
  const values = items.slice();
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

// A weak-first run prioritizes cards with lapses, learning-stage cards and
// overdue cards, then unseen cards. Balanced runs interleave selected decks.
export function weakness(card, now) {
  const overdue = card.stage !== "new" && card.dueAt <= now;
  return Math.min(10, Math.max(0, Number(card.lapses) || 0)) * 8 +
    (card.stage === "learning" ? 14 : 0) + (overdue ? 10 : 0) + (card.stage === "new" ? 5 : 0);
}

function validCards(deck) {
  return Array.isArray(deck.cards) ? deck.cards.filter(card =>
    typeof card?.id === "string" && typeof card.front === "string" && norm(card.front) &&
    typeof card.back === "string" && norm(card.back)) : [];
}

export function makeExam(decks, settings, { now = Date.now(), random = Math.random } = {}) {
  const count = EXAM_COUNTS.includes(settings.count) ? settings.count : 10;
  const mode = EXAM_MODES.includes(settings.mode) ? settings.mode : "mixed";
  const strategy = EXAM_STRATEGIES.includes(settings.strategy) ? settings.strategy : "balanced";
  const minutes = EXAM_TIMES.includes(settings.minutes) ? settings.minutes : 0;
  const groups = decks.map(deck => ({
    deck, cards: shuffle(validCards(deck), random),
  })).filter(group => group.cards.length);
  let pool = [];
  if (strategy === "weak") {
    pool = shuffle(groups.flatMap(group => group.cards.map(card => ({ group, card }))), random)
      .sort((a, b) => weakness(b.card, now) - weakness(a.card, now));
  } else {
    const order = shuffle(groups, random);
    // Round robin avoids a large deck drowning out selected smaller ones.
    for (let index = 0; pool.length < count; index++) {
      const next = order.flatMap(group => group.cards[index] ? [{ group, card: group.cards[index] }] : []);
      if (!next.length) break;
      pool.push(...next);
    }
  }
  const questions = pool.slice(0, count).map(({ group, card }, index) => {
    const { deck, cards } = group;
    const choicesWanted = mode === "choice" || mode === "mixed" && index % 2 === 1;
    let options = [];
    if (choicesWanted) {
      const distinct = new Set([norm(card.back)]);
      const distractors = [];
      for (const other of shuffle(cards, random)) {
        const key = norm(other.back);
        // Identical prompts must never become each other's distractor.
        if (norm(other.front) === norm(card.front) || distinct.has(key)) continue;
        distinct.add(key);
        distractors.push(other.back);
        if (distractors.length === 3) break;
      }
      if (distractors.length === 3) options = shuffle([card.back, ...distractors], random);
    }
    return {
      id: idFor(deck, card), deckId: deck._id, deckName: deck.name,
      language: deck.language || "", front: card.front, answer: card.back,
      reading: card.reading || "", example: card.example || "",
      type: options.length ? "choice" : "written", options,
    };
  });
  return createAttempt(questions, { count, mode, strategy, minutes }, now);
}

export function createAttempt(questions, settings, now = Date.now()) {
  return {
    questions, settings, startedAt: now, deadline: settings.minutes ? now + settings.minutes * 60_000 : null,
    phase: "taking", finishedAt: null, timedOut: false, current: 0,
    responses: {}, flagged: {}, grades: {},
  };
}

export function hasResponse(question, response) {
  return question.type === "choice" ? Number.isInteger(response) && response >= 0 && response < question.options.length
    : typeof response === "string" && Boolean(response.trim());
}

export function remainingSeconds(attempt, now = Date.now()) {
  return attempt.deadline == null ? null : Math.max(0, Math.ceil((attempt.deadline - now) / 1000));
}

export function answeredCount(attempt) {
  return attempt.questions.filter(question => hasResponse(question, attempt.responses[question.id])).length;
}

export function submitExam(attempt, now = Date.now()) {
  if (attempt.phase !== "taking") return attempt;
  const timedOut = attempt.deadline != null && now >= attempt.deadline;
  const grades = {};
  for (const question of attempt.questions) {
    const answer = attempt.responses[question.id];
    if (!hasResponse(question, answer)) grades[question.id] = false;
    else if (question.type === "choice") grades[question.id] = norm(question.options[answer]) === norm(question.answer);
    // Written answers require self-marking, including an exact-text match.
  }
  return {
    ...attempt, timedOut, finishedAt: timedOut ? attempt.deadline : now,
    phase: Object.keys(grades).length === attempt.questions.length ? "results" : "grading",
    grades,
  };
}

// Recheck the absolute deadline on *every* answer or navigation action,
// not just on an interval, including after sleep/background throttling.
export function updateAttempt(attempt, action, now = Date.now()) {
  if (attempt.phase === "taking") {
    if (attempt.deadline != null && now >= attempt.deadline) return submitExam(attempt, now);
    const question = attempt.questions.find(q => q.id === action.id);
    if (action.type === "submit") return submitExam(attempt, now);
    if (action.type === "jump") {
      return Number.isInteger(action.index) && action.index >= 0 && action.index < attempt.questions.length
        ? { ...attempt, current: action.index } : attempt;
    }
    if (!question) return attempt;
    if (action.type === "answer") {
      const value = question.type === "written" && typeof action.value === "string" ? action.value.slice(0, 1200) : action.value;
      if (question.type === "written" ? typeof value !== "string" : !hasResponse(question, value)) return attempt;
      return { ...attempt, responses: { ...attempt.responses, [question.id]: value } };
    }
    if (action.type === "flag") return { ...attempt, flagged: { ...attempt.flagged, [question.id]: !attempt.flagged[question.id] } };
  } else if (["grading", "results"].includes(attempt.phase) && action.type === "grade") {
    const question = attempt.questions.find(q => q.id === action.id);
    if (!question || question.type !== "written" || !hasResponse(question, attempt.responses[question.id]) ||
        typeof action.correct !== "boolean") return attempt;
    const grades = { ...attempt.grades, [question.id]: action.correct };
    return { ...attempt, grades, phase: Object.keys(grades).length === attempt.questions.length ? "results" : "grading" };
  }
  return attempt;
}

export function exactTextMatch(question, answer) {
  return hasResponse(question, answer) && question.type === "written" && norm(answer) === norm(question.answer);
}

export function examReport(attempt) {
  const topics = new Map();
  let correct = 0, flagged = 0, correctFlagged = 0, unanswered = 0;
  const weak = [];
  for (const q of attempt.questions) {
    const right = attempt.grades[q.id] === true;
    const uncertain = Boolean(attempt.flagged[q.id]);
    const answered = hasResponse(q, attempt.responses[q.id]);
    const topic = topics.get(q.deckId) || { deckId: q.deckId, name: q.deckName, total: 0, correct: 0, flagged: 0 };
    topic.total++;
    if (right) { correct++; topic.correct++; }
    if (uncertain) { flagged++; topic.flagged++; if (right) correctFlagged++; }
    if (!answered) unanswered++;
    if (!right || uncertain) weak.push(q);
    topics.set(q.deckId, topic);
  }
  const total = attempt.questions.length;
  return {
    total, correct, flagged, correctFlagged, unanswered, weak,
    incorrect: total - correct,
    accuracy: total ? Math.round(correct / total * 100) : 0,
    elapsedSeconds: Math.max(0, Math.round(((attempt.finishedAt ?? attempt.startedAt) - attempt.startedAt) / 1000)),
    topics: [...topics.values()].sort((a, b) => a.correct / a.total - b.correct / b.total),
  };
}

export function retryExam(attempt, { now = Date.now(), random = Math.random } = {}) {
  if (attempt.phase !== "results") return null;
  const { weak } = examReport(attempt);
  // Retest without the cue of multiple-choice options (active recall).
  const questions = shuffle(weak, random).map(question => ({ ...question, type: "written", options: [] }));
  return questions.length ? createAttempt(questions, { ...attempt.settings, mode: "written", minutes: 0 }, now) : null;
}

// Freeze a single idempotent copy intent. Copy only source card fields, never
// the learner's written response, grades, or other assessment metadata.
export function practiceDeckIntent(attempt, name, idFactory) {
  if (attempt.phase !== "results") return null;
  if (attempt.practiceDeck) return attempt.practiceDeck;
  const { weak } = examReport(attempt);
  if (!weak.length || !name.trim()) return null;
  return {
    id: idFactory(), name: name.trim(),
    cards: weak.map(q => ({ id: idFactory(), front: q.front, back: q.answer, reading: q.reading, example: q.example })),
    language: weak.every(q => q.language === "ja") ? "ja" : "", complete: false,
  };
}
