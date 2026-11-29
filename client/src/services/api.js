import { isAndroidPreview } from "./androidPreview";
import { auth } from "../firebase";
import { getAppCheckToken } from "./appCheck";
import { createStudyApiClient } from "./studyApiClient";

export const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");

const client = createStudyApiClient({
  apiUrl: API_URL,
  getUser: () => auth.currentUser,
  getAppCheckToken,
  cacheOptions: isAndroidPreview ? { ttl: 45_000 } : undefined,
  isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
});

export const { apiRequest, readStudyData, readDashboardData, setStudyDataScope, invalidateStudyData } = client;
if (typeof window !== "undefined") window.addEventListener("online", invalidateStudyData);
if (isAndroidPreview && typeof document !== "undefined") {
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt >= 30_000) invalidateStudyData();
  });
}
export default apiRequest;
