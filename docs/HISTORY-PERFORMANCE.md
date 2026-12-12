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
