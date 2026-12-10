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
