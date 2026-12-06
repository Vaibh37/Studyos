import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// Required CI groups the backend tests into explicit, isolated node --test
// invocations. A newly committed top-level suite must appear in one of these
// invocations, not just in the syntax-check step or a comment.
function missingSuites(files, workflow) {
  const runCommands = workflow.split(/\r?\n/)
    .map(line => line.match(/^\s*run:\s+node --test\s+(.+)$/)?.[1])
    .filter(Boolean);
  const executed = new Set(runCommands.flatMap(command =>
    command.split(/\s+#/)[0].trim().split(/\s+/)));
  return files.filter(file => !executed.has("server/tests/" + file)).sort();
}

test("syntax checks and comments do not count as executing a backend suite", () => {
  const workflow = [
    "      - run: node --check server/tests/a.test.js",
    "      # run: node --test server/tests/a.test.js",
    "        run: node --test server/tests/b.test.js # server/tests/a.test.js",
  ].join("\n");
  assert.deepEqual(missingSuites(["a.test.js", "b.test.js"], workflow), ["a.test.js"]);
});

test("required security CI runs every top-level backend regression file", () => {
  const files = readdirSync(new URL("../server/tests/", import.meta.url), { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".test.js"))
    .map(entry => entry.name);
  assert.ok(files.length > 0, "No backend regression files found");
  const workflow = readFileSync(new URL("../.github/workflows/ip-ban-security-checks.yml", import.meta.url), "utf8");
  const missing = missingSuites(files, workflow);
  assert.deepEqual(missing, [], "Add these suites to the appropriate unit or disposable-MongoDB CI step: " + missing.join(", "));
});
