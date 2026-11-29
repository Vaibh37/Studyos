import { FirebaseAppCheck } from "@capacitor-firebase/app-check";

let initialization;
export function initializeNativeAppCheck() {
  if (!initialization) {
    // Never ship a debug provider or debug token in a distributed APK.
    initialization = FirebaseAppCheck.initialize({
      debugToken: false, isTokenAutoRefreshEnabled: true,
    }).catch(error => { initialization = undefined; throw error; });
  }
  return initialization;
}

export async function getNativeAppCheckToken() {
  await initializeNativeAppCheck();
  const { token } = await FirebaseAppCheck.getToken({ forceRefresh: false });
  if (!token) throw new Error("Could not verify this Android app.");
  return token;
}
