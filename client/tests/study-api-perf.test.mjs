import test from "node:test";
import assert from "node:assert/strict";
import { createStudyApiClient } from "../src/services/studyApiClient.js";
import { copyParsedJson } from "../src/services/copyParsedJson.js";

const tasks = "/api/tasks";
const response = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => value });
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { resolve, reject, promise }; };
const account = (token) => ({ uid: token, getIdToken: async () => token });
function fixture({ fetcher, now, user = account("alice"), isOnline = () => true, cacheOptions, offline, nativeJson = false } = {}) {
  let current = user, calls = [];
  const client = createStudyApiClient({
    apiUrl: "https://example.invalid", getUser: () => current, getAppCheckToken: async () => "app-check",
    fetcher: async (url, options) => {
      calls.push({ path: url.split(".invalid")[1], ...options });
      return fetcher ? fetcher(url, options, calls.length) : response([{ id: calls.length }]);
    },
    isOnline, offline, nativeJson, sleep: async () => {}, cacheOptions: { ttl: 20_000, now, ...cacheOptions },
  });
  return { ...client, calls, changeUser: user => { current = user; client.setStudyDataScope(user); } };
}

test("duplicate study reads share one request, cache results, clone values and include auth/App Check", async () => {
  const f = fixture();
  const [a,b] = await Promise.all([f.readStudyData(tasks), f.readStudyData(tasks)]);
  assert.equal(f.calls.length,1);
  assert.deepEqual(a,b);
  a[0].id = 99;
  assert.deepEqual(await f.readStudyData(tasks), [{id:1}]);
  assert.equal(f.calls[0].headers.Authorization,"Bearer alice");
  assert.equal(f.calls[0].headers["X-Firebase-AppCheck"],"app-check");
  assert.equal(f.calls[0].cache,"no-store");
});

test("Calendar uses separate projections and reuses full snapshots without polluting them", async () => {
  const f = fixture({ fetcher: url => response([{ shape: url.split(".invalid")[1] }]) });
  const calendar = { view: "calendar" };
  const [first, second] = await Promise.all([f.readStudyData(tasks, calendar), f.readStudyData(tasks, calendar)]);
  assert.deepEqual(first, [{ shape: tasks + "?view=calendar" }]);
  assert.deepEqual(second, first);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(await f.readStudyData(tasks), [{ shape: tasks }]);
  f.invalidateStudyData();
  const full = f.readStudyData(tasks);
  assert.deepEqual(await f.readStudyData(tasks, calendar), await full);
  assert.deepEqual(f.calls.map(call => call.path), [tasks + "?view=calendar", tasks, tasks]);
  f.changeUser(account("bob"));
  await f.readStudyData(tasks, calendar);
  assert.equal(f.calls.at(-1).headers.Authorization, "Bearer bob");
});

test("Calendar preserves full online and offline snapshots when offline workspace is enabled", async () => {
  let online = true;
  const stored = [];
  const f = fixture({ isOnline: () => online, offline: {
    enabled: () => true,
    remember: async (_user, path, rows) => { stored.push(path); return rows; },
    read: async (_user, path) => [{ path }],
  } });
  await f.readStudyData(tasks, { view: "calendar" });
  assert.deepEqual(stored, [tasks]);
  assert.equal(f.calls[0].path, tasks);
  online = false;
  assert.deepEqual(await f.readStudyData(tasks, { view: "calendar" }), [{ path: tasks }]);
  assert.equal(f.calls.length, 1);
});

test("cold and coalesced private reads clone only once per consumer, without sharing nested values", async () => {
  // Use the real Response JSON parser: the cache owns each newly parsed value.
  const payload = [{ _id: "private", content: "Lecture notes", subjectId: { _id: "math", name: "Math" } }];
  let clones = 0;
  const f = fixture({ nativeJson: true, fetcher: () => new Response(JSON.stringify(payload)),
    cacheOptions: { copyJson: value => { clones++; return copyParsedJson(value); } } });
  {
    const path = "/api/notes";
    const cold = await f.readStudyData(path);
    assert.equal(clones, 1, "The cold response itself is the private canonical cache value");
    cold[0].content = "Changed by one caller";
    cold[0].subjectId.name = "Changed nested field";
    cold.push({ _id: "unsaved" });
    const warm = await f.readStudyData(path);
    assert.equal(clones, 2);
    assert.deepEqual(warm, payload);
    assert.equal(f.calls.length, 1);

    const pair = await Promise.all([f.readStudyData(path, { fresh: true }), f.readStudyData(path)]);
    assert.equal(clones, 4, "Two simultaneous consumers need two clones, not three");
    assert.equal(f.calls.length, 2);
    pair[0][0].subjectId._id = "changed";
    pair[0].pop();
    assert.deepEqual(pair[1], payload);
    pair[1][0].content = "peer change";
    assert.deepEqual(await f.readStudyData(path), payload);
    assert.equal(clones, 5);
  }
});

test("JSON clone fallback still isolates nested cached responses and coalesced consumers", async () => {
  const payload = [{ _id: "private", subjectId: { _id: "math" } }];
  const f = fixture({ nativeJson: true, fetcher: () => new Response(JSON.stringify(payload)) });
  const originalClone = globalThis.structuredClone;
  globalThis.structuredClone = undefined;
  try {
    const [first, second] = await Promise.all([f.readStudyData(tasks), f.readStudyData(tasks)]);
    first[0].subjectId._id = "changed";
    assert.deepEqual(second, payload);
    second.length = 0;
    assert.deepEqual(await f.readStudyData(tasks), payload);
    assert.equal(f.calls.length, 1);
  } finally { globalThis.structuredClone = originalClone; }
});

test("manual refresh, expiration, reconnect invalidation and standard reads bypass reuse", async () => {
  let now=0;
  const f=fixture({now:()=>now});
  await f.readStudyData(tasks);
  await f.readStudyData(tasks,{fresh:true});
  assert.equal(f.calls.length,2);
  assert.deepEqual(await f.readStudyData(tasks),[{id:2}]);
  now=20_001;
  assert.deepEqual(await f.readStudyData(tasks),[{id:3}]);
  f.invalidateStudyData();
  assert.deepEqual(await f.readStudyData(tasks),[{id:4}]);
  await f.apiRequest(tasks);await f.apiRequest(tasks);
  assert.equal(f.calls.length,6);
  assert.throws(()=>f.readStudyData("/api/security/me"),/Unexpected/);
});

test("write invalidates related study data even when the request fails", async () => {
  const f=fixture({fetcher:(_u,o,n)=>o.method==="PATCH"?response({message:"write failed"},500):response([{id:n}])});
  await f.readStudyData(tasks);await f.readStudyData("/api/subjects");
  await assert.rejects(f.apiRequest(tasks+"/1",{method:"PATCH",body:"{}"}),/write failed/);
  assert.deepEqual(await f.readStudyData(tasks),[{id:4}]);
  assert.deepEqual(await f.readStudyData("/api/subjects"),[{id:5}]);
});

test("confirmed account study reset sends one scoped DELETE and invalidates cached lists", async () => {
  const user = account("alice");
  const receipt = { deleted: true, deletedCounts: { tasks: 1, subjects: 2, notes: 256, events: 3, sessions: 4, flashcardDecks: 5 } };
  const f = fixture({ user, fetcher: (_url, options, n) => options.method === "DELETE" ? response(receipt) : response([{ id: n }]) });
  await f.readStudyData(tasks);
  await assert.rejects(f.clearAccountStudyData(user, "delete"), error => error.code === "CONFIRMATION_REQUIRED");
  await assert.rejects(f.clearAccountStudyData(account("bob"), "DELETE"), error => error.code === "ACCOUNT_CHANGED");
  assert.equal(f.calls.length, 1);
  assert.deepEqual(await f.clearAccountStudyData(user, "DELETE"), receipt);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].path, "/api/account/study-data");
  assert.equal(f.calls[1].method, "DELETE");
  assert.equal(f.calls[1].headers.Authorization, "Bearer alice");
  assert.deepEqual(JSON.parse(f.calls[1].body), { confirmation: "DELETE" });
  assert.deepEqual(await f.readStudyData(tasks), [{ id: 3 }], "Reset invalidates the cached list");
});

test("account study reset never retries or falls back, and rejects incomplete acknowledgements", async () => {
  const user = account("alice");
  for (const [status, body] of [[404, {}], [429, {}], [503, {}], [200, { deleted: true }]]) {
    const f = fixture({ user, fetcher: () => response(body, status) });
    await assert.rejects(f.clearAccountStudyData(user, "DELETE"), error => status === 200
      ? error.code === "INVALID_RESPONSE" && error.uncertain : error.status === status);
    assert.equal(f.calls.length, 1, "No destructive replay or list/delete fallback");
  }
  const token = deferred(), started = deferred();
  const originalUser = { uid: "alice", getIdToken: () => { started.resolve(); return token.promise; } };
  const f = fixture({ user: originalUser });
  const pending = f.clearAccountStudyData(originalUser, "DELETE");
  await started.promise;
  f.changeUser(account("bob"));
  token.resolve("alice");
  await assert.rejects(pending, error => error.code === "ACCOUNT_CHANGED");
  assert.equal(f.calls.length, 0, "A changed account cannot send a reset");
});

test("an old in-flight GET cannot repopulate cache after a write", async () => {
  const old=deferred(), started=deferred();
  const f=fixture({fetcher:(_u,o,n)=>{if(n===1){started.resolve();return old.promise;}return response(o.method==="PATCH"?{_id:"1"}:[{id:n}])}});
  const first=f.readStudyData(tasks);
  await started.promise;
  await f.apiRequest(tasks+"/1",{method:"PATCH",body:"{}"});
  assert.deepEqual(await f.readStudyData(tasks),[{id:3}]);
  old.resolve(response([{id:1}]));
  assert.deepEqual(await first,[{id:1}]);
  assert.deepEqual(await f.readStudyData(tasks),[{id:3}]);
});

test("reads during a write do not leave a stale cached value", async () => {
  const finish=deferred(), started=deferred();
  const f=fixture({fetcher:(_u,o,n)=>o.method==="PATCH"?(started.resolve(),finish.promise):response([{id:n}])});
  await f.readStudyData(tasks);
  const write=f.apiRequest(tasks+"/1",{method:"PATCH",body:"{}"});
  await started.promise;
  assert.deepEqual(await f.readStudyData(tasks),[{id:3}]);
  finish.resolve(response({_id:"1"}));await write;
  assert.deepEqual(await f.readStudyData(tasks),[{id:4}]);
});

test("account switch isolates tokens and cache, rejecting old in-flight requests", async () => {
  const token=deferred(), tokenStarted=deferred();
  const old={uid:"old",getIdToken:()=>{tokenStarted.resolve();return token.promise}};
  const f=fixture({user:old});
  const first=f.readStudyData(tasks);
  const rejected=assert.rejects(first,/sign-in changed/);
  await tokenStarted.promise;
  f.changeUser(account("bob"));
  assert.deepEqual(await f.readStudyData(tasks),[{id:1}]);
  token.resolve("old");
  await rejected;
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].headers.Authorization,"Bearer bob");
  f.changeUser(null);
  await f.readStudyData(tasks);await f.readStudyData(tasks);
  assert.equal(f.calls.length,3);
  assert.equal(f.calls[1].headers.Authorization,undefined);
});

test("account switch after fetch discards the response and leaves new account cache intact", async () => {
  const old=deferred(), started=deferred();
  const f=fixture({fetcher:(_u,_o,n)=>{if(n===1){started.resolve();return old.promise;}return response([{id:n}])}});
  const first=f.readStudyData(tasks), rejected=assert.rejects(first,/sign-in changed/);
  await started.promise;
  f.changeUser(account("bob"));
  assert.deepEqual(await f.readStudyData(tasks),[{id:2}]);
  old.resolve(response([{id:1}]));
  await rejected;
  assert.deepEqual(await f.readStudyData(tasks),[{id:2}]);
});

test("only safe private reads retry transient server/network failures; mutations and auth errors do not", async () => {
  const f=fixture({fetcher:(_u,_o,n)=>n===1?response({},503):response([{id:n}])});
  assert.deepEqual(await f.readStudyData(tasks),[{id:2}]);
  assert.equal(f.calls.length,2);
  const n=fixture({fetcher:(_u,_o,k)=>{if(k===1)throw new TypeError("network");return response([])}});
  await n.readStudyData(tasks);assert.equal(n.calls.length,2);
  const auth=fixture({fetcher:()=>response({message:"unauthorized"},401)});
  await assert.rejects(auth.readStudyData(tasks),/unauthorized/);assert.equal(auth.calls.length,1);
  const write=fixture({fetcher:()=>response({message:"unavailable"},503)});
  await assert.rejects(write.apiRequest(tasks,{method:"POST",body:"{}"}),/unavailable/);assert.equal(write.calls.length,1);
  const offline=fixture({fetcher:()=>{throw new TypeError("network")},isOnline:()=>false});
  await assert.rejects(offline.readStudyData(tasks),/offline/);assert.equal(offline.calls.length,1);
});

test("errors and malformed data are never cached", async () => {
  const f=fixture({fetcher:(_u,_o,n)=>n===1?response({message:"bad"},400):n===2?response(null):response([{id:n}])});
  await assert.rejects(f.readStudyData(tasks),/bad/);
  await assert.rejects(f.readStudyData(tasks),/incomplete study data/);
  assert.deepEqual(await f.readStudyData(tasks),[{id:3}]);
});

const bundle = marker => ({
  tasks: [{ id: marker + "-task" }],
  sessions: [{ id: marker + "-session" }],
  events: [{ id: marker + "-event" }],
});

test("cold Dashboard uses one authenticated request and populates all three existing list caches", async () => {
  const f = fixture({ fetcher: () => response(bundle("first")) });
  const [a, b] = await Promise.all([f.readDashboardData(), f.readDashboardData()]);
  assert.deepEqual(a, bundle("first"));
  assert.deepEqual(a, b);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].path, "/api/dashboard");
  assert.equal(f.calls[0].headers.Authorization, "Bearer alice");
  assert.equal(f.calls[0].headers["X-Firebase-AppCheck"], "app-check");
  assert.equal(f.calls[0].cache, "no-store");
  a.tasks[0].id = "changed";
  assert.deepEqual(await f.readStudyData(tasks), bundle("first").tasks);
  assert.deepEqual(await f.readStudyData("/api/study-sessions"), bundle("first").sessions);
  assert.deepEqual(await f.readStudyData("/api/events"), bundle("first").events);
  assert.equal(f.calls.length, 1);
  await f.readDashboardData({ fresh: true });
  assert.equal(f.calls.length, 2);
});

test("cold bundled Dashboard clones each returned list once per caller", async () => {
  const expected = bundle("cold");
  let clones = 0;
  const f = fixture({ nativeJson: true, fetcher: () => new Response(JSON.stringify(expected)),
    cacheOptions: { copyJson: value => { clones++; return copyParsedJson(value); } } });
  {
    const first = await f.readDashboardData();
    assert.deepEqual(first, expected);
    assert.equal(clones, 3, "One independent copy of each list, not two");
    first.sessions[0].id = "changed";
    const second = await f.readDashboardData();
    assert.deepEqual(second, expected);
    assert.equal(clones, 6);
    assert.equal(f.calls.length, 1);
  }
});

test("Dashboard reuses warm resources and requests only the remaining cold list when possible", async () => {
  const f = fixture({ fetcher: url => response([{ id: url.split(".invalid")[1] }]) });
  await f.readStudyData(tasks);
  await f.readStudyData("/api/study-sessions");
  const result = await f.readDashboardData();
  assert.deepEqual(result.events, [{id: "/api/events"}]);
  assert.deepEqual(f.calls.map(call => call.path), [tasks, "/api/study-sessions", "/api/events"]);
});

test("Dashboard rolls back safely to legacy reads only if the new route is not deployed", async () => {
  const f = fixture({ fetcher: url => {
    const path = url.split(".invalid")[1];
    return path === "/api/dashboard" ? response({message: "Missing"}, 404) : response([{id:path}]);
  } });
  assert.deepEqual(await f.readDashboardData(), {
    tasks: [{id: tasks}], sessions: [{id: "/api/study-sessions"}], events: [{id: "/api/events"}],
  });
  assert.equal(f.calls.length, 4);
  for (const status of [401, 403, 429]) {
    const denied = fixture({ fetcher: () => response({message: "Denied"}, status) });
    await assert.rejects(denied.readDashboardData(), /Denied/);
    assert.equal(denied.calls.length, 1, "Never bypass a rejection using legacy endpoints");
  }
});

test("malformed bundle never enters the cache and an account switch rejects old bundle results", async () => {
  const malformed = fixture({ fetcher: () => response({ tasks: [] }) });
  await assert.rejects(malformed.readDashboardData(), /incomplete dashboard data/);
  await assert.rejects(malformed.readDashboardData(), /incomplete dashboard data/);
  assert.equal(malformed.calls.length, 2);
  const old = deferred(), started = deferred();
  const f = fixture({fetcher: (_u,_o,n) => {
    if(n===1) {started.resolve(); return old.promise;}
    return response(bundle("bob"));
  }});
  const first = f.readDashboardData(), rejected = assert.rejects(first, /sign-in changed/);
  await started.promise;
  f.changeUser(account("bob"));
  assert.deepEqual(await f.readDashboardData(), bundle("bob"));
  old.resolve(response(bundle("alice")));
  await rejected;
  assert.deepEqual(await f.readStudyData(tasks), bundle("bob").tasks);
});

test("an older Dashboard bundle cannot repopulate any list cache after a mutation", async () => {
  const old = deferred(), started = deferred();
  const f = fixture({fetcher: (_u,o,n) => {
    if(n===1) { started.resolve(); return old.promise; }
    return o.method === "PATCH" ? response({id:"write"}) : response(bundle("new"));
  }});
  const before = f.readDashboardData();
  await started.promise;
  await f.apiRequest(tasks + "/1", {method:"PATCH",body:"{}"});
  assert.deepEqual(await f.readDashboardData(), bundle("new"));
  old.resolve(response(bundle("old")));
  assert.deepEqual(await before, bundle("old"));
  assert.deepEqual(await f.readDashboardData(), bundle("new"));
  assert.equal(f.calls.length,3);
});

test("Dashboard retries a transient error as one bundle, not three separate requests", async () => {
  const f = fixture({ fetcher: (_u,_o,n) => n === 1 ? response({},503) : response(bundle("retry")) });
  assert.deepEqual(await f.readDashboardData(), bundle("retry"));
  assert.deepEqual(f.calls.map(call => call.path), ["/api/dashboard","/api/dashboard"]);
});

test("note metadata coalesces independently of the full library and strips bodies on an older backend", async () => {
  const metadata = { _id: "note", subjectId: "subject", subjectName: "Math", pinned: true,
    createdAt: "2026-11-01", updatedAt: "2026-11-30" };
  let full = { ...metadata, title: "Private title", content: "Private note body", userId: "alice", __v: 1 };
  // Legacy servers ignore the summary flag and send the complete note.
  const f = fixture({ fetcher: (_url, opts) => opts.method === "PUT" ? response(full) : response([full]) });
  const [first, second] = await Promise.all([f.readNoteSummaries(), f.readNoteSummaries()]);
  assert.deepEqual(first, [metadata]);
  assert.deepEqual(second, [metadata]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].path, "/api/notes?view=summary");
  assert.equal(f.calls[0].headers.Authorization, "Bearer alice");
  assert.equal(f.calls[0].cache, "no-store");
  first[0].subjectName = "changed";
  assert.deepEqual(await f.readNoteSummaries(), [metadata]);
  assert.deepEqual(await f.readStudyData("/api/notes"), [full]);
  assert.equal(f.calls.length, 2, "Metadata must never fill the editor's full-note cache");
  full = {...full, pinned: false, content: "Updated body"};
  await f.apiRequest("/api/notes/note", { method: "PUT", body: "{}" });
  assert.deepEqual(await f.readNoteSummaries(), [{...metadata, pinned: false}]);
  assert.deepEqual(await f.readStudyData("/api/notes"), [full]);
  assert.equal(f.calls.length, 5, "Writes invalidate both cached representations");
  f.changeUser(account("bob"));
  full = {...full, _id: "bob-note", userId: "bob"};
  assert.deepEqual(await f.readNoteSummaries(), [{...metadata, pinned: false, _id: "bob-note"}]);
  assert.equal(f.calls.at(-1).headers.Authorization, "Bearer bob");
  const bad = fixture({ fetcher: () => response({}) });
  await assert.rejects(bad.readNoteSummaries(), /incomplete study data/);
  await assert.rejects(bad.readNoteSummaries(), /incomplete study data/);
  assert.equal(bad.calls.length, 2);
});

const counts = { tasks: 4, subjects: 2, notes: 101, events: 3, sessions: 5 };
const countsPath = "/api/dashboard/counts";
test("Settings counts use one fresh authenticated request without loading private lists", async () => {
  const f = fixture({ fetcher: () => response({ ...counts, unrelated: "ignored" }) });
  assert.deepEqual(await f.readStudyDataCounts(), counts);
  assert.deepEqual(await f.readStudyDataCounts(), counts);
  assert.deepEqual(f.calls.map(call => call.path), [countsPath, countsPath]);
  assert(f.calls.every(call => call.cache === "no-store" &&
    call.headers.Authorization === "Bearer alice" && call.headers["X-Firebase-AppCheck"] === "app-check"));
});

test("Settings counts fall back on 404 only and preserve the calendar pending-deadline total", async () => {
  const data = {
    "/api/tasks": [{ dueDate: "2026-12-01" }, { dueDate: "" }, { dueDate: "2026-12-01", completed: true }, { dueDate: "2026-12-02", completed: false }],
    "/api/subjects": [{}, {}], "/api/notes?view=summary": Array(101).fill({}), "/api/events": [{}], "/api/study-sessions": Array(5).fill({}),
  };
  const f = fixture({ fetcher: url => {
    const path = url.split(".invalid")[1];
    return path === countsPath ? response({}, 404) : response(data[path]);
  } });
  assert.deepEqual(await f.readStudyDataCounts(), counts);
  assert.deepEqual(f.calls.map(call => call.path), [countsPath, ...Object.keys(data)]);
  for (const status of [401, 403, 429, 500]) {
    const denied = fixture({ fetcher: () => response({ message: "Denied" }, status) });
    await assert.rejects(denied.readStudyDataCounts(), /Denied/);
    assert.equal(denied.calls.length, 1);
  }
  for (const invalid of [{}, { ...counts, events: -1 }, { ...counts, notes: "101" }, { ...counts, sessions: 1.5 }]) {
    const malformed = fixture({ fetcher: () => response(invalid) });
    await assert.rejects(malformed.readStudyDataCounts(), /incomplete study data counts/);
    assert.equal(malformed.calls.length, 1);
  }
});

test("Settings discards counts and does not fall back across an account change", async () => {
  for (const status of [200, 404]) {
    const old = deferred(), started = deferred();
    const f = fixture({ fetcher: (_u, _o, n) => {
      if (n === 1) { started.resolve(); return old.promise; }
      return response({ ...counts, notes: 1 });
    } });
    const first = f.readStudyDataCounts(), rejected = assert.rejects(first, /sign-in changed/);
    await started.promise;
    f.changeUser(account("bob"));
    assert.equal((await f.readStudyDataCounts()).notes, 1);
    old.resolve(response(counts, status));
    await rejected;
    assert.deepEqual(f.calls.map(call => [call.path, call.headers.Authorization]), [
      [countsPath, "Bearer alice"], [countsPath, "Bearer bob"],
    ]);
  }
});

const overviewPaths = { tasks: "/api/tasks", subjects: "/api/subjects",
  sessions: "/api/study-sessions", notes: "/api/notes?view=summary" };
const overviewPath = "/api/dashboard/overview";
const overview = marker => ({
  tasks: [{ id: marker + "-task" }], subjects: [{ id: marker + "-subject" }],
  sessions: [{ id: marker + "-session" }], notes: [{
    _id: marker + "-note", subjectId: null, subjectName: "", pinned: false,
    createdAt: "2026-12-01", updatedAt: "2026-12-01"
  }]
});
test("cold analytics pages make one authenticated request instead of four, with identical results", async t => {
  const data = overview("alice");
  const get = path => path === overviewPath ? data :
    data[Object.keys(overviewPaths).find(key => overviewPaths[key] === path)];
  const make = () => fixture({ fetcher: url => response(get(url.split(".invalid")[1])) });
  const baseline = make(), candidate = make();
  const old = Object.fromEntries(await Promise.all(Object.entries(overviewPaths).map(async ([key,path]) =>
    [key, await baseline.readStudyData(path)])));
  const next = await candidate.readOverviewData();
  assert.deepEqual(next, old);
  assert.deepEqual(next, data);
  assert.equal(baseline.calls.length, 4);
  assert.deepEqual(candidate.calls.map(call => call.path), [overviewPath]);
  assert.equal(candidate.calls[0].headers.Authorization, "Bearer alice");
  assert.equal(candidate.calls[0].headers["X-Firebase-AppCheck"], "app-check");
  assert.equal(candidate.calls[0].cache, "no-store");
  next.tasks[0].id = "changed";
  assert.deepEqual(await candidate.readOverviewData(), data);
  assert.equal(candidate.calls.length, 1);
  await candidate.readOverviewData({ fresh: true });
  assert.equal(candidate.calls.length, 2);
  t.diagnostic("Cold analytics private-data HTTP requests: 4 -> 1 (75% reduction; mocked transport, not elapsed time)");
});
test("partial overview reads only missing resources, not the complete bundle", async () => {
  const data = overview("alice");
  const f = fixture({ fetcher: url => response(data[Object.keys(overviewPaths).find(key => overviewPaths[key] === url.split(".invalid")[1])]) });
  await f.readStudyData(tasks);
  await f.readStudyData("/api/subjects");
  assert.deepEqual(await f.readOverviewData(), data);
  assert.deepEqual(f.calls.map(call => call.path).sort(), Object.values(overviewPaths).sort());
});
test("overview fallback on 404 only; malformed and denied results never enter the cache", async () => {
  const data = overview("alice");
  const fallback = fixture({ fetcher: url => {
    const path = url.split(".invalid")[1];
    return path === overviewPath ? response({},404) :
      response(data[Object.keys(overviewPaths).find(key => overviewPaths[key] === path)]);
  } });
  assert.deepEqual(await fallback.readOverviewData(), data);
  assert.equal(fallback.calls.length, 5);
  for (const status of [401, 403, 429, 500]) {
    const f = fixture({ fetcher: () => response({message:"Denied"},status) });
    await assert.rejects(f.readOverviewData(), /Denied/);
    assert.equal(f.calls.length, 1);
  }
  const f = fixture({ fetcher: () => response({tasks:[]}) });
  await assert.rejects(f.readOverviewData(), /incomplete study overview data/);
  await assert.rejects(f.readOverviewData(), /incomplete study overview data/);
  assert.equal(f.calls.length, 2);
});
test("overview excludes note bodies and isolates editor caches and account changes", async () => {
  const data = overview("alice");
  const fullNote = {...data.notes[0], title:"private title", content:"private body"};
  const f = fixture({ fetcher: url => response(url.endsWith(overviewPath) ? {...data, notes:[fullNote]} : [fullNote]) });
  assert.deepEqual(await f.readOverviewData(), data);
  assert.deepEqual(await f.readStudyData("/api/notes"), [fullNote]);
  assert.equal(f.calls.length, 2);
  const old = deferred(), started = deferred();
  const switcher = fixture({fetcher: (_url,_opts,n) => {
    if (n === 1) { started.resolve(); return old.promise; }
    return response(overview("bob"));
  }});
  const first = switcher.readOverviewData(), rejected = assert.rejects(first, /sign-in changed/);
  await started.promise;
  switcher.changeUser(account("bob"));
  assert.deepEqual(await switcher.readOverviewData(), overview("bob"));
  old.resolve(response(data)); await rejected;
  assert.deepEqual(await switcher.readOverviewData(), overview("bob"));
});
test("overview reads invalidate on mutation and respect opt-in offline snapshots", async () => {
  const data = overview("alice");
  const f = fixture({ fetcher: (_url,opts,n) => opts.method === "PATCH" ? response({id:"saved"}) : response(overview(n === 1 ? "old" : "new")) });
  await f.readOverviewData();
  await f.apiRequest(tasks + "/1", {method:"PATCH",body:"{}"});
  assert.deepEqual(await f.readOverviewData(), overview("new"));
  assert.equal(f.calls.length, 3);
  let requests = 0;
  const user = account("alice");
  const local = createStudyApiClient({
    apiUrl:"https://example.invalid", getUser:()=>user, getAppCheckToken:async()=>null,
    isOnline:()=>false, fetcher:async()=>{requests++;throw Error("unexpected network")},
    offline:{ enabled:()=>true, read:async(_user,path)=>data[Object.keys(overviewPaths).find(key=>overviewPaths[key]===path)] }
  });
  assert.deepEqual(await local.readOverviewData(), data);
  assert.equal(requests, 0);
});


test("native JSON cache copies preserve special keys, nested isolation and exact numeric values", async () => {
  const body = '[{"_id":"fixture","__proto__":{"owned":true},"constructor":{"x":2},"negativeZero":-0,"overflow":1e400,"nested":[null,{"name":"keep"}]}]';
  const expected = JSON.parse(body);
  const f = fixture({ nativeJson: true, fetcher: () => new Response(body) });
  const [first, second] = await Promise.all([f.readStudyData(tasks), f.readStudyData(tasks)]);
  assert.deepEqual(first, structuredClone(expected));
  assert.deepEqual(second, expected);
  assert.equal(Object.getPrototypeOf(first[0]), Object.prototype);
  assert.equal(Object.hasOwn(first[0], "__proto__"), true);
  assert.equal(({}).owned, undefined);
  first[0].__proto__.owned = false;
  first[0].nested[1].name = "changed";
  assert.deepEqual(await f.readStudyData(tasks), expected);
  assert.deepEqual(second, expected);
  assert(Object.is(second[0].negativeZero, -0));
  assert.equal(second[0].overflow, Infinity);
});

test("offline overlays and injected non-JSON data retain full structured-clone behavior", async () => {
  const shared = { x: 1 };
  const row = { _id: "fixture", left: shared, right: shared, date: new Date(0) };
  row.self = row;
  const copyJson = () => { throw Error("Unexpected JSON copy of non-JSON graph"); };
  const custom = fixture({ fetcher: () => response([row]), cacheOptions: { copyJson } });
  const a = await custom.readStudyData(tasks);
  assert.equal(a[0].self, a[0]);
  assert.equal(a[0].left, a[0].right);
  assert(a[0].date instanceof Date);
  a[0].left.x = 5;
  assert.equal((await custom.readStudyData(tasks))[0].left.x, 1);
  const offline = fixture({ nativeJson: true, fetcher: () => new Response('[{"_id":"offline"}]'), cacheOptions: { copyJson },
    offline: { enabled: () => true, remember: async (_user, _path, rows) => {
      // The same object identity can acquire richer offline state.
      rows[0].date = new Date(0);
      rows[0].self = rows[0];
      return rows;
    } } });
  const b = await offline.readStudyData(tasks);
  assert(b[0].date instanceof Date);
  assert.equal(b[0].self, b[0]);
});

test("native overview note metadata is independently copied without leaking note bodies", async () => {
  const data = overview("alice");
  data.notes[0].content = "Never retain this on the metadata path";
  let clones = 0;
  const f = fixture({ nativeJson: true, fetcher: () => new Response(JSON.stringify(data)),
    cacheOptions: { copyJson: value => { clones++; return copyParsedJson(value); } } });
  const first = await f.readOverviewData();
  assert.equal(clones, 4);
  assert.equal(first.notes[0].content, undefined);
  first.notes[0].subjectName = "changed";
  const second = await f.readNoteSummaries();
  assert.equal(clones, 5);
  assert.equal(second[0].subjectName, "");
  assert.equal(second[0].content, undefined);
  assert.equal(f.calls.length, 1);
});


test("default fetch transport uses owned JSON copies without inspecting response provenance per row", async () => {
  const originalFetch = globalThis.fetch;
  let copies = 0;
  globalThis.fetch = async () => new Response('[{"_id":"fixture","nested":{"x":1}}]');
  try {
    const client = createStudyApiClient({
      apiUrl: "https://example.invalid", getUser: () => user,
      getAppCheckToken: async () => "synthetic-app-check",
      cacheOptions: { copyJson: rows => { copies++; return copyParsedJson(rows); } },
    });
    const user = account("alice");
    const first = await client.readStudyData(tasks);
    first[0].nested.x = 9;
    assert.deepEqual(await client.readStudyData(tasks), [{ _id: "fixture", nested: { x: 1 } }]);
    assert.equal(copies, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("preserve deeply nested JSON and special keys across cache copies", async () => {
  const { copyParsedJson } = await import("../src/services/copyParsedJson.js");
  const leaf = JSON.parse('{"__proto__":{"private":true},"value":[1,2]}');
  let root = leaf; for (let i = 0; i < 30; i++) root = { next: root };
  let clone = copyParsedJson(root); for (let i = 0; i < 30; i++) clone = clone.next;
  assert.equal(Object.hasOwn(clone, "__proto__"), true); assert.equal(clone.__proto__.private, true);
  clone.value.push(3); assert.deepEqual(leaf.value, [1,2]); assert.equal(Object.prototype.private, undefined);
});
