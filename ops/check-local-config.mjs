import { existsSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const clientFirebase = [
  "VITE_FIREBASE_API_KEY", "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID", "VITE_FIREBASE_STORAGE_BUCKET",
  "VITE_FIREBASE_MESSAGING_SENDER_ID", "VITE_FIREBASE_APP_ID",
];
const adminFirebase = ["FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"];
const r2 = ["R2_ENDPOINT", "R2_BUCKET_NAME", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];
const present = (v) => typeof v === "string" && v.trim().length > 0;
const loopback = (host) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

function webUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

function mongoTarget(value) {
  if (!present(value)) return null;
  // Require an explicit database for local development; an omitted name
  // can otherwise fall back to a shared default database.
  const match = /^mongodb(\+srv)?:\/\/(?:[^/@]*@)?([^/?]+)\/([^/?#]+)(?:\?|$)/i.exec(value.trim());
  if (!match) return null;
  let database;
  try {
    database = decodeURIComponent(match[3]);
  } catch {
    return null;
  }
  const srv = Boolean(match[1]);
  const hosts = match[2].toLowerCase().split(",");
  const seeds = [];
  const names = [];
  for (const host of hosts) {
    // A direct MongoDB seed defaults to 27017. Match bracketed IPv6 as a
    // unit so that the address's colons are not mistaken for a port.
    const seed = /^(\[[^\]]+\]|[^:\s]+)(?::([0-9]+))?$/.exec(host);
    if (!seed) return null;
    const name = seed[1] === "localhost" ? "127.0.0.1" : seed[1];
    names.push(name);
    if (srv) {
      if (hosts.length !== 1 || seed[2] !== undefined) return null;
      seeds.push(name);
    } else {
      const port = Number(seed[2] ?? 27017);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
      seeds.push(name + ":" + port);
    }
  }
  return { endpoint: (srv ? "srv:" : "direct:") + [...new Set(seeds)].sort().join(","), database, srv, names };
}

export function inspectLocalConfig(directory) {
  const issues = [];
  const add = (level, file, name, message) => issues.push({ level, file, name, message });
  const error = (file, name, message) => add("error", file, name, message);
  const warn = (file, name, message) => add("warning", file, name, message);
  function load(app) {
    const file = app + "/.env";
    try {
      return parseEnv(readFileSync(join(directory, file), "utf8"));
    } catch {
      error(file, "file", "Missing or unreadable environment file.");
      return null;
    }
  }
  function requireValues(env, file, names) {
    for (const name of names) if (!present(env[name])) error(file, name, "Required setting is empty.");
  }

  const client = load("client");
  const server = load("server");
  if (client) {
    requireValues(client, "client/.env", clientFirebase);
    const api = webUrl(client.VITE_API_URL || "http://localhost:5000");
    if (!api) error("client/.env", "VITE_API_URL", "Expected an HTTP or HTTPS URL.");
    else if (!loopback(api.hostname)) warn("client/.env", "VITE_API_URL", "Not loopback. Verify this is an isolated development endpoint.");
    // Vite can load higher-precedence files. This tool reports only .env.
    if ([".env.local", ".env.development", ".env.development.local"].some(
      (file) => existsSync(join(directory, "client", file)),
    )) warn("client/.env", "overrides", "Vite override files exist; effective browser settings may differ.");
  }
  let adminProject = null;
  if (server) {
    requireValues(server, "server/.env", ["MONGO_URI", "MONGO_SOCIAL_URI", ...r2]);
    const core = mongoTarget(server.MONGO_URI);
    const social = mongoTarget(server.MONGO_SOCIAL_URI);
    for (const [name, target] of [["MONGO_URI", core], ["MONGO_SOCIAL_URI", social]]) {
      if (present(server[name]) && !target) error("server/.env", name, "Expected a MongoDB URI with an explicit database name.");
    }
    if (core && social && core.endpoint === social.endpoint && core.database === social.database) {
      error("server/.env", "MONGO_SOCIAL_URI", "Core and social target the same database.");
    } else if (core && social && core.database === social.database && core.srv !== social.srv &&
      core.names.some(name => social.names.includes(name))) {
      warn("server/.env", "MONGO_SOCIAL_URI", "Direct and SRV targets share a host and database name; verify they are isolated.");
    }
    if (adminFirebase.every((name) => present(server[name]))) {
      adminProject = server.FIREBASE_PROJECT_ID;
    } else {
      // Match the application's service-account fallback. Never expose its
      // values, and never try to authenticate or decode the private key.
      const fallback = "server/firebase-service-account.json";
      if (existsSync(join(directory, fallback))) {
        try {
          const credentials = JSON.parse(readFileSync(join(directory, fallback), "utf8"));
          if (!["project_id", "client_email", "private_key"].every((key) => present(credentials?.[key]))) throw new Error();
          adminProject = credentials.project_id;
          if (adminFirebase.some((name) => present(server[name]))) {
            warn("server/.env", "Firebase Admin", "Incomplete environment credentials; the service-account file is used instead.");
          }
        } catch {
          error(fallback, "Firebase Admin", "Service-account file is unreadable or missing required fields.");
        }
      } else {
        requireValues(server, "server/.env", adminFirebase);
      }
    }
    if (present(server.R2_ENDPOINT) && !webUrl(server.R2_ENDPOINT)) error("server/.env", "R2_ENDPOINT", "Expected an HTTP or HTTPS URL.");
    if (present(server.FRONTEND_URL) && !webUrl(server.FRONTEND_URL)) error("server/.env", "FRONTEND_URL", "Expected an HTTP or HTTPS URL.");
    const port = Number(server.PORT || "5000");
    if (!Number.isInteger(port) || port < 1 || port > 65535) error("server/.env", "PORT", "Expected a port from 1 to 65535.");
    const proxy = server.STUDYOS_TRUST_PROXY_HOPS;
    if (present(proxy) && (!/^\d+$/.test(proxy) || Number(proxy) > 8)) error("server/.env", "STUDYOS_TRUST_PROXY_HOPS", "Expected an integer from 0 to 8.");
    if (server.STUDYOS_R2_ORPHAN_MODE === "delete") warn("server/.env", "STUDYOS_R2_ORPHAN_MODE", "Object deletion is enabled. Verify the bucket is disposable.");
    if (server.ENABLE_ACCOUNT_DELETION === "true") warn("server/.env", "ENABLE_ACCOUNT_DELETION", "Account deletion is enabled. Verify the Firebase project and databases are disposable.");
    for (const name of ["STUDYOS_APP_CHECK_MODE", "STUDYOS_TURNSTILE_MODE"]) {
      if (present(server[name]) && !["off", "audit", "enforce"].includes(server[name])) error("server/.env", name, "Expected off, audit, or enforce.");
    }
    if (server.STUDYOS_TURNSTILE_MODE === "enforce") {
      requireValues(server, "server/.env", ["TURNSTILE_SECRET_KEY", "TURNSTILE_ALLOWED_HOSTNAMES"]);
      if (client) requireValues(client, "client/.env", ["VITE_TURNSTILE_SITE_KEY"]);
    }
    if (server.STUDYOS_APP_CHECK_MODE === "enforce" && client) requireValues(client, "client/.env", ["VITE_FIREBASE_APP_CHECK_SITE_KEY"]);
    if (client) {
      const api = webUrl(client.VITE_API_URL || "http://localhost:5000");
      if (api && loopback(api.hostname) && Number(api.port || (api.protocol === "https:" ? 443 : 80)) !== port) {
        warn("client/.env", "VITE_API_URL", "Local API port differs from server PORT.");
      }
      if (adminProject && present(client.VITE_FIREBASE_PROJECT_ID) && adminProject.trim() !== client.VITE_FIREBASE_PROJECT_ID.trim()) {
        error("client/.env", "VITE_FIREBASE_PROJECT_ID", "The client and Firebase Admin projects differ.");
      }
    }
  }
  return issues;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) {
    console.error("Usage: node ops/check-local-config.mjs");
    process.exitCode = 1;
  } else {
    try {
      const issues = inspectLocalConfig(root);
      for (const { level, file, name, message } of issues) console.log(level.toUpperCase() + " " + file + " [" + name + "]: " + message);
      const errors = issues.filter((issue) => issue.level === "error").length;
      const warnings = issues.length - errors;
      console.log("Local configuration: " + errors + " error(s), " + warnings + " warning(s).");
      console.log("Offline file checks only; no credential validity or service connectivity verified.");
      process.exitCode = errors ? 1 : 0;
    } catch {
      console.error("Local configuration check failed. Inspect file permissions without exposing credential values.");
      process.exitCode = 1;
    }
  }
}
