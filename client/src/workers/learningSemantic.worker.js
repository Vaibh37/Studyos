// Dedicated CPU-only worker: the app stays responsive during neural inference.
// Model weights are public, pinned and SHA-256 verified. No learner data is
// ever part of a network request, URL, cache, or persistent model state.
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import mjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import { Tokenizer } from "@huggingface/tokenizers";
import { splitClaims, poolEmbeddings, rankSourceClaims } from "../services/semanticLearning.mjs";

const BASE = "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/da5f6eac91a9596269707e15ec694e50e25a0d14/";
const MODEL_SIZE = 22972370;
const MODEL_SHA = "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1";
const CACHE = "studyos-public-minilm-da5f6ea";
let loaded = null;

async function digest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, "0")).join("");
}
async function readBounded(response, max, report) {
  if (!response.ok) throw Error("Couldn't download the local model.");
  if (Number(response.headers.get("Content-Length")) > max) throw Error("The model asset exceeded its expected size.");
  if (!response.body) throw Error("This browser cannot stream model downloads.");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) throw Error("The model asset exceeded its expected size.");
      chunks.push(value); report?.(size);
    }
  } finally { try { await reader.cancel(); } catch { /* cleanup only */ } }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
async function asset(path, max, expectedHash, report) {
  const url = BASE + path;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* offline caching unavailable */ }
  const valid = async bytes => (!expectedHash || (bytes.length === max && await digest(bytes) === expectedHash));
  try {
    const cached = await cache?.match(url);
    if (cached) {
      const bytes = await readBounded(cached, max, report);
      if (await valid(bytes)) return bytes;
      await cache?.delete(url);
    }
  } catch { try { await cache?.delete(url); } catch { /* ignore corrupted cache */ } }
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", mode: "cors" });
  const bytes = await readBounded(response, max, report);
  if (!(await valid(bytes))) throw Error("The model failed its integrity check.");
  try { await cache?.put(url, new Response(bytes)); } catch { /* inference still works */ }
  return bytes;
}

async function initialize(report) {
  if (loaded) return loaded;
  report("Downloading local model", 0);
  const [weights, tokenizerJSON, tokenizerConfig] = await Promise.all([
    asset("onnx/model_quantized.onnx", MODEL_SIZE, MODEL_SHA, bytes => report("Downloading local model", bytes / MODEL_SIZE)),
    asset("tokenizer.json", 1_500_000),
    asset("tokenizer_config.json", 20_000),
  ]);
  report("Starting local inference runtime", null);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.initTimeout = 30_000;
  ort.env.wasm.wasmPaths = {
    wasm: new URL(wasmUrl, self.location.origin).href,
    mjs: new URL(mjsUrl, self.location.origin).href,
  };
  const decoder = new TextDecoder();
  const tokenizer = new Tokenizer(JSON.parse(decoder.decode(tokenizerJSON)), JSON.parse(decoder.decode(tokenizerConfig)));
  const session = await ort.InferenceSession.create(weights, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  if (!session.inputNames.includes("input_ids") || !session.inputNames.includes("attention_mask")) {
    await session.release(); throw Error("The model has an unexpected input schema.");
  }
  loaded = { tokenizer, session };
  return loaded;
}
async function analyze({ evidence, answer }, report) {
  const sources = splitClaims(evidence), answers = splitClaims(answer);
  if (!sources.length || !answers.length) throw Error("Write an explanation first.");
  const { tokenizer, session } = await initialize(report);
  report("Comparing meaning locally", null);
  const batch = [...sources, ...answers].map(text => {
    const { ids } = tokenizer.encode(text, { add_special_tokens: true });
    if (ids.length > 256) return [...ids.slice(0, 255), ids.at(-1)];
    return ids;
  });
  const length = Math.max(...batch.map(ids => ids.length));
  const masks = batch.map(ids => Array.from({ length }, (_, i) => Number(i < ids.length)));
  const inputIds = BigInt64Array.from(batch.flatMap(ids => Array.from({ length }, (_, i) => BigInt(ids[i] || 0))));
  const mask = BigInt64Array.from(masks.flat().map(BigInt));
  const shape = [batch.length, length];
  const tensors = {
    input_ids: new ort.Tensor("int64", inputIds, shape),
    attention_mask: new ort.Tensor("int64", mask, shape),
  };
  if (session.inputNames.includes("token_type_ids")) tensors.token_type_ids = new ort.Tensor("int64", new BigInt64Array(inputIds.length), shape);
  let output;
  try {
    output = await session.run(tensors);
    const hidden = output.last_hidden_state || Object.values(output).find(tensor => tensor.dims.length === 3 && tensor.dims[2] === 384);
    if (!hidden) throw Error("The model has an unexpected output schema.");
    return rankSourceClaims(sources, answers, poolEmbeddings(hidden.data, hidden.dims, masks));
  } finally {
    for (const tensor of Object.values(output || {})) tensor.dispose();
    for (const tensor of Object.values(tensors)) tensor.dispose();
  }
}
self.onmessage = async event => {
  const { id, evidence, answer } = event.data || {};
  if (typeof id !== "string" || typeof evidence !== "string" || typeof answer !== "string" || evidence.length > 900 || answer.length > 3000) return;
  const report = (message, progress) => self.postMessage({ id, type: "progress", message, progress });
  try { const result = await analyze({ evidence, answer }, report); self.postMessage({ id, type: "result", result }); }
  catch { self.postMessage({ id, type: "error", message: "Local semantic feedback isn't available. Check your connection or browser, or compare with your note." }); }
};
