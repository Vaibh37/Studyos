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
