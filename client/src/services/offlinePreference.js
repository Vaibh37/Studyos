// This marker contains account identity and a random generation, never study
// content or credentials. Private persistent storage is explicitly opt-in.
export const OFFLINE_KEY = "studyos_offline_device_v1";
export const OFFLINE_EVENT = "studyos-offline-changed";
export function offlineMarker() {
  try { return JSON.parse(localStorage.getItem(OFFLINE_KEY) || "null"); }
  catch { return null; }
}
export function offlineEnabled(user) {
  const marker = offlineMarker();
  return Boolean(user?.uid && marker?.owner === user.uid && typeof marker.generation === "string" && /^[a-f0-9-]{36}$/.test(marker.generation));
}
export const emitOfflineChange = () => window.dispatchEvent(new Event(OFFLINE_EVENT));
