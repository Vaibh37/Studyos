/* Node 24, from repo root:
 * git show <baseline>:server/utils/visitStreakDay.js > /tmp/streak-baseline.cjs
 * node server/scripts/benchmarkVisitStreakDay.js /tmp/streak-baseline.cjs
 * Pure synthetic ICU benchmark; no external services.
 */
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const path = require("node:path");
const current = require("../utils/visitStreakDay").createVisitStreakDay;
if (!process.argv[2]) throw new Error("Supply a baseline visitStreakDay module");
const baseline = require(path.resolve(process.argv[2])).createVisitStreakDay;
const zones = ["Asia/Kolkata","UTC","America/New_York","Australia/Lord_Howe","Pacific/Apia","America/Santiago","Europe/London","Asia/Tokyo"];
const cases = Array.from({length:1000}, (_, i) => ({
  zone: zones[i % zones.length],
  checkedAt: Date.UTC(2024 + i % 3, i % 12, 1 + i % 28, i % 24, i % 60),
}));
function result(fn, {zone,checkedAt}) {
  const day = fn(zone,checkedAt);
  return [day.today,day.nextCheckInDelay(checkedAt + 500)];
}
for (const fixture of cases) assert.deepEqual(result(current,fixture),result(baseline,fixture));
function measure(fn) {
  const start = performance.now();
  for (const fixture of cases) result(fn,fixture);
  return performance.now() - start;
}
for (let i=0;i<2;i++){measure(baseline);measure(current);}
const before=[],after=[];
for(let i=0;i<7;i++){
  if(i%2){after.push(measure(current));before.push(measure(baseline));}
  else{before.push(measure(baseline));after.push(measure(current));}
}
const median=v=>v.sort((a,b)=>a-b)[Math.floor(v.length/2)];
console.log(JSON.stringify({node:process.version,cases:cases.length,samples:7,baselineMedianMs:median(before),currentMedianMs:median(after)},null,2));
