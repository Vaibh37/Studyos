# StudyOS deployment and rollback runbook

This is an operator guide for reviewing releases and restoring service after a
confirmed production regression. Do not execute a rollback as a routine test
against live production. A rollback requires a human decision and the checks
below; automation should report incidents, not change production.

## Normal release

| Component | Source and intended deployment settings | Production endpoint |
| --- | --- | --- |
| Frontend (Vercel, StudyOS) | `main`, root `client`, Node 24.x, `npm ci` from `client/vercel.json`, Vite build | https://studyos37.space |
| Backend (Render, StudyOS) | `main`, root `server`, Node 24.x, build `npm ci`, start `npm start`, HTTP health path `/`, Auto-Deploy: After CI Checks Pass | https://studyos-iego.onrender.com |
| GitHub Actions | Node 24, required `security-checks` and `browser-journeys`; update PR to current `main` before merging | [Actions](https://github.com/Vaibh37/Studyos/actions) |

The security workflow runs backend/security verification (including history and
tracked-secret audits, the disposable MongoDB backup drill and integration
suites) in parallel with frontend dependency audit, regression tests and build.
The existing `security-checks` context succeeds only when both jobs succeed;
failed, cancelled and skipped jobs are not accepted. The browser workflow
continues to require both browser shards. No PR path filters skip required checks.

Node 24.x allows patch-level updates, not untested major versions. The npm
lockfiles are authoritative for dependency versions. Do not bypass the required
checks, force-push main, or manually deploy an unchecked commit. Vercel builds
previews for ordinary PR branches and production builds for main; Render waits for CI on the
merged commit and only redeploys when applicable backend files change. It is
normal for a frontend-only merge to leave the live backend on an older SHA.

When a release merges, record its commit SHA and the relevant provider
deployment IDs. Check [Vercel](https://vercel.com/dashboard) for a READY
production deployment serving the production domain, and
[Render](https://dashboard.render.com/) for a LIVE backend deployment and
successful build/startup logs. Do not equate a queued deployment with a live
one. If another merge supersedes the release, verify the newer live commit
contains the change instead of waiting for a canceled intermediate build.

## Deployment budget and selective previews

Vercel's Git integration disables automatic preview deployment creation for
branches named `ci-only/**` (see `client/vercel.json`). Use this opt-in prefix
only for documentation, test-only changes, or isolated backend changes that
do not require hosted frontend verification. Review the full PR diff before
using the prefix. Do not use it for frontend, hosting configuration, public API
contract, authentication-flow, or cross-service compatibility changes that need
a hosted preview. Ordinary branches and main retain their deployment behavior.

Every PR still requires successful current `security-checks` and
`browser-journeys`, strict synchronization with main, and all other applicable
GitHub rules. For CI-only branches, record why a hosted preview is not relevant
and the equivalent isolated validation evidence. If the scope changes or
uncertainty remains, use an ordinary branch and verify its preview before merge.

If an optional Vercel preview is rejected exclusively because the provider's
deployment quota is exhausted, defer it only for changes that qualify for the
CI-only criteria above and only when current-head build, security, browser and
relevant integration evidence passes, the diff is reviewed, and all repository
requirements permit the merge. Record the provider error, exact SHA, validation
evidence and outstanding release verification. Never mark the Vercel check as
successful, override a required check, or defer an actual build or runtime
failure. If a hosted preview is relevant, wait for capacity and verify it.

During quota exhaustion, avoid blind retries and repeated branch pushes. Pace
merges to preserve production deployment capacity. A merge is not a verified
production release; record and verify the latest deployed SHA and smoke tests
when capacity returns. Do not change the hosting plan or deployment protections
as part of routine quota recovery.

Rollback for this scheduling configuration: restore the previous
`git.deploymentEnabled` configuration via a reviewed PR and use ordinary
branches for all subsequent work. No existing deployment needs to be deleted.

## Opt-in event-driven merge coordination

See [the merge queue operator guide](MERGE-QUEUE.md) for the separately enabled,
owner-approved event-driven coordinator. This does not replace either mandatory
suite or the strict current-main gate, and is disabled until its scoped GitHub
App and single-candidate pilot have been verified. Do not run it concurrently
with manual merge agents.

## Planned six-hour release branch (disabled until cutover)

The default and PR destination branch remains `main`. The scheduled release
workflow validates a pinned main commit with both existing reusable CI suites,
then can fast-forward `production` to that exact commit at 00:17, 06:17,
12:17 and 18:17 UTC. GitHub schedules can be delayed. No force pushes, release
PRs or changes to mandatory PR checks are needed. The workflow skips unchanged
candidates and will not publish when either suite fails, is skipped or is
cancelled. A manual run defaults to validation only.

**This workflow does not change live hosting settings.** The existing main
deployment path stays in effect until the following operator cutover is done:

1. Confirm the currently deployed frontend/backend SHAs and compatibility.
   Establish a protected `production` ref at a known-good main commit; restrict
   updates to the trusted release mechanism/maintainers, disallow deletion and
   non-fast-forward updates. Preserve main's existing ruleset. Verify the
   release workflow's scoped token can advance the release ref without bypassing
   protection. Do not enable publishing if this cannot be enforced.
2. Confirm Vercel's production branch and Render's connected branch can both
   be changed to `production`, with their current environment settings intact.
   Retain Render's After CI Checks Pass policy. Confirm the same candidate
   remains compatible across independently deployed components.
3. Prevent automatic Vercel previews for `main` **only after** its production
   target changes. Use the documented `git.deploymentEnabled` configuration
   in a separately reviewed change. Keep ordinary required hosted previews
   and the existing CI-only branch policy.
4. Run the workflow manually with publish false from main. Confirm both full
   suites pass on the exact pinned candidate, and verify the release branch
   ancestry and provider deployment prerequisites. Then set the repository
   variable `STUDYOS_RELEASE_ENABLED=true` only after successful cutover.
5. Verify a controlled release actually creates a Vercel production deployment
   and a Render deployment when backend files change. GitHub's workflow token
   does not trigger ordinary push-triggered Actions runs; verify that the
   providers accept this ref update and that Render recognizes the validated
   commit under its CI gate. If either provider does not, leave publication
   disabled and use an explicitly authorized compatible release mechanism.
6. Record live SHAs and run the read-only production smoke checks below.
   Branch advancement alone is not release verification. Pause release
   publication if provider deployments are still pending, incompatible or
   unhealthy. Critical fixes may use the manual publish option after full CI.

To pause, remove `STUDYOS_RELEASE_ENABLED` (or set it false). To revert the
cutover, first pause publishing, verify main's current release compatibility and
CI, restore the previous provider branch and Git deployment configuration, and
verify the resulting deployments. Do not force-reset production or roll back
live data. Do not consider cutover complete until both providers and production
smoke checks confirm success.

## Triage before rollback

1. Identify the affected behavior, time, current frontend and backend SHAs,
   and most recent known-good production deployment IDs. Check Actions, provider
   deployment status and recent aggregate logs. A failed build with the previous
   deployment still healthy is a failed release, not a production outage.
2. Confirm recovery candidates are successful production builds and remain
   compatible with the API/client, current MongoDB data, Firebase configuration,
   and R2 objects. Independently deployed components and cached clients can
   temporarily run different versions; review both directions of compatibility.
   Do **not** roll back to a version with a known authorization or data-integrity
   flaw just because its build is green. Prefer a reviewed fix-forward in that
   case.
3. Avoid rollback for normal sleeping/cold-start delays or a transient failed
   health probe. Confirm a regression using the checks in
   [production monitoring](PRODUCTION-MONITORING.md).
4. Decide which component needs rollback. If a coordinated rollback is necessary
   to maintain compatibility, choose the order based on the API contract and
   verify after each component. Do not revert an unrelated healthy component.

## Restore service

### Frontend: Vercel

- Open the StudyOS project's Deployments list and filter for production/main.
  Choose the last compatible, known-good production deployment marked eligible
  for Instant Rollback (on Hobby this is limited to the immediately previous
  production deployment).
- Open its menu, select **Instant Rollback**, and confirm the selected
  deployment only after verifying its ID and SHA. If a compatible artifact is
  not eligible, use a reviewed revert or fix-forward PR instead.
- Confirm the production domain is assigned to the intended deployment.
  Vercel temporarily stops automatically assigning production domains after
  rollback; new builds may finish without going live.

### Backend: Render

- Open the StudyOS service's Deploys page and select a recent successful
  deployment with a retained build artifact (Free services allow only the two
  most recent previous deploys). Verify the SHA, compatibility and health
  configuration before selecting **Rollback**.
- A dashboard rollback creates a new deploy using the retained artifact and
  disables automatic deploys. Wait for the resulting deploy ID to become LIVE
  and confirm Settings shows auto-deploy off. API rollback does **not** disable
  auto-deploy, so prefer the dashboard operation to prevent an unintended
  reintroduction of the bad commit.
- Rollback reuses the target deployment's start command, health path and
  individual environment-variable configuration for that deploy. Environment
  groups and underlying platform settings can differ; verify current
  compatibility without printing secrets. Current saved service settings
  still apply to subsequent normal builds.
- If rollback is unavailable, choose a reviewed revert or fix-forward PR.
  Do not manually deploy an arbitrary historical commit to bypass CI.

Neither platform rollback restores MongoDB records, R2 objects, Firebase state
or other external side effects. Database recovery is separate and needs an
explicit incident-specific recovery decision. Do not delete data, restore a
database, rotate credentials, or run a destructive script as part of this
code rollback. Never include environment values or deploy hook URLs in evidence.

## Verify recovery and resume the pipeline

1. Confirm provider status and domain mapping, then use a controlled read-only
   smoke test with Node 24 from the repository root:
   ```sh
   node ops/check-production.mjs
   ```
   Run against production only after the applicable deployment is live.
   Inspect the output for public HTML/assets/deep links, API liveness and
   readiness, CORS, and anonymous-route denial. Check Render startup logs and
   recent aggregate error windows; a sleeping Free service may require a cold
   start. Do not use customer data or credentials in smoke tests.
2. Record the original and restored SHAs/deployment IDs, incident trigger,
   smoke results, and time. Confirm that the public symptoms stopped.
3. Fix the regression in a PR against current `main` (or revert the offending
   commit using a PR). Keep both required CI checks and the Vercel preview green.
   Test any changed data contract in isolation. Ensure the fixed main commit's
   relevant CI passes before restoring production deployment behavior.
4. If Vercel is rolled back, use **Undo Rollback** on the production tile and
   select the verified fixed production deployment. Confirm the domain points
   there and that auto-assignment resumes. Do not promote an unreviewed preview.
5. If Render auto-deploy was disabled, restore **After CI Checks Pass** (not
   On Commit) in Settings only after the fixed main commit's relevant checks
   pass. Verify the next normal rollout has been created for the fixed SHA;
   if enabling auto-deploy does not trigger it, deploy the already-reviewed,
   green latest main commit and monitor to LIVE. Check the saved build/start
   commands and health path again.
6. Repeat step 1 for the fixed release. If there is no suitable recovery
   candidate or safe way to restore automatic deployment behavior, leave
   the healthy version serving and escalate rather than bypassing protections.

See [Vercel Instant Rollback](https://vercel.com/docs/instant-rollback),
[Render Rollbacks](https://render.com/docs/rollbacks),
[Render Free limitations](https://render.com/docs/free), and
[Render deploy lifecycle](https://render.com/docs/deploys).
