import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extractConcepts, applyLearningReview, getNoteLearning, cleanLearning, restoreLearning, nextMemory, predictedRecall, learningQueue, learningSummary, MAX_CONCEPTS } from "../src/services/noteLearningCore.mjs";
import { localAIAvailability, validateLocalFeedback, localLearningFeedback } from "../src/services/localLearningAI.mjs";

const now = Date.UTC(2026, 11, 5, 8);
const DAY = 86_400_000;
const content = "# Gradient descent\n\nLearning rate: controls the size of each parameter update.\n\nQ: Why subtract the gradient?\nA: The gradient points in the direction of increasing loss.\n\n## Backpropagation\nThe chain rule propagates gradients from the loss to the earlier layers.\n\n```python\nweights -= learning_rate * gradients\n```";
const concepts = extractConcepts(content).concepts;
const review = (raw, concept, grade, id, time = now) => applyLearningReview(content, raw, { revision: raw?.revision || 0, conceptId: concept.id, grade, attemptId: id }, time).learning;

test("exact source excerpts, meaningful prompts, Q/A and code; no generated facts or duplicate concepts", () => {
  assert.equal(concepts.length, 4);
  assert.equal(concepts[0].prompt, "Explain Learning rate.");
  assert.equal(concepts[1].prompt, "Why subtract the gradient?");
  assert.equal(concepts[3].kind, "code");
  for (const c of concepts) assert(content.includes(c.evidence), c.evidence);
  const edited = content.replace("size of each parameter update", "step size");
  const changed = extractConcepts(edited).concepts;
  assert.notEqual(concepts[0].id, changed[0].id);
  assert.deepEqual(concepts.slice(1).map(c => c.id), changed.slice(1).map(c => c.id));
  assert.equal(extractConcepts("![a](https://example.invalid/a.png)\nhttps://example.invalid").concepts.length, 0);
  const large = extractConcepts(Array.from({ length: 80 }, (_, i) => "Concept " + i + ": A unique explanation of the topic." ).join("\n"));
  assert.equal(large.concepts.length, MAX_CONCEPTS);
  assert.equal(large.total, 80);
  assert.equal(large.limited, true);
});

test("the memory model decays over time, increases after successful spaced recall, and decreases after lapses", () => {
  let memory = nextMemory(null, concepts[0].id, "recalled", "attempt-001", now);
  assert(predictedRecall(memory, now + DAY) < predictedRecall(memory, now));
  assert.ok(Math.abs(predictedRecall(memory, memory.dueAt) - 0.85) < 0.001);
  let better = nextMemory(memory, memory.id, "recalled", "attempt-002", now + DAY);
  assert(better.halfLifeMs > memory.halfLifeMs);
  assert(better.dueAt - better.lastReviewedAt > memory.dueAt - memory.lastReviewedAt);
  let failed = nextMemory(better, memory.id, "forgot", "attempt-003", now + 2 * DAY);
  assert(failed.halfLifeMs < better.halfLifeMs);
  assert.equal(failed.dueAt - failed.lastReviewedAt, 120000);
  assert(predictedRecall(failed, failed.lastReviewedAt) < 0.5);
  let instant = nextMemory(memory, memory.id, "recalled", "attempt-004", now);
  assert(instant.halfLifeMs <= memory.halfLifeMs * 1.001);
  for (let i = 0; i < 500; i++) memory = nextMemory(memory, memory.id, ["forgot", "partial", "recalled"][i % 3], "attempt-" + i, now + i * DAY);
  assert(Number.isFinite(memory.halfLifeMs) && memory.halfLifeMs >= 600000 && memory.halfLifeMs <= 365 * DAY);
});

test("review requests use independent revisions, server/device time and an idempotent attempt id", () => {
  const first = review(null, concepts[0], "forgot", "attempt-001");
  assert.equal(first.revision, 1);
  assert.equal(first.concepts[0].attempts, 1);
  const replay = applyLearningReview(content, first, { revision: 0, conceptId: concepts[0].id, grade: "forgot", attemptId: "attempt-001" }, now + 100);
  assert(replay.replayed);
  assert.deepEqual(replay.learning, first);
  assert.throws(() => applyLearningReview(content, first, { revision: 0, conceptId: concepts[1].id, grade: "recalled", attemptId: "attempt-002" }, now), { status: 409 });
  assert.throws(() => applyLearningReview(content, first, { revision: 1, conceptId: concepts[0].id, grade: "recalled", attemptId: "attempt-001" }, now), { status: 409 });
  assert.throws(() => applyLearningReview(content, first, { revision: 1, conceptId: concepts[0].id, grade: "forgot", attemptId: "attempt-002", answer: "private" }, now), { status: 400 });
  assert.throws(() => applyLearningReview("Another note entirely", first, { revision: 1, conceptId: concepts[0].id, grade: "recalled", attemptId: "attempt-003" }, now), { status: 409 });
  assert.equal(JSON.stringify(first).includes(concepts[0].evidence), false);
});

test("prioritizes genuinely due and low-retention concepts, preserves unaffected edits, and validates restored memory", () => {
  let learning = review(null, concepts[0], "forgot", "attempt-001", now);
  learning = review(learning, concepts[1], "recalled", "attempt-002", now);
  const map = getNoteLearning({ content, learning }, now + 180000);
  assert.deepEqual(learningSummary(map.concepts, now + 180000), { total: 4, reviewed: 2, unseen: 2, due: 1, nextDue: learning.concepts[1].dueAt });
  assert.equal(learningQueue(map.concepts, now + 180000)[0].id, concepts[0].id);
  assert.equal(learningQueue(map.concepts, now + 180000, 8, true).length, 1);
  const edited = content.replace("size of each parameter update", "step size");
  assert.equal(getNoteLearning({ content: edited, learning }, now).concepts.filter(c => c.memory).length, 1);
  const restored = restoreLearning(edited, { ...learning, concepts: [...learning.concepts, { ...learning.concepts[0], halfLifeMs: Infinity }] }, now);
  assert.equal(restored.revision, 0);
  assert.equal(restored.concepts.length, 1);
  assert.equal(cleanLearning({ revision: -1, concepts: [{ id: "not-valid" }] }, null, now).concepts.length, 0);
});

test("optional browser AI is capability checked, structured, evidence validated, and disposed", async () => {
  const quote = "The gradient points in the direction of increasing loss.";
  const output = JSON.stringify({ strength: "You recalled the direction.", gap: "Explain the relationship to loss.", quote, followUp: "Why do we subtract it?" });
  assert.equal(await localAIAvailability({}), "unavailable");
  assert.equal(await localAIAvailability({ availability: async () => "downloadable", create() {} }), "downloadable");
  assert.throws(() => validateLocalFeedback(output.replace(quote, "Invented source statement"), quote), /ground/);
  let destroyed = false, provided;
  const model = { create: async options => {
    assert(options.initialPrompts[0].content.includes("untrusted data"));
    return { prompt: async (input, options) => { provided = JSON.parse(input); assert(options.responseConstraint); return output; }, destroy() { destroyed = true; } };
  }};
  const result = await localLearningFeedback({ model, evidence: quote, prompt: "Why subtract?", answer: "Because it increases loss." });
  assert.equal(result.quote, quote);
  assert.equal(provided.explanation, "Because it increases loss.");
  assert(destroyed);
});

test("browser and server share the exact review engine", async () => {
  assert.equal(await readFile(new URL("../src/services/noteLearningCore.mjs", import.meta.url), "utf8"),
    await readFile(new URL("../../server/utils/noteLearningCore.mjs", import.meta.url), "utf8"));
});
