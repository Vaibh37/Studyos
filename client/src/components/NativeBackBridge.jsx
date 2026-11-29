import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { useAuth } from "../context/AuthContext";
import { isAndroidPreview } from "../services/androidPreview";
import { nativeBackTarget, recordNativeRoute } from "../services/nativeBackHistory";

const eventName = "studyos:native-back";
const handlers = [];

// Used by Android-only sub-screens which are not router entries (email form,
// for example). A handler returns true when it consumes the gesture.
export function useNativeBack(handler) {
  const latest = useRef(handler);
  latest.current = handler;
  useLayoutEffect(() => {
    if (!isAndroidPreview) return;
    const entry = () => latest.current();
    handlers.push(entry);
    return () => {
      const index = handlers.indexOf(entry);
      if (index !== -1) handlers.splice(index, 1);
    };
  }, []);
}

export function requestNativeBack() {
  window.dispatchEvent(new Event(eventName));
}

function dismissOverlay() {
  const dialogs = [...document.querySelectorAll("dialog[open]")];
  const dialog = dialogs.at(-1);
  if (dialog) {
    const cancel = new Event("cancel", { cancelable: true });
    if (dialog.dispatchEvent(cancel) && dialog.open) dialog.close();
    return true;
  }
  const focused = document.activeElement;
  const surfaces = [...document.querySelectorAll("[data-dialog-surface]")].filter(node => !node.closest("[inert]") && node.getClientRects().length);
  const target = focused instanceof HTMLElement ? focused : document.body;
  const escape = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
  // Existing dialogs and popovers already own Escape. Reuse exactly that
  // dismissal path (including confirmations that deliberately cannot close).
  if (!target.dispatchEvent(escape) || surfaces.length) return true;
  return false;
}

export default function NativeBackBridge() {
  const location = useLocation();
  const navigate = useNavigate();
  const action = useNavigationType();
  const { mode, firebaseUser, loading } = useAuth();
  const stack = useRef([]);
  const latest = useRef(null);
  const pending = useRef(false);

  useLayoutEffect(() => {
    if (!isAndroidPreview) return;
    const session = mode === "guest" ? "guest" : firebaseUser?.uid || "signed-out";
    stack.current = recordNativeRoute(stack.current, location, action, session);
    latest.current = { location, navigate, signedIn: mode !== "none", loading };
    pending.current = false;
  }, [location, action, mode, firebaseUser?.uid, loading, navigate]);

  useLayoutEffect(() => {
    if (!isAndroidPreview) return;
    let disposed = false;
    let listener;
    const onBack = () => {
      if (!latest.current || latest.current.loading || pending.current) return;
      if (dismissOverlay()) return;
      for (const handler of [...handlers].reverse()) if (handler()) return;
      const state = latest.current;
      const target = nativeBackTarget(stack.current, state.location, state.signedIn);
      if (!target) return; // Stay in the app at its root. System Home is unchanged.
      pending.current = true;
      if (target.delta) state.navigate(target.delta);
      else state.navigate(target.to, { replace: true });
    };
    window.addEventListener(eventName, onBack);
    if (window.Capacitor?.getPlatform?.() === "android") {
      import("@capacitor/app").then(({ App }) => App.addListener("backButton", onBack))
        .then(handle => { if (disposed) void handle.remove(); else listener = handle; })
        .catch(error => console.error("Android back listener failed", error));
    }
    return () => {
      disposed = true;
      window.removeEventListener(eventName, onBack);
      void listener?.remove();
    };
  }, []);
  return null;
}
