# Performance baseline and evidence gate

This branch introduces measurement infrastructure only. It makes no change to
the application, security controls, database schemas, production hosting or
private user data. The initial application revision is e587b5584b6a4fc2918488c0aa1882ae24e62e90.
The optional CI-only workflow exercises the existing isolated Vite production
build, Firebase Auth emulator, MongoDB 7 and Express/Socket.IO fixture. It is not
a production load test.

## Reproduction

Use Node 24 and a disposable loopback MongoDB 7 instance on port 27017.
Install from the existing lockfiles, prepare the assets and install Chromium:

```sh
npm ci --prefix client
npm ci --prefix server
npm ci --prefix ops/ci-tools
npm run prebuild --prefix client
ops/ci-tools/node_modules/.bin/playwright install --only-shell chromium
STUDYOS_E2E=isolated-local-only STUDYOS_PROFILE_DEVICE=desktop STUDYOS_PROFILE_TRIALS=3 \
  ops/ci-tools/node_modules/.bin/firebase emulators:exec --only auth \
  --project demo-studyos-e2e --config ops/e2e/firebase.json --non-interactive \
  "node ops/performance/route-probe.mjs"
```

Repeat with device=mobile (Pixel 7 viewport and 4x CPU slowdown; network is local,
not throttled). Each device run attempts 81 measured cold navigations: landing
and all 13 workspace routes in guest and authenticated mode, three trials each.
The account contains 12 synthetic tasks, four notes and two events; guest
workspace is empty. No prior focus history, group messages, or large documents.
Fresh browser contexts, blocked service workers and routing-disabled HTTP
cache; these are cold document observations, not warm navigation measurements.

Record metadata and every numeric STUDYOS_PROFILE row. A failed or incomplete
run is not a baseline. The probe measures visible route/absence-of-skeleton
boundaries, checks seeded Tasks/Notes content, and records navigation timing,
JS encoded bytes, Chrome main-thread script/layout/task durations, long tasks,
DOM counts, API request counts/response bytes/latency, blocked external
attempts and errors. Some screens do not expose exact content-ready signals;
these are observation boundaries rather than exact paints or guarantees of
complete data readiness. Network totals include a fixed additional one-second
observation window; route-ready durations do not.

Compare the same harness revision, fixture, browser version, Node version,
runner hardware, device, trial count, and route/mode across base and candidate.
Alternate order and repeat on the same controlled runner; report every sample,
median, failures and spread. A single trace or an incomplete run cannot prove
a speedup. For reliable tail estimates, collect more independent runs.
Do not compare emulator metrics to production latency or claim whole-app gains
from one operation. Run the existing isolated capacity benchmark separately
and retain existing security/browser/query-plan checks. Larger histories,
large notes, active rooms/chats, offline mutations, warm cache and real-user
performance remain separate profiling requirements.

## Current measured production evidence (2026-12-10)

Read-only existing Render aggregate windows, 14:30-15:49 UTC: 85 requests,
85 successful, 15 system requests, 35 <=25ms, 15 in (50,100]ms,
25 in (250,500]ms and 10 in (500,1000]ms. CPU and memory are from a low-traffic
sample; these are coarse server-side histogram buckets, not browser or
database-specific timings. No load was sent to production.

Existing PR #280 changes startup behavior. Its isolated authenticated-private
CI trace reports route observed 446ms, pre-API 112ms, API 30ms, after-API 304ms.
The earlier documented single trace was 411ms, 378ms and 10ms respectively.
Different isolated runs are not a controlled A/B comparison. In that PR,
the authenticated-social shard failed the Notes cold-route bundle budget
(the log rounds both to 210.0 KiB). Do not treat the candidate as a proven gain
or release it until the required checks and controlled comparisons pass.

## Change gate

No performance change should be merged on the basis of this document alone.
Measure actual request/response and browser work, isolate an identified
bottleneck, compare base and candidate under equivalent conditions, and
verify functional, ownership, auth, revocation, integrity, offline and
concurrency regressions. Preserve all existing limits and bundle budgets.
No speculative production cache, new infrastructure or broad rewrite.
