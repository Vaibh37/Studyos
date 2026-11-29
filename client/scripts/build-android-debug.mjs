import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("../android/", import.meta.url));
const windows = process.platform === "win32";
const result = spawnSync(windows ? "gradlew.bat" : "./gradlew", ["assembleDebug"], {
  cwd, stdio: "inherit", shell: windows,
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
