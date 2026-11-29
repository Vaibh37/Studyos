// The first-run gate and Settings replay exclusively own the screen while
// the native tour is active. Other workspace effects can subscribe to this.
let active = false;
const listeners = new Set();
export const getNativeTourActive = () => active;
export function subscribeNativeTour(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function setNativeTourActive(next) {
  if (active === next) return;
  active = next;
  for (const listener of listeners) listener();
}
