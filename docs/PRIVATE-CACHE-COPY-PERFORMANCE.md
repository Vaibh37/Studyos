# Private read-cache JSON copy experiment

The DB profiler identified multi-megabyte task/session/note histories.
The browser read cache must continue returning independent deep copies;
sharing mutable objects or dropping the cache's account/mutation/TTL
guards is not an acceptable optimization.

The candidate uses an isolated recursive copy of freshly parsed native
Response JSON trees only, with immutable strings reused, independent
nested objects/arrays, literal prototype-like keys preserved and a
depth-bounded native fallback. Arbitrary loaders and offline adapter
results (even same-identity returns) retain structuredClone. Browsers
without structuredClone retain the old JSON serialization fallback.
No API format, byte transfer, storage persistence, or invalidation change.

Initial isolated exploratory measurements on Node 22.16.0 and local
headless Chromium 144, seven alternating samples per variant:

| Fixture | Node before/after ms | Chromium before/after ms |
| --- | ---: | ---: |
| 10,000 tasks | 25.28 / 5.35 | 17.78 / 3.94 |
| 10,000 sessions | 15.66 / 3.46 | 15.74 / 3.00 |
| 1,000 full notes | 2.93 / 0.25 | 5.36 / 0.24 |

The local CPU profile sampled structuredClone most frequently while
exercising these synthetic copy workloads. The above compared the
original native operation with an equivalent extracted implementation
of the candidate, not an end-to-end application route or production
traffic. Fixture sizes are illustrative, not user statistics.
The first local Chromium CLI attempt timed out; a subsequent isolated
Playwright launch completed. No failed attempt is counted as a result.

The CI benchmark runs the exact checked-out implementation against native
structuredClone in locked Node 24 and real Chromium desktop/mobile
(4x CPU throttle); all seven samples, payload sizes, medians and parity
checks are retained. Existing one-copy-per-reader assertions still apply:
the browser probe counts independent copies of the actual parsed response,
and unit tests cover nested mutation isolation, native bundle children,
metadata stripping, special keys/numbers, offline graph fallback and
all existing account/mutation/expiry behavior. Require the full browser
suite, security suite, existing bundle budgets and a relevant hosted
preview before release. Do not claim that bytes transferred or end-to-end
latency improve solely from this microbenchmark.


## Controlled CI results

Run 48609105975 compared the exact copy helper to structuredClone on
Node 24.22.3 and Chromium 159.0.8154.6. Seven alternating samples per
variant, with the benchmark's small, medium and large JSON fixtures.
Large-history medians in milliseconds:

| Fixture | Node before/after | Desktop Chromium before/after | Mobile Chromium before/after |
| --- | ---: | ---: | ---: |
| 10,000 tasks | 19.320 / 4.771 | 16.66 / 4.32 | 47.44 / 13.14 |
| 10,000 sessions | 14.941 / 3.360 | 13.76 / 3.02 | 38.48 / 9.16 |
| 1,000 full notes | 2.027 / 0.285 | 7.54 / 0.26 | 24.24 / 0.96 |

https://github.com/Vaibh37/Studyos/actions/runs/48609105975

Security and five of six browser shards passed. The authenticated-social
shard's mandatory bundle check reported Notes at 210.2 KiB gzip versus
the 210 KiB limit. No budget increases or merge. The next revision
removes the redundant response-provenance WeakSet: the default native
fetch adapter guarantees Response.json's tree semantics. Custom transports
default to general cloning (explicit opt-in only for known JSON fixtures).
Offline adapter results remain excluded even for same-identity overlays.
The cache itself retains its weak ownership marker, isolation and expiry.
Re-run the exact benchmark and full release checks.


## Ownership simplification and cold-route bundle blocker

Run 48610016922 reproduced the exact helper's improvements. Large synthetic
copy medians in milliseconds:

| Fixture | Desktop Chromium before/after | Mobile Chromium before/after |
| --- | ---: | ---: |
| 10,000 tasks | 17.96 / 4.20 | 41.50 / 10.38 |
| 10,000 sessions | 14.50 / 3.20 | 33.84 / 7.50 |
| 1,000 full notes | 7.30 / 0.26 | 22.46 / 0.60 |

https://github.com/Vaibh37/Studyos/actions/runs/48610016922

The required Notes bundle still measured 210.2 KiB against the unchanged
210 KiB budget. The next candidate isolates the previously eager public-only
analytics controller, sharing the same route allowlist with the existing
fail-closed event filter. Its local code chunk loads only on allowed public
routes; the SDK still requires explicit browser consent and honors GPC,
revocation, origin/path filtering and URL stripping. Private routes never
mount the controller even when consent exists. Public routes now have one
additional lazy local controller chunk, an explicit trade-off. Preserve the
existing privacy tests and add a real direct workspace visit with consent,
followed by a public visit, plus a static manifest guard. The offline shell
still precaches generated public assets as before. Re-run all release
checks; no performance budget change.
