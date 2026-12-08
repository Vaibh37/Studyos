// A blocked or stalled open must not hold the shared workspace lock forever
// or prevent online reads/writes from falling back when local storage fails.
export const OFFLINE_STORE = "workspace";

export function createOfflineDatabaseOpener({
  open = () => indexedDB.open("studyos-offline-v1", 1), timeoutMs = 15_000,
} = {}) {
  let database;
  return function openDb() {
    if (database) return database;
    const flight = new Promise((resolve, reject) => {
      let request, settled = false;
      const fail = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      };
      const timer = setTimeout(() => fail(Error("Offline storage took too long to open. Close other StudyOS tabs and try again.")), timeoutMs);
      try { request = open(); }
      catch (error) { fail(error); return; }
      request.onblocked = () => fail(Error("Close other StudyOS tabs before opening offline storage."));
      request.onerror = () => fail(request.error || Error("Could not open offline storage."));
      request.onupgradeneeded = () => {
        if (settled) { request.transaction.abort(); return; }
        request.result.createObjectStore(OFFLINE_STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        // IndexedDB opens cannot be cancelled. Release a late connection
        // instead of letting it leak or replace a newer attempt.
        if (settled) { db.close(); return; }
        settled = true;
        clearTimeout(timer);
        const invalidate = () => { if (database === flight) database = null; };
        db.onversionchange = () => { db.close(); invalidate(); };
        db.onclose = invalidate;
        resolve(db);
      };
    });
    database = flight;
    flight.catch(() => { if (database === flight) database = null; });
    return flight;
  };
}
