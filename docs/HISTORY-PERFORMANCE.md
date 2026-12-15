# Synthetic study-history route profile

The isolated database profiler showed multi-megabyte full-history reads and
the private cache experiment measured copy overhead. Neither established
large-account page latency. This optional measurement-only suite extends the
existing real isolated app route probe to six authenticated routes:
Dashboard, Tasks, Subjects, Notes, Progress and Settings.

Three account sizes match the database profiler:

| Size | Tasks | Subjects | Notes | Sessions | Events |
| --- | ---: | ---: | ---: | ---: | ---: |
| Small | 12 | 2 | 4 | 0 | 2 |
| Medium | 1000 | 12 | 250 | 1000 | 250 |
| Large | 10000 | 50 | 1000 | 10000 | 2000 |

The local Firebase emulator creates a fresh synthetic account. The test-only
parent IPC seeds normalized rows in the disposable, randomly named loopback
database after sign-in; no production route, credential, schema or hosted
state is changed. Every fixture count is asserted. Note text is roughly
4.5 KiB per note. All sessions are explicitly unverified. These are selected
synthetic workloads, not production distributions.

Three fresh cold contexts per route and size, alternating route order.
The dedicated workflow uses desktop and Pixel 7 / 4x CPU-throttled Chromium;
network remains loopback. Report all timings, API body sizes, fixed-label
read timings, DOM counts, main-thread script/layout durations, and long
tasks. Readiness is the first animation-frame observation of matching
fixture counts/content with visible loading/error indicators absent.
Settings uses the older observed heading/no-skeleton boundary with a
successful counts request checked in the observation window; do not treat
that as a precise counts-render time. No exact paint/LCP claim.

Run with Node 24, disposable MongoDB 7 and the existing dependencies and
Chromium setup in PERFORMANCE-BASELINE.md. Set STUDYOS_PROFILE_SUITE=history
and STUDYOS_HISTORY_SIZE=small, medium or large in addition to the existing
isolated environment before running route-probe.mjs in the Firebase emulator.
The optional history-performance workflow runs all six combinations.
No network load against production.

### Targeted Calendar, Focus and Notes probes

Set `STUDYOS_HISTORY_ROUTE=calendar`, `focus`, `notes` or `tasks` to run only
that route against the same fixture. The default six-route profile still runs
when the variable is omitted. Calendar readiness requires visible month
content with events and a loaded day summary. Notes readiness requires every
seeded tile to be mounted. Focus readiness uses the available history control
on mobile and the populated history count on desktop.

For fixtures with more than three sessions, the Focus probe opens the history
panel on mobile, checks the full session count and three collapsed rows, and
clicks View all. The `focus-expansion` row measures from the click to the first
animation-frame observation of every expected session row. It also records DOM
count and Chromium script, layout and task durations. It reports the
interaction independently of cold route readiness.

On the isolated large mobile fixture, Calendar readiness in three observations
was 2,549.6, 2,053.6 and 1,840.0 ms. The browser recorded 8,334,716 bytes of API
response bodies per observation, including the task, event and session reads.
The loopback baseline measures startup and API payload on this fixture. The
Focus formatter change and paired expansion evidence are recorded in
[PR #293](https://github.com/Vaibh37/Studyos/pull/293).

Limitations: the sizes run on separate CI jobs, so cross-size comparisons
are descriptive rather than same-runner causal A/B tests. This establishes
which operations warrant an optimization; later candidates need paired
measurements on the same fixture/hardware and all existing release checks.
A failed route or timeout is a finding, not permission to omit it from the
baseline. No runtime change or speedup is claimed.

## Merged large-history improvements (December 2026)

Use these recorded comparisons when selecting the next performance workstream.
The numbers are median milliseconds from separate paired, isolated runs, not a
single cross-route benchmark or production telemetry. All rows below refer to
historical measured candidates; a later merge or subsequent change does not
establish that the exact same timings still hold.

| Operation and synthetic fixture | Base (ms) | Candidate (ms) | Evidence |
| --- | ---: | ---: | --- |
| Tasks readiness, mobile, 10,000 tasks | 13,464.00 | 1,320.20 | [#291 paired run](https://github.com/Vaibh37/Studyos/actions/runs/48615917437) |
| Tasks readiness, desktop, 10,000 tasks | 5,765.70 | 965.45 | [#291](https://github.com/Vaibh37/Studyos/pull/291) |
| Notes readiness, mobile, 1,000 notes | 1,610.65 | 975.40 | [#292 paired run](https://github.com/Vaibh37/Studyos/actions/runs/48953152469) |
| Notes layout, mobile, 1,000 notes | 405.28 | 61.48 | [#292](https://github.com/Vaibh37/Studyos/pull/292) |
| Focus expanded history layout, mobile, 10,000 sessions | 2,269.445 | 1,824.605 | [#295 paired run](https://github.com/Vaibh37/Studyos/actions/runs/48953156709) |
| Focus expansion readiness, same fixture | 10,846.80 | 10,493.35 | [#295](https://github.com/Vaibh37/Studyos/pull/295) |
| Dialog adjacent tail Tab, 10,000 synthetic controls | 192.805 | 73.965 | [#296](https://github.com/Vaibh37/Studyos/pull/296) |

Interpretation and regression boundaries:

- Tasks (#291, merged): readiness now means all matching tasks are either
  mounted or represented by explicit remaining counts, not that the entire
  library is in the DOM. The initial bound is 100 rows per deadline group;
  retained and manually revealed rows can exceed it. Browser find-in-page
  covers mounted rows only, while application search covers the full library.
  No task API transfer saving is claimed. See [task rendering](TASK-RENDER-PERFORMANCE.md).
- Notes (#292, merged): the measured revision was `d6f0168`. It keeps all
  tiles mounted but defers offscreen layout for large groups. Earlier
  candidates were withheld due to small-library regressions. The final paired
  four-note mobile medians were 720.50 and 711.05 ms; this does not establish
  a general small-library speedup.
- Focus (#295, merged): the measured revision was `ba0f8ec`. The accepted
  eager flex layout superseded text/row deferral experiments that caused
  multi-second keyboard traversal stalls. Its tail Tab medians were 172.515
  and 180.695 ms, with overlapping ranges. Preserve native keyboard traversal,
  both wrap directions and final-row action-menu access. Do not claim a
  Focus expansion or keyboard speedup from the layout result alone.
- Dialog (#296, merged): the 10,000-control result is a separate isolated
  component measurement, not a Focus expansion measurement. Retain Escape,
  opener focus restoration and both focus-wrap directions.

### Rerun against a current bounded Tasks baseline

Follow [the isolated environment setup](PERFORMANCE-BASELINE.md) and
[the task A/B protocol](TASK-RENDER-PERFORMANCE.md). Pin the base and candidate
commits and use the same probe, fixtures, dependencies and browser configuration
in both checkouts. Use the targeted Tasks history route, three fresh contexts
per block and four counterbalanced blocks per size/device. Keep the numeric
`STUDYOS_PROFILE` records, including metadata and completion, in files named
`1-base.jsonl`, etc., with variant names matching the actual block order
(desktop base/candidate/candidate/base; mobile candidate/base/base/candidate).

Validate each set of four logs with the current comparator:

```sh
node ops/performance/compare-task-render.mjs path/to/log-directory
```

The comparator was corrected in [#298](https://github.com/Vaibh37/Studyos/pull/298)
to accept a base that already renders a bounded prefix. It checks stable
initial counts, exact rendered-plus-remaining totals, the candidate bound,
no increase in initially mounted rows, matching fixture/environment metadata,
three API starts, and zero failed/rejected reads or page errors. It reports
all latency comparisons, including regressions; a passing comparator is not
by itself a release approval.

Next investigations should preserve those invariants and independently
measure the remaining costs (full-library API payloads and expanded Focus
rendering) on the current revision. Do not extrapolate these historical
results to live traffic or relax CI, bundle, accessibility or authorization
gates.
