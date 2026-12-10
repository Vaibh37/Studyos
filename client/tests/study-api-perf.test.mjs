import test from "node:test";
import assert from "node:assert/strict";
import { createStudyApiClient } from "../src/services/studyApiClient.js";

const tasks = "/api/tasks";
const response = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => value });
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { resolve, reject, promise }; };
const account = (token) => ({ uid: token, getIdToken: async () => token });
function fixture({ fetcher, now, user = account("alice"), isOnline = () => true } = {}) {
  let current = user, calls = [];
  const client = createStudyApiClient({
    apiUrl: "https://example.invalid", getUser: () => current, getAppCheckToken: async () => "app-check",
    fetcher: async (url, options) => {
      calls.push({ path: url.split(".invalid")[1], ...options });
      return fetcher ? fetcher(url, options, calls.length) : response([{ id: calls.length }]);
    },
    isOnline, sleep: async () => {}, cacheOptions: { ttl: 20_000, now },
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

test("cold and coalesced private reads clone only once per consumer, without sharing nested values", async () => {
  // Use the real Response JSON parser: the cache owns each newly parsed value.
  const payload = [{ _id: "private", content: "Lecture notes", subjectId: { _id: "math", name: "Math" } }];
  const f = fixture({ fetcher: () => new Response(JSON.stringify(payload)) });
  const originalClone = globalThis.structuredClone;
  let clones = 0;
  globalThis.structuredClone = value => { clones++; return originalClone(value); };
  try {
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
  } finally { globalThis.structuredClone = originalClone; }
});

test("JSON clone fallback still isolates nested cached responses and coalesced consumers", async () => {
  const payload = [{ _id: "private", subjectId: { _id: "math" } }];
  const f = fixture({ fetcher: () => new Response(JSON.stringify(payload)) });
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
  const f = fixture({ fetcher: () => new Response(JSON.stringify(expected)) });
  const originalClone = globalThis.structuredClone;
  let clones = 0;
  globalThis.structuredClone = value => { clones++; return originalClone(value); };
  try {
    const first = await f.readDashboardData();
    assert.deepEqual(first, expected);
    assert.equal(clones, 3, "One independent copy of each list, not two");
    first.sessions[0].id = "changed";
    const second = await f.readDashboardData();
    assert.deepEqual(second, expected);
    assert.equal(clones, 6);
    assert.equal(f.calls.length, 1);
  } finally { globalThis.structuredClone = originalClone; }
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

test("explicit workspace warmup shares normal authenticated reads and never primes unknown pages", async () => {
  const expected = bundle("warm");
  const f = fixture({ fetcher: url => response(url.endsWith("/api/dashboard") ? expected : [{ id: url.split(".invalid")[1] }]) });
  await f.primeWorkspaceData("settings");
  await f.primeWorkspaceData("__proto__");
  assert.equal(f.calls.length, 0);
  const prime = f.primeWorkspaceData("dashboard");
  const actual = await f.readDashboardData();
  await prime;
  assert.deepEqual(actual, expected);
  assert.equal(f.calls.length, 1);
  await f.primeWorkspaceData("notes");
  assert.deepEqual(f.calls.map(c => c.path), ["/api/dashboard", "/api/notes", "/api/subjects"]);
  await f.readStudyData("/api/notes");
  await f.readStudyData("/api/subjects");
  assert.equal(f.calls.length, 3);
  assert(f.calls.every(c => c.headers.Authorization === "Bearer alice" && c.headers["X-Firebase-AppCheck"] === "app-check"));
  f.changeUser(null);
  await f.primeWorkspaceData("notes");
  assert.equal(f.calls.length, 3);
});

test("dashboard preview is read-only, bounded, isolated and does not extend fresh-read TTL", async () => {
  let now = 0;
  const f = fixture({ now: () => now, fetcher: (_u, _o, n) => response(bundle(String(n))) });
  assert.equal(await f.readDashboardPreview(), null);
  await f.readDashboardData();
  now = 21_000;
  const snapshot = await f.readDashboardPreview();
  assert.deepEqual(snapshot, bundle("1"));
  snapshot.tasks[0].id = "changed";
  assert.deepEqual(await f.readDashboardPreview(), bundle("1"));
  assert.equal(f.calls.length, 1);
  assert.deepEqual(await f.readDashboardData(), bundle("2"));
  assert.equal(f.calls.length, 2, "Preview never bypasses the expired authoritative cache");
  now = 142_001;
  assert.equal(await f.readDashboardPreview(), null);
  now = 21_001;
  f.invalidateStudyData();
  assert.equal(await f.readDashboardPreview(), null);
  await f.readDashboardData();
  f.changeUser(account("bob"));
  assert.equal(await f.readDashboardPreview(), null);
});

test("an opted-in offline Dashboard snapshot never replaces a rejected authoritative read", async () => {
  const user = account("alice");
  const pending = deferred();
  let optedIn = true, current = user, calls = 0;
  const client = createStudyApiClient({
    apiUrl: "https://example.invalid", getUser: () => current, getAppCheckToken: async () => "app-check",
    fetcher: async () => { calls++; return response({}, 403); },
    offline: { enabled: () => optedIn, readDashboardSnapshot: async () => pending.promise },
  });
  const preview = client.readDashboardPreview();
  pending.resolve(bundle("local"));
  assert.deepEqual(await preview, bundle("local"));
  assert.equal(calls, 0);
  await assert.rejects(client.readDashboardData(), error => error.status === 403);
  assert.equal(calls, 1);
  optedIn = false;
  assert.equal(await client.readDashboardPreview(), null);
  optedIn = true;
  const switched = client.readDashboardPreview();
  current = account("bob");
  client.setStudyDataScope(current);
  await assert.rejects(switched, error => error.code === "ACCOUNT_CHANGED");
});
