import { auth } from "../firebase";
import { getAppCheckToken } from "./appCheck";
import { offlineEnabled, offlineMarker } from "./offlinePreference";
import { createStudyApiClient } from "./studyApiClient";

export const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");

const workspace = () => import("./offlineWorkspace");
const client = createStudyApiClient({
  apiUrl: API_URL,
  getUser: () => auth.currentUser,
  getAppCheckToken,
  offline: {
    enabled: offlineEnabled,
    read: async (...args) => (await workspace()).readOfflineList(...args),
    readDashboardSnapshot: async user => (await workspace()).readOfflineDashboardSnapshot(user),
    remember: async (...args) => (await workspace()).rememberOfflineList(...args),
    mutation: async (...args) => (await workspace()).rememberMutation(...args),
  },
  isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
});

export const { apiRequest, readStudyData, readNoteSummaries, readDashboardData, readDashboardPreview, primeWorkspaceData, readStudyDataCounts, clearAccountStudyData, invalidateStudyData } = client;
export function runOfflineSync(user = auth.currentUser) {
  if (!offlineEnabled(user) || !navigator.onLine) return Promise.resolve();
  return workspace().then(module => module.syncOfflineNotes(user, apiRequest));
}
export function setStudyDataScope(user) {
  client.setStudyDataScope(user);
  const marker=offlineMarker();
  if (marker && marker.owner !== user?.uid) void workspace().then(module=>module.clearOfflineForScope(user)).catch(()=>{});
  if (offlineEnabled(user)) void runOfflineSync(user).catch(()=>{});
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => { invalidateStudyData(); void runOfflineSync().catch(()=>{}); });
  window.addEventListener("offline", invalidateStudyData);
  window.addEventListener("studyos-offline-synced", invalidateStudyData);
}
export default apiRequest;
