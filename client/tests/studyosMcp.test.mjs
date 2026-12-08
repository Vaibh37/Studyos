import test from "node:test";
import { request } from "node:http";
import assert from "node:assert/strict";
import { createMcpServer, dispatch } from "../../mcp/server.mjs";
import { callTool, toolDefinitions } from "../../mcp/tools.mjs";
const args={name:"Algorithms",today:"2028-02-28",examDate:"2028-03-03",dailyMinutes:60,topics:[{name:"Arrays",minutes:30},{name:"Graphs",minutes:50},{name:"Trees",minutes:30}]};
test("only public read-only tools and actual scheduler; no private data access",()=>{
  assert.deepEqual(toolDefinitions.map(t=>t.name),["studyos_info","plan_exam"]);
  assert.ok(toolDefinitions.every(t=>t.annotations.readOnlyHint && !t.annotations.destructiveHint));
  const r=callTool("plan_exam",args);
  assert.equal(r.isError,undefined);
  assert.equal(r.structuredContent.saved,false);
  assert.equal(r.structuredContent.scheduledCount,6);
  assert.equal(r.structuredContent.totalMinutes,140);
  assert.ok(r.structuredContent.days.every(d=>d.minutes<=60 && d.date<args.examDate));
  assert.deepEqual(callTool("plan_exam",args),r);
  assert.equal(callTool("list_tasks",{}).isError,true);
  assert.equal(callTool("studyos_info",{userId:"someone"}).isError,true);
});
test("invalid dates, inputs, excessive topic counts, extra fields and impossible plans",()=>{
  for (const bad of [{...args,today:"2028-02-30"},{...args,examDate:args.today},{...args,dailyMinutes:0},{...args,topics:Array(31).fill(args.topics[0])},{...args,topics:[{name:"A",minutes:10},{name:"a",minutes:10}]},{...args,userId:"x"},{...args,topics:[{name:"a",minutes:10,owner:"x"}]}]) assert.equal(callTool("plan_exam",bad).isError,true);
  const result=callTool("plan_exam",{...args,today:"2028-03-02",dailyMinutes:20}).structuredContent;
  assert.ok(result.unscheduledCount>0);
  assert.equal(result.scheduledCount+result.unscheduledCount,6);
});
test("MCP initialization, tool discovery, invocation and notifications",()=>{
  const request=(method,params)=>dispatch({jsonrpc:"2.0",id:1,method,params});
  const init=request("initialize",{protocolVersion:"2025-11-25",clientInfo:{name:"test",version:"1"},capabilities:{}});
  assert.equal(init.result.protocolVersion,"2025-11-25");
  assert.equal(request("tools/list").result.tools.length,2);
  assert.equal(request("tools/call",{name:"plan_exam",arguments:args}).result.structuredContent.saved,false);
  assert.equal(request("unknown").error.code,-32601);
  assert.equal(dispatch({jsonrpc:"2.0",method:"notifications/initialized"}),null);
  assert.equal(dispatch([]).error.code,-32600);
});
test("real local HTTP JSON transport, origin and host restrictions, bounded requests",async t=>{
  const server=createMcpServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url="http://127.0.0.1:"+server.address().port+"/mcp";
  const headers={"Content-Type":"application/json","Accept":"application/json, text/event-stream"};
  const post=(body,extra={})=>fetch(url,{method:"POST",headers:{...headers,...extra},body});
  const reply=await post(JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"}));
  assert.equal(reply.status,200);
  assert.equal((await reply.json()).result.tools.length,2);
  assert.equal((await post(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"}))).status,202);
  assert.equal((await post("{}",{Origin:"https://example.com"})).status,403);
  // Node fetch manages the Host header itself; use a real HTTP request
  // with an explicit Host so the host guard is exercised on the wire.
  const rejectedHost = await new Promise((resolve,reject)=>{
    const req=request(url,{method:"POST",headers:{...headers,Host:"example.com","Content-Length":2}},res=>{
      res.resume();
      res.once("end",()=>resolve(res.statusCode));
      res.once("error",reject);
    });
    req.once("error",reject);
    req.end("{}");
  });
  assert.equal(rejectedHost,403);
  assert.equal((await post("{}",{"Content-Type":"text/plain"})).status,415);
  assert.equal((await post("{")).status,400);
  assert.equal((await post(" ".repeat(33*1024))).status,413);
  assert.equal((await fetch(url)).status,405);
});
