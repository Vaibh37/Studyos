// Sign previews shortly before they enter the chat scrollport, not when the
// entire history mounts. Share one observer per scrollport and release each
// target once activated or unmounted.
export function createChatPreviewVisibility(Observer = globalThis.IntersectionObserver) {
  const roots = new WeakMap();
  let viewport = null;

  return function observePreview(target, onNear) {
    if (!target || typeof Observer !== "function") {
      onNear();
      return () => {};
    }

    const root = target.closest(".chats-message-viewport");
    let pool = root ? roots.get(root) : viewport;
    if (!pool) {
      const pending = new Map();
      const observer = new Observer(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) pending.get(entry.target)?.activate();
        }
      }, { root, rootMargin: "240px 0px" });
      pool = { observer, pending };
      if (root) roots.set(root, pool);
      else viewport = pool;
    }

    const { observer, pending } = pool;
    const release = () => {
      if (pending.get(target) !== subscription) return;
      pending.delete(target);
      observer.unobserve(target);
      if (!pending.size) {
        observer.disconnect();
        if (root) roots.delete(root);
        else viewport = null;
      }
    };
    const subscription = {
      activate() {
        release();
        onNear();
      },
    };
    pending.set(target, subscription);
    observer.observe(target);
    return release;
  };
}

export const observeChatPreview = createChatPreviewVisibility();
