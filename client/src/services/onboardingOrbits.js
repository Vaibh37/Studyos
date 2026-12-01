// Each light path has a fixed topology; only its slow rotation, phase and
// camera projection change. Precompute the unrotated angles once rather than
// reevaluating three trigonometric functions for every vertex of every frame.
const TAU = Math.PI * 2;
export const ORBIT_PATHS = 4;
export const ORBIT_STEPS = 90;
const rings = Array.from({ length: ORBIT_PATHS }, (_, i) => ({
  radius: 5.6 + i * .65,
  baseY: -.9 - i * .16,
  points: Array.from({ length: ORBIT_STEPS + 1 }, (_, j) => {
    const angle = j / ORBIT_STEPS * TAU + i * .24;
    return {
      cos: Math.cos(angle), sin: Math.sin(angle),
      cos2: Math.cos(angle * 2), sin2: Math.sin(angle * 2),
    };
  }),
}));

export function projectOnboardingOrbits(project, phase, time) {
  const rotation = time * .032;
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const c2 = Math.cos(rotation * 2 + phase), s2 = Math.sin(rotation * 2 + phase);
  return rings.map(({ radius, baseY, points }) => points.map(point =>
    project(
      (point.cos * c - point.sin * s) * radius,
      baseY + (point.sin2 * c2 + point.cos2 * s2) * .34,
      (point.sin * c + point.cos * s) * radius + 1.3,
    )
  ));
}

// Quantize exactly as the original renderer. Build only the buckets that
// receive a strip color stop, without allocating intermediate RGB arrays.
export function createRibbonMatte(tone) {
  const colors = new Array(101);
  return strength => {
    const index = Math.round(Math.min(1, Math.max(0, strength)) * 100);
    if (colors[index] === undefined) {
      const t = index / 100;
      const r = Math.round(11 + (tone[0] - 11) * t);
      const g = Math.round(17 + (tone[1] - 17) * t);
      const b = Math.round(24 + (tone[2] - 24) * t);
      colors[index] = `rgba(${r},${g},${b},1)`;
    }
    return colors[index];
  };
}
