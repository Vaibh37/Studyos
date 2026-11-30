// Ribbon topology never changes between chapters or frames. Cache only the
// static sample terms; camera, twist, progress and lighting remain live.
const TAU = Math.PI * 2;
export const RIBBON_SEGMENTS = 76;
const sections = Array.from({ length: RIBBON_SEGMENTS + 1 }, (_, index) => {
  const t = index / RIBBON_SEGMENTS;
  const angle = t * TAU;
  const smooth = t * t * (3 - 2 * t);
  return {
    angle,
    twistBase: t * Math.PI * 1.35,
    spanBase: 1.22 + .53 * Math.sin(Math.PI * t),
    yBase: -2.2 + 5.1 * smooth,
    zBase: (t - .5) * 15,
    zWave: Math.cos(angle) * 1.45,
  };
});

// Both edges share the section center and twist. Only the sign of the
// transverse span differs. Preserve the original coordinates and order.
export function projectRibbonEdges(project, side, depth, widthScale, phase, time) {
  const wiggle = Math.sin(time * .17) * .10;
  const phaseWave = phase * .63;
  const timeWave = time * .13;
  return sections.map(section => {
    const twist = section.twistBase + side * .11 + phase * .55 + wiggle;
    const span = section.spanBase * widthScale;
    const x = side * (4.8 + 2.0 * Math.sin(section.angle + phaseWave));
    const y = section.yBase + .88 * Math.sin(section.angle + timeWave);
    const z = section.zBase + depth + section.zWave;
    const dx = span * Math.cos(twist);
    const dy = span * Math.sin(twist);
    return [project(x - dx, y - dy, z), project(x + dx, y + dy, z)];
  });
}
