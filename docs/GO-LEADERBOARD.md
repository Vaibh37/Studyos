# Go leaderboard compute candidate

StudyOS remains a Node/Express application. Introducing Go is an experiment
with an existing CPU workload, not a database migration, public API, network
service, or claim that a second language automatically improves performance.

## Boundary

The existing Node API still handles Firebase account verification, membership,
MongoDB filtering, verified Focus eligibility, task replay rules, ranking sort,
ties and response authorization. Only the anonymous, per-profile day/XP
records are sent through stdin to a local, one-shot Go executable. Identifiers,
names, timestamps, task text, session records and credentials are not sent.
The worker uses seven fixed-size daily accumulators and no external packages.
The original JS calculation is the default and fallback. The input and output
protocol is versioned; JS normalizes dates and XP using the existing rules.
Changes to scoring rules must update the Go implementation and parity tests.

If explicitly configured, a batch is eligible at 10,000 records; at most
10,000 profiles, 100,000 input records, 4 MiB request and 1 MiB response are
allowed. At most one worker runs per API process, with a 1.5-second deadline;
busy, oversized, disabled or failed workers use the Node implementation.
Failures trigger a one-minute retry cooldown and a fixed aggregate log event.
Only an absolute, operator-controlled path to a trusted built executable is
allowed. No shell is used, and the child receives a minimal environment,
not API credentials. GOMEMLIMIT is a soft Go runtime target, not a hard OS
memory limit.

## Reproduce (isolated/local only)

Install Node 24 and a supported Go compiler (module minimum Go 1.25).
From the repository root on Linux or macOS:

```sh
(cd server/native/leaderboard && go vet ./... && go test -race ./... && CGO_ENABLED=0 go build -trimpath -o /tmp/studyos-leaderboard .)
STUDYOS_TEST_GO_LEADERBOARD_BINARY=/tmp/studyos-leaderboard node --test server/tests/leaderboardBatch.test.js
node ops/capacity/go-leaderboard-bench.mjs /tmp/studyos-leaderboard
```

On Windows, build to a local absolute path ending in `.exe` and set
`$env:STUDYOS_TEST_GO_LEADERBOARD_BINARY` to that path before running the
same Node test. The Go candidate CI checks formatting, vet, race tests,
native/JS parity and the synthetic benchmark on every PR. The benchmark
includes normalization, launch, transport, response validation and JS fallback
detection. It compares wall time, main-thread scheduling delay and **Node-only**
CPU, not total CPU, child memory, database queries or production capacity.

## Deployment decision

Do not change Render's runtime/build settings or set
`STUDYOS_GO_LEADERBOARD_BINARY` solely because the code compiles. The existing
Node build and deployment require no Go installation, and no new service is
required. A locally built binary can be enabled for isolated tests by setting
that variable to its absolute path before the server starts. Clear the variable
and restart to disable it.

Require all existing security and browser CI checks, plus Go checks and exact
score parity. Before production opt-in, run repeated benchmarks on deployment-
equivalent hardware; compare total CPU/RSS (including the child), API p95,
event-loop delay and error rate under realistic concurrent activity. Require
a repeatable meaningful benefit with no material regression in latency, memory
or integrity. If the cost of conversion/launch dominates, leave Node as the
production implementation. The workload threshold is an initial conservative
experiment, not a measured break-even point. No provider settings or production
data are changed by this PR.

### Concurrency and total resource benchmark

The Linux-only loopback harness exercises the real dispatch threshold and
busy fallback with identical synthetic fixtures, including 1, 4 and 16
simultaneous clients and selected single-core-affinity cases. From the root:

```sh
node ops/capacity/go-leaderboard-load.mjs /tmp/studyos-leaderboard
```

Requires Python 3 (standard library), Linux procfs and `taskset`. It starts a
fresh ephemeral loopback HTTP server per mode/stage, validates every complete
score response, counts actual native dispatches/failures and verified Node fallback responses, measures throughput and
p50/p95/p99 HTTP latency, probes a separate lightweight health endpoint, and
collects server plus reaped-descendant CPU via Linux `RUSAGE_CHILDREN`. CPU
includes fixture creation, equal warmup and shutdown. Sampled tree RSS (5 ms
interval) includes shared pages and can miss transient peaks; largest-process
peak RSS is also reported. Neither is a production memory guarantee.
A worker failure during measured load is explicitly reported as a failure, even
if the fallback returns a correct HTTP response; it must block production
activation until investigated. Wrong scores or failed HTTP requests fail the
benchmark itself.
The HTTP harness intentionally excludes MongoDB, Firebase, rate limiting and
real ranking/serialization beyond scores: it is not a production API benchmark.
Single-core CPU affinity exercises contention, not a provider CPU quota.
