# Isolated API capacity benchmark

Measure the current StudyOS API before proposing a cache, queue or another
backend instance. The [optional GitHub Actions benchmark](../.github/workflows/capacity-benchmark.yml)
runs on benchmark changes and by manual dispatch. It does not modify the
required CI jobs, perform a live load test or deploy anything.

## Scope and data

The runner launches the existing isolated E2E backend with the actual Express
entrypoint, disposable MongoDB 7 databases and the local Firebase Auth emulator.
The API and emulator listen only on loopback. The test fixture strips cloud
credentials and disables App Check, Turnstile and R2 orphan processing.
Do **not** run it against production, a shared database, a remote target, or
a production Firebase account.

- 50 new synthetic accounts, each with 12 tasks, four notes (~1.5 KiB each)
  and two calendar events; no prior Focus history.
- A warm-up journey per account, excluded from measurements.
- Four measured stages, at 1, 5, 20 and 50 concurrent account journeys.
  Each stage makes exactly 300 requests (50 accounts x six operations).
  Each account performs only one operation at a time.
- The operations are Dashboard bundle, Dashboard counts, Tasks list, Notes
  list, update one Task, and Events list. Every response is checked for the
  expected status, returned shape and owner where applicable.
- Each account uses a separate Linux loopback source address. The production
  IP and account limits remain enabled; this models distinct client IPs rather
  than bypassing the rate limiter.

The runner fails on an unexpected HTTP status (including rate limits), invalid
owner/data, timeout or incomplete stage. It stops admitting further journeys
after a failure and waits for active work before terminating the fixture.
The fixture drops only its randomly named test databases at exit. Rotating
the task title exercises the existing update route rather than simulating a
write with a no-op or an in-memory mock.

## Run locally

Use a Linux environment with Node 24, an isolated MongoDB 7 instance on
`127.0.0.1:27017`, and the pinned Firebase CLI. The loopback ports 5500, 5560
and 9099 must be available. The emulator owns port 9099 during the test.
For example, **only if a disposable MongoDB container is already available**:

```sh
npm ci --prefix server
npm ci --prefix ops/ci-tools
node --test ops/capacity/stats.test.mjs
STUDYOS_CAPACITY=isolated-local-only ops/ci-tools/node_modules/.bin/firebase emulators:exec --only auth \
  --project demo-studyos-e2e --config ops/e2e/firebase.json --non-interactive \
  "node ops/capacity/run.mjs"
```

The shared test-only lockfile pins Firebase CLI 15.37.0 and its transitive
dependencies (the same installation as browser CI). The benchmark does not accept a target URL or credentials.

## Read the results

The workflow job summary includes successful requests per second and
nearest-rank p50/p95/p99 successful response latency for each stage.
The console JSON includes per-operation metrics and **all** outcome counts.
Latency includes the complete HTTP response and local validation; throughput
includes the whole stage. Failures are excluded from latency percentiles but
counted explicitly; a partial stage must never be interpreted as a success.

Compare repeated runs on the same hardware, dataset, dependency-lockfile
versions and workload. No production performance SLA or latency pass threshold
is implied. The shared CI runner, loopback traffic and emulator differ from
Render, Atlas and Firebase in production; there is no CDN, browser rendering,
WebSocket workload, file transfer, production bot protection, network latency
or heavy study history included. These results are **not** the production
concurrent-user limit. Investigate latency growth and failures before changing
architecture. Additional capacity testing should extend the dataset/operations
rather than sending artificial traffic to the live site.

## Initial local baseline (2026-12-02)

One isolated Linux sandbox run against main revision `b360d64` used
Node 24.22.3, MongoDB 7.0.15 (a disposable local process, 0.25 GiB
WiredTiger cache), Firebase CLI 15.37.0, and the 50-account fixture above.
The sandbox reported nine logical CPUs; sustained resource availability and
the hardware model were not characterized. The load generator, API, database
and emulator shared the sandbox.

| Concurrent journeys | Successful / attempted | Successful req/s | p50 ms | p95 ms | p99 ms |
|---:|---:|---:|---:|---:|---:|
| 1 | 300 / 300 | 133.52 | 5.09 | 10.36 | 19.86 |
| 5 | 300 / 300 | 254.97 | 12.33 | 25.90 | 362.27 |
| 20 | 300 / 300 | 387.82 | 45.93 | 68.80 | 85.74 |
| 50 | 300 / 300 | 389.70 | 128.29 | 164.52 | 187.71 |

All 1,200 measured operations returned HTTP 200 and passed their response
checks, with zero rate limits, timeouts or authorization errors. The test
process exited successfully. In this short sample, raising concurrency from
20 to 50 barely increased throughput while increasing p95 latency. That
suggests investigating saturation in a longer repeatable run, not introducing
production infrastructure based on this isolated result. The p99 at
concurrency five also shows why a short single run is not an SLA.
