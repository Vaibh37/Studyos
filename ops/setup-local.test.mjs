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
