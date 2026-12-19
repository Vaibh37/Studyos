import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareEnvFiles, installLockedDependencies } from "./setup-local.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "studyos-setup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const app of ["client", "server"]) {
    mkdirSync(join(root, app));
    writeFileSync(join(root, app, ".env.example"), "DEMO=" + app + "\n");
  }
  return root;
}

test("creates both env files exactly once without changing an existing file", (t) => {
  const root = fixture(t);
  assert.deepEqual(prepareEnvFiles(root), [
    { app: "client", created: true }, { app: "server", created: true },
  ]);
  for (const app of ["client", "server"]) {
    assert.equal(readFileSync(join(root, app, ".env"), "utf8"), "DEMO=" + app + "\n");
    if (process.platform !== "win32") assert.equal(statSync(join(root, app, ".env")).mode & 0o077, 0);
  }
  writeFileSync(join(root, "client", ".env"), "TEST_ONLY=existing\n");
  assert.deepEqual(prepareEnvFiles(root), [
    { app: "client", created: false }, { app: "server", created: false },
  ]);
  assert.equal(readFileSync(join(root, "client", ".env"), "utf8"), "TEST_ONLY=existing\n");
});

test("preserves empty files and symlinks", { skip: process.platform === "win32" }, (t) => {
  const root = fixture(t);
  writeFileSync(join(root, "client", ".env"), "");
  const target = join(root, "target");
  writeFileSync(target, "untouched");
  symlinkSync(target, join(root, "server", ".env"));
  assert.deepEqual(prepareEnvFiles(root), [
    { app: "client", created: false }, { app: "server", created: false },
  ]);
  assert.equal(readFileSync(target, "utf8"), "untouched");
  assert.equal(readFileSync(join(root, "client", ".env"), "utf8"), "");
});

test("installs both lockfiles from the repo root, with no shell input on POSIX", (t) => {
  const root = fixture(t);
  const calls = [];
  installLockedDependencies(root, (...args) => { calls.push(args); return { status: 0 }; }, "linux");
  assert.deepEqual(calls, [
    ["npm", ["ci", "--prefix", "client"], { cwd: root, stdio: "inherit" }],
    ["npm", ["ci", "--prefix", "server"], { cwd: root, stdio: "inherit" }],
  ]);
});

test("uses fixed npm.cmd commands on Windows and stops after failure", (t) => {
  const root = fixture(t);
  const calls = [];
  assert.throws(() => installLockedDependencies(root, (...args) => {
    calls.push(args);
    return { status: 1 };
  }, "win32"), /npm ci failed for client/);
  assert.deepEqual(calls, [["npm.cmd ci --prefix client", { cwd: root, stdio: "inherit", shell: true }]]);
});

test("preserves a configured client while recreating a missing server environment", (t) => {
  const root = fixture(t);
  const clientEnv = join(root, "client", ".env");
  writeFileSync(clientEnv, "EXISTING=synthetic\n");
  assert.deepEqual(prepareEnvFiles(root), [
    { app: "client", created: false }, { app: "server", created: true },
  ]);
  assert.equal(readFileSync(clientEnv, "utf8"), "EXISTING=synthetic\n");
  assert.equal(readFileSync(join(root, "server", ".env"), "utf8"), "DEMO=server\n");
});

test("does not create the target of a dangling env symlink", { skip: process.platform === "win32" }, (t) => {
  const root = fixture(t);
  const target = join(root, "missing-target");
  symlinkSync(target, join(root, "client", ".env"));
  assert.deepEqual(prepareEnvFiles(root), [
    { app: "client", created: false }, { app: "server", created: true },
  ]);
  assert.throws(() => statSync(target), { code: "ENOENT" });
});

test("reports a failed second install and a missing npm executable", (t) => {
  const root = fixture(t);
  for (const failure of [{ status: 1 }, { status: null, error: new Error("spawn failed") }]) {
    const calls = [];
    assert.throws(() => installLockedDependencies(root, (...args) => {
      calls.push(args);
      return calls.length === 1 ? { status: 0 } : failure;
    }, "linux"), /npm ci failed for server/);
    assert.deepEqual(calls.map(([, args]) => args), [
      ["ci", "--prefix", "client"], ["ci", "--prefix", "server"],
    ]);
  }
});
