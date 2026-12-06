const GAP = 7;
const VIEWPORT_PADDING = 10;

export function getSelectPosition(rect, viewportWidth, viewportHeight, optionCount) {
  const width = Math.min(Math.max(rect.width, 190), viewportWidth - VIEWPORT_PADDING * 2);
  const estimatedHeight = Math.min(Math.max(optionCount * 44 + 12, 70), 300);
  const below = viewportHeight - rect.bottom - VIEWPORT_PADDING;
  const above = rect.top - VIEWPORT_PADDING;
  const openUp = below < Math.min(estimatedHeight, 180) && above > below;
  const maxHeight = Math.max(90, Math.min(300, (openUp ? above : below) - GAP));
  const left = Math.max(VIEWPORT_PADDING, Math.min(rect.left, viewportWidth - VIEWPORT_PADDING - width));
  const top = openUp
    ? Math.max(VIEWPORT_PADDING, rect.top - Math.min(estimatedHeight, maxHeight) - GAP)
    : Math.min(viewportHeight - VIEWPORT_PADDING, rect.bottom + GAP);
  return { top, left, width, maxHeight };
}

export function reuseSelectPosition(previous, next) {
  return previous.top === next.top && previous.left === next.left &&
    previous.width === next.width && previous.maxHeight === next.maxHeight ? previous : next;
}

// The select/date/time popup is fixed and portaled to the body: its own scrolling cannot move
// the trigger. Other scroll/resize events may move it; sample once per frame.
export function watchSelectPosition(win, getMenu, updatePosition) {
  let frame = null;
  function schedule(event) {
    if (event.type === "scroll") {
      const menu = getMenu();
      // A window scroll may have a non-Node target.
      if (event.target?.nodeType && menu?.contains(event.target)) return;
    }
    if (frame !== null) return;
    frame = win.requestAnimationFrame(() => {
      frame = null;
      updatePosition();
    });
  }
  win.addEventListener("resize", schedule);
  win.addEventListener("scroll", schedule, true);
  return () => {
    win.removeEventListener("resize", schedule);
    win.removeEventListener("scroll", schedule, true);
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
  };
}
