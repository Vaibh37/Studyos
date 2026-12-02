// A bounded pool runs each account's sequential journey at most once.
// On the first failure, stop admitting journeys and wait for those already
// running so teardown never races pending requests.
export async function runPool(items, concurrency, visit) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw Error("Invalid concurrency");
  let next = 0, failure;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failure && next < items.length) {
      const index = next++;
      try { await visit(items[index], index); }
      catch (error) { failure ??= error; }
    }
  }));
  if (failure) throw failure;
}

// Nearest-rank percentiles; error samples count as failures but do not pollute
// successful response latency. A partial or failed stage is never a pass.
export function summarize(samples, elapsedMs) {
  const sorted = samples.filter(s => s.ok).map(s => s.ms).sort((a, b) => a - b);
  const round = n => Math.round(n * 100) / 100;
  const percentile = p => sorted.length ? round(sorted[Math.ceil(p * sorted.length) - 1]) : null;
  const statuses = {};
  for (const { status } of samples) statuses[status] = (statuses[status] || 0) + 1;
  return {
    attempted: samples.length,
    succeeded: sorted.length,
    failed: samples.length - sorted.length,
    statuses,
    elapsedMs: round(elapsedMs),
    successfulRequestsPerSecond: elapsedMs > 0 ? round(sorted.length * 1000 / elapsedMs) : 0,
    p50Ms: percentile(0.50),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
  };
}
