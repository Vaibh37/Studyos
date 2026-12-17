import test from "node:test";
import assert from "node:assert/strict";
import { projectRibbonEdges, RIBBON_SEGMENTS } from "../src/services/onboardingRibbon.js";

// Original renderer's coordinate equations, used as an independent reference.
function oldEdges(project, side, depth, widthScale, phase, time) {
  const TAU = Math.PI * 2;
  const smooth = t => t * t * (3 - 2 * t);
  const verts = (t, edge) => {
    const twist = t * Math.PI * 1.35 + side * .11 + phase * .55 + Math.sin(time * .17) * .10;
    const span = (1.22 + .53 * Math.sin(Math.PI * t)) * widthScale;
    const x = side * (4.8 + 2.0 * Math.sin(t * TAU + phase * .63)) + edge * span * Math.cos(twist);
    const y = -2.2 + 5.1 * smooth(t) + .88 * Math.sin(t * TAU + time * .13) + edge * span * Math.sin(twist);
    const z = (t - .5) * 15 + depth + Math.cos(t * TAU) * 1.45;
    return project(x, y, z);
  };
  return Array.from({ length: 77 }, (_, i) => [verts(i / 76, -1), verts(i / 76, 1)]);
}
const fixtures = [[-1, 1.6, .82], [1, .3, 1.18]];
const identity = (x,y,z) => ({ x,y,z });

test("cached ribbon cross sections produce exactly the original coordinates and projection order", () => {
  assert.equal(RIBBON_SEGMENTS, 76);
  for (const args of fixtures) {
    for (const phase of [0, .15, .61, 1, 1.9, 2]) {
      for (const time of [0, .016, 2.7, 30, 600]) {
        assert.deepEqual(projectRibbonEdges(identity, ...args, phase, time),
          oldEdges(identity, ...args, phase, time));
        // Near-camera clipping and caller projection still happen exactly once
        // for each edge, in the original sequence.
        const camera = (x,y,z) => z + 2 < .8 ? null : ({ x: x/(z+2), y:y/(z+2), depth:z+2 });
        assert.deepEqual(projectRibbonEdges(camera, ...args, phase, time),
          oldEdges(camera, ...args, phase, time));
      }
    }
  }
});

test("building both ribbons performs far fewer trigonometric calls per frame", t => {
  function measure(renderer, frames) {
    const sin = Math.sin, cos = Math.cos;
    let calls = 0;
    Math.sin = x => { calls++; return sin(x); };
    Math.cos = x => { calls++; return cos(x); };
    try {
      for (let frame = 0; frame < frames; frame++) {
        for (const args of fixtures) renderer(identity, ...args, frame / frames * 2, frame / 60);
      }
      return calls;
    } finally {
      Math.sin = sin; Math.cos = cos;
    }
  }
  const frames = 300;
  const before = measure(oldEdges, frames), after = measure(projectRibbonEdges, frames);
  assert.equal(before, frames * 2 * 77 * 2 * 7);
  assert.equal(after, frames * 2 * (77 * 4 + 1));
  assert(after < before * .3);
  t.diagnostic(`${frames} frames: ${before} → ${after} ribbon sin/cos calls (${((1-after/before)*100).toFixed(1)}% fewer)`);
});

test("collapsed ribbon edges retain finite matching section coordinates", async () => {
  const { projectRibbonEdges, RIBBON_SEGMENTS } = await import("../src/services/onboardingRibbon.js");
  const edges=projectRibbonEdges((...point)=>point,1,2,0,.3,5);
  assert.equal(edges.length,RIBBON_SEGMENTS+1);
  for(const [a,b] of edges){assert.deepEqual(a,b);assert(a.every(Number.isFinite));}
});

test("return independent ribbon projection samples across frames", async () => {
  const {projectRibbonEdges}=await import("../src/services/onboardingRibbon.js");
  const project=(...p)=>p;const first=projectRibbonEdges(project,1,0,1,.25,2);const expected=structuredClone(first);
  first[0][0][0]=999;first.pop();
  assert.deepEqual(projectRibbonEdges(project,1,0,1,.25,2),expected);
});
