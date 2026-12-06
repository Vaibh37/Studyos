// Only the top modal owns background isolation. Recompute the required
// sibling set when any modal opens or closes (including out-of-order cleanup).
export function createModalIsolation({ isElement = element => element instanceof HTMLElement, body = () => document.body } = {}) {
  const stack = [];
  const owned = new Set();
  const deactivatedUnderModal = new WeakSet();
  const top = () => stack.at(-1);
  const blocked = surface => {
    for (let node = surface; node; node = node.parentElement) {
      if (owned.has(node)) return true;
    }
    return false;
  };
  function restore() {
    const desired = new Set();
    for (let branch = top()?.surface; branch?.parentElement; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling !== branch && isElement(sibling) && !sibling.hasAttribute("data-dialog-backdrop")) desired.add(sibling);
      }
      if (branch.parentElement === body()) break;
    }
    for (const element of owned) {
      if (!desired.has(element)) {
        element.inert = false;
        owned.delete(element);
      }
    }
    for (const element of desired) {
      if (!element.inert) {
        element.inert = true;
        owned.add(element);
      }
    }
  }
  function add(surface) {
    const entry = { surface };
    // A responsive editor can become modal again while a recall/confirmation
    // dialog above it remains open. Do not promote the reactivated editor or
    // make that dialog inert. Genuinely new modal surfaces still become top.
    if (deactivatedUnderModal.has(surface) && blocked(surface) && stack.length) stack.splice(stack.length - 1, 0, entry);
    else stack.push(entry);
    deactivatedUnderModal.delete(surface);
    restore();
    return entry;
  }
  function remove(entry) {
    const index = stack.indexOf(entry);
    if (index < 0) return false;
    const wasTop = top() === entry;
    if (!wasTop) deactivatedUnderModal.add(entry.surface);
    stack.splice(index, 1);
    restore();
    return wasTop;
  }
  return { add, remove, top };
}
