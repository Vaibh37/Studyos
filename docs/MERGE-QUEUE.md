# StudyOS event-driven merge queue (opt-in)

This queue removes idle orchestration time, not validation. It processes
owner-approved or standing-delegation ready entries for same-repository PRs
targeting main, in ledger order. A
completed security/browser run, Vercel final status, new approval or main push
wakes the worker. A ten-minute recovery schedule covers delayed/coalesced
events. There is no npm install, resident server, polling sleep or candidate
checkout in the privileged worker. The required suites still run in parallel.

## Safety contract

- Only the repository owner (GitHub user ID 158248067) can authorize an exact
  reviewed head or standing delegation by commenting on coordination issue #217. Use one command per
  line, with no surrounding Markdown fence: `/merge-queue PR_NUMBER HEAD_SHA`.
  Cancel with `/merge-queue cancel PR_NUMBER`; a fresh approval replaces the old
  one and goes to the end. Review the entire intended diff first. Do not approve
  experiments or drafts. Closed, draft, fork and retargeted PRs are skipped.
- The queue verifies the original and synchronized PR deltas via complete Git
  trees (old/new blob IDs, file modes and paths). Only first-parent merges of
  ancestors of current main can carry an existing approval forward. Overlapping
  file changes, conflicts, workflow/queue changes, symlinks/submodules and
  newly authored changes require manual review and fresh approval.
- The active strict ruleset 28539155 must still require both GitHub Actions
  contexts and have no bypass actors. The latest successful PR workflow runs
  must match the exact head, PR and current base; both security jobs, all six
  browser shards and their aggregates must succeed. Pending and failed extra
  checks cannot pass. Ordinary branches require successful Vercel status.
- Append ` ci-only` to the approval only after reviewing the runbook's
  preview-exemption criteria. V1 additionally restricts exemptions to a small
  explicit path allowlist (docs/tests and the existing isolated socket limiter
  and literal-search fixes). It rejects actual build failures; quota-only
  deferral is not recorded as preview success. Other backend changes use normal
  preview or manual review. Never change the Vercel or Render settings here.
- The worker requests GitHub's expected-head branch update, then stops until
  fresh evidence arrives. It never force-pushes. After a verified merge it
  immediately considers the next approved candidate. Older PRs may report an
  ancestor base snapshot and have successful two-shard CI. Verified ancestry
  and the complete unchanged delta allow an expected-head refresh, but a merge
  always requires the current six-shard workflow on the exact current base
  and head. Each write is preceded by
  fresh PR, approval, main and ruleset reads. The server still enforces all
  protections and the expected head. Failed/conflicting candidates are skipped
  rather than repeatedly rerun; repair and reapprove or rerun explicitly.
- Use only the queue as the active StudyOS merge coordinator after activation:
  finish or hand off the current #217 window, stop other merge/refresh agents,
  and do not manually retarget/change an approved branch without cancelling
  first. Actions concurrency serializes queue jobs but cannot lock out a
  different writer. Network errors stop the worker; the next event reconciles
  state before another attempt. No direct push to main, release promotion,
  provider setting change or claim that a merge means a live deployment.

## Standing delegation (optional, disabled by default)

After this policy is reviewed and merged, the owner can grant standing
authorization once by posting this command on coordination issue #217:

```
/merge-queue delegate enable
```

An authorized maintainer/assistant using the owner's linked GitHub account
can then submit an exact-head **release-readiness report** without asking the
owner for another comment:

```
/merge-queue ready PR_NUMBER HEAD_SHA
```

This is not blanket auto-merge for any green PR. The ready report is a
maintainer's attestation that the diff, relevant tests, applicable preview
interactions and any performance/independent-review gates have been checked.
Never enqueue a draft, experiment, failed gate, unverified preview or an
unreviewed scope. A GitHub API action and a human using the same owner account
are not distinguishable by the ledger; the standing grant explicitly trusts
the authorized assistant acting through that account. Do not share credentials.

The worker independently requires the owner-authored same-repository PR,
the exact-head delta, current-base CI, successful Vercel preview and every
existing ruleset/extra-check gate. A ready report cannot waive checks or
request a CI-only exemption. The initial allowlist is limited to Notes,
Focus and Tasks page/style/library changes and their named test/evidence
files; a delegated change must include a related runtime file, may touch at
most 12 files, and cannot delete files or introduce executable file modes.
Backend, auth, database, security, dependency, provider, workflow, queue and
other out-of-scope changes still require ordinary review/approval. The
privileged policy itself is not eligible for either queue lane. Extend the
allowlist only through a separately reviewed policy PR. The allowlist limits
blast radius; passing automated tests is not a security or semantic review.

Both lanes share the single serialized worker, existing app permissions,
strict protected main ruleset, and expected-head checks. No new GitHub App,
token permissions, repository variable, or workflow trigger is required.
Ready entries are tied to the active grant and exact head. Revoking the
grant clears pending delegated entries while leaving manual approvals intact:

```
/merge-queue delegate disable
```

A later enable does not revive cancelled delegated entries. Use the existing
`/merge-queue cancel PR_NUMBER` to remove an individual pending entry.
After a new authored commit, revalidate and submit its new exact head;
the existing safe base-only synchronization proof may carry the report
forward without changing its reviewed file delta. Manual approvals cannot
be overwritten by a delegated report.

Before routine use: run the merge-queue tests, inspect a read-only reconcile
with a single low-risk ready entry, and then verify its real merge, main CI,
and applicable deployment smoke checks. The usual global queue kill switch
remains `STUDYOS_MERGE_QUEUE_ENABLED=false`. No approval is created or
activation performed merely by merging this document.

## Native advancement and optional auto-admission

The GitHub-native worker is the scheduler. No external polling assistant is
required to advance admitted candidates. It scans past blocked or pending
entries to select the first fully validated current-main merge. If none is
ready, it refreshes at most one conflict-free stale candidate, and defers
refresh when a current candidate is still validating. This avoids unnecessary
preview builds and repeated CI. Required checks, extra performance workflow
completions, Vercel final status, owner ledger changes, main pushes and the
existing recovery schedule wake the worker. Each real merge hands off to the
fresh main-push worker. The privileged worker refuses writes from a stale
trusted main snapshot, rechecks release evidence before the final authority
read and records candidate reasons in the Actions job summary. It does not
automatically retry failed jobs or mutate candidate code.

A second, **optional native admission lane** can be enabled by the owner after
standing delegation and the reviewed policy are active:

```
/merge-queue native enable
```

Owner-authored non-draft same-repository PRs on branches named
`auto-merge/docs/SHORT-NAME` are discovered automatically without a per-PR
comment. Admission requires the complete tree delta to consist solely of
README.md, docs/USER-GUIDE.md, docs/KEYBOARD-SHORTCUTS.md or docs/FAQ.md,
at most four ordinary non-executable files, no deletions. Existing strict
current-base CI, extra checks, successful Vercel status, branch protection
and expected-head checks still apply. This scope contains no runtime or
operational/security policy changes, so no hosted feature interaction is
inferred or waived. The standing delegated runtime lane continues to require
a truthful exact-head release-readiness report, including applicable preview
and performance gates; green CI cannot automatically attest those checks.
Do not rename existing runtime branches to attempt native admission.

Disable native admission with `/merge-queue native disable`; disabling
standing delegation also disables native admission. `/merge-queue cancel PR_NUMBER`
suppresses automatic rediscovery, even after a native grant is re-enabled.
A subsequent explicit reviewed approval or ready report clears cancellation.
Manual ledger requests take precedence over automatic discovery.
No extra credentials, permissions, provider settings or branch protection
changes are needed. Validate the new worker with the mock tests and a
read-only reconcile, then a single low-risk docs pilot before routine use.

## Evidence-grade reconciliation and operator pause

The planner reads at most three candidates concurrently, but selects exactly
one action in deterministic ledger order. Each mutation is still serialized.
A candidate's latest matching required workflow run must succeed, with every
named job present exactly once. Incomplete or duplicate status/check evidence
fails closed. Stale branches are refreshed only after the previous required
suites and review state pass; no pending CI is discarded merely to refresh.
An outstanding requested reviewer/team or unresolved changes-requested review
blocks the candidate. Comments do not erase a review decision, and another
reviewer's approval cannot override it. Review-state evidence is read again
before either mutation; ordinary GitHub protection remains authoritative.

Actions summaries contain the candidate decision and gate-specific blockers.
Machine-readable EVIDENCE and FINAL_EVIDENCE records bind the PR number,
exact head and main SHA, authorization lane/ledger ID, SHA-256 digest of the
complete reviewed tree delta, required workflow run IDs/attempts, and gate
states. These are audit receipts, not signatures, durable release attestations
or proof of hosted behavior. Review and preview content is never printed.

The worker caps each invocation at 400 API requests and 210 seconds before
starting another request, with per-request timeouts. It retries a transient
GET transport/502/503/504 failure at most once. Rate limits, permission errors,
conflicts and uncertain writes stop the reconciliation; never retry writes.
The next native event re-reads actual PR/base state. This requires no extra
write permission, hosted service, or long-running process.

For immediate operational control, append one of these commands in issue #217
as the owner:

```
/merge-queue pause
/merge-queue resume
```

Pause stops both synchronization and merging, retains queued requests, and
is rechecked immediately before a mutation. Resume does not restore a revoked
grant or cancelled PR. Use the repository variable kill switch and cancel a
running job for an emergency stop; a write already accepted by GitHub cannot
be undone by a subsequent pause. Keep the ledger append-only: comments are
mutable GitHub objects, not an immutable audit log. Do not delete historical
pause, cancel or revocation commands.

## Activation (owner only, disabled by default)

1. Land this PR with the existing required checks and separately review this
   privileged workflow. Confirm Actions unit tests and read-only dry-run output.
2. Create a private GitHub App owned by you, installed **only** on Studyos;
   grant Contents and Pull requests read/write, Actions, Issues, Checks and
   Commit statuses read, and metadata read. No administration write, workflows
   write, secrets access or bypass actor. Disable webhooks for this app: the
   workflow uses repository events. Store the app private key securely; never
   paste it into chat, logs, a PR, or a repository file.
3. Create a GitHub Actions environment named `merge-queue`, restrict deployment
   branches to exactly main, set environment variable
   `STUDYOS_MERGE_QUEUE_APP_CLIENT_ID` and environment secret
   `STUDYOS_MERGE_QUEUE_APP_PRIVATE_KEY`. Restrict workflow edits to trusted
   maintainers. The pinned GitHub-owned action mints a repository-scoped,
   short-lived installation token and revokes it after the job.
4. Run workflow "StudyOS merge queue" on main with apply=false. It only reads
   state with an installation token scoped to read permissions even when
   activation is disabled; there is no fallback to the workflow token. Check
   its logs with the current #217 approvals. The app slug must be studyos-ci.
   GitHub hides bypass actors from restricted tokens. The worker verifies the
   owner-audited ruleset revision (28539155, updated 2026-12-02T04:40:11.326Z)
   and exact required protections. Any ruleset revision change halts processing
   until a new audit and reviewed code update. If a token or ruleset lookup
   fails, resolve access; do not bypass or elevate broad rights.
5. Coordinate the handoff in #217; approve one low-risk, exact-head candidate,
   set repository variable `STUDYOS_MERGE_QUEUE_ENABLED=true`, and dispatch with
   apply=true. Verify actual update-branch events launch both required PR
   workflows; verify an actual merge and subsequent main push workflows,
   Vercel and Render deployment state, and smoke tests per the deployment
   runbook. Do not enroll the rest until this pilot is proven.
6. If the pilot succeeds, submit the remaining reviewed head approvals in one
   owner comment, one command per line. The queue then advances on events.
   Throughput remains limited by the real CI and deployment quota. The queue
   does not guarantee immediate merges or any particular speedup.

To stop: set the enabled variable to false and cancel any running queue job.
Remove pending approvals using cancel commands and restore the manual #217
coordination flow. Revoke/uninstall the app if access is no longer needed.
Do not alter branch protection or provider settings.

Historical closed approvals are filtered against the live open PR list before individual verification. The implementation has dependency-free regression and mocked orchestration tests:
`node --test ops/merge-queue.test.mjs`. The queue is intentionally conservative
about same-file changes and unreviewed scope; it cannot replace an independent
security review, release decision, or host validation.
