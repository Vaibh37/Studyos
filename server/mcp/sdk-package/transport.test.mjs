import test from "node:test";
import assert from "node:assert/strict";
import {createAccountTransport} from "./accountTransport.mjs";
import accountTools from "../accountTools.js";
const resource="https://studyos-fixture.example.test/mcp/account";
const issuer="https://studyos-fixture.us.auth0.com/";
const metadataUrl="https://studyos-fixture.example.test/.well-known/oauth-protected-resource/mcp/account";
async function rpcPayload(response) {
  const body = await response.text();
  const json = response.headers.get("content-type")?.includes("text/event-stream")
    ? body.split("\n").find(line => line.startsWith("data: ")).slice(6)
    : body;
  return JSON.parse(json);
}
test("official SDK transport exposes only scoped reads and preserves live runner authorization",async()=>{
  const hits=[],active={value:true},token="synthetic-account-token";
  const run=accountTools.createAccountToolRunner({issuer,resource,metadataUrl,
    verifyAccessToken:async t=>t===token?{uid:"fixture-alice",issuer,audience:resource,scopes:["studyos:overview:read","studyos:tasks:read"],expiresAt:Date.now()+60000}:null,
    verifyActiveAccount:async()=>active.value,
    data:{async read(name,args,uid){hits.push({name,args,uid});return {status:200,data:{items:[]}};},async write(){throw Error("No writes permitted");}}
  });
  const transport=createAccountTransport({issuer,resource,run});
  const call=async(method,params={},bearer,extra={})=>{
    const response=await transport.fetch(new Request(resource,{method:"POST",headers:{"content-type":"application/json","accept":"application/json, text/event-stream","mcp-protocol-version":"2025-11-25",...(bearer?{authorization:"Bearer "+bearer}:{}),...extra},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}));
    const payload=await rpcPayload(response);
    return {status:response.status,payload};
  };
  try{
    const metadata=await transport.fetch(new Request(metadataUrl));
    assert.equal(metadata.status,200);assert.deepEqual((await metadata.json()).authorization_servers,[issuer]);
    const list=await call("tools/list");
    assert.equal(list.status,200);
    assert.deepEqual(list.payload.result.tools.map(x=>x.name).sort(),["get_task","get_workspace_overview","list_tasks"]);
    assert.ok(list.payload.result.tools.every(x=>x.annotations.readOnlyHint===true&&x._meta.securitySchemes[0].type==="oauth2"));
    const request={name:"list_tasks",arguments:{}};
    const denied=await call("tools/call",request);
    assert.equal(denied.payload.result.structuredContent.status,401);
    assert.ok(denied.payload.result._meta["mcp/www_authenticate"]);
    assert.equal(hits.length,0);
    const ok=await call("tools/call",request,token);
    assert.deepEqual(ok.payload.result.structuredContent,{items:[]});assert.equal(hits[0].uid,"fixture-alice");
    active.value=false;
    assert.equal((await call("tools/call",request,token)).payload.result.structuredContent.status,401);
    assert.equal(hits.length,1);
    const invalid=await call("tools/call",{name:"list_tasks",arguments:{uid:"other"}},token);
    assert.ok(invalid.payload.error||invalid.payload.result.isError);
    const unavailable=await call("tools/call",{name:"create_task",arguments:{title:"No write"}},token);
    assert.ok(unavailable.payload.error||unavailable.payload.result.isError);
    assert.equal((await call("tools/list",{},undefined,{origin:"https://other.example.test"})).status,403);
    assert.equal(hits.length,1);
  }finally{await transport.close();}
});

test("read-only runtime is explicitly configured and serves only the selected HTTPS resource",async()=>{
  const {readAccountMcpConfig,createAccountMcpRuntime,serveAccountMcp}=await import("../accountRuntime.mjs");
  assert.equal(readAccountMcpConfig({}),null);
  assert.equal(await createAccountMcpRuntime({env:{}}),null);
  const env={
    STUDYOS_MCP_READ_ONLY_ENABLED:"true",STUDYOS_MCP_ISSUER:issuer,STUDYOS_MCP_RESOURCE:resource,
    STUDYOS_MCP_CHATGPT_CLIENT_ID:"fixture-mcp",STUDYOS_MCP_LINK_CLIENT_ID:"fixture-link",
    STUDYOS_MCP_LINK_REDIRECT_URI:"https://studyos.example.test/mcp-link",
    STUDYOS_MCP_WEB_APP_ID:"fixture-app",FRONTEND_URL:"https://studyos.example.test"
  };
  assert.equal(readAccountMcpConfig(env).resource,resource);
  assert.throws(()=>readAccountMcpConfig({...env,STUDYOS_MCP_DIRECT_OWNER_TASK_WRITES:"true"}),/owner rollout/);
  assert.throws(()=>readAccountMcpConfig({...env,STUDYOS_MCP_LINK_CLIENT_ID:env.STUDYOS_MCP_CHATGPT_CLIENT_ID}));
  assert.throws(()=>readAccountMcpConfig({...env,STUDYOS_MCP_LINK_REDIRECT_URI:"https://other.example.test/mcp-link"}));
  assert.throws(()=>readAccountMcpConfig({...env,STUDYOS_MCP_RESOURCE:resource+"/other"}));
  await assert.rejects(()=>createAccountMcpRuntime({env}));
  await assert.rejects(()=>createAccountMcpRuntime({
    env,
    db:{command:async()=>({logicalSessionTimeoutMinutes:30}),collection(){assert.fail("Standalone MongoDB must fail before creating indexes");}},
    mongoClient:{withSession(){}},
    firebaseAuth:{verifyIdToken(){},getUser(){}},
    verifyAppCheckToken(){},
  }),/requires MongoDB transactions/);
  let seen;
  const runtime={resource,transport:{async fetch(request){seen=request;return Response.json({ok:true});}}};
  function response(){
    return {code:200,headers:{},status(code){this.code=code;return this;},json(data){this.data=data;return this;},set(key,value){this.headers[key]=value;return this;},end(body){this.data=body;return this;}};
  }
  const req={originalUrl:"/mcp/account",method:"POST",headers:{host:new URL(resource).host,"content-type":"application/json",authorization:"Bearer synthetic","x-firebase-appcheck":"private",cookie:"private"},body:{jsonrpc:"2.0",method:"tools/list",id:1}};
  const out=response();
  await serveAccountMcp(runtime,req,out);
  assert.equal(out.code,200);
  assert.equal(seen.headers.get("authorization"),"Bearer synthetic");
  assert.equal(seen.headers.get("cookie"),null);
  assert.equal(seen.headers.get("x-firebase-appcheck"),null);
  assert.deepEqual(await seen.json(),req.body);
  const denied=response();await serveAccountMcp(runtime,{...req,headers:{...req.headers,host:"wrong.example.test"}},denied);
  assert.equal(denied.code,403);
  const disabled=response();await serveAccountMcp(null,req,disabled);assert.equal(disabled.code,503);
});

test("registration discovery publishes schemas but cannot link or read accounts", async () => {
  const { createAccountMcpDiscoveryRuntime } = await import("../accountRuntime.mjs");
  const env = {
    STUDYOS_MCP_DISCOVERY_ENABLED: "true",
    STUDYOS_MCP_ISSUER: issuer,
    STUDYOS_MCP_RESOURCE: resource,
  };
  assert.equal(createAccountMcpDiscoveryRuntime({}), null);
  assert.equal(createAccountMcpDiscoveryRuntime({ ...env, STUDYOS_MCP_READ_ONLY_ENABLED: "true" }), null);
  assert.throws(() => createAccountMcpDiscoveryRuntime({ ...env, STUDYOS_MCP_ISSUER: issuer + "path" }));
  const discovery = createAccountMcpDiscoveryRuntime(env);
  const call = async (method, params, authorization) => {
    const response = await discovery.transport.fetch(new Request(resource, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    assert.equal(response.status, 200);
    return (await rpcPayload(response)).result;
  };
  try {
    assert.equal(discovery.linkRouter, undefined);
    const metadata = await discovery.transport.fetch(new Request(metadataUrl));
    assert.equal(metadata.status, 200);
    assert.deepEqual((await metadata.json()).authorization_servers, [issuer]);
    const { tools } = await call("tools/list");
    assert.deepEqual(tools.map(tool => tool.name).sort(), ["get_task", "get_workspace_overview", "list_tasks"]);
    assert.ok(tools.every(tool => tool._meta.securitySchemes[0].type === "oauth2"));
    for (const [name, scope] of [["list_tasks", "studyos:tasks:read"], ["get_workspace_overview", "studyos:overview:read"]]) {
      const request = { name, arguments: {} };
      const challenge = await call("tools/call", request);
      assert.equal(challenge.isError, true);
      assert.deepEqual(challenge.structuredContent, { status: 401 });
      assert.deepEqual(challenge._meta["mcp/www_authenticate"], [
        `Bearer resource_metadata="${metadataUrl}", scope="${scope}", error="invalid_token", error_description="StudyOS account authorization required"`,
      ]);
      const denied = await call("tools/call", request, "Bearer synthetic-registration-test");
      assert.equal(denied.isError, true);
      assert.deepEqual(denied.structuredContent, { status: 503 });
      assert.equal(denied._meta, undefined);
    }
  } finally {
    await discovery.close();
  }
});

test("synthetic account verification requires a separate database and an exact two-account allowlist", async () => {
  const { createAccountMcpRuntime, readAccountMcpConfig, mcpSyntheticDatabaseName } =
    await import("../accountRuntime.mjs");
  const base = {
    STUDYOS_MCP_READ_ONLY_ENABLED: "true",
    STUDYOS_MCP_ISSUER: issuer,
    STUDYOS_MCP_RESOURCE: resource,
    STUDYOS_MCP_CHATGPT_CLIENT_ID: "fixture-mcp",
    STUDYOS_MCP_LINK_CLIENT_ID: "fixture-link",
    STUDYOS_MCP_LINK_REDIRECT_URI: "https://studyos.example.test/mcp-link",
    STUDYOS_MCP_WEB_APP_ID: "fixture-app",
    FRONTEND_URL: "https://studyos.example.test",
  };
  const env = { ...base, STUDYOS_MCP_TEST_FIREBASE_UIDS: "fixture-a,fixture-b" };
  assert.deepEqual(readAccountMcpConfig(env).testUids, ["fixture-a", "fixture-b"]);
  const ownerEnv = {
    STUDYOS_MCP_OWNER_FIREBASE_UID: "fixture-owner",
    STUDYOS_MCP_OWNER_AUTH0_SUBJECT: "auth0|fixture-owner",
  };
  const owner = readAccountMcpConfig({ ...base, ...ownerEnv });
  assert.equal(owner.ownerUid, "fixture-owner");
  assert.equal(owner.ownerSubject, "auth0|fixture-owner");
  assert.equal(owner.testUids, undefined);
  assert.deepEqual(readAccountMcpConfig({ ...env, ...ownerEnv }), owner);
  for (const invalid of [
    { STUDYOS_MCP_OWNER_FIREBASE_UID: "fixture-owner" },
    { STUDYOS_MCP_OWNER_AUTH0_SUBJECT: "auth0|fixture-owner" },
    { ...ownerEnv, STUDYOS_MCP_OWNER_AUTH0_SUBJECT: "fixture@example.test" },
  ]) {
    assert.throws(() => readAccountMcpConfig({ ...base, ...invalid }), /owner rollout/);
  }
  for (const invalid of ["", "fixture-a", "fixture-a,fixture-a", "fixture-a/other,fixture-b"]) {
    assert.throws(() => readAccountMcpConfig({ ...base, STUDYOS_MCP_TEST_FIREBASE_UIDS: invalid }), /distinct Firebase/);
  }
  const mongoClient = { withSession() {} };
  const calls = [];
  const db = {
    databaseName: "production",
    async command() { return { setName: "fixture", logicalSessionTimeoutMinutes: 30 }; },
    collection() { assert.fail("Synthetic mode cannot create collections in the normal database"); },
  };
  const testDatabase = {
    client: mongoClient,
    databaseName: mcpSyntheticDatabaseName,
    collection(name) {
      calls.push(name);
      return { async createIndex() {} };
    },
  };
  const setup = {
    env, db, mongoClient, testDatabase, data: {},
    firebaseAuth: { verifyIdToken() {}, getUser() {} },
    verifyAppCheckToken() {},
  };
  await assert.rejects(() => createAccountMcpRuntime({ ...setup, data: undefined }), /isolated database/);
  await assert.rejects(() => createAccountMcpRuntime({ ...setup, testDatabase: db }), /isolated database/);
  await assert.rejects(() => createAccountMcpRuntime({ ...setup, env: base }), /explicit test accounts/);
  const runtime = await createAccountMcpRuntime(setup);
  try {
    assert.deepEqual(calls.sort(), ["mcpAccountGrants", "mcpLinkConsent"]);
  } finally {
    await runtime.close();
  }
});
