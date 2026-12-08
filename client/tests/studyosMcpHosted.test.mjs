import test from "node:test";
import assert from "node:assert/strict";
import { makeHandler } from "../../mcp/api/mcp.mjs";
const handle=makeHandler({allowedHosts:["mcp.example.test"]});
const headers={host:"mcp.example.test","content-type":"application/json",accept:"application/json, text/event-stream"};
async function invoke(body, extra={},method="POST"){
  const req={method,headers:{...headers,...extra},body};
  const result={headers:{}};
  const res={setHeader(k,v){result.headers[k]=v;},set statusCode(v){result.status=v;},end(v){result.body=v===undefined?undefined:JSON.parse(v);}};
  await handle(req,res);
  return result;
}
test("hosted MCP uses the same read-only dispatcher; no state or account API",async()=>{
  const init=await invoke({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-11-25",clientInfo:{name:"fixture",version:"1"},capabilities:{}}});
  assert.equal(init.status,200);
  assert.equal(init.body.result.protocolVersion,"2025-11-25");
  const list=await invoke({jsonrpc:"2.0",id:2,method:"tools/list"});
  assert.deepEqual(list.body.result.tools.map(t=>t.name),["studyos_info","plan_exam"]);
  assert.equal(list.headers["Cache-Control"],"no-store");
  const call=await invoke({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"plan_exam",arguments:{name:"Exam",today:"2028-01-01",examDate:"2028-01-03",dailyMinutes:60,topics:[{name:"Arrays",minutes:30}]}}});
  assert.equal(call.body.result.structuredContent.saved,false);
  assert.equal(call.body.result.structuredContent.scheduledCount,2);
  assert.equal((await invoke({jsonrpc:"2.0",method:"notifications/initialized"})).status,202);
});
test("hosted MCP denies unexpected origins, hosts, media types, unsupported versions and excess size",async()=>{
  assert.equal((await invoke("{}",{host:"other.example.test"})).status,403);
  assert.equal((await invoke("{}",{origin:"https://example.test"})).status,403);
  assert.equal((await invoke("{}",{"content-type":"text/plain"})).status,415);
  assert.equal((await invoke("{}",{"mcp-protocol-version":"unsupported"})).status,400);
  assert.equal((await invoke("{}",{"content-length":"32769"})).status,413);
  assert.equal((await invoke("x".repeat(32769))).status,413);
  assert.equal((await invoke({large:"x".repeat(32769)})).status,413);
  assert.equal((await invoke("{")).status,400);
  assert.equal((await invoke(undefined,{},"GET")).status,405);
});
