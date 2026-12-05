// Semantic feedback ranks exact source excerpts by their closest explanation
// sentence. Embedding similarity cannot establish factual correctness.
export function splitClaims(text, limit = 5) {
  const parts = String(text || "").trim().split(/\n+|(?<=[.!?])\s+/u).map(s => s.trim()).filter(Boolean);
  const chunks = [];
  for (let part of parts) {
    while (part.length > 500) {
      const index = part.lastIndexOf(" ", 500);
      const end = index > 150 ? index : 500;
      chunks.push(part.slice(0, end).trim());
      part = part.slice(end).trim();
    }
    if (part) chunks.push(part);
  }
  return chunks.slice(0, limit);
}
export function normalizeVector(vector) {
  let magnitude = 0;
  for (const x of vector) magnitude += x * x;
  magnitude = Math.sqrt(magnitude);
  if (!Number.isFinite(magnitude) || magnitude < 1e-9) throw Error("Invalid model embedding.");
  return Float32Array.from(vector, x => x / magnitude);
}
export function poolEmbeddings(data, dims, masks) {
  if (dims.length !== 3 || dims[0] !== masks.length || dims[2] !== 384 || data.length !== dims.reduce((a,b) => a*b,1)) throw Error("Unexpected model output.");
  const [batch, seq, width] = dims;
  return Array.from({ length: batch }, (_, row) => {
    const values = new Float32Array(width);
    for (let token = 0; token < seq; token++) {
      if (!masks[row][token]) continue;
      const offset = (row * seq + token) * width;
      for (let dim = 0; dim < width; dim++) values[dim] += data[offset + dim];
    }
    return normalizeVector(values);
  });
}
export function rankSourceClaims(sources, answers, embeddings) {
  if (!sources.length || !answers.length || embeddings.length !== sources.length + answers.length) throw Error("Not enough text for semantic feedback.");
  return sources.map((source, index) => {
    let score = -Infinity, nearest = "";
    for (let candidate = 0; candidate < answers.length; candidate++) {
      const a = embeddings[index], b = embeddings[sources.length + candidate];
      let dot = 0;
      if (a.length !== b.length || !a.length) throw Error("Invalid model embedding.");
      for (let k = 0; k < a.length; k++) dot += a[k] * b[k];
      if (!Number.isFinite(dot)) throw Error("Invalid model embedding.");
      if (dot > score) { score = dot; nearest = answers[candidate]; }
    }
    return { source, nearest, score };
  }).sort((a,b) => a.score - b.score).slice(0, Math.min(sources.length, 2))
    .map(({ source, nearest }) => ({ source, nearest }));
}
