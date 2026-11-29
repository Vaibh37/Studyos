import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { androidCloudConfig } from "./android-cloud-config.mjs";

const { enabled } = androidCloudConfig();
const path = "capacitor.config.json";
const original = readFileSync(path, "utf8");
const config = JSON.parse(original);
config.includePlugins = enabled ? ["@capacitor/app", "@capacitor-firebase/authentication", "@capacitor-firebase/app-check"] : ["@capacitor/app"];
if (enabled) {
  config.plugins = { FirebaseAuthentication: { skipNativeAuth: false, providers: ["google.com"] } };
  config.android.loggingBehavior = "none";
  config.android.webContentsDebuggingEnabled = false;
}
try {
  writeFileSync(path, JSON.stringify(config, null, 2) + "\n");
  const result = spawnSync(process.execPath, ["node_modules/@capacitor/cli/bin/capacitor", "sync", "android"], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  writeFileSync(path, original);
}
