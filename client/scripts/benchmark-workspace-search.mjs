import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createWorkspaceSearchIndex, indexStudyRecords, workspacePages } from "../src/services/workspaceSearch.mjs";

const normalize = value => value.normalize("NFKC").toLowerCase().trim();
function previousMatch(query, records) {
  const term = normalize(query);
  if (!term) return workspacePages;
  const words = term.split(/\s+/);
  return [...workspacePages, ...records].flatMap((item, index) => {
    const label = normalize(item.label), keywords = normalize(item.keywords || "");
    if (!words.every(word => label.includes(word) || keywords.includes(word))) return [];
    const score = label === term ? 0 : label.startsWith(term) ? 1 : label.includes(term) ? 2 :
      words.every(word => label.includes(word)) ? 3 : 4;
    return [{ item, score, index }];
  }).sort((a, b) => a.score - b.score || a.index - b.index).slice(0, 18).map(entry => entry.item);
}
const kinds = ["note", "task", "subject", "deck"];
const topics = ["Math", "Cell biology", "Physics", "Café", "Language", "Review math"];
const records = kinds.flatMap(kind => indexStudyRecords(kind, Array.from({ length: 1000 }, (_, i) => {
  const name = topics[i % topics.length] + " " + i;
  return { _id: kind + i, name, title: name };
})));
const queries = ["m", "ma", "math", "math 2", "math 20", "cafe\u0301", "cell", "biology note", "physics task", "Focus", "absent"];
const index = createWorkspaceSearchIndex(records);
for (const query of queries) assert.deepEqual(index.match(query), previousMatch(query, records));

function run(optimized) {
  const start = performance.now();
  let count = 0;
  for (let i = 0; i < 25; i++) {
    const current = optimized ? createWorkspaceSearchIndex(records) : null;
    for (const query of queries) count += (current ? current.match(query) : previousMatch(query, records)).length;
  }
  return { elapsed: performance.now() - start, count };
}

run(false); run(true);
const samples = [[], []];
for (let i = 0; i < 5; i++) {
  const first = i % 2;
  const a = run(Boolean(first)), b = run(!first);
  assert.equal(a.count, b.count);
  samples[first].push(a.elapsed);
  samples[1 - first].push(b.elapsed);
}
const median = values => values.sort((a,b) => a-b)[2];
console.log(JSON.stringify({ records: records.length, queriesPerIndex: queries.length, indexesPerSample: 25,
  baselineMedianMs: median(samples[0]), optimizedMedianMs: median(samples[1]), samples }, null, 2));
