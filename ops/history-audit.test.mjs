import assert from "node:assert/strict";
import test from "node:test";
import { Readable } from "node:stream";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import audit from "../server/scripts/auditHistorySecrets.js";

const first = "a".repeat(40);
const second = "b".repeat(40);
const third = "c".repeat(40);
const frame = (id, type, text) => Buffer.concat([
  Buffer.from(id + " " + type + " " + text.length + "\n"),
  text, Buffer.from("\n"),
]);
const stream = (contents, width = 3) => Readable.from(Array.from(
  { length: Math.ceil(contents.length / width) },
  (_, i) => contents.subarray(i * width, (i + 1) * width),
));

test("batch reads split headers and payloads, skips trees, preserves empty blobs and embedded newlines", async () => {
  const payload = Buffer.from("line 1\nline 2\0");
  const contents = Buffer.concat([
    frame(first, "blob", payload),
    frame(second, "tree", Buffer.from([0, 255, 3])),
    frame(third, "blob", Buffer.alloc(0)),
  ]);
  const visited = [];
  await audit.readBatch(stream(contents), [[first], [second], [third]], (...args) => visited.push(args));
  assert.deepEqual(visited, [[first, "blob", payload], [third, "blob", Buffer.alloc(0)]]);
});

test("batch fails closed for missing, truncated, mismatched and trailing objects", async () => {
  const good = frame(first, "blob", Buffer.from("safe"));
  for (const contents of [
    Buffer.from(first + " missing\n"),
    good.subarray(0, good.length - 3),
    good.subarray(0, good.length - 1),
    frame(second, "blob", Buffer.from("safe")),
    Buffer.concat([good, Buffer.from("extra")]),
  ]) {
    await assert.rejects(audit.readBatch(stream(contents), [[first]], () => {}));
  }
});

test("full history audit still finds removed synthetic credentials without printing values", t => {
  const directory = mkdtempSync(join(tmpdir(), "studyos-history-audit-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: directory, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.name", "Synthetic fixture");
  git("config", "user.email", "fixture@example.invalid");
  const fake = ["gh", "p", "_", "X".repeat(36)].join("");
  writeFileSync(join(directory, "forgotten.txt"), fake);
  writeFileSync(join(directory, ".env"), "LOCAL_ONLY=synthetic");
  writeFileSync(join(directory, "bytes.bin"), Buffer.from([0, 255, 129, 10]));
  git("add", ".");
  git("commit", "-qm", "synthetic seed");
  git("rm", ".env", "forgotten.txt");
  git("commit", "-qm", "remove synthetic values");

  const script = fileURLToPath(new URL("../server/scripts/auditHistorySecrets.js", import.meta.url));
  const result = spawnSync(process.execPath, [script], { cwd: directory, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /GitHub token: "forgotten.txt"/);
  assert.match(result.stderr, /Historical credential filename: ".env"/);
  assert.doesNotMatch(result.stderr + result.stdout, new RegExp(fake));
  assert.match(result.stdout, /1 binary objects skipped, 2 findings/);
});
