import { readFileSync, openSync, writeFileSync, closeSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const applications = ["client", "server"];
const repository = fileURLToPath(new URL("../", import.meta.url));

// Exclusive creation also refuses to overwrite an existing symlink or empty
// file. Do not read the user's existing environment files or log their values.
export function prepareEnvFiles(root) {
  return applications.map((app) => {
    const file = join(root, app, ".env");
    const template = readFileSync(join(root, app, ".env.example"));
    let descriptor;
    try {
      descriptor = openSync(file, "wx", 0o600);
    } catch (error) {
      if (error.code === "EEXIST") return { app, created: false };
      throw error;
    }
    try {
      writeFileSync(descriptor, template);
    } finally {
      closeSync(descriptor);
    }
    return { app, created: true };
  });
}

export function installLockedDependencies(root, run = spawnSync, platform = process.platform) {
  for (const app of applications) {
    // npm.cmd needs a shell on Windows. The command is fixed, not user input.
    const options = { cwd: root, stdio: "inherit" };
    const result = platform === "win32"
      ? run("npm.cmd ci --prefix " + app, { ...options, shell: true })
      : run("npm", ["ci", "--prefix", app], options);
    if (result.error || result.status !== 0) {
      throw new Error("npm ci failed for " + app);
    }
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--install")) {
    console.error("Usage: node ops/setup-local.mjs [--install]");
    process.exitCode = 1;
    return;
  }
  if (process.versions.node.split(".")[0] !== "24") {
    console.error("StudyOS requires Node 24.x. Install that runtime first.");
    process.exitCode = 1;
    return;
  }
  const results = prepareEnvFiles(repository);
  for (const { app, created } of results) {
    console.log(app + "/.env: " + (created ? "created from template" : "preserved existing file"));
  }
  if (args[0] === "--install") installLockedDependencies(repository);
  console.log("Next: configure isolated development services in docs/LOCAL-DEVELOPMENT.md.");
  console.log("No server started and no production settings changed.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    // Never print dotenv content or provider responses.
    console.error("Local setup failed: " + (error.code || error.message));
    process.exitCode = 1;
  }
}
