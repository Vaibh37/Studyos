# StudyOS production monitoring

The public [System Status page](https://studyos37.space/status) uses existing read-only API liveness, dependency readiness and process-uptime endpoints. It makes no background polling requests from the footer; only visits to the status page trigger a live check, and visitors can refresh explicitly. No availability badges or user-level telemetry are introduced, no new paid service is required, and production probes do not create or change study data.

Visitors can explicitly load recent completed scheduled **primary** production monitor runs from the public GitHub Actions API. Backup coverage is recorded separately in the recovery workflow linked below; a skipped backup is not a successful live check. The page links to the actual workflow records, distinguishes failed or inconclusive checks from confirmed incidents, and does not claim a continuous uptime percentage. Process uptime is time since the backend process started, not historical availability. The browser does not send StudyOS credentials to GitHub.

## Scheduled checks

- [Production monitor](https://github.com/Vaibh37/Studyos/actions/workflows/production-monitor.yml): hourly at minute 17 UTC (:47 IST) and on manual dispatch. Relevant pull requests and main-branch pushes run isolated monitor fixtures, not live production probes, so a probe cannot wait for the deployment it would otherwise gate. It probes the public Vercel and Render endpoints and confirms a failure once after a 20-second pause. A cold API start has up to 90 seconds. A failed run has a concise check-by-check summary and a nonzero exit code.
- [Production monitor recovery](https://github.com/Vaibh37/Studyos/actions/workflows/production-monitor-recovery.yml): hourly at minute 47 UTC (:17 IST), staggered 30 minutes after the primary schedule, and on manual dispatch. Uses a read-only GitHub token to inspect the actual smoke step of recent main-branch primary, manual, and recovery runs. If a real probe finished in the previous hour (passed or failed), it skips all production requests. Otherwise it runs the same live checks. The two workflows share a concurrency group. A skipped recovery, fixture pass, setup failure or cancelled probe is not live health evidence; a real failed probe remains a failure. The lookup covers runs created in the preceding 48 hours; it still uses the actual probe completion time, not run creation time, to determine hourly coverage. An unusually delayed run or manual rerun created over 48 hours ago is outside this deduplication window and may be followed by a recovery probe. If the bounded history is incomplete or the API errors, recovery fails without contacting production.
- [Security checks](https://github.com/Vaibh37/Studyos/actions/workflows/ip-ban-security-checks.yml): daily at 03:43 UTC (09:13 IST), on every PR and main-branch push, and on manual dispatch. These run lockfile vulnerability audits, secret detection, frontend build/unit tests, and backend authorization, socket, data isolation and integrity regressions against isolated CI MongoDB. They do not modify the production database.

GitHub schedules are best effort; both schedules can still be delayed or dropped, and a delayed primary run can happen after recovery. The recovery workflow reduces missed hourly probes without polling or keeping the free backend awake when the primary is on time. If no actual probe finished within three hours, treat this as a **monitoring coverage gap**, not evidence of an outage. Open both workflow histories and find the completed step named `Probe public pages, assets, readiness and authorization` with actual success/failure and a completion timestamp; skipped steps do not count. If needed, manually dispatch the primary workflow (which always probes), or run the local command below. Enable notifications for failed Actions runs in your GitHub notification preferences. Open the failing run's summary to identify the affected check; a recovery history-access failure is a monitoring failure, not a production outage.

To run the production checks manually with Node 24:

```sh
node ops/check-production.mjs
```

The public checks validate the frontend HTML, deep links, built entry assets, security/cache headers, API liveness/readiness, expected CORS behavior, and denial of anonymous access to selected private resources. They do not use test credentials or print response bodies. Readiness pings both MongoDB databases with bounded timeouts and checks whether Firebase Admin is configured; it does **not** prove Firebase can authenticate a real user or that R2 uploads/downloads work. Authenticated browser flows and upload round trips remain separate verification tasks.

## Render logs

Search backend logs for `studyos_http_window`. Active five-minute windows contain request outcome counts, coarse response-time buckets, approximate upper-bound p95 latency, fixed API-area counters, and aggregate socket counts. No IPs, request bodies, paths with identifiers, credentials or per-user metrics are included. Quiet periods and sleeping instances may have no entries. Metrics reset on process restart and are not a durable analytics database. Existing platform logs are governed by their own retention and access controls.

## Investigating a failure

1. Open the production monitor summary and compare the failing area with current Vercel and Render deployment status.
2. If readiness fails, check both MongoDB connections and Firebase Admin setup. Check the platform for an incident; do not expose connection strings or provider errors.
3. In Render, examine consecutive aggregate windows. Investigate repeated non-system 5xx errors (for example, at least five errors and at least 5% of completed non-system requests within an hour), increasing latency, sustained resource saturation or repeated restarts. A normal cold start, an expected 401/403 probe, or a single rate-limit response is not by itself an incident.
4. If security CI fails, inspect the failing test or vulnerability advisory before deploying further changes. Fix and retest in isolation; never weaken auth or run destructive production tests to make a check pass.
5. Verify recovery using the production monitor. If a deployment caused the incident, use the [deployment and rollback runbook](DEPLOYMENT-RUNBOOK.md).
