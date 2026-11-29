import { Capacitor } from "@capacitor/core";
import { createNativeOfflineSync } from "./nativeOfflineSync";
import { isAndroidPreview } from "./androidPreview";
import { auth } from "../firebase";
import { getAppCheckToken } from "./appCheck";
import { createStudyApiClient } from "./studyApiClient";

export const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");

const nativeOffline = Capacitor.getPlatform() === "android" && typeof localStorage !== "undefined"
  ? createNativeOfflineSync({storage:localStorage,getUser:()=>auth.currentUser,isOnline:()=>navigator.onLine!==false,
      notify:()=>window.dispatchEvent(new Event("studyos-offline-sync"))}) : null;
const client = createStudyApiClient({
  apiUrl: API_URL,
  offlineSync: nativeOffline,
  onOfflineSynced: () => {
    window.dispatchEvent(new Event("studyos-offline-sync-complete"));
    for (const resource of ["tasks","notes","subjects","events"]) window.dispatchEvent(new Event("studyos-"+resource+"-updated"));
  },
  getUser: () => auth.currentUser,
  getAppCheckToken,
  cacheOptions: isAndroidPreview ? { ttl: 45_000 } : undefined,
  isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
});

export const { apiRequest, readStudyData, readDashboardData, invalidateStudyData } = client;
export const nativeSyncStatus = () => nativeOffline?.status() || {pending:0,blocked:[],cached:0,syncing:false};
export const clearNativeStudyData = uid => nativeOffline?.clear(uid);
export const discardNativeSync = id => nativeOffline?.discard(auth.currentUser,id);
export const resolveNativeSyncedId = id => nativeOffline?.resolveId(auth.currentUser,String(id)) || String(id);
export async function syncNativeStudyData() {
  if (!nativeOffline || !auth.currentUser || navigator.onLine===false) return;
  const status=nativeOffline.status();
  if(!status.pending&&!status.syncing&&!status.blocked.length)return;
  if(status.syncing)return;
  await client.syncOffline();
}
export function setStudyDataScope(user) {
  client.setStudyDataScope(user);
  if(nativeOffline && user) void syncNativeStudyData().catch(()=>{});
}
if(nativeOffline) {
  window.addEventListener("online",()=>void syncNativeStudyData().catch(()=>{}));
  window.setInterval(()=>{if(navigator.onLine!==false&&nativeOffline.status().pending)void syncNativeStudyData().catch(()=>{});},60_000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)void syncNativeStudyData().catch(()=>{});});
}
if (typeof window !== "undefined") window.addEventListener("online", invalidateStudyData);
if (isAndroidPreview && typeof document !== "undefined") {
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt >= 30_000) invalidateStudyData();
  });
}
export default apiRequest;
