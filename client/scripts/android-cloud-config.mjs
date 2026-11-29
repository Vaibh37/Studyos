import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv } from "vite";

export function androidCloudConfig(root = process.cwd(), env = loadEnv("android", root, "VITE_")) {
  if (env.VITE_ANDROID_CLOUD_AUTH_ENABLED !== "true") return { enabled: false };
  const api = new URL(env.VITE_API_URL || "invalid:");
  if (api.protocol !== "https:" || api.username || api.password || api.search || api.hash ||
      ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname)) {
    throw new Error("Cloud Android builds require a real HTTPS VITE_API_URL.");
  }
  const file = resolve(root, "android/app/google-services.json");
  if (!existsSync(file)) throw new Error("Cloud Android builds require Firebase's Android google-services.json.");
  const firebase = JSON.parse(readFileSync(file, "utf8"));
  const client = firebase.client?.find(item => item.client_info?.android_client_info?.package_name === "space.studyos37.app");
  const appId = client?.client_info?.mobilesdk_app_id;
  if (!/^1:\d+:android:[a-f0-9]+$/i.test(appId || "") || !firebase.project_info?.project_id ||
      firebase.project_info.project_id !== env.VITE_ANDROID_FIREBASE_PROJECT_ID ||
      !client?.api_key?.some(key => key.current_key) ||
      !client?.oauth_client?.some(oauth => oauth.client_type === 3 && oauth.client_id) ||
      appId !== env.VITE_ANDROID_FIREBASE_APP_ID) {
    throw new Error("Android Firebase registration must match the configured app ID and include the Google OAuth client.");
  }
  return { enabled: true, appId };
}
