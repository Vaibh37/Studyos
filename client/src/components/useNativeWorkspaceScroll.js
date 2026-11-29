import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";
import { isAndroidPreview } from "../services/androidPreview";

// Keep scroll state local to each history entry, never the Android WebView's
// document. New screens start at the top and Back restores the visited screen.
export default function useNativeWorkspaceScroll(mainRef) {
  const location = useLocation();
  const action = useNavigationType();
  const offsets = useRef(new Map());
  useLayoutEffect(() => {
    if (!isAndroidPreview) return;
    document.documentElement.dataset.nativeWorkspace = "active";
    return () => { delete document.documentElement.dataset.nativeWorkspace; };
  }, []);

  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!isAndroidPreview || !main) return;
    const key = location.key;
    const desired = action === "POP" ? (offsets.current.get(key) ?? 0) : 0;
    let anchor = location.hash.slice(1);
    if (anchor) {
      try { anchor = decodeURIComponent(anchor); } catch { /* Keep the literal fragment. */ }
    }
    let restoring = true;
    let attempts = 0;
    let frame = 0;
    const remember = () => {
      if (!restoring) {
        offsets.current.set(key, main.scrollTop);
        if (offsets.current.size > 100) offsets.current.delete(offsets.current.keys().next().value);
      }
    };
    const finish = () => {
      restoring = false;
      cancelAnimationFrame(frame);
      remember();
    };
    const restore = () => {
      if (!restoring) return;
      // Anchor lookup and Back restoration can wait for a lazy page to mount,
      // but stop immediately once the target is reachable or the user touches.
      if (anchor) {
        const element = document.getElementById(anchor);
        if (element && main.contains(element)) {
          main.scrollTop += element.getBoundingClientRect().top - main.getBoundingClientRect().top;
          finish();
          return;
        }
      } else {
        main.scrollTop = desired;
        if (Math.abs(main.scrollTop - desired) < 1) {
          finish();
          return;
        }
      }
      if (++attempts < 90) frame = requestAnimationFrame(restore);
      else finish();
    };
    main.addEventListener("scroll", remember, { passive: true });
    main.addEventListener("pointerdown", finish, { passive: true });
    main.addEventListener("wheel", finish, { passive: true });
    main.addEventListener("keydown", finish);
    // During a new route commit, don't leave the prior screen's offset in view.
    main.scrollTop = 0;
    restore();
    return () => {
      cancelAnimationFrame(frame);
      main.removeEventListener("scroll", remember);
      main.removeEventListener("pointerdown", finish);
      main.removeEventListener("wheel", finish);
      main.removeEventListener("keydown", finish);
    };
  }, [mainRef, location.key, location.hash, action]);
}
