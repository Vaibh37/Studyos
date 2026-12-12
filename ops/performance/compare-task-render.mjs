import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.argv[2];
assert(root && process.argv.length === 3, "Supply one directory of numeric benchmark logs");
const files = (await readdir(root)).filter(file => /^\d-(base|candidate)\.jsonl$/.test(file)).sort();
assert.equal(files.length, 4, "Expected four completed counterbalanced blocks");
const routes = ["tasks"];
const fields = ["routeReadyMs","routeObservedMs","domElements","taskRowsRendered","taskRowsRemaining",
  "jsEncodedBytes","scriptMs","layoutMs","taskMs","longTaskMs","apiStarted","apiResponseBodyBytes"];
const blocks = await Promise.all(files.map(async file => {
  const rows = (await readFile(join(root, file), "utf8")).trim().split("\n").map(line => {
    assert(line.startsWith("STUDYOS_PROFILE "));
    return JSON.parse(line.slice("STUDYOS_PROFILE ".length));
  });
  const meta = rows[0];
  assert.equal(meta.event, "metadata");
  assert.equal(meta.suite, "history");
  assert.equal(meta.historyRoute,"tasks");
  assert.equal(meta.trials, 3);
  assert.match(meta.commit, /^[0-9a-f]{40}$/);
  assert.equal(rows.at(-1).event, "complete");
  assert.equal(rows.at(-1).expected, 3);
  assert.equal(rows.length, 6);
  const fixture = rows[1];
  assert.equal(fixture.event,"history-fixture");
  const expectedTasks = {small:12,medium:1000,large:10000}[fixture.size];
  assert.equal(fixture.counts.tasks,expectedTasks);
  const variant = file.includes("-base.") ? "base" : "candidate";
  const samples = rows.slice(2, -1);
  for (const route of routes) {
    const observed = samples.filter(row => row.route === route);
    assert.deepEqual(observed.map(row => row.trial).sort((a,b)=>a-b), [1,2,3]);
    for (const row of observed) {
      assert.equal(row.event, "route");
      assert.equal(row.mode, "account");
      assert.equal(row.apiFailed + row.apiRejected + row.pageErrors, 0);
      for (const field of fields) assert(Number.isFinite(row[field]), field);
      assert(row.routeReadyMs > 0);
      assert.equal(row.taskRowsRendered+row.taskRowsRemaining,expectedTasks,"Every task is visible or explicitly disclosed");
      if (fixture.size === "small") assert.equal(row.taskRowsRendered, expectedTasks);
      else if (variant === "candidate" || row.taskRowsRemaining > 0) {
        assert(row.taskRowsRendered > 0 && row.taskRowsRendered <= 500, "Initial render bound");
      } else assert.equal(row.taskRowsRendered, expectedTasks);
      assert.equal(row.apiStarted,3,"Task and subject reads plus existing background read");
    }
  }
  return { variant, meta, fixture, samples };
}));
const reference = blocks[0].meta;
const expectedOrder = reference.profile === "desktop"
  ? ["base","candidate","candidate","base"] : ["candidate","base","base","candidate"];
assert.deepEqual(blocks.map(block => block.variant), expectedOrder);
const settings = ["schema", "profile", "suite", "trials", "node", "chromium",
  "architecture", "logicalCpus", "cpuThrottle", "fixture", "transport"];
for (const block of blocks) {
  for (const key of settings) assert.equal(block.meta[key], reference[key], key);
  assert.deepEqual(block.fixture,blocks[0].fixture);
}
// Main may already contain bounded task rendering. Require stable initial
// counts in each variant; a comparison against a bounded base must not
// increase the number of mounted rows or change the disclosed total.
for (const variant of ["base", "candidate"]) {
  const counts = new Set(blocks.filter(block => block.variant === variant)
    .flatMap(block => block.samples.map(row => row.taskRowsRendered)));
  assert.equal(counts.size, 1, "Initial task render count must be stable");
}
const baseCount = blocks.find(block => block.variant === "base").samples[0].taskRowsRendered;
const candidateCount = blocks.find(block => block.variant === "candidate").samples[0].taskRowsRendered;
assert(candidateCount <= baseCount, "Candidate must not mount more initial task rows");
const revisions = Object.fromEntries(["base","candidate"].map(variant => {
  const commits = new Set(blocks.filter(block => block.variant === variant).map(block => block.meta.commit));
  assert.equal(commits.size, 1);
  return [variant,[...commits][0]];
}));
assert.notEqual(revisions.base,revisions.candidate);
const median = values => {
  const sorted = [...values].sort((a,b)=>a-b), mid = Math.floor(sorted.length/2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
};
const summarize = values => ({ median: median(values), min: Math.min(...values), max: Math.max(...values), samples: values });
console.log("STUDYOS_TASK_RENDER_AB " + JSON.stringify({ profile: reference.profile, size: blocks[0].fixture.size, ...revisions,
  observationsPerRoutePerVariant: 6, node: reference.node, chromium: reference.chromium }));
for (const route of routes) {
  const results = Object.fromEntries(["base","candidate"].map(variant => {
    const samples = blocks.filter(block => block.variant === variant).flatMap(block =>
      block.samples.filter(sample => sample.route === route));
    assert.equal(samples.length, 6);
    return [variant, Object.fromEntries(fields.map(field => [field, summarize(samples.map(row => row[field]))]))];
  }));
  const before = results.base.routeReadyMs.median, after = results.candidate.routeReadyMs.median;
  console.log("STUDYOS_TASK_RENDER_AB " + JSON.stringify({ route, size: blocks[0].fixture.size, ...results, deltaReadyMs: after - before,
    percentChange: (after / before - 1)*100 }));
}
// Deliberately report every comparison, even regressions. Six cold local
// observations per cell are investigative evidence, not a production SLA.
