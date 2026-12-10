# Isolated database read profile

This is an investigative benchmark, not an API change. It reproduces the
unhinted owner-scoped Mongoose list queries used by Dashboard, Subjects,
Progress, Notes and the task-input portion of Settings counts. The other
four Settings counts use countDocuments and are not included here.

Three synthetic account sizes coexist in a disposable local MongoDB 7
database. Sizes are deliberately chosen workloads, not measured production
user distributions.

| Fixture | Tasks | Subjects | Sessions | Events | Notes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Small | 12 | 2 | 0 | 2 | 4 |
| Medium | 1,000 | 12 | 1,000 | 250 | 250 |
| Large | 10,000 | 50 | 10,000 | 2,000 | 1,000 |

Notes contain about 4.5 KiB synthetic text. Every twentieth record omits
some optional fields to exercise legacy schema defaults. The actual
production model schemas and all declared indexes are created locally.
This does not establish which indexes are present on production Atlas.

Each query emits the winning plan's stage and index names, documents/keys
examined, rows returned, MongoDB execution time, and seven warm, alternating
hydrated versus lean diagnostic reads with JSON serialization. Driver
command durations are measured separately from application query time;
the difference is not an exact CPU profile. A lean result is diagnostic
only: compare response structure, defaults and record ordering before
proposing a change. Mismatched rows are counted by ID, without recording
any document content. The task count input additionally executes the
existing pending-deadline loop and compares the count output.

Run on Node 24 and a **disposable local** MongoDB 7 instance only:

```sh
npm ci --prefix server
STUDYOS_READ_PROFILE=isolated-local-only node server/performance/read-profile.cjs
```

The script accepts no remote target, URI or credentials. It creates and
cleans up only its randomly named loopback test database. The optional
workflow captures numeric results with fixed synthetic labels; no real
accounts or API tokens are involved.

Limitations: direct model reads rather than complete HTTP requests,
warm storage, sequential single-query measurements, no concurrent traffic,
no production Atlas/Firebase/network timings or browser workload. Existing
auth/authorization and CI checks remain untouched. Do not claim an
application speedup or adopt lean reads or new indexes from this profile
without a focused parity test and a controlled candidate benchmark.
