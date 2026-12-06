// Scan unique blobs reachable from all locally fetched branches/tags. Report
// only the rule, path and object ID — never matching text or secret values.
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const decoder = new TextDecoder('utf-8', { fatal: true });
const trackedSecretFiles = /(?:^|\/)(?:\.env(?:\.[^/]+)?|firebase-service-account\.json|service-account\.json|id_rsa|id_ed25519|[^/]+\.(?:pem|p12|pfx))$/i;
const safeExample = /(?:^|\/)\.env\.(?:example|sample|template)$/i;
const patterns = [
  ['private key block', /-{5}BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-{5}/],
  ['GitHub token', /(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}/],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['Stripe live secret', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/],
  ['Slack token', /\bxox[baprs]-[0-9]{8,}-[0-9]{8,}-[A-Za-z0-9-]{15,}\b/],
  ['MongoDB inline credentials', /mongodb(?:\+srv)?:\/\/(?!<|username:|user:)[^"'<>\/\s:]+:[^"'<>\/\s@]+@/i],
  ['credential literal', /\b(?:R2_SECRET_ACCESS_KEY|AWS_SECRET_ACCESS_KEY|FIREBASE_PRIVATE_KEY|TURNSTILE_SECRET_KEY|OPENAI_API_KEY|RENDER_API_KEY)\s*["']?\s*[:=]\s*["']?[A-Za-z0-9_+\/-]{30,}(?=["'\s,;]|$)/],
];
function safePath(path) { return JSON.stringify(path); }
// git cat-file --batch emits a header, an exact byte count and a newline for
// each requested object. Consume one object at a time; do not accumulate the
// entire uncompressed repository or silently accept missing/truncated objects.
async function readBatch(stream, objects, visit) {
  const chunks = stream[Symbol.asyncIterator]();
  let buffer = Buffer.alloc(0);
  let offset = 0;

  async function more() {
    while (offset === buffer.length) {
      const next = await chunks.next();
      if (next.done) return false;
      buffer = next.value;
      offset = 0;
    }
    return true;
  }
  async function line() {
    const parts = [];
    let length = 0;
    while (await more()) {
      const end = buffer.indexOf(10, offset);
      const limit = end === -1 ? buffer.length : end;
      const part = buffer.subarray(offset, limit);
      length += part.length;
      if (length > 256) throw new Error('Invalid Git batch header');
      parts.push(part);
      offset = end === -1 ? limit : end + 1;
      if (end !== -1) return Buffer.concat(parts).toString('ascii');
    }
    throw new Error('Truncated Git batch header');
  }
  async function exact(size, keep) {
    const data = keep ? Buffer.allocUnsafe(size) : null;
    let copied = 0;
    while (copied < size) {
      if (!await more()) throw new Error('Truncated Git object');
      const count = Math.min(size - copied, buffer.length - offset);
      if (keep) buffer.copy(data, copied, offset, offset + count);
      offset += count;
      copied += count;
    }
    return data;
  }

  for (const [expectedId] of objects) {
    const header = /^(\w+) (blob|commit|tag|tree) (\d+)$/.exec(await line());
    if (!header || header[1] !== expectedId) throw new Error('Unexpected Git object');
    const [, id, type, sizeText] = header;
    const size = Number(sizeText);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid Git object size');
    const data = await exact(size, type !== 'tree');
    if (!await more() || buffer[offset++] !== 10) throw new Error('Missing Git object delimiter');
    if (data !== null) visit(id, type, data);
  }
  if (await more()) throw new Error('Unexpected trailing Git object data');
}

async function streamObjects(objects, visit) {
  const batch = spawn('git', ['cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const finished = once(batch, 'close').then(([code]) => {
    if (code !== 0) throw new Error('Git batch process failed');
  });
  const input = pipeline(Readable.from(objects.map(([id]) => id + '\n')), batch.stdin);
  const output = readBatch(batch.stdout, objects, visit);
  try {
    await Promise.all([input, output, finished]);
  } catch {
    batch.kill();
    batch.stdout.destroy();
    await Promise.allSettled([input, output, finished]);
    throw new Error('Unable to read all Git objects');
  }
}

async function main() {
  if (execFileSync('git', ['rev-parse', '--is-shallow-repository'], {encoding:'utf8'}).trim() !== 'false') {
    throw new Error('Fetch full Git history before running the audit');
  }
  const objects = execFileSync('git', ['rev-list', '--objects', '--all'], {encoding:'utf8', maxBuffer:32*1024*1024})
    .trim().split('\n').filter(Boolean).map(line => {
      const space = line.indexOf(' ');
      return space < 0 ? [line, '(no path)'] : [line.slice(0,space),line.slice(space+1)];
    });
  const paths = new Map(objects);
  let scanned=0, skippedBinary=0, findings=0;
  await streamObjects(objects, (id, type, data) => {
    let source;
    try { source=decoder.decode(data); if(source.includes('\x00')) throw new Error('binary'); }
    catch { skippedBinary++; return; }
    scanned++;
    for(const [name,pattern] of patterns) {
      if(pattern.test(source)) {
        findings++;
        console.error(`${name}: ${safePath(paths.get(id)||'(no path)')} [${id.slice(0,12)}]`);
      }
    }
  });
  const names = execFileSync('git', ['log','--all','--format=','--name-only','-z'], {encoding:'utf8',maxBuffer:32*1024*1024})
    .split('\0').map(s=>s.replace(/^\n+/, '')).filter(Boolean);
  for(const path of new Set(names)) {
    if(trackedSecretFiles.test(path) && !safeExample.test(path)) {
      findings++;
      console.error(`Historical credential filename: ${safePath(path)}`);
    }
  }
  const commits=execFileSync('git',['rev-list','--all','--count'],{encoding:'utf8'}).trim();
  console.log(`History audit: ${commits} commits, ${scanned} UTF-8 objects checked, ${skippedBinary} binary objects skipped, ${findings} findings.`);
  if(findings) process.exitCode=1;
}
module.exports = { readBatch, main };
if (require.main === module) {
  main().catch(() => {
    // Provider/git errors may include arbitrary paths or contents. Do not log
    // them; an incomplete audit is a hard failure, not a clean result.
    console.error('History audit could not complete; verify full Git history and object integrity.');
    process.exitCode = 1;
  });
}
