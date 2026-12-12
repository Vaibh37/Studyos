import { copyParsedJson } from "./copyParsedJson.js";

// A short-lived, in-memory cache for private study lists only. A scope is the
// actual Firebase User instance, never a token string or a global user ID.
export function createStudyReadCache({ ttl = 20_000, now = Date.now, monotonic = () => performance.now(), copyJson = copyParsedJson } = {}) {
  const values = new Map();
  const flights = new Map();
  let scope = null;
  let epoch = 0;
  let scopeEpoch = 0;
  let writes = 0;

  const jsonOwned = new WeakSet();
  // Loaders may mark only a freshly parsed, unmodified JSON tree they own.
  // Offline values and arbitrary injected loaders retain native cloning.
  function ownParsedJson(value) {
    jsonOwned.add(value);
    return value;
  }
  const copy = value => typeof structuredClone === "function"
    ? (jsonOwned.has(value) ? copyJson(value) : structuredClone(value))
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
  async function read(user, path, loadOwned, { fresh = false, fullPath } = {}) {
    setScope(user);
    if (!user) return loadOwned();
    const cached = values.get(path);
    // Expire on either clock: wall time can jump backwards, while the
    // monotonic clock may pause during device sleep on some platforms.
    if (!fresh && !writes && cached && cached.expires > now() &&
      cached.elapsedExpires > monotonic()) return copy(cached.value);
    if (cached) values.delete(path);
    if (!fresh && !writes && fullPath) {
      const full = values.get(fullPath);
      if (full && full.expires > now() && full.elapsedExpires > monotonic()) return copy(full.value);
      const pendingFull = flights.get(fullPath);
      if (pendingFull) return copy(await pendingFull);
    }

    // Requests that started before a mutation must not refill the cache.
    if (writes) return loadOwned();
    const existing = flights.get(path);
    if (existing) return copy(await existing);

    const startEpoch = epoch;
    const flight = Promise.resolve().then(loadOwned).then(value => {
      if (scope === user && epoch === startEpoch && !writes && Array.isArray(value)) {
        values.set(path, { value, expires: now() + ttl, elapsedExpires: monotonic() + ttl });
      }
      return value;
    }).finally(() => {
      if (flights.get(path) === flight) flights.delete(path);
    });
    flights.set(path, flight);
    return copy(await flight);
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

  return { read, setScope, invalidate, beginWrite, ownParsedJson };
}
