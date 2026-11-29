import { withDeadline } from "./deadline.js";

// This adapter preserves the same account-object contract as the web Firebase
// SDK. Credentials are owned by the Android Firebase SDK, not WebView storage.
export function createNativeAuthRuntime(sdk, prepare = async () => {}) {
  let current = null;
  let generation = 0;
  const listeners = new Set();
  const changed = () => new Error("Your sign-in changed. Please sign in again.");
  function apply(raw) {
    if (!raw?.uid) {
      if (current) { current = null; generation++; }
      return current;
    }
    if (current?.uid !== raw.uid) {
      generation++;
      const user = { uid: raw.uid };
      const flights = new Map();
      user.getIdToken = async (forceRefresh = false) => {
        if (current !== user || pending) throw changed();
        const revision = generation;
        const valid = () => current === user && !pending && revision === generation;
        const key = Boolean(forceRefresh);
        let entry = flights.get(key);
        if (!entry || entry.revision !== revision) {
          entry = { revision, promise: null };
          entry.promise = withDeadline(async signal => {
            const before = await sdk.getCurrentUser();
            if (signal.aborted || before.user?.uid !== user.uid || !valid()) throw changed();
            const { token } = await sdk.getIdToken({ forceRefresh: key });
            const after = await sdk.getCurrentUser();
            if (!token || after.user?.uid !== user.uid || !valid()) throw changed();
            return token;
          }, { timeoutMs: 15_000 }).finally(() => {
            if (flights.get(key) === entry) flights.delete(key);
          });
          flights.set(key, entry);
        }
        const token = await entry.promise;
        if (!valid()) throw changed();
        return token;
      };
      current = user;
    }
    // Explicit allowlist: never keep OAuth or Firebase tokens in the user object.
    for (const key of ["displayName", "email", "emailVerified", "isAnonymous", "providerData", "metadata", "phoneNumber", "providerId", "tenantId"]) {
      current[key] = raw[key];
    }
    current.photoURL = raw.photoUrl;
    return current;
  }
  const emit = user => { for (const listener of listeners) listener(user); };
  let eventRevision = 0;
  let pending = null;
  function observe(next, fail) {
    let active = true;
    let handle;
    listeners.add(next);
    (async () => {
      try {
        await prepare();
        if (!active) return;
        handle = await sdk.addListener("authStateChange", ({ user }) => {
          if (!active) return;
          eventRevision++;
          // During explicit login/update/logout, publish only the final result.
          if (!pending) emit(apply(user));
        });
        if (!active) { await handle.remove(); return; }
        const rev = eventRevision;
        const { user } = await sdk.getCurrentUser();
        if (active && rev === eventRevision && !pending) emit(apply(user));
      } catch (error) {
        if (active) fail?.(error);
      }
    })();
    return () => { active = false; listeners.delete(next); void handle?.remove(); };
  }
  async function mutate(action, isSignIn = true) {
    if (pending) throw new Error("Another sign-in operation is in progress.");
    const operation = Symbol();
    generation++;
    pending = operation;
    try {
      if (isSignIn) await prepare(true);
      const result = await action();
      const { user } = await sdk.getCurrentUser();
      const actual = apply(user);
      if (isSignIn && (!actual || result?.user?.uid !== actual.uid)) throw changed();
      emit(actual);
      return { user: actual, additionalUserInfo: result?.additionalUserInfo };
    } catch (error) {
      // Resync even if account creation succeeded but profile update failed.
      try { emit(apply((await sdk.getCurrentUser()).user)); } catch { /* original error */ }
      throw error;
    } finally {
      if (pending === operation) pending = null;
    }
  }
  return {
    get currentUser() { return current; },
    observe,
    loginGoogle: () => mutate(() => sdk.signInWithGoogle({ skipNativeAuth: false })),
    loginEmail: (email, password) => mutate(() => sdk.signInWithEmailAndPassword({ email, password })),
    registerEmail: (email, password, displayName) => mutate(async () => {
      const result = await sdk.createUserWithEmailAndPassword({ email, password });
      if (displayName) await sdk.updateProfile({ displayName });
      return result;
    }),
    signOut: () => mutate(() => sdk.signOut(), false),
  };
}
