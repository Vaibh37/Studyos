// A short-lived, in-memory cache for private study lists only. A scope is the
// actual Firebase User instance, never a token string or a global user ID.
export function createStudyReadCache({ ttl = 20_000, previewAge = 120_000, now = Date.now, monotonic = () => performance.now() } = {}) {
  const values = new Map();
  const flights = new Map();
  let scope = null;
  let epoch = 0;
  let scopeEpoch = 0;
  let writes = 0;

  const copy = value => typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));

  function invalidate() {
    epoch++;
    values.clear();
    flights.clear();
  }

  function setScope(next) {
    if (scope === next) return;
    scope = next;
    scopeEpoch++;
    writes = 0;
    invalidate();
  }

  // Loaders transfer ownership of freshly parsed API responses to this
  // private cache. Never expose the canonical value to a reader: both
  // in-flight followers and cache hits receive their own deep copy.
  // Preview copies are never authoritative reads. They may only be used
  // for explicitly labelled, non-editable UI while the normal read runs.
  function canPreview(user) { return Boolean(user && scope === user && !writes); }
  function peek(user, path) {
    if (!canPreview(user)) return null;
    const cached = values.get(path);
    if (!cached) return null;
    const age = now() - cached.created;
    const elapsed = monotonic() - cached.elapsedCreated;
    if (age < 0 || elapsed < 0 || age > previewAge || elapsed > previewAge) return null;
    return copy(cached.value);
  }

  async function read(user, path, loadOwned, { fresh = false, prime = false } = {}) {
    setScope(user);
    if (!user) return loadOwned();
    const deliver = value => prime ? undefined : copy(value);
    const cached = values.get(path);
    // Expire on either clock: wall time can jump backwards, while the
    // monotonic clock may pause during device sleep on some platforms.
    if (!fresh && !writes && cached && cached.expires > now() &&
      cached.elapsedExpires > monotonic()) return deliver(cached.value);
    if (cached) values.delete(path);

    // Requests that started before a mutation must not refill the cache.
    if (writes) return loadOwned();
    const existing = flights.get(path);
    if (existing) return deliver(await existing);

    const startEpoch = epoch;
    const flight = Promise.resolve().then(loadOwned).then(value => {
      if (scope === user && epoch === startEpoch && !writes && Array.isArray(value)) {
        const created = now(), elapsedCreated = monotonic();
        values.set(path, { value, created, elapsedCreated, expires: created + ttl, elapsedExpires: elapsedCreated + ttl });
      }
      return value;
    }).finally(() => {
      if (flights.get(path) === flight) flights.delete(path);
    });
    flights.set(path, flight);
    return deliver(await flight);
  }

  function beginWrite(user) {
    setScope(user);
    const startScope = scopeEpoch;
    writes++;
    invalidate();
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      if (startScope !== scopeEpoch) return;
      writes = Math.max(0, writes - 1);
      invalidate();
    };
  }

  return { read, peek, canPreview, setScope, invalidate, beginWrite };
}
