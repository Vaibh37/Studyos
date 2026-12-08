const { performance } = require("node:perf_hooks");

// Bounded sliding-window budgets. Expired identities must not accumulate for
// the lifetime of the process, and floods of distinct keys cannot grow forever.
// Use monotonic integer milliseconds for process-local budgets; wall-clock
// corrections must not reset active limits or extend retry delays.
function createSocketRateLimiter(limits = [], { clock = () => Math.floor(performance.now()), maxKeys = 50_000 } = {}) {
  const attemptsByUser = new Map();
  const largestWindow = Math.max(...limits.map(limit => limit.windowMs), 0);
  let nextSweep = 0;

  return key => {
    const now = clock();
    if (now >= nextSweep) {
      for (const [id, attempts] of attemptsByUser) {
        if (now - attempts.at(-1) >= largestWindow) attemptsByUser.delete(id);
      }
      nextSweep = now + largestWindow;
    }
    const previous = attemptsByUser.get(key);
    const recent = previous || [];
    // Compact the existing history in place. Keep insertion order even if
    // the wall clock moves backwards, just as the previous filter did.
    let retained = 0;
    for (let index = 0; index < recent.length; index++) {
      const timestamp = recent[index];
      if (now - timestamp < largestWindow) {
        if (retained !== index) recent[retained] = timestamp;
        retained++;
      }
    }
    recent.length = retained;

    for (const limit of limits) {
      // A narrower window cannot contain more attempts than the largest.
      if (recent.length < limit.max) continue;
      let count = recent.length;
      let first = recent[0];
      if (limit.windowMs !== largestWindow) {
        count = 0;
        for (const timestamp of recent) {
          if (now - timestamp < limit.windowMs) {
            if (count === 0) first = timestamp;
            count++;
            // Only the first matching timestamp and whether the cap is met
            // are needed; no reason to scan newer attempts once it is met.
            if (count >= limit.max) break;
          }
        }
        if (count === 0) first = undefined;
      }
      if (count >= limit.max) {
        attemptsByUser.set(key, recent);
        return { allowed: false, retryAfterMs: Math.max(1, limit.windowMs - (now - first)) };
      }
    }
    // Fail closed for untracked identities at capacity rather than evicting
    // active keys (which would allow attackers to reset an existing budget).
    if (!previous && attemptsByUser.size >= maxKeys) {
      return { allowed: false, retryAfterMs: Math.max(1, nextSweep - now) };
    }
    recent.push(now);
    attemptsByUser.set(key, recent);
    return { allowed: true, retryAfterMs: 0 };
  };
}
module.exports = { createSocketRateLimiter };
