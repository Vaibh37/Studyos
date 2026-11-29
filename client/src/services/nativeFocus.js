import { Capacitor, registerPlugin } from "@capacitor/core";
import { mergeNativeFocus, importNativePersonal } from "./nativeFocusState";
const plugin = registerPlugin("StudyOSFocus");
export const hasNativeFocus = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("StudyOSFocus");
export const focusScope = (isGuest, uid) => isGuest ? "guest" : uid ? "account:" + uid : "";
let queue = Promise.resolve();
let owner = null;
const serial = task => {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
};
export function setNativeFocusScope(scope) {
  if (!hasNativeFocus() || owner === scope) return Promise.resolve();
  const previous = owner;
  owner = scope;
  return serial(async () => {
    // Retain any unobserved native pause/resume for the same account before
    // clearing its device surface at sign-out; never copy it across accounts.
    if (previous) {
      try {
        const result = await plugin.getState({ scope: previous });
        const key = "studyos_active_focus_timer:" + previous;
        const saved = JSON.parse(localStorage.getItem(key) || "null");
        const merged = saved?mergeNativeFocus(saved,result.state):importNativePersonal(result.state);
        if (merged && merged !== saved) localStorage.setItem(key, JSON.stringify(merged));
      } catch {}
    }
    await plugin.setScope({ scope });
  }).catch(() => {});
}
function withScope(scope, operation) {
  if (!hasNativeFocus()) return Promise.resolve(null);
  return serial(() => owner === scope ? operation() : null).catch(() => null);
}
export const acknowledgeNativePersonal=(scope,runId)=>withScope(scope,()=>plugin.acknowledgePersonal({scope,runId}));
export const readNativeFocus = scope => withScope(scope, () => plugin.getState({ scope }));
export const syncNativeFocus = (scope, state) => withScope(scope, () => plugin.sync({ scope, state }));
// Permission management is independent of the current signed-in Focus run.
export function readNativeFocusPermissions() {
  return hasNativeFocus() ? plugin.getPermissionStatus().catch(() => null) : Promise.resolve(null);
}
export function enableNativeFocusNotifications() {
  return hasNativeFocus() ? plugin.enableNotifications().catch(() => null) : Promise.resolve(null);
}
export function openNativeAlarmSettings() {
  return hasNativeFocus() ? plugin.openExactAlarmSettings().catch(() => null) : Promise.resolve(null);
}
export function openNativeAppPermissionSettings() {
  return hasNativeFocus() ? plugin.openAppPermissionSettings().catch(() => null) : Promise.resolve(null);
}
export function watchNativeFocus(onChange, onOpen = null) {
  if (!hasNativeFocus()) return () => {};
  let disposed = false;
  const listeners = [];
  const add = promise => promise.then(handle => disposed ? handle.remove() : listeners.push(handle)).catch(() => {});
  const open = async () => {
    if (disposed || !onOpen) return;
    try { const request = await plugin.takeOpenRequest(); if (request.open && !disposed) onOpen(["dashboard","focus","notes","tasks","flashcards","progress","calendar","notes?quick=1","tasks?quick=1"].includes(request.route)?request.route:"focus",request.sharedText); } catch {}
  };
  add(plugin.addListener("changed", () => { if (!disposed) void onChange(); }));
  if (onOpen) add(plugin.addListener("openFocus", () => { void open(); }));
  add(import("@capacitor/app").then(({ App }) => App.addListener("appStateChange", ({ isActive }) => {
    if (disposed || !isActive) return;
    void onChange();
    void open();
  })));
  void open();
  return () => { disposed = true; listeners.forEach(handle => void handle.remove()); };
}
