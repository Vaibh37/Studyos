import { createStudyReadCache } from "./studyReadCache.js";
import { withDeadline } from "./deadline.js";

export class StudyApiError extends Error {
  constructor(message, { code, status, retryable = false, uncertain = false, cause } = {}) {
    super(message, { cause });
    this.name = "StudyApiError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    // For writes, a missing response does not prove that the server rolled back.
    this.uncertain = uncertain;
  }
}

const NOTE_SUMMARY_PATH = "/api/notes?view=summary";
const calendarLists = new Set(["/api/tasks", "/api/events", "/api/study-sessions"]);
const safeMethod = method => ["GET", "HEAD", "OPTIONS"].includes(method);
const uncertainMessage = message => `${message} The change may have been saved; check the latest data before submitting again.`;

// Only this adapter's native fetch contract guarantees a parsed JSON tree.
// Injected transports retain general clone semantics unless explicitly opted in.
const nativeFetch = (...args) => fetch(...args);

export function createStudyApiClient({
  apiUrl,
  getUser,
  getAppCheckToken,
  fetcher = nativeFetch,
  nativeJson = fetcher === nativeFetch,
  isOnline = () => true,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  cacheOptions,
  offline,
  timeoutMs = 30_000,
  credentialTimeoutMs = 15_000,
}) {
  const studyPaths = new Set([
    "/api/tasks", "/api/subjects", "/api/notes", NOTE_SUMMARY_PATH, "/api/events", "/api/study-sessions",
  ]);
  const studyMutation = /^\/api\/(tasks|subjects|notes|events|study-sessions|account)(?:\/|$)/;
  // Cache loaders below own their freshly parsed JSON; only the cache's
  // independent reader copies leave this client.
  const reads = createStudyReadCache(cacheOptions);
  let tokenFlight = null, generation = 0;

  // A hung credential operation must release the coalesced flight so a later
  // request can try again. Never share credentials across Firebase users.
  function getRequestToken(user) {
    if (!user) return Promise.resolve(null);
    if (tokenFlight?.user === user) return tokenFlight.promise;
    const entry = { user, promise: null };
    entry.promise = withDeadline(() => user.getIdToken(), {
      timeoutMs: credentialTimeoutMs,
      timeoutError: () => new StudyApiError("Sign-in verification took too long. Please try again.", { code: "AUTH_TIMEOUT" }),
    }).finally(() => {
      if (tokenFlight === entry) tokenFlight = null;
    });
    tokenFlight = entry;
    return entry.promise;
  }

  function setStudyDataScope(user) {
    reads.setScope(user);
    if (tokenFlight?.user !== user) tokenFlight = null;
  }

  function invalidateStudyData() { generation++; reads.invalidate(); }

  function assertSameAccount(user) {
    if (getUser() !== user) throw new StudyApiError("Your sign-in changed. Please try again.", { code: "ACCOUNT_CHANGED" });
  }

  async function request(path, options, user) {
    assertSameAccount(user);
    const method = (options.method || "GET").toUpperCase();
    const write = !safeMethod(method);
    let sent = false;

    return withDeadline(async signal => {
      const headers = { ...options.headers };
      if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
      let token, appCheckToken;
      try {
        [token, appCheckToken] = await Promise.all([
          getRequestToken(user),
          withDeadline(() => getAppCheckToken(), {
            signal, timeoutMs: credentialTimeoutMs,
            timeoutError: () => new StudyApiError("Connection verification took too long. Please try again.", { code: "APP_CHECK_TIMEOUT" }),
          }),
        ]);
      } catch (cause) {
        if (signal.aborted) throw signal.reason;
        assertSameAccount(user);
        if (cause instanceof StudyApiError) throw cause;
        throw new StudyApiError("Couldn’t verify your sign-in. Check your connection and try again.", { code: "AUTH_ERROR", cause });
      }
      assertSameAccount(user);
      if (signal.aborted) throw signal.reason;
      if (token) headers.Authorization = `Bearer ${token}`;
      if (appCheckToken) headers["X-Firebase-AppCheck"] = appCheckToken;

      let response;
      try {
        sent = true;
        response = await fetcher(`${apiUrl}${path}`, { ...options, headers, signal });
      } catch (cause) {
        if (signal.aborted) throw signal.reason;
        if (cause?.name === "AbortError") throw cause;
        const offline = !isOnline();
        const message = offline
          ? "You’re offline. Reconnect and try again."
          : "Could not reach StudyOS. Check your connection and try again.";
        throw new StudyApiError(write ? uncertainMessage(message) : message, {
          code: offline ? "OFFLINE" : "NETWORK", cause,
          retryable: !write && !offline && cause instanceof TypeError, uncertain: write,
        });
      }

      const noBody = method === "HEAD" || [204, 205].includes(response.status);
      let data = null;
      if (!noBody) {
        try { data = await response.json(); }
        catch (cause) {
          if (signal.aborted) throw signal.reason;
          assertSameAccount(user);
          if (response.ok) {
            const message = "StudyOS returned an unreadable response. Please try again.";
            throw new StudyApiError(write ? uncertainMessage(message) : message, {
              code: "INVALID_RESPONSE", cause, uncertain: write,
            });
          }
        }
      }
      if (signal.aborted) throw signal.reason;
      assertSameAccount(user);
      if (!response.ok) {
        const status = response.status;
        const fallback = status === 429 ? "Too many requests. Please wait a moment and try again."
          : [502, 503, 504].includes(status) ? "StudyOS is temporarily unavailable. Try again shortly."
          : `Request failed (${status})`;
        const message = typeof data?.message === "string" && data.message.trim()
          ? data.message.trim().slice(0, 300) : fallback;
        const uncertain = write && status >= 500;
        throw new StudyApiError(uncertain ? uncertainMessage(message) : message, {
          code: "HTTP", status, retryable: !write && [502, 503, 504].includes(status), uncertain,
        });
      }
      // A malformed or proxy-generated empty response must never masquerade as
      // an empty library, including direct export and destructive-operation reads.
      if (method === "GET" && studyPaths.has(path.split("?")[0]) && !Array.isArray(data)) {
        throw new StudyApiError("StudyOS returned incomplete study data. Please refresh and try again.", { code: "INVALID_RESPONSE" });
      }
      return data;
    }, {
      signal: options.signal,
      timeoutMs,
      timeoutError: () => new StudyApiError(
        write && sent
          ? uncertainMessage("The request took too long to finish.")
          : "The request took too long. Check your connection and try again.",
        { code: "TIMEOUT", retryable: !write && sent && isOnline(), uncertain: write && sent }
      ),
    });
  }

  async function apiRequest(path, options = {}) {
    const user = getUser();
    setStudyDataScope(user);
    const method = (options.method || "GET").toUpperCase();
    const finishWrite = !safeMethod(method) && studyMutation.test(path) ? reads.beginWrite(user) : null;
    if (finishWrite) generation++;
    try {
      const data = await request(path, options, user);
      if (finishWrite && offline?.enabled(user)) {
        await offline.mutation(user, path, method, data).catch(() => {});
        assertSameAccount(user);
      }
      return data;
    } finally { if (finishWrite) generation++; finishWrite?.(); }
  }

  // Only safe private list reads retry; never repeat a mutation or auth failure.
  async function requestRead(path, user) {
    try { return await request(path, { cache: "no-store" }, user); }
    catch (error) {
      if (!error.retryable || !isOnline()) throw error;
      await sleep(350);
      assertSameAccount(user);
      return request(path, { cache: "no-store" }, user);
    }
  }

  async function prepareOwnedRows(user, path, rows, requestedGeneration) {
    let parsedJson = nativeJson;
    if (offline?.enabled(user) && requestedGeneration === generation) {
      // Even a same-identity return may have been modified by the offline
      // adapter. Never assume its overlay is a native JSON tree.
      parsedJson = false;
      rows = await offline.remember(user,path,rows).catch(() => rows);
      assertSameAccount(user);
    }
    // Older backends may ignore the optional view. Keep bodies out of the
    // analytics cache without mixing the two representations.
    if (path === NOTE_SUMMARY_PATH) rows = rows.map(({ _id, subjectId, subjectName, pinned, createdAt, updatedAt }) =>
      ({ _id, subjectId, subjectName, pinned, createdAt, updatedAt }));
    return parsedJson ? reads.ownParsedJson(rows) : rows;
  }

  function readStudyData(path, { fresh = false, view } = {}) {
    if (!studyPaths.has(path)) throw new Error("Unexpected study data path");
    const user = getUser();
    setStudyDataScope(user);
    const hasOfflineWorkspace = offline?.enabled(user);
    if (hasOfflineWorkspace && !isOnline()) return offline.read(user,path);
    if (view === "calendar" && calendarLists.has(path) && !hasOfflineWorkspace) {
      const calendarPath = path + "?view=calendar";
      return reads.read(user, calendarPath, async () => {
        const rows = await requestRead(calendarPath, user);
        return nativeJson ? reads.ownParsedJson(rows) : rows;
      }, { fresh, fullPath: path });
    }
    return reads.read(user, path, async () => {
      const requestedGeneration = generation;
      const rows = await requestRead(path, user);
      return prepareOwnedRows(user, path, rows, requestedGeneration);
    }, { fresh });
  }

  function readNoteSummaries(options) { return readStudyData(NOTE_SUMMARY_PATH, options); }

  // Cache individual resources, not an additional copy of the entire
  // dashboard. Cache hits and existing in-flight list reads are still reused.
  // On a cold dashboard, all three loaders join a single authenticated GET.
  function readDashboardData(options) {
    return readBundleData({
      tasks: "/api/tasks", sessions: "/api/study-sessions", events: "/api/events",
    }, "/api/dashboard", "dashboard", options);
  }

  // Only a fully cold overview uses the bundle. Partial cache hits do not
  // force the server to retrieve warm or already in-flight resources again.
  function readOverviewData(options) {
    return readBundleData({
      tasks: "/api/tasks", subjects: "/api/subjects",
      sessions: "/api/study-sessions", notes: NOTE_SUMMARY_PATH,
    }, "/api/dashboard/overview", "study overview", options, true);
  }

  async function readBundleData(paths, endpoint, label, { fresh = false } = {}, fullOnly = false) {
    const user = getUser();
    setStudyDataScope(user);
    if (offline?.enabled(user) && !isOnline()) {
      return Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key,path]) =>
        [key,await readStudyData(path,{fresh})])));
    }
    const missing = new Set();
    let flight;
    function load(key) {
      missing.add(key);
      if (!flight) {
        flight = Promise.resolve().then(async () => {
          const readMissing = async () => Object.fromEntries(await Promise.all([...missing].map(async name =>
            [name, await requestRead(paths[name], user)])));
          if (missing.size === 1 || (fullOnly && missing.size !== Object.keys(paths).length)) return readMissing();
          try {
            const result = await requestRead(endpoint, user);
            if (!Object.keys(paths).every(name => Array.isArray(result?.[name]))) {
              throw new StudyApiError("StudyOS returned incomplete " + label + " data. Please refresh and try again.", { code: "INVALID_RESPONSE" });
            }
            return result;
          } catch (error) {
            // Git-based deployment may publish the frontend first. Never
            // fall back on forbidden, revoked, rate-limited or malformed reads.
            if (error.status !== 404) throw error;
            return readMissing();
          }
        });
      }
      return flight.then(result => result[key]);
    }
    const entries = await Promise.all(Object.entries(paths).map(async ([key, path]) =>
      [key, await reads.read(user,path,async () => {
        const requestedGeneration=generation;
        const rows = await load(key);
        return prepareOwnedRows(user, path, rows, requestedGeneration);
      },{fresh})]));
    assertSameAccount(user);
    return Object.fromEntries(entries);
  }

  // Settings is a fresh count-only read. Use the old lists only during a
  // rolling deployment where the new endpoint is genuinely unavailable.
  async function readStudyDataCounts() {
    const user = getUser();
    setStudyDataScope(user);
    const keys = ["tasks", "subjects", "notes", "events", "sessions"];
    try {
      const result = await requestRead("/api/dashboard/counts", user);
      if (!keys.every(key => Number.isSafeInteger(result?.[key]) && result[key] >= 0)) {
        throw new StudyApiError("StudyOS returned incomplete study data counts. Please refresh and try again.", { code: "INVALID_RESPONSE" });
      }
      return Object.fromEntries(keys.map(key => [key, result[key]]));
    } catch (error) {
      if (error.status !== 404) throw error;
      const [tasks, subjects, notes, events, sessions] = await Promise.all([
        "/api/tasks", "/api/subjects", NOTE_SUMMARY_PATH, "/api/events", "/api/study-sessions",
      ].map(path => requestRead(path, user)));
      assertSameAccount(user);
      const deadlines = tasks.filter(task => Boolean(task.dueDate) && !task.completed).length;
      return { tasks: tasks.length, subjects: subjects.length, notes: notes.length,
        events: events.length + deadlines, sessions: sessions.length };
    }
  }

  // Never fall back to a list/delete loop or automatically retry a destructive
  // request. The caller's confirmed Firebase account must still be active.
  async function clearAccountStudyData(user, confirmation) {
    if (!user || confirmation !== "DELETE") throw new StudyApiError("Confirm clearing your study data first.", { code: "CONFIRMATION_REQUIRED" });
    assertSameAccount(user);
    const result = await apiRequest("/api/account/study-data", {
      method: "DELETE", body: JSON.stringify({ confirmation }),
    });
    const keys = ["tasks", "subjects", "notes", "events", "sessions", "flashcardDecks"];
    if (result?.deleted !== true || !keys.every(key => Number.isSafeInteger(result.deletedCounts?.[key]) && result.deletedCounts[key] >= 0)) {
      throw new StudyApiError(uncertainMessage("StudyOS returned an incomplete deletion response."), { code: "INVALID_RESPONSE", uncertain: true });
    }
    return result;
  }

  return { apiRequest, readStudyData, readNoteSummaries, readDashboardData, readOverviewData, readStudyDataCounts, clearAccountStudyData, setStudyDataScope, invalidateStudyData };
}
