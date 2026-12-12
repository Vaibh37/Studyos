# Verification-first agent pilot

Status: experimental. This document proposes a limited pilot, not an activated
autonomous merge system or a claim that the pilot has passed.

Adapted from the verification-first approach in [pstack's shipping guide](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/06-verify-and-ship.md).
StudyOS's [contributor rules](../AGENTS.md), [browser test guide](BROWSER-E2E.md),
[deployment runbook](DEPLOYMENT-RUNBOOK.md) and [merge-queue safety contract](MERGE-QUEUE.md)
remain authoritative.

## Outcome and scope

Prove that one narrowly scoped, real user-facing change can be implemented,
independently verified in a disposable application and brought to merge-ready
without repeatedly asking the maintainer to run tests or inspect screenshots.
Then try at most two independent workstreams. Do not manufacture changes just
to increase PR counts. Stop if evidence or isolation is inadequate.

Initial verification target: guest task creation, editing, completion and
persistence after reload. First establish the baseline on current main using
the guest-study shard. Select an actual observed regression or maintainer
approved improvement; if none is found, record the baseline and stop rather
than inventing a bug. No account access, authentication, production data,
provider settings, privileged workflow or merge-policy changes in this pilot.

## Feature-to-verifier map

The current [suite plan](../ops/e2e/suite-plan.mjs) and [browser runner](../ops/e2e/run.mjs)
are the execution sources of truth. Confirm the specific assertion exists
before claiming it covers a feature; add a focused observable regression check
when needed.

| Surface | Existing shard | Observable evidence to seek |
| --- | --- | --- |
| Guest workspace UI and edge cases | guest-ui-chaos | Navigation and layout work; relevant error/recovery state is visible |
| Guest study flows | guest-study | Tasks and study state survive the relevant action and reload |
| Document study and offline workspace | documents-offline | Relevant document/offline behavior persists and recovers correctly |
| Authenticated private workspace | authenticated-private | Synthetic account's changes persist and remain isolated |
| Authenticated focus | authenticated-focus | Real server-timed session, pause/resume and expected result |
| Authenticated social | authenticated-social | Synthetic group, messaging or attachment journey produces expected result |

Only guest study is in scope for the first pilot; the other rows route future
tasks, not permission to modify those surfaces.

## Run the actual application

Use an isolated runner or disposable machine, Node 24, MongoDB 7 on loopback,
Java compatible with the locked Firebase CLI/emulator, and clean lockfile
installs. Follow [BROWSER-E2E.md](BROWSER-E2E.md) for exact prerequisites.
Run from the repository root in a POSIX shell:

```sh
git rev-parse HEAD
npm ci --prefix client
npm ci --prefix server
npm ci --prefix ops/ci-tools
ops/ci-tools/node_modules/.bin/playwright install --with-deps --only-shell chromium
npm run prebuild --prefix client
node --test ops/e2e/suite-plan.test.mjs
PLAYWRIGHT_MODULE="$PWD/ops/ci-tools/node_modules/playwright/index.mjs" \
  STUDYOS_E2E=isolated-local-only \
  STUDYOS_E2E_SUITE=guest-study \
  ops/ci-tools/node_modules/.bin/firebase emulators:exec --only auth \
  --project demo-studyos-e2e --config ops/e2e/firebase.json --non-interactive \
  "node ops/e2e/run.mjs"
```

The harness starts the real frontend/backend and loopback fixtures. Check its
exit status and journey output; a build alone does not establish behavior.
Record failures honestly and retain only sanitized synthetic evidence. Let the
runner clean up and confirm processes/resources have stopped. The harness
uses fixed ports (5174, 5500, 9099, 5560 plus MongoDB); do not run two instances
on the same network namespace. Use separate runners/VMs for concurrent E2E.
Never use production credentials, identities, databases, or attachments.
Emulator success does not prove real-provider integration.

## Recorded baseline (2026-12-11 UTC)

Main commit `661ae2455a4433172cf6d18f126808c1d2144b3c`: the existing push-triggered
[browser journeys run](https://github.com/Vaibh37/Studyos/actions/runs/48718444855)
completed successfully. The
[guest-study job](https://github.com/Vaibh37/Studyos/actions/runs/48718444855/job/149758662476)
reported PASS for guest task completion/edit preserving current rows and
rollback, bounded task groups with persisted rows, and desktop/mobile deadline
groups with draft isolation. The suite exited successfully. All six browser
shards and the aggregate also passed. This is recorded evidence from the
existing isolated CI, not a newly executed independent verification session.

Baseline: PASS. A new pilot task, independent candidate verification,
comparative pilot metrics and exact-head release approval: NOT RUN.
No regression has been established by this baseline; do not invent one or
activate the pilot simply to clear a pull request.

## Agent roles and handoff

1. Coordinator: read current main/open PRs, reproduce the issue, write one
   task's acceptance conditions and allowed files, and reserve its workstream.
2. Implementer: use its own worktree/branch; add or update the focused
   behavior test, fix the issue and run the relevant checks. Open a narrow PR
   with actual evidence, not unsupported success assertions.
3. Verifier: a fresh agent/session that did not implement the change checks
   out the exact candidate, examines the diff, runs the relevant user journey
   independently and checks the acceptance conditions. Report PASS, FAIL or
   BLOCKED and concrete findings. A self-review is not independent review.
4. Coordinator: triage findings, hand back genuine failures, and batch fixes
   before another CI run. Any changed head invalidates prior verification.
   Require both existing aggregate checks, current-base evidence and the
   applicable preview policy. Use the existing owner-approved merge queue
   only when the owner authorizes the exact reviewed head. No experiment
   draft, missing approval, bypass, direct main push or automated approval
   comment. Merging is not proof of a production deployment.

## Evidence record (one per candidate)

- Task and acceptance conditions; reproduction on base or documented rationale.
- Base and head SHAs, touched paths, implementer and separate verifier session.
- Exact commands, exit codes, relevant assertion/journey outputs, sanitized
  artifact or CI links, and limitations. Use NOT RUN for missing evidence.
- Time from task selection to merge-ready; human interventions; CI attempts;
  runner minutes; actual regressions detected; unresolved findings.
- Final outcome: rejected, blocked, merge-ready, merged or deployment verified
  (separate states). Include the current-head review and required-check links.

## Scaling decision

Start with one implementer and one independent verifier, not a persistent
agent fleet. After one genuine change completes with reproducible evidence,
compare its elapsed time, runner usage and maintainer interventions to a
similar manual change. Only then try two non-overlapping tasks on independent
runners. Keep one merge coordinator via issue #217 and the existing queue;
stop on repeated failures, overlapping scope or unexpected provider/CI costs.
Do not treat PR volume alone as a success metric.
