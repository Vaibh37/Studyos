# Settings task-count read experiment

The isolated database profiling run 48604711531 showed the current projected
Settings task read is already index-covered (zero fetched documents,
10,000 index keys). Its median direct read + count + serialization was
61.174 ms on a 10,000-task synthetic history. A raw lean diagnostic measured
17.552 ms, but did not exercise legacy string/date casting. Direct lean
substitution is not approved.

This candidate keeps the same projection and owner scope and uses ordinary
BSON dates/booleans directly, hydrating only non-native legacy values with
the same Mongoose model. Missing/null completion and deadlines retain the
existing counting semantics. The other four count queries, API shape,
no-store, authorization, rate limits, and write behavior remain unchanged.

The existing private data authorization suite checks the real endpoint
against the original list-derived counts, including malformed legacy dates
and other-owner records. The added isolated Mongo test checks each of 130
scalar legacy combinations separately, an empty owner, and a 10,000-task
mixed history; seven alternating reads per variant compare exact output
and log all timings. This is not a production latency estimate. Do not
release without current security and browser checks, parity and measured
improvement. No frontend or public API contract changes; CI-only preview
policy applies.


## First controlled candidate result

Backend security job 149365665400, run 48606193199, Node 24.22.3 and
Mongoose 9.13.1. All 130 individual legacy scalar combinations and the
10,000-row mixed-history parity test passed. Seven alternating samples
gave median task-count read/processing time 92.657 ms before and
26.333 ms after (71.6% lower, about 3.52x speedup). The full samples were:

- Before ms: 114.852, 95.501, 92.657, 91.670, 96.117, 88.964, 88.545.
- After ms: 51.104, 28.073, 21.337, 26.333, 21.468, 31.427, 20.746.

All after samples were below the before range. This is a direct database
read and task count processing measurement, not complete Settings HTTP
latency or browser navigation. Existing route-level isolation and no-store
checks passed. Evidence:
https://github.com/Vaibh37/Studyos/actions/runs/48606193199

Revalidate on the synchronized main base before release.

## Repeat on synchronized main

Security run 48606845392 used Node 24.23.0 and Mongoose 9.13.1.
All 130 individual legacy combinations and the mixed 10,000-task fixture
passed exact count parity. Seven alternating samples per variant produced
median 74.580 ms before and 21.738 ms after (70.9% lower, 3.43x faster).
Every candidate sample was faster than every baseline sample in that run.
This reproduces the earlier 92.657 -> 26.333 ms isolated result on a
separate CI run; neither is a whole-page production latency claim.
https://github.com/Vaibh37/Studyos/actions/runs/48606845392
