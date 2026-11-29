// Native builds retain the lightweight onboarding and offline guest workspace.
export const isAndroidPreview = import.meta.env.MODE === "android" ||
  (typeof window !== "undefined" && window.Capacitor?.isNativePlatform?.() === true);
export const isAndroidCloudAuthEnabled = import.meta.env.MODE === "android" &&
  import.meta.env.VITE_ANDROID_CLOUD_AUTH_ENABLED === "true" &&
  typeof window !== "undefined" &&
  window.Capacitor?.getPlatform?.() === "android";
export const isOfflineAndroidPreview = isAndroidPreview && !isAndroidCloudAuthEnabled;
export function requireCloudAuth() {
  if (isOfflineAndroidPreview) throw new Error("Account sign-in is not available in this Android preview yet. Use guest mode.");
}
