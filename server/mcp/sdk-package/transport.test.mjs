import test from "node:test";
import assert from "node:assert/strict";
import {createReadOnlyAccountTransport} from "./accountTransport.mjs";
import accountTools from "../accountTools.js";
const resource="https://studyos-fixture.example.test/mcp/account";
const issuer="https://studyos-fixture.us.auth0.com/";
const metadataUrl="https://studyos-fixture.example.test/.well-known/oauth-protected-resource/mcp/account";
test("official SDK transport exposes only scoped reads and preserves live runner authorization",async()=>{
  const hits=[],active={value:true},token="synthetic-account-token";
  const run=accountTools.createAccountToolRunner({issuer,resource,metadataUrl,
    verifyAccessToken:async t=>t===token?{uid:"fixture-alice",issuer,audience:resource,scopes:["studyos:overview:read","studyos:tasks:read"],expiresAt:Date.now()+60000}:null,
    verifyActiveAccount:async()=>active.value,
    data:{async read(name,args,uid){hits.push({name,args,uid});return {status:200,data:{items:[]}};},async write(){throw Error("No writes permitted");}}
  });
  const transport=createReadOnlyAccountTransport({issuer,resource,run});
  const call=async(method,params={},bearer,extra={})=>{
    const response=await transport.fetch(new Request(resource,{method:"POST",headers:{"content-type":"application/json","accept":"application/json, text/event-stream","mcp-protocol-version":"2025-11-25",...(bearer?{authorization:"Bearer "+bearer}:{}),...extra},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}));
    const raw=await response.text();
    const payload=response.headers.get("content-type")?.includes("text/event-stream")?JSON.parse(raw.split("\n").find(x=>x.startsWith("data: ")).slice(6)):JSON.parse(raw);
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
