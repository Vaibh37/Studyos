const test=require("node:test");
const assert=require("node:assert/strict");
const {createAccountToolRunner,toolDefinitions,scopes}=require("../mcp/accountTools");
const now=()=>100000;
const issuer="https://auth.example.test",resource="https://mcp.example.test/mcp",metadataUrl="https://mcp.example.test/.well-known/oauth-protected-resource";
const token="synthetic_fixture_token";
const id="abcdefabcdefabcdefabcdef";
const principal={uid:"alice",issuer,audience:resource,expiresAt:200000,scopes:["studyos:tasks:read","studyos:tasks:write"]};
function fixture(overrides={}){
  const calls=[];
  const run=createAccountToolRunner({issuer,resource,metadataUrl,now,verifyAccessToken:async t=>t===token?principal:null,verifyActiveAccount:async()=>true,
    data:{read:async(name,args,uid)=>{calls.push({name,args,uid});return {status:200,data:{items:[]}};},write:async(name,args,uid)=>{calls.push({name,args,uid});return {status:201,data:{saved:true}};}},
    ...overrides});
  return {run,calls};
}
test("all account tools have explicit scopes and truthful read/write annotations",()=>{
  assert.equal(toolDefinitions.length,25);
  assert.equal(new Set(toolDefinitions.map(t=>t.name)).size,toolDefinitions.length);
  for(const t of toolDefinitions){
    assert.equal(t.inputSchema.additionalProperties,false);
    const s=t.securitySchemes[0].scopes[0];assert.ok(scopes.includes(s));
    assert.equal(t.annotations.readOnlyHint,s.endsWith(":read"));
    assert.equal(t._meta.securitySchemes[0].type,"oauth2");
  }
  assert.ok(toolDefinitions.every(t=>!/(delete|admin|leaderboard|create_study_session|restore)/.test(t.name)));
});
test("fail closed before touching data for missing, invalid, expired, wrong-audience, revoked or insufficient credentials",async()=>{
  for(const p of [null,{...principal,expiresAt:now()},{...principal,issuer:"https://other.example.test"},{...principal,audience:"https://other.example.test/mcp"},{...principal,scopes:["unknown"]}]){
    const {run,calls}=fixture({verifyAccessToken:async()=>p});
    const r=await run("list_tasks",{},token);
    assert.equal(r.structuredContent.status,401);assert.ok(r._meta["mcp/www_authenticate"]);assert.equal(calls.length,0);
  }
  const revoked=fixture({verifyActiveAccount:async()=>false});
  assert.equal((await revoked.run("list_tasks",{},token)).structuredContent.status,401);assert.equal(revoked.calls.length,0);
  const f=fixture();
  assert.equal((await f.run("list_tasks",{},undefined)).structuredContent.status,401);
  assert.equal((await f.run("list_notes",{},token)).structuredContent.status,403);assert.equal(f.calls.length,0);
});
test("strict arguments, credential-derived owner, write confirmation and revisions",async()=>{
  const f=fixture();
  for(const a of [{userId:"bob"},{subjectId:{$ne:null}},{limit:21},{offset:-1},{priority:"invalid"},{completed:"false"}])assert.equal((await f.run("list_tasks",a,token)).structuredContent.status,400);
  assert.equal((await f.run("list_tasks",{limit:1},token)).isError,undefined);
  assert.deepEqual(f.calls,[{name:"list_tasks",args:{limit:1},uid:"alice"}]);
  assert.equal((await f.run("create_task",{title:"Task"},token)).structuredContent.status,403);
  assert.equal((await f.run("create_task",{title:"Task",confirmed:true},token)).structuredContent.status,400);
  assert.equal(f.calls.length,1);
  const g=fixture({confirmMutation:async()=>true});
  assert.equal((await g.run("update_task",{id,expectedRevision:0},token)).structuredContent.status,400);
  assert.equal((await g.run("create_task",{title:"Task",dueDate:"2028-02-30"},token)).structuredContent.status,400);
  assert.equal((await g.run("update_task",{id,expectedRevision:0,title:"Revised"},token)).structuredContent.saved,true);
  assert.equal(g.calls[0].uid,"alice");
});

const {createMutationApprovalGate}=require("../mcp/mutationApproval");
test("operation approval is owner/link/payload-bound, expires and is consumed at most once",async()=>{
  let now=100000,rows=new Map();
  const store={
    async request(row,t){const old=rows.get(row.digest);if(!old||old.expiresAt<=t)rows.set(row.digest,row);},
    async pending(uid,t){return [...rows.values()].filter(r=>r.uid===uid&&r.status==="pending"&&r.expiresAt>t);},
    async approve(uid,id,digest,t){const r=rows.get(digest);if(!r||r.id!==id||r.uid!==uid||r.status!=="pending"||r.expiresAt<=t)return false;r.status="approved";return true;},
    async consume(uid,digest,t){const r=rows.get(digest);if(!r||r.uid!==uid||r.status!=="approved"||r.expiresAt<=t)return false;r.status="consumed";return true;}
  };
  const alice={},bob={};
  const gate=createMutationApprovalGate({store,clock:()=>now,verifyBrowserUser:async req=>req===alice?"alice":req===bob?"bob":null});
  const linked={...principal,grantId:"grant-a",clientId:"chatgpt",subject:"external-alice",authorizedAt:90000};
  const op={principal:linked,tool:"create_task",args:{title:"Read",priority:"low"}};
  assert.equal(await gate.confirmMutation(op),false);
  const [p]=await gate.listPending(alice);
  assert.ok(p.id);
  assert.deepEqual(await gate.listPending(bob),[]);
  await assert.rejects(()=>gate.listPending({uid:"alice"}));
  assert.equal(await gate.approve(bob,p),false);
  assert.equal(await gate.approve(alice,{...p,digest:"0".repeat(64)}),false);
  assert.equal(await gate.approve(alice,p),true);
  assert.equal(await gate.approve(alice,p),false);
  assert.equal(await gate.confirmMutation({...op,args:{...op.args,title:"Different"}}),false);
  assert.equal(await gate.confirmMutation({...op,principal:{...linked,grantId:"other"}}),false);
  assert.equal(await gate.confirmMutation({...op,principal:{...linked,uid:"bob"}}),false);
  const reordered={...op,args:{priority:"low",title:"Read"}};
  const attempts=await Promise.all([gate.confirmMutation(op),gate.confirmMutation(reordered)]);
  assert.equal(attempts.filter(Boolean).length,1);
  assert.equal(await gate.confirmMutation(op),false);
  const next={...op,args:{title:"Another"}};
  assert.equal(await gate.confirmMutation(next),false);
  const approval=(await gate.listPending(alice)).find(r=>r.args.title==="Another");
  assert.equal(await gate.approve(alice,approval),true);
  now+=300001;
  assert.equal(await gate.confirmMutation(next),false);
  assert.equal(await gate.approve(alice,approval),false);
  await assert.rejects(()=>gate.confirmMutation({...op,tool:"list_tasks"}));
});
