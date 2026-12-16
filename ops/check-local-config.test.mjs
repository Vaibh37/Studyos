import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inspectLocalConfig } from "./check-local-config.mjs";

const browser = {
  VITE_API_URL: "http://localhost:5000",
  VITE_FIREBASE_API_KEY: "synthetic-value",
  VITE_FIREBASE_AUTH_DOMAIN: "demo.invalid",
  VITE_FIREBASE_PROJECT_ID: "demo-studyos",
  VITE_FIREBASE_STORAGE_BUCKET: "demo.invalid",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "123",
  VITE_FIREBASE_APP_ID: "synthetic-app",
};
const backend = {
  PORT: "5000",
  MONGO_URI: "mongodb://127.0.0.1:27017/demo-core",
  MONGO_SOCIAL_URI: "mongodb://127.0.0.1:27017/demo-social",
  FIREBASE_PROJECT_ID: "demo-studyos", FIREBASE_CLIENT_EMAIL: "demo@example.invalid",
  FIREBASE_PRIVATE_KEY: "synthetic-private-material", R2_ENDPOINT: "https://example.invalid",
  R2_BUCKET_NAME: "demo", R2_ACCESS_KEY_ID: "synthetic-access", R2_SECRET_ACCESS_KEY: "synthetic-secret",
};
function fixture(t, client = browser, server = backend) {
  const root = mkdtempSync(join(tmpdir(), "studyos-config-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [app, env] of [["client", client], ["server", server]]) {
    mkdirSync(join(root, app));
    if (env) writeFileSync(join(root, app, ".env"), Object.entries(env).map(([name, val]) => name + "=" + val).join("\n"));
  }
  return root;
}

test("accepts complete synthetic config without connecting to providers", (t) => {
  assert.deepEqual(inspectLocalConfig(fixture(t)), []);
});
test("fails for missing files and fields using setting names only", (t) => {
  const root = fixture(t, null, { ...backend, R2_SECRET_ACCESS_KEY: "" });
  const issues = inspectLocalConfig(root);
  assert.ok(issues.some((i) => i.file === "client/.env" && i.name === "file"));
  assert.ok(issues.some((i) => i.name === "R2_SECRET_ACCESS_KEY" && i.level === "error"));
});
test("rejects same MongoDB target despite different credentials and loopback spellings", (t) => {
  const root = fixture(t, browser, {
    ...backend,
    MONGO_URI: "mongodb://user:synthetic@localhost:27017/demo?retryWrites=true",
    MONGO_SOCIAL_URI: "mongodb://user:other@127.0.0.1:27017/demo",
  });
  assert.ok(inspectLocalConfig(root).some((i) => i.name === "MONGO_SOCIAL_URI" && i.level === "error"));
});
test("validates mismatches without leaking credential values or URLs", (t) => {
  const root = fixture(t, { ...browser, VITE_FIREBASE_PROJECT_ID: "synthetic-mismatched-project", VITE_API_URL: "http://localhost:6000" }, {
    ...backend, R2_ENDPOINT: "invalid-secret-bearing-url", FIREBASE_PRIVATE_KEY: "secret-never-print",
    STUDYOS_R2_ORPHAN_MODE: "delete", ENABLE_ACCOUNT_DELETION: "true",
  });
  const issues = inspectLocalConfig(root);
  for (const name of ["VITE_FIREBASE_PROJECT_ID", "VITE_API_URL", "R2_ENDPOINT", "STUDYOS_R2_ORPHAN_MODE", "ENABLE_ACCOUNT_DELETION"]) {
    assert.ok(issues.some((i) => i.name === name));
  }
  assert.doesNotMatch(JSON.stringify(issues), /synthetic-mismatched-project|invalid-secret-bearing-url|secret-never-print|localhost:6000/);
});
test("accepts a complete service-account fallback and warns on partial env overrides", (t) => {
  const root = fixture(t, browser, { ...backend, FIREBASE_PRIVATE_KEY: "", FIREBASE_CLIENT_EMAIL: "" });
  writeFileSync(join(root, "server", "firebase-service-account.json"), JSON.stringify({
    project_id: "demo-studyos", client_email: "demo@example.invalid", private_key: "synthetic",
  }));
  const issues = inspectLocalConfig(root);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, "warning");
});
test("requires corresponding public/private challenge settings in enforcement mode", (t) => {
  const root = fixture(t, browser, { ...backend, STUDYOS_TURNSTILE_MODE: "enforce", STUDYOS_APP_CHECK_MODE: "enforce" });
  const missing = inspectLocalConfig(root).map((i) => i.name);
  for (const name of ["TURNSTILE_SECRET_KEY", "TURNSTILE_ALLOWED_HOSTNAMES", "VITE_TURNSTILE_SITE_KEY", "VITE_FIREBASE_APP_CHECK_SITE_KEY"]) assert.ok(missing.includes(name));
});
test("rejects invalid database names, URLs and ports; detects Vite override files", (t) => {
  const root = fixture(t, browser, { ...backend, MONGO_URI: "mongodb://localhost:27017", PORT: "not-a-port", FRONTEND_URL: "not-a-url" });
  writeFileSync(join(root, "client", ".env.local"), "VITE_API_URL=example");
  const found = inspectLocalConfig(root);
  for (const name of ["MONGO_URI", "PORT", "FRONTEND_URL", "overrides"]) assert.ok(found.some((i) => i.name === name));
});

test("rejects same direct database with implicit default port or reordered seed list", (t) => {
  for (const [core, social] of [
    ["mongodb://localhost/demo", "mongodb://127.0.0.1:27017/demo"],
    ["mongodb://mongo-a:27017,mongo-b/demo", "mongodb://MONGO-B:27017,mongo-a/demo"],
    ["mongodb://[::1]/demo", "mongodb://[::1]:27017/demo"],
  ]) {
    const root = fixture(t, browser, { ...backend, MONGO_URI: core, MONGO_SOCIAL_URI: social });
    assert.ok(inspectLocalConfig(root).some(i => i.name === "MONGO_SOCIAL_URI" && i.level === "error"));
  }
});

test("different direct ports are not treated as identical", (t) => {
  const root = fixture(t, browser, {
    ...backend, MONGO_URI: "mongodb://localhost/demo", MONGO_SOCIAL_URI: "mongodb://localhost:27018/demo",
  });
  assert.deepEqual(inspectLocalConfig(root), []);
});

test("direct versus SRV names are possible aliases rather than confirmed identical targets", (t) => {
  const root = fixture(t, browser, {
    ...backend, MONGO_URI: "mongodb+srv://cluster.example.invalid/demo",
    MONGO_SOCIAL_URI: "mongodb://cluster.example.invalid/demo",
  });
  const issues = inspectLocalConfig(root);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].level, "warning");
  assert.equal(issues[0].name, "MONGO_SOCIAL_URI");
});

test("rejects malformed fallback credentials without exposing their contents", (t) => {
  const root = fixture(t, browser, { ...backend, FIREBASE_PRIVATE_KEY: "" });
  writeFileSync(join(root, "server", "firebase-service-account.json"), '{"private_key":"synthetic-never-print"');
  const issues = inspectLocalConfig(root);
  assert.deepEqual(issues.map(({ level, file, name }) => ({ level, file, name })), [
    { level: "error", file: "server/firebase-service-account.json", name: "Firebase Admin" },
  ]);
  assert.doesNotMatch(JSON.stringify(issues), /synthetic-never-print/);
});

test("complete environment credentials take precedence over the fallback file", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, "server", "firebase-service-account.json"), "not-json");
  assert.deepEqual(inspectLocalConfig(root), []);
});

test("accepts complete enforcement settings but warns on an external API override", (t) => {
  const root = fixture(t, {
    ...browser, VITE_API_URL: "https://dev.example.invalid",
    VITE_TURNSTILE_SITE_KEY: "synthetic-site", VITE_FIREBASE_APP_CHECK_SITE_KEY: "synthetic-app-check",
  }, {
    ...backend, STUDYOS_TURNSTILE_MODE: "enforce", STUDYOS_APP_CHECK_MODE: "enforce",
    TURNSTILE_SECRET_KEY: "synthetic-turnstile", TURNSTILE_ALLOWED_HOSTNAMES: "localhost",
  });
  const issues = inspectLocalConfig(root);
  assert.deepEqual(issues.map(({ level, name }) => ({ level, name })), [
    { level: "warning", name: "VITE_API_URL" },
  ]);
  assert.doesNotMatch(JSON.stringify(issues), /dev\.example\.invalid|synthetic-turnstile/);
});
