import test from "node:test";
import assert from "node:assert/strict";
import { makeExam, updateAttempt, submitExam, exactTextMatch, examReport, retryExam, remainingSeconds, answeredCount, weakness, practiceDeckIntent } from "../src/services/examLab.mjs";
import { createExamMemory } from "../src/services/examMemory.mjs";
const now = 1_000_000;
const rng = () => 0.731;
const card = (id, front, back, fields = {}) => ({ id, front, back, stage: "new", dueAt: 0, lapses: 0, ...fields });
const deck = (id, cards) => ({ _id: id, name: id, cards });
const biology = deck("biology", [
  card("1", "Powerhouse?", "Mitochondrion"), card("2", "Proteins?", "Ribosome"),
  card("3", "Genetic material?", "DNA"), card("4", "Photosynthesis?", "Chloroplast"),
  card("5", "Control center?", "Nucleus"),
]);
const math = deck("math", [
  card("1", "Slope", "Gradient"), card("2", "Area of circle", "πr²"),
  card("3", "Quadratic roots", "Quadratic formula"), card("4", "Mean", "Arithmetic average"),
]);
const settings = { count: 5, mode: "mixed", strategy: "balanced", minutes: 0 };
const build = (decks, opts = {}) => makeExam(decks, { ...settings, ...opts }, { now, random: rng });

test("balanced selection interleaves decks, uses unique composite IDs, and doesn't mutate source cards", () => {
  const before = JSON.stringify([biology, math]);
  const attempt = build([biology, math]);
  assert.equal(attempt.questions.length, 5);
  assert.equal(new Set(attempt.questions.map(q => q.id)).size, 5);
  assert.equal(new Set(attempt.questions.slice(0, 2).map(q => q.deckId)).size, 2);
  assert.equal(attempt.questions.filter(q => q.type === "choice").length, 2);
  for (const q of attempt.questions.filter(q => q.type === "choice")) {
    assert.equal(q.options.length, 4); assert.equal(new Set(q.options).size, 4);
    assert.equal(q.options.filter(a => a === q.answer).length, 1);
    const source = [biology, math].find(d => d._id === q.deckId);
    assert(q.options.every(option => source.cards.some(c => c.back === option)));
  }
  assert.equal(JSON.stringify([biology, math]), before);
});

test("weak-first prioritizes lapse-heavy and overdue cards, choice falls back for duplicates", () => {
  const weak = card("weak", "Hard question", "hard", { stage: "learning", lapses: 3, dueAt: now - 9 });
  const stable = card("stable", "Strong question", "strong", { stage: "review", dueAt: now + 10000 });
  assert(weakness(weak, now) > weakness(stable, now));
  const attempt = build([deck("weakness", [stable, weak, card("dup", "Duplicate answer", " HARD "), card("dup-prompt", "Hard question", "different")])], { strategy: "weak", mode: "choice" });
  assert.equal(attempt.questions[0].front, "Hard question");
  assert.equal(attempt.questions.find(q => q.id.includes('"weak"')).type, "written");
});

test("time limit is absolute and stale keyboard/actions cannot record responses after expiry", () => {
  let attempt = build([biology], { mode: "choice", minutes: 5 });
  const q = attempt.questions[0];
  assert.equal(remainingSeconds(attempt, now + 499), 300);
  attempt = updateAttempt(attempt, { type: "answer", id: q.id, value: q.options.indexOf(q.answer) }, now + 1000);
  assert.equal(answeredCount(attempt), 1);
  const late = attempt.questions[1];
  attempt = updateAttempt(attempt, { type: "answer", id: late.id, value: late.options.indexOf(late.answer) }, now + 300_001);
  assert.equal(attempt.phase, "results"); assert(attempt.timedOut); assert.equal(attempt.finishedAt, now + 300_000);
  assert.equal(answeredCount(attempt), 1);
  assert.equal(attempt.grades[late.id], false);
  assert.equal(examReport(attempt).elapsedSeconds, 300);
});

test("written exam requires explicit self-mark even for exact matches; unanswered items are scored wrong", () => {
  let attempt = build([biology], { mode: "written" });
  const [a, b] = attempt.questions;
  attempt = updateAttempt(attempt, { type: "answer", id: a.id, value: a.answer.toUpperCase() }, now + 1);
  attempt = updateAttempt(attempt, { type: "answer", id: b.id, value: "some response" }, now + 2);
  attempt = updateAttempt(attempt, { type: "flag", id: a.id }, now + 3);
  attempt = submitExam(attempt, now + 4000);
  assert.equal(attempt.phase, "grading"); assert(exactTextMatch(a, attempt.responses[a.id]));
  assert.equal(attempt.grades[a.id], undefined);
  attempt = updateAttempt(attempt, { type: "grade", id: a.id, correct: true });
  attempt = updateAttempt(attempt, { type: "grade", id: b.id, correct: false });
  assert.equal(attempt.phase, "results");
  const report = examReport(attempt);
  assert.equal(report.accuracy, 20); assert.equal(report.correctFlagged, 1); assert.equal(report.unanswered, 3); assert.equal(report.weak.length, 5);
  attempt = updateAttempt(attempt, { type: "grade", id: b.id, correct: true });
  assert.equal(examReport(attempt).accuracy, 40);
  const retry = retryExam(attempt, { now, random: rng });
  assert.equal(retry.questions.length, 4); assert(retry.questions.every(q => q.type === "written" && !q.options.length));
  assert.deepEqual(retry.responses, {}); assert.equal(retry.deadline, null);
});

test("invalid actions, empty decks, untrusted inputs and duplicate choices are handled", () => {
  const empty = build([deck("empty", [])]);
  assert.equal(empty.questions.length, 0);
  const attempt = build([biology], { mode: "choice" });
  assert.equal(updateAttempt(attempt, { type: "jump", index: -1 }, now), attempt);
  assert.equal(updateAttempt(attempt, { type: "answer", id: attempt.questions[0].id, value: 99 }, now), attempt);
  assert.equal(updateAttempt(attempt, { type: "answer", id: "unknown", value: 0 }, now), attempt);
  assert.equal(updateAttempt(attempt, { type: "grade", id: attempt.questions[0].id, correct: true }, now), attempt);
});

test("exam snapshots and answers are only accessible to active identity; reset and auth change erase them", () => {
  const alice = { uid: "alice" }, anotherAlice = { uid: "alice" }, guest = Symbol("guest");
  const events = [];
  const memory = createExamMemory(value => events.push(value));
  const attempt = build([biology]);
  memory.activate(alice);
  assert(memory.write(alice, attempt)); assert.equal(memory.read(alice), attempt);
  assert.equal(memory.read(anotherAlice), null); assert.equal(memory.write(guest, attempt), false);
  memory.activate(anotherAlice); assert.equal(memory.read(alice), null); assert.equal(memory.read(anotherAlice), null);
  memory.activate(guest); assert(memory.write(guest, attempt));
  memory.clear(guest); assert.equal(memory.read(guest), null);
  memory.activate(null); assert.equal(memory.write(guest, attempt), false);
  assert.equal(events.at(-1), null);
});

test("practice deck copies source cards, not answers or grades; retry preserves the exact intent", () => {
  let attempt = build([biology], { mode: "written" });
  const first = attempt.questions[0];
  attempt = updateAttempt(attempt, { type: "answer", id: first.id, value: "private learner response" }, now);
  attempt = submitExam(attempt, now);
  attempt = updateAttempt(attempt, { type: "grade", id: first.id, correct: false });
  let n = 0;
  const intent = practiceDeckIntent(attempt, "Practice", () => "copy-" + ++n);
  assert.equal(intent.cards.length, 5);
  assert.equal(intent.cards[0].back, first.answer);
  assert(!JSON.stringify(intent).includes("private learner response"));
  assert(!Object.hasOwn(intent.cards[0], "grade"));
  const changed = updateAttempt({ ...attempt, practiceDeck: intent }, { type: "grade", id: first.id, correct: true });
  assert.equal(practiceDeckIntent(changed, "Other name", () => { throw Error("must not generate duplicate ID"); }), intent);
  assert.equal(practiceDeckIntent(build([biology]), "Practice", () => "x"), null);
});
