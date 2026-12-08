import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CI_SHARDS, JOURNEY_GROUPS, suitePlan } from "./suite-plan.mjs";
const root = new URL("../../", import.meta.url);
const read = path => readFileSync(new URL(path,root),"utf8");
const names=Object.keys(CI_SHARDS);

test("all six CI shards partition every journey group exactly once",()=>{
  assert.equal(names.length,6);
  const actual=names.flatMap(suitePlan);
  assert.equal(new Set(actual).size,actual.length);
  assert.deepEqual([...actual].sort(),[...JOURNEY_GROUPS].sort());
  assert.deepEqual(suitePlan("all"),JOURNEY_GROUPS);
});
test("legacy local selectors remain complete and invalid names fail closed",()=>{
  assert.deepEqual([...suitePlan("guest-and-chaos"),...suitePlan("authenticated")].sort(),[...JOURNEY_GROUPS].sort());
  assert.throws(()=>suitePlan("unknown"),/Unknown isolated E2E suite/);
  assert.throws(()=>suitePlan("__proto__"),/Unknown isolated E2E suite/);
});
test("workflow, required aggregate and queue verifier enumerate all six workers",()=>{
  const workflow=read(".github/workflows/browser-e2e.yml");
  const runner=read("ops/e2e/run.mjs");
  const queue=read("ops/merge-queue.mjs");
  const calls=[...workflow.matchAll(/^      suite: ([a-z-]+)$/gm)].map(m=>m[1]);
  assert.deepEqual(calls,names);
  assert(workflow.includes("needs: ["+names.join(", ")+"]"));
  assert(workflow.includes(JSON.stringify(names)));
  assert(workflow.includes('results[name]?.result === "success"'));
  assert(workflow.includes("if: ${{ always() }}"));
  const observed=[...new Set([...runner.matchAll(/enabled\("([a-z-]+)"\)/g)].map(m=>m[1]))].sort();
  assert.deepEqual(observed,[...JOURNEY_GROUPS].sort());
  for(const n of names) assert(queue.includes(JSON.stringify(n+" / browser-shard")),n+" missing from queue gate");
});
