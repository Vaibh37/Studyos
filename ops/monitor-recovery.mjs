// Decide whether a backup production probe is due using GitHub metadata only.
// No production requests, write permissions or personal tokens are needed.
import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const PROBE_STEP = "Probe public pages, assets, readiness and authorization";
export const MAX_AGE_MS = 60 * 60 * 1000;
const WORKFLOWS = ["production-monitor.yml", "production-monitor-recovery.yml"];
const EVENTS = ["schedule", "workflow_dispatch"];
const BASE = "https://api.github.com/repos/Vaibh37/Studyos";

function time(value) {
  return typeof value === "string" ? Date.parse(value) : NaN;
}

export async function recoveryDecision({ token, runId, now = Date.now(), fetcher = fetch }) {
  if (!token || !Number.isSafeInteger(runId) || runId <= 0) throw new Error("Missing monitor credentials or run ID");
  const cutoff = now - MAX_AGE_MS;
  const get = async path => {
    const response = await fetcher(BASE + path, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    });
    if (!response.ok) throw new Error("GitHub monitoring history unavailable (HTTP " + response.status + ")");
    return response.json();
  };
  // Inspect both schedules and intentional manual checks, never PR/push fixtures.
  const lists = await Promise.all(WORKFLOWS.flatMap(workflow => EVENTS.map(async event => {
    const payload = await get("/actions/workflows/" + workflow + "/runs?branch=main&event=" + event + "&per_page=100");
    if (!Array.isArray(payload?.workflow_runs)) throw new Error("Invalid workflow history");
    return payload;
  })));
  const candidates = new Map();
  for (const { workflow_runs: runs } of lists) {
    for (const run of runs) {
      if (!Number.isSafeInteger(run?.id) || run.id <= 0 || !Number.isFinite(time(run.updated_at))) {
        throw new Error("Invalid workflow record");
      }
      if (run.id === runId || run.head_branch !== "main" || !EVENTS.includes(run.event) ||
          run.status !== "completed" || time(run.updated_at) < cutoff) continue;
      candidates.set(run.id, run);
    }
  }
  for (const run of [...candidates.values()].sort((a, b) => time(b.updated_at) - time(a.updated_at))) {
    const payload = await get("/actions/runs/" + run.id + "/jobs?filter=latest&per_page=100");
    if (!Array.isArray(payload?.jobs)) throw new Error("Invalid workflow job history");
    for (const job of payload.jobs) {
      if (job.name !== "production-smoke" || job.status !== "completed") continue;
      if (!Array.isArray(job.steps)) throw new Error("Invalid smoke step history");
      const step = job.steps.find(item => item.name === PROBE_STEP);
      // A failed probe still counts as coverage (the smoke script already
      // retries); skipped/setup-only/cancelled runs do not.
      if (step?.status !== "completed" || !["success", "failure"].includes(step.conclusion)) continue;
      const finished = time(step.completed_at);
      const started = time(step.started_at);
      if (!Number.isFinite(finished) || !Number.isFinite(started) || started > finished || finished > now) {
        throw new Error("Invalid probe timestamps");
      }
      if (finished >= cutoff) return { due: false, runId: run.id, conclusion: step.conclusion, completedAt: step.completed_at };
    }
  }
  // Do not infer a gap from a potentially truncated history.
  if (lists.some(list => list.total_count > list.workflow_runs.length && list.workflow_runs.length < 100)) {
    throw new Error("Incomplete workflow history");
  }
  if (lists.some(list => list.workflow_runs.length === 100 &&
      list.workflow_runs.some(run => time(run.updated_at) >= cutoff))) {
    throw new Error("Recent workflow history may be truncated");
  }
  return { due: true };
}

async function main() {
  const decision = await recoveryDecision({
    token: process.env.GITHUB_TOKEN, runId: Number(process.env.GITHUB_RUN_ID),
  });
  const message = decision.due ? "No completed production probe in the previous hour; recovery probe due."
    : "Recovery skipped: production probe " + decision.runId + " completed at " + decision.completedAt +
      " (" + decision.conclusion + "). No production request was made.";
  console.log(message);
  await appendFile(process.env.GITHUB_OUTPUT, "due=" + decision.due + "\n");
  await appendFile(process.env.GITHUB_STEP_SUMMARY, "## Monitoring coverage recovery\n\n" + message + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); }
  catch {
    console.error("Could not verify GitHub monitoring history; recovery did not contact production.");
    process.exitCode = 1;
  }
}
