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


## Initial measured baseline

Run 48604711531, tested merge 4a2abb01, Node 24.22.3, MongoDB
7.0.50, Mongoose 9.13.1, four logical CPUs; 21 query/size combinations
completed. Seven alternating hydrated/lean samples per cell. Evidence:
https://github.com/Vaibh37/Studyos/actions/runs/48604711531

Large fixture median total read plus serialization:

| Shape | Hydrated ms | Lean diagnostic ms | Different rows |
| --- | ---: | ---: | ---: |
| Tasks list | 221.171 | 127.296 | 500 / 10,000 |
| Sessions list | 209.356 | 124.324 | 500 / 10,000 |
| Events list | 29.300 | 21.691 | 100 / 2,000 |
| Subjects list | 1.099 | 0.817 | 3 / 50 |
| Notes summary | 14.890 | 8.660 | 50 / 1,000 |
| Notes full | 40.796 | 33.951 | 50 / 1,000 |
| Settings task counts | 61.174 | 17.552 | count output equal |

All seven shapes used the existing indexes without a blocking sort; the
Settings task-input query was covered (zero documents examined, 10,000
index keys for the large fixture). Direct lean substitution changes list
response semantics; even the equal Settings result does not establish
parity for legacy non-BSON-date or non-boolean values. Investigate a
selective-hydration counts path with explicit legacy parity checks.
The full notes response measured 4,950,086 uncompressed JSON bytes;
task and session histories together exceeded 7.5 MB. These synthetic
figures are not actual user traffic or production response timings.

The mandatory authenticated-social journey on this measurement-only PR
caught an additional members GET ahead of the bundled chat history GET.
The Groups page legitimately loads members independently of the Open chat
link. Wait for its own roster to render before attaching the chat-entry
request recorder; retain the exact one-request assertion and actual
receipt payload checks. Re-run the full browser suite; this is a test
boundary correction, not a claimed application request-count improvement.
