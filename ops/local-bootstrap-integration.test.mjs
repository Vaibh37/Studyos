import assert from "node:assert/strict";
import { test } from "node:test";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { prepareEnvFiles } from "./setup-local.mjs";
import { inspectLocalConfig } from "./check-local-config.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const apps = ["client", "server"];
const missingCredentials = {
  client: [
    "VITE_FIREBASE_API_KEY", "VITE_FIREBASE_AUTH_DOMAIN",
    "VITE_FIREBASE_PROJECT_ID", "VITE_FIREBASE_STORAGE_BUCKET",
    "VITE_FIREBASE_MESSAGING_SENDER_ID", "VITE_FIREBASE_APP_ID",
  ],
  server: [
    "FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY",
    "R2_ENDPOINT", "R2_BUCKET_NAME", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
  ],
};
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "studyos-local-integration-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const app of apps) {
    mkdirSync(join(root, app));
    copyFileSync(join(repo, app, ".env.example"), join(root, app, ".env.example"));
  }
  return root;
}
function getSettings(root, app) {
  return parseEnv(readFileSync(join(root, app, ".env"), "utf8"));
}
function putSettings(root, app, settings) {
  writeFileSync(join(root, app, ".env"), Object.entries(settings)
    .map(([key, value]) => key + "=" + JSON.stringify(value)).join("\n") + "\n");
}
function populateSyntheticCredentials(root) {
  for (const app of apps) {
    const settings = getSettings(root, app);
    for (const key of missingCredentials[app]) settings[key] = "synthetic";
    if (app === "server") settings.R2_ENDPOINT = "https://example.invalid";
    putSettings(root, app, settings);
  }
}

test("fresh committed templates report only expected unfilled credentials and safe defaults", (t) => {
  const root = fixture(t);
  assert.ok(prepareEnvFiles(root).every((entry) => entry.created));
  const issues = inspectLocalConfig(root);
  const expected = apps.flatMap((app) => missingCredentials[app].map((name) => app + "/.env:" + name)).sort();
  assert.deepEqual(issues.map((issue) => issue.file + ":" + issue.name).sort(), expected);
  assert.ok(issues.every((issue) => issue.level === "error" && issue.message === "Required setting is empty."));
  const server = getSettings(root, "server");
  assert.equal(server.STUDYOS_TRUST_PROXY_HOPS, "0");
  assert.equal(server.STUDYOS_R2_ORPHAN_MODE, "off");
  assert.equal(server.ENABLE_ACCOUNT_DELETION, "false");
  assert.equal(server.STUDYOS_TURNSTILE_MODE, "off");
  assert.equal(server.STUDYOS_APP_CHECK_MODE, "off");
});

test("completed synthetic config passes and setup reruns preserve both env files", (t) => {
  const root = fixture(t);
  prepareEnvFiles(root);
  populateSyntheticCredentials(root);
  assert.deepEqual(inspectLocalConfig(root), []);
  const before = apps.map((app) => readFileSync(join(root, app, ".env")));
  assert.ok(prepareEnvFiles(root).every((entry) => !entry.created));
  assert.deepEqual(apps.map((app) => readFileSync(join(root, app, ".env"))), before);
});

test("project mismatch after setup is rejected without printing configured values", (t) => {
  const root = fixture(t);
  prepareEnvFiles(root);
  populateSyntheticCredentials(root);
  putSettings(root, "server", { ...getSettings(root, "server"), FIREBASE_PROJECT_ID: "different-synthetic-project" });
  const issues = inspectLocalConfig(root);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].name, "VITE_FIREBASE_PROJECT_ID");
  assert.equal(issues[0].level, "error");
  assert.doesNotMatch(JSON.stringify(issues), /different-synthetic-project/);
});
