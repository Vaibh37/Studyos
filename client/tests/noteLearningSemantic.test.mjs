import { test } from "node:test";
import assert from "node:assert/strict";
import * as ort from "onnxruntime-web/wasm";
import { splitClaims, poolEmbeddings, rankSourceClaims } from "../src/services/semanticLearning.mjs";

test("semantic comparison preserves exact evidence and never claims correctness", () => {
  const sources = ["The gradient points uphill.", "Subtracting it reduces loss."];
  const answers = ["It points towards increasing loss."];
  assert.deepEqual(rankSourceClaims(sources, answers, [[1, 0], [0, 1], [1, 0]]), [
    { source: sources[1], nearest: answers[0] }, { source: sources[0], nearest: answers[0] },
  ]);
  assert.deepEqual(splitClaims(sources.join(" ")), sources);
  assert(splitClaims("x".repeat(3000)).every(s => s.length <= 500));
  assert.equal(splitClaims("x".repeat(3000)).length, 5);
});

test("real ONNX WASM runtime executes a synthetic Identity graph; pooling ignores padding", async () => {
  // Tiny, synthetic identity graph with shape [2, 2, 384]. This verifies
  // the runtime and pooling contract, not the downloaded MiniLM's quality.
  const model = Buffer.from("CAg6UQoQCgFYEgFZIghJZGVudGl0eRIJc3ludGhldGljWhgKAVgSEwoRCAESDQoCCAIKAggCCgMIgANiGAoBWRITChEIARINCgIIAgoCCAIKAwiAA0ICEA0=", "base64");
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  try {
    const input = new Float32Array(1536);
    input[0] = 2; input[384 + 1] = 100; // padding, ignored
    input[768 + 1] = 3; input[1152 + 1] = 4;
    const tensor = new ort.Tensor("float32", input, [2, 2, 384]);
    const { Y } = await session.run({ X: tensor });
    try {
      const vectors = poolEmbeddings(Y.data, Y.dims, [[1, 0], [1, 1]]);
      assert.deepEqual([...vectors[0].slice(0, 2)], [1, 0]);
      assert.deepEqual([...vectors[1].slice(0, 2)], [0, 1]);
    } finally { Y.dispose(); tensor.dispose(); }
  } finally { await session.release(); }
});
