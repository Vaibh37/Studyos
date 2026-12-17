import test from "node:test";
import assert from "node:assert/strict";
import { suggestRecallCards, MAX_RECALL_CARDS } from "../src/services/noteRecall.js";
import { normalizeCard } from "../src/services/flashcardCore.mjs";

test("drafts editable prompts using literal user-provided definitions, Q/A and short headings", () => {
  assert.deepEqual(suggestRecallCards([
    "# Biology",
    "- **Mitochondria:** produce ATP",
    "- Ribosomes — synthesize proteins",
    "Q: What stores genetic information?",
    "A: DNA",
    "## Cell membrane",
    "Selectively regulates transport.",
    "Contains phospholipids.",
  ].join("\n")), [
    { front: "Explain: Mitochondria", back: "produce ATP" },
    { front: "Explain: Ribosomes", back: "synthesize proteins" },
    { front: "What stores genetic information?", back: "DNA" },
    { front: "Recall: Cell membrane", back: "Selectively regulates transport.\nContains phospholipids." },
  ]);
});

test("skips code, links, tables, orphan answers, duplicate prompts and oversized answers", () => {
  const source = [
    "# Notes",
    "```txt",
    "Secret: not a card",
    "```",
    "Link: https://example.invalid",
    "| X: Y |",
    "A: unmatched",
    "Mass: inertia",
    "Mass: duplicate",
    "Large: " + "x".repeat(401),
    "# Long section",
    "x".repeat(401),
  ].join("\n");
  assert.deepEqual(suggestRecallCards(source), [{ front: "Explain: Mass", back: "inertia" }]);
  assert.deepEqual(suggestRecallCards("A paragraph without structured recall material."), []);
});

test("bounds suggestions and produces valid flashcard payloads", () => {
  const source = Array.from({ length: 50 }, (_, i) => `Term ${i}: Definition ${i}`).join("\n");
  const cards = suggestRecallCards(source);
  assert.equal(cards.length, MAX_RECALL_CARDS);
  for (const [i, card] of cards.entries()) assert.doesNotThrow(() => normalizeCard({ ...card, id: "card-" + i }));
});

test("does not extract a partially clipped final heading section or line", () => {
  assert.deepEqual(suggestRecallCards("# Long\n" + "x".repeat(40_000)), []);
});

test("nested-looking Markdown fences keep code out of recall suggestions", async () => {
  const { suggestRecallCards } = await import("../src/services/noteRecall.js");
  const markdown=["~~~~","Q: Hidden","A: Secret","~~~","Q: Still hidden","A: Secret","~~~~","Q: Visible","A: Answer"].join("\n");
  assert.deepEqual(suggestRecallCards(markdown),[{front:"Visible",back:"Answer"}]);
});

test("do not mistake annotated code fences for closing fences", async () => {
  const source = ["~~~js","~~~not-a-closer","Private: code not recall material","~~~","Term: useful fact"].join("\n");
  assert.deepEqual(suggestRecallCards(source), [{ front: "Explain: Term", back: "useful fact" }]);
});

test("keep recall deduplication case-insensitive across distinct definitions", async () => {
  assert.deepEqual(suggestRecallCards("Mass: inertia\nMASS: repeated\nForce: acceleration"),[{front:"Explain: Mass",back:"inertia"},{front:"Explain: Force",back:"acceleration"}]);
});

test("omit an orphaned question after a heading starts a new section", async () => {
  assert.deepEqual(suggestRecallCards("Q: Old question\n# New section\nA: orphan\nVelocity: rate of change"),[{front:"Explain: Velocity",back:"rate of change"}]);
});

test("respect the exact front and answer character boundaries", async () => {
  const back="a".repeat(400),question="q".repeat(240);
  assert.deepEqual(suggestRecallCards("Q: "+question+"\nA: "+back),[{front:question,back}]);
  assert.deepEqual(suggestRecallCards("Q: "+question+"q\nA: "+back),[]);
  assert.deepEqual(suggestRecallCards("Q: "+question+"\nA: "+back+"a"),[]);
});

test("do not generate partial recall material from more than eight heading lines", async () => {
  const source=["# Long heading",...Array.from({length:9},(_,i)=>"plain line "+i)].join("\n");
  assert.deepEqual(suggestRecallCards(source),[]);
});

test("retain only literal inline formatting text in definitions", async () => {
  assert.deepEqual(suggestRecallCards("**Term**: `literal()` and __bold__"),[{front:"Explain: Term",back:"literal() and bold"}]);
});
