import test from "node:test";
import assert from "node:assert/strict";
import { projectOnboardingOrbits, createRibbonMatte, ORBIT_PATHS, ORBIT_STEPS } from "../src/services/onboardingOrbits.js";

const oldOrbits = (project, phase, time) => Array.from({ length: 4 }, (_, i) =>
  Array.from({ length: 91 }, (_, j) => {
    const a = (j / 90) * (Math.PI * 2) + i * .24 + time * .032;
    const r = 5.6 + i * .65;
    return project(Math.cos(a) * r, -.9 - i * .16 + Math.sin(a * 2 + phase) * .34, Math.sin(a) * r + 1.3);
  })
);

test("precomputed orbit rotation preserves topology, coordinates and projection order", () => {
  assert.equal(ORBIT_PATHS, 4);
  assert.equal(ORBIT_STEPS, 90);
  const identity = (...point) => point;
  const perspective = (x, y, z) => z + 6 < .8 ? null : [x * 100 / (z + 6), y * 100 / (z + 6), z + 6];
  for (const phase of [0, .15, .8, 1, 1.9, 2]) {
    for (const time of [0, .016, .033, 1.234, 20, 600, 86400]) {
      for (const project of [identity, perspective]) {
        const actual = projectOnboardingOrbits(project, phase, time);
        const expected = oldOrbits(project, phase, time);
        assert.equal(actual.length, expected.length);
        for (let i = 0; i < 4; i++) {
          assert.equal(actual[i].length, 91);
          for (let j = 0; j <= 90; j++) {
            const a = actual[i][j], b = expected[i][j];
            if (b === null) assert.equal(a, null);
            else {
              assert(a);
              for (let axis = 0; axis < 3; axis++) {
                assert(Math.abs(a[axis] - b[axis]) < 1e-8, `Orbit ${i}/${j} axis ${axis} at ${time}`);
              }
            }
          }
        }
      }
    }
  }
});

test("four shared trigonometric calls replace 1,092 per-frame path samples", t => {
  const identity = (...point) => point;
  function measure(renderer) {
    const sin = Math.sin, cos = Math.cos;
    let calls = 0;
    Math.sin = x => { calls++; return sin(x); };
    Math.cos = x => { calls++; return cos(x); };
    try { for (let i = 0; i < 300; i++) renderer(identity, i / 150, i / 30); }
    finally { Math.sin = sin; Math.cos = cos; }
    return calls;
  }
  const before = measure(oldOrbits), after = measure(projectOnboardingOrbits);
  assert.equal(before, 300 * 4 * 91 * 3);
  assert.equal(after, 300 * 4);
  t.diagnostic(`300 frames: ${before} → ${after} orbit sin/cos calls`);
});

test("lazy shading matches all 101 original palette colors, clamping and rounding", () => {
  const original = tone => {
    const colors = Array.from({ length: 101 }, (_, i) =>
      `rgba(${tone.map((v, j) => Math.round([11,17,24][j] + (v - [11,17,24][j]) * (i / 100))).join(",")},1)`
    );
    return strength => colors[Math.round(Math.min(1, Math.max(0, strength)) * 100)];
  };
  for (const tone of [[236,180,122], [124,196,233], [160,234,189], [171.25,197.5,181.875], [0,255,42.49999]]) {
    const old = original(tone), current = createRibbonMatte(tone);
    for (let i = -2; i <= 202; i++) {
      assert.equal(current(i / 200), old(i / 200));
      assert.equal(current(i / 200 + 1e-10), old(i / 200 + 1e-10));
      assert.equal(current(i / 200 - 1e-10), old(i / 200 - 1e-10));
    }
  }
});

test("isolate projected orbit geometry from consumer mutation", async () => {
  const { projectOnboardingOrbits } = await import("../src/services/onboardingOrbits.js");
  const project = (...p) => p;
  const first = projectOnboardingOrbits(project, 1, 2), baseline = structuredClone(first);
  first[0][0][0] = 999; first[1].length = 0;
  assert.deepEqual(projectOnboardingOrbits(project, 1, 2), baseline);
});
