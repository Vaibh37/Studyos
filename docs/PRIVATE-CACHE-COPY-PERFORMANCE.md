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
