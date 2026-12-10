# StudyOS performance

## First performance release

Baseline: `5dcf660` (public homepage polish). The following numbers are from
local production builds, not claimed production or real-user speeds.

| Measurement | Before | After |
| --- | ---: | ---: |
| Cold Dashboard study-data HTTP GETs | 3 | 1 |
| Nine public screenshot files (bytes) | 1,283,229 | 486,196 |
| Entry JS/CSS and HTML module-preload assets (gzip bytes) | 132,225 | about 121,500 |
| Mobile homepage hero image decoded, median | 4,688 ms | 2,444 ms |
| Transferred local resource body bytes at hero decode, median | 456,662 | 240,570 |
| External SDK requests attempted before hero decode, median | 3 | 0 |

Mobile simulation: four fresh Chromium contexts per build, alternated order,
390 × 844 viewport, 4× CPU slowdown, 75 ms simulated latency, 200 KB/s download
and 100 KB/s upload; local HTTP server used gzip for HTML, CSS and JavaScript.
Both builds use identical synthetic Firebase config including a non-production
App Check key; all external requests were blocked. Timing measures the real
hero image's decode completion, not Lighthouse LCP or real-user latency.

### Changes

- Dashboard's fixed read-only bundle uses parallel owner-scoped MongoDB queries
  through the existing authentication, revocation, IP ban, App Check, and
  rate-limit middleware, with a stricter 60/min account bundle limit.
- The existing 20-second account-instance-scoped list cache remains in memory.
  The bundle populates those same three list caches; mutations, reconnects and
  identity changes invalidate them. Manual refresh still bypasses cached values.
  Only a missing route (404 during staggered deployment) uses legacy reads.
- New additive owner/sort compound indexes on Tasks, Events, Subjects and Study
  Sessions eliminate the need for blocking sorts when selected by the DB planner.
  Existing indexes and data are retained.
- App Check, Google Identity, streak animation and opt-in analytics are loaded
  only where needed. App Check's configured reCAPTCHA Enterprise provider and
  token refresh are unchanged; authenticated workspace restoration warms it.
- The shell and actual startup page are requested concurrently. Speculative
  preloads are suppressed on 3G, 2G, Save-Data and offline connections.
- All nine WebP variants are lossless (decoded RGBA exactly matches PNG).
  The PNG originals remain available for documentation and sharing metadata.
- Cache headers target public static asset paths only: hashed Vite JS/CSS for
  a year, unversioned screenshots/fonts for one day. HTML and private API
  responses do not receive these cache headers.

### Verification

Run `node --test client/tests/*.test.mjs`, then the normal StudyOS security
and browser E2E workflows. The browser E2E cold-dashboard assertion records
the actual authenticated request paths. The authorization test compares the
new endpoint against the original three routes and verifies owner isolation.
If a marketing screenshot changes, use
`python client/scripts/optimize-marketing-screenshots.py` (Pillow installed)
to regenerate the matching lossless variants before running the normal build.


## Cold Subjects / Progress request count

The desktop route probe on application revision e587b55 observed five API
requests for both authenticated routes (four private study lists plus streak).
That profiling run collected all planned samples but failed fixture teardown;
the counts are investigative evidence, not a validated latency baseline.

The fixed overview endpoint reuses the existing owner-scoped queries and
metadata-only note projection. It uses the existing auth and bundle rate
limiters, no-store responses, and the existing per-resource in-memory cache.
Cold private-data reads change from four HTTP requests to one; partially warm
loads only request missing lists. The older-backend fallback is 404-only.
Guest/local data and opt-in offline behavior retain the old paths.

Reproduce exact request-count and output-parity checks with
`node --test client/tests/study-api-perf.test.mjs`, the existing isolated
private-data authorization test, and authenticated-private browser journeys.
No elapsed-time or database-query reduction is claimed by this change; the
same four queries remain. Whole-route controlled A/B measurement is still
required before treating this as a user-visible latency gain.


## Controlled startup A/B: rejected private-read warmup

The paired workflow run 48598481858 compared a01f9b3 with tested merge
4276119. Six observations per cell, same runner per device and counterbalanced
blocks, Node 24.22.3 and Chromium 159.0.8154.6. Results below are medians in
milliseconds of the first browser-side seeded-content observation.

| Route | Desktop base | Desktop candidate | Mobile base | Mobile candidate |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 450.25 | 480.60 | 789.70 | 808.45 |
| Subjects | 438.80 | 483.60 | 726.05 | 790.90 |
| Progress | 433.70 | 451.15 | 713.25 | 777.25 |

The private-data warmup candidate regressed all six cells by 2.4–10.2%.
Although its desktop bundle requests began about 270–287 ms earlier,
the post-response-to-content interval grew to about 308–324 ms, compared
with 13–29 ms on base. The corresponding mobile intervals grew from
72–161 ms to 415–430 ms. API request counts did not improve. These are
isolated local-emulator observations, not production estimates. Evidence:
https://github.com/Vaibh37/Studyos/actions/runs/48598481858

Rejected this candidate; no speculative private-data priming or longer
cache lifetime will ship. New candidate: share the existing deadline-bound
public module load with the shell and route consumers, and consume a
fulfilled module synchronously. The usual React lazy fallback remains
for unresolved imports; a mounted component never changes type when
preloading completes. Auth/guest gating, write/read cache, API behavior,
offline persistence, errors and route recovery remain unchanged.
The near-300-ms gap motivates a lazy/Suspense hypothesis; it does not prove
the cause. Re-run the identical paired benchmark and mandatory full
security/browser/bundle checks before deciding to release.


## Second controlled startup A/B: public module reuse

Run 48599751993 compared a01f9b3 to tested merge b50a9d1 using the same
paired protocol. Six observations per cell.

| Route | Desktop base | Desktop candidate | Mobile base | Mobile candidate |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 486.25 | 516.25 | 803.20 | 590.75 |
| Subjects | 470.35 | 390.65 | 729.65 | 528.80 |
| Progress | 464.55 | 480.15 | 721.25 | 575.15 |

Mobile content readiness improved by 20.3–27.5%; all candidate mobile
observations were faster than their corresponding baseline range.
Desktop Dashboard/Progress medians regressed 6.2%/3.4% and desktop results
had wide spread. No desktop improvement is established and the unrestricted
candidate is not approved for release.
https://github.com/Vaibh37/Studyos/actions/runs/48599751993

The third candidate limits early shell/route import reuse to initial
explicit Dashboard, Subjects and Progress URLs on coarse-primary-pointer
devices, respecting the existing connection policy at document startup.
All other routes, including desktop and root/login entry, retain their
normal lazy-loading path. No private data is prefetched. Eligibility is
fixed for the document, preventing type changes during navigation or
viewport updates. Repeat the same paired benchmark before release; the
previous mobile measurements do not establish the third candidate's
performance.


## Third controlled startup A/B: mobile-only direct entries

Run 48604231623 (tested merge 86885de, base a01f9b3) retained the same
paired protocol. Median content readiness, milliseconds:

| Route | Desktop base | Desktop candidate | Mobile base | Mobile candidate |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 425.80 | 425.55 | 935.25 | 750.15 |
| Subjects | 424.50 | 422.45 | 853.55 | 653.65 |
| Progress | 414.10 | 419.15 | 843.60 | 724.80 |

Mobile improved 14.1–23.4% with non-overlapping baseline/candidate sample
ranges. Desktop changes were -0.5% to +1.2%; the six observations per cell
are not a statistical guarantee of equivalence.
https://github.com/Vaibh37/Studyos/actions/runs/48604231623

Release blocked: the mandatory Notes cold-route gzip budget exceeded
210 KiB (rounded display 210.0); do not raise the budget. Consolidate
duplicate flight/resource logic and shell/page loader wrappers without
broadening early loading eligibility. Ordinary lazy consumers continue
to use the deadline-bound shared promise; only the eligible initial
route and shell use synchronous fulfilled-module rendering.
Rerun security, browser/bundle budgets and the paired benchmark on
the exact revised commit before release.
