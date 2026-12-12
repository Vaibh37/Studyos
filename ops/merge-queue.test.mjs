import test from "node:test";
import { parseQueue, parseLedger, treeMap, delta, sameDelta, safeScope, delegatedScope, nativeScope, nativeRequest, authorizedCandidate, canRefresh, previewExempt, previewGate, eligible, verifyRules, selectRun, jobGate, exactProof, approvals, checks, additionalChecks, completeStatuses, otherStatusGate, reviewState, reviewGate, requiredEvidence, receipt, githubApi, tick, queue } from "./merge-queue.mjs";
const OWNER=158248067;
function ok(value,msg="assertion failed"){if(!value)throw Error(msg);}
function eq(a,b){ok(JSON.stringify(a)===JSON.stringify(b),"expected "+JSON.stringify(b)+" got "+JSON.stringify(a));}
const h1="1".repeat(40),h2="2".repeat(40),h3="3".repeat(40),h4="4".repeat(40);
const blob=s=>"blob:100644:"+s;
const owner={id:OWNER,type:"User"};
test("owner-only exact-head queue with cancellation", ()=>{eq(parseQueue([{id:3,user:owner,body:"/merge-queue cancel 4"},{id:1,user:owner,body:"/merge-queue 4 "+h1+"\n/merge-queue 5 "+h2+" ci-only"},{id:2,user:{id:9,type:"User"},body:"/merge-queue 5 "+h3},{id:4,user:owner,body:"/merge-queue 8 "+h1+" trailing"}]),[{n:5,sha:h2,ciOnly:true,approval:1}]);});
test("reapproval replaces the old head and moves to tail", ()=>{const q=parseQueue([{id:1,user:owner,body:"/merge-queue 4 "+h1+"\n/merge-queue 5 "+h2},{id:2,user:owner,body:"/merge-queue 4 "+h3}]);eq(q.map(x=>[x.n,x.sha]),[[5,h2],[4,h3]]);});
test("truncated trees are rejected", ()=>{let threw=false;try{treeMap({truncated:true,tree:[]})}catch{threw=true}ok(threw);});
test("exact delta includes both blobs and file modes", ()=>{const a=new Map([["server/a.js",blob(h1)]]),b=new Map([["server/a.js",blob(h2)]]);eq(delta(a,b),[["server/a.js",blob(h1),blob(h2)]]);ok(!sameDelta(delta(a,b),delta(new Map([["server/a.js",blob(h3)]]),b)));});
test("unrelated main changes allow refresh; same-file changes block", ()=>{const d=[["server/a.js",blob(h1),blob(h2)]];ok(canRefresh(d,new Map([["server/a.js",blob(h1)],["client/b.js",blob(h3)]])));ok(!canRefresh(d,new Map([["server/a.js",blob(h3)]])));});
test("file directory collision blocks refresh", ()=>{ok(!canRefresh([["server/a",null,blob(h1)]],new Map([["server/a/b",blob(h2)]])));});
test("workflow and symlink changes cannot be queued", ()=>{ok(!safeScope([[".github/workflows/a.yml",null,blob(h1)]]));ok(!safeScope([["server/link",null,"blob:120000:"+h1]]));ok(safeScope([["server/a.js",blob(h1),blob(h2)]]));});
test("preview exemption requires explicit ci-only and reviewed allowlist", ()=>{const pr={head:{ref:"ci-only/fix"}}, approval={ciOnly:true};ok(previewExempt(pr,approval,[["server/utils/socketRateLimiter.js",blob(h1),blob(h2)]]));ok(!previewExempt(pr,approval,[["client/src/App.jsx",blob(h1),blob(h2)]]));ok(!previewExempt({head:{ref:"fix/a"}},approval,[["docs/a.md",null,blob(h1)]]));});
test("only quota-only optional preview failures are deferrable", ()=>{eq(previewGate({statuses:[]},false),"pending");eq(previewGate({statuses:[]},true),"success");eq(previewGate({statuses:[{context:"Vercel",state:"failure",target_url:"https://vercel.com/team?upgradeToPro=build-rate-limit"}]},true),"success");eq(previewGate({statuses:[{context:"Vercel",state:"failure",target_url:"https://example.com/?upgradeToPro=build-rate-limit"}]},true),"failed");eq(previewGate({statuses:[{context:"Vercel",state:"failure",target_url:"https://vercel.com/team/project/build"}]},true),"failed");});
test("drafts, forks, and wrong base rejected", ()=>{const pr={number:7,state:"open",merged:false,draft:false,head:{sha:h1,ref:"fix",repo:{full_name:"Vaibh37/Studyos"}},base:{sha:h2,ref:"main",repo:{full_name:"Vaibh37/Studyos"}}};ok(eligible(pr,7,"Vaibh37/Studyos"));ok(!eligible({...pr,draft:true},7,"Vaibh37/Studyos"));ok(!eligible({...pr,head:{...pr.head,repo:{full_name:"someone/fork"}}},7,"Vaibh37/Studyos"));ok(!eligible({...pr,base:{...pr.base,ref:"development"}},7,"Vaibh37/Studyos"));});
test("runs must match PR, head, repository and base", ()=>{const pr={number:7,head:{sha:h1}}, run={id:1,event:"pull_request",head_sha:h1,head_repository:{full_name:"Vaibh37/Studyos"},pull_requests:[{number:7,head:{sha:h1},base:{sha:h2}}]};eq(selectRun({workflow_runs:[run]},pr,"Vaibh37/Studyos",h2),run);eq(selectRun({workflow_runs:[run]},pr,"Vaibh37/Studyos",h3),undefined);eq(selectRun({workflow_runs:[{...run,event:"push"}]},pr,"Vaibh37/Studyos",h2),undefined);});
test("all named browser shards and aggregate must succeed", ()=>{const run={status:"completed",conclusion:"success"}, required=["a","b","aggregate"], jobs=required.map(name=>({name,status:"completed",conclusion:"success"}));eq(jobGate(run,{total_count:3,jobs},required),"success");eq(jobGate(run,{total_count:2,jobs:jobs.slice(0,2)},required),"failed");eq(jobGate(run,{total_count:3,jobs:[jobs[0],{...jobs[1],conclusion:"skipped"},jobs[2]]},required),"failed");eq(jobGate({...run,status:"in_progress"},null,required),"pending");});
test("strict ruleset and no bypass required", ()=>{ok(verifyRules(rulesFixture));ok(!verifyRules({...rulesFixture,bypass_actors:[{actor_id:1}]}));ok(!verifyRules({...rulesFixture,enforcement:"disabled"}));});


const queueRepo="Vaibh37/Studyos";
const treeData=entries=>({truncated:false,tree:entries.map(([path,sha])=>({path,sha,mode:"100644",type:"blob"}))});
const rulesFixture={id:28539155,source_type:"Repository",source:"Vaibh37/Studyos",updated_at:"2026-12-02T10:10:11.326+05:30",enforcement:"active",target:"branch",bypass_actors:[],current_user_can_bypass:"never",conditions:{ref_name:{include:["~DEFAULT_BRANCH"],exclude:[]}},rules:[{type:"pull_request",parameters:{allowed_merge_methods:["merge"]}},{type:"non_fast_forward"},{type:"deletion"},{type:"required_status_checks",parameters:{strict_required_status_checks_policy:true,do_not_enforce_on_create:false,required_status_checks:[{context:"security-checks",integration_id:15368},{context:"browser-journeys",integration_id:15368}]}}]};
function queueFixture({behind=false,failed=false,changedApproval=false,uncertain=false,wrongDelta=false,closed=false,legacy=false,staleBase=false,divergedBase=false,changedBase=false,oldRunBase=false,delegated=false,delegateRevoked=false,wrongAuthor=false,delegateOutsideScope=false,native=false,nativeRevoked=false,nativeWrongScope=false,headPending=false,secondReady=false,statusChanged=false,extraFailure=false,otherStatusPending=false,paused=false,pauseLate=false,reviewFailed=false,reviewLate=false,reviewRequested=false,incompleteStatuses=false,latestFailed=false}={}) {
  const base=behind?h3:h2;
  const changedPath=native?(nativeWrongScope?"client/src/services/taskLibrary.js":"README.md"):delegated&&!delegateOutsideScope?"client/src/services/taskLibrary.js":"server/a.js";
  const pr={requested_reviewers:reviewRequested?[{id:9}]:[],requested_teams:[],user:wrongAuthor?{id:999,type:"User"}:owner,number:7,state:"open",merged:false,draft:false,mergeable:true,mergeable_state:behind?"behind":"clean",head:{sha:h1,ref:native?"auto-merge/docs/readme":"fix/a",repo:{full_name:queueRepo}},base:{sha:staleBase?(divergedBase?h4:h2):base,ref:"main",repo:{full_name:queueRepo}}};
  const oldTree="5".repeat(40),headTree="6".repeat(40),baseTree="7".repeat(40);
  const writes=[],logs=[];
  let ledgerReads=0,prReads=0,merged=false,statusReads=0,reviewReads=0;
  const names={security:["backend-security","frontend-security","security-checks"],browser:["guest-ui-chaos / browser-shard","guest-study / browser-shard","documents-offline / browser-shard","authenticated-private / browser-shard","authenticated-focus / browser-shard","authenticated-social / browser-shard","browser-journeys"]};
  if(legacy) names.browser=["authenticated / browser-shard","guest-and-chaos / browser-shard","browser-journeys"];
  const run=id=>({id,status:"completed",conclusion:failed&&id===1?"failure":"success",event:"pull_request",head_sha:h1,head_repository:{full_name:queueRepo},pull_requests:[{number:7,head:{sha:h1},base:{sha:oldRunBase?h4:base}}]});
  const api=async(path,options={})=>{
    if(options.method){
      writes.push({path,options});
      if(path==="pulls/7/update-branch") return {message:"Updating pull request branch."};
      if(path==="pulls/7/merge"){merged=!uncertain;return {merged:true,sha:h4};}
      throw Error("Unexpected write");
    }
    if(path==="git/ref/heads/main")return {object:{sha:base}};
    if(path==="rulesets/28539155")return rulesFixture;
    if(path.startsWith("issues/217/comments?")){
      ledgerReads++;
      if(paused||pauseLate&&ledgerReads>1) return [{id:1,user:owner,body:"/merge-queue 7 "+h1},{id:2,user:owner,body:"/merge-queue pause"}];
      if (native) return [
        {id:1,user:owner,body:"/merge-queue delegate enable"},
        {id:2,user:owner,body:"/merge-queue native enable"},
        ...(nativeRevoked&&ledgerReads>1?[{id:3,user:owner,body:"/merge-queue native disable"}]:[])
      ];
      if (secondReady) return [{id:1,user:owner,body:"/merge-queue 6 "+h1+"\n/merge-queue 7 "+h1}];
      if (delegated) return [
        {id:1,user:owner,body:"/merge-queue delegate enable"},
        {id:2,user:owner,body:"/merge-queue ready 7 "+h1},
        ...(delegateRevoked&&ledgerReads>1?[{id:3,user:owner,body:"/merge-queue delegate disable"}]:[])
      ];
      return [{id:1,user:owner,body:changedApproval&&ledgerReads>1?"/merge-queue cancel 7":"/merge-queue 7 "+h1}];
    }
    if(path.startsWith("pulls?state=open&"))return closed?[]:secondReady?[{number:6},{number:7}]:[{number:7}];
    if(path==="pulls/6"&&secondReady)return {...pr,number:6,mergeable:headPending?null:false};
    if(path==="pulls/7") {prReads++;return merged?{...pr,state:"closed",merged:true,merge_commit_sha:h4}:changedBase&&prReads>1?{...pr,base:{...pr.base,sha:h4}}:pr;}
    if(staleBase&&path==="compare/"+base+"..."+pr.base.sha+"?per_page=1")return {behind_by:1,merge_base_commit:{sha:divergedBase?h2:pr.base.sha}};
    if(path==="compare/"+base+"..."+h1+"?per_page=1")return {behind_by:behind?1:0,merge_base_commit:{sha:h2}};
    if(path==="git/commits/"+h1)return {tree:{sha:headTree}};
    if(path==="git/commits/"+h2)return {tree:{sha:oldTree}};
    if(behind&&path==="git/commits/"+h3)return {tree:{sha:baseTree}};
    if(path==="git/trees/"+oldTree+"?recursive=1")return treeData([[changedPath,h3]]);
    if(path==="git/trees/"+headTree+"?recursive=1")return treeData([[changedPath,h4]]);
    if(path==="git/trees/"+baseTree+"?recursive=1")return treeData([[changedPath,wrongDelta?h2:h3],["client/b.js",h1]]);
    if(path.startsWith("pulls/")&&path.includes("/reviews?")){
      reviewReads++;
      return reviewFailed||reviewLate&&reviewReads>1?[{id:10,user:{id:9},state:"CHANGES_REQUESTED"}]:[];
    }
    if(path.startsWith("actions/workflows/ip-ban-security-checks.yml/"))return {workflow_runs:latestFailed?[run(1),{...run(1),id:3,conclusion:"failure"}]:[run(1)]};
    if(path.startsWith("actions/workflows/browser-e2e.yml/"))return {workflow_runs:[run(2)]};
    if(path.startsWith("actions/runs/")){const required=path.includes("/1/")?names.security:names.browser;return {total_count:required.length,jobs:required.map(name=>({name,status:"completed",conclusion:"success"}))};}
    if(path==="commits/"+h1+"/status?per_page=100"){
      statusReads++;
      const statuses=[{context:"Vercel",state:statusChanged&&statusReads>1?"failure":"success"},...(otherStatusPending?[{context:"external-gate",state:"pending"}]:[])];
      return {sha:h1,total_count:statuses.length+(incompleteStatuses?1:0),statuses};
    }
    if(path==="commits/"+h1+"/check-runs?filter=latest&per_page=100")return extraFailure?{total_count:1,check_runs:[{status:"completed",conclusion:"failure"}]}:{total_count:0,check_runs:[]};
    throw Error("Unexpected read: "+path);
  };
  return {api,writes,logs,run:(apply,options={})=>tick(api,queueRepo,apply,x=>logs.push(x),options)};
}
test("read-only dry run reaches the merge decision without any write",async()=>{const f=queueFixture();eq(await f.run(false),"merge");eq(f.writes,[]);});
test("ready candidate is merged with exact expected SHA then reconciled",async()=>{const f=queueFixture();eq(await f.run(true),"merged");eq(f.writes,[{path:"pulls/7/merge",options:{method:"PUT",body:{sha:h1,merge_method:"merge"}}}]);});
test("outdated candidate only requests expected-head synchronization",async()=>{const f=queueFixture({behind:true});eq(await f.run(true),"waiting");eq(f.writes,[{path:"pulls/7/update-branch",options:{method:"PUT",body:{expected_head_sha:h1},expected:202}}]);});
test("overlap, failed CI, and terminal requests make no writes",async()=>{for(const options of [{behind:true,wrongDelta:true},{failed:true},{closed:true}]){const f=queueFixture(options);eq(await f.run(true),"idle");eq(f.writes,[]);}});
test("a cancelled approval discovered immediately before mutation prevents the merge",async()=>{const f=queueFixture({changedApproval:true});eq(await f.run(true),"waiting");eq(f.writes,[]);});
test("ambiguous merge result cannot be reported as a verified merge",async()=>{const f=queueFixture({uncertain:true});let failed=false;try{await f.run(true)}catch(e){failed=/Uncertain merge/.test(e.message);}ok(failed);eq(f.writes.length,1);});

test("browser gate requires all six named workers and aggregate",()=>{const names=["guest-ui-chaos / browser-shard","guest-study / browser-shard","documents-offline / browser-shard","authenticated-private / browser-shard","authenticated-focus / browser-shard","authenticated-social / browser-shard","browser-journeys"], run={status:"completed",conclusion:"success"}, jobs=names.map(name=>({name,status:"completed",conclusion:"success"}));eq(jobGate(run,{total_count:jobs.length,jobs},names),"success");for (const omitted of names){const subset=jobs.filter(j=>j.name!==omitted);eq(jobGate(run,{total_count:subset.length,jobs:subset},names),"failed");}});

test("restricted installation token may omit bypass actors only at the audited ruleset revision",()=>{
  const {bypass_actors,current_user_can_bypass,...restricted}=rulesFixture;
  ok(verifyRules(restricted));
  ok(verifyRules({...restricted,updated_at:"2026-12-02T04:40:11.326Z"}));
  for(const bad of [{updated_at:"2026-12-02T04:40:11.327Z"},{updated_at:undefined},{id:99},{source:"someone/other"},{bypass_actors:null},{bypass_actors:[{actor_id:1}]},{current_user_can_bypass:"always"},{conditions:{ref_name:{include:["~DEFAULT_BRANCH"],exclude:["refs/heads/main"]}}},{rules:restricted.rules.filter(r=>r.type!=="deletion")}]) ok(!verifyRules({...restricted,...bad}));
});

test("legacy two-shard success and stale ancestor base permit synchronization only",async()=>{const f=queueFixture({behind:true,legacy:true,staleBase:true});eq(await f.run(true),"waiting");eq(f.writes,[{path:"pulls/7/update-branch",options:{method:"PUT",body:{expected_head_sha:h1},expected:202}}]);});
test("legacy CI cannot authorize a current-main merge",async()=>{const f=queueFixture({legacy:true});eq(await f.run(true),"idle");eq(f.writes,[]);});
test("stale non-ancestor and changed base metadata cannot authorize a write",async()=>{for(const options of [{behind:true,staleBase:true,divergedBase:true},{behind:true,staleBase:true,changedBase:true}]){const f=queueFixture(options);await f.run(true);eq(f.writes,[]);}});
test("old-base CI cannot authorize a current-main merge",async()=>{const f=queueFixture({oldRunBase:true});eq(await f.run(true),"waiting");eq(f.writes,[]);});
test("legacy refresh does not ignore a failed security suite",async()=>{const f=queueFixture({behind:true,legacy:true,staleBase:true,failed:true});eq(await f.run(true),"idle");eq(f.writes,[]);});

test("delegation is off by default; owner-only grant and exact readiness", ()=>{
  const c=(id,body,user=owner)=>({id,body,user});
  const ready="/merge-queue ready 7 "+h1;
  eq(parseQueue([c(1,ready)]),[]);
  eq(parseQueue([c(1,"/merge-queue delegate enable",{id:999,type:"User"}),c(2,ready)]),[]);
  eq(parseQueue([c(1,"/merge-queue delegate enable",{id:OWNER,type:"Bot"}),c(2,ready)]),[]);
  eq(parseQueue([c(1,"/merge-queue delegate enable"),c(2,ready,{id:9,type:"User"})]),[]);
  eq(parseQueue([c(1,"/merge-queue delegate enable"),c(2,ready)]),[
    {n:7,sha:h1,ciOnly:false,approval:2,delegated:true,grant:1}
  ]);
  eq(parseQueue([c(1,"/merge-queue delegate enable"),c(2,ready+" ci-only")]),[]);
  eq(parseQueue([c(1,"/merge-queue delegate enable"),c(2,ready.slice(0,-1))]),[]);
});
test("revocation clears delegated entries, preserves manual ones, and does not resurrect them", ()=>{
  const c=(id,body)=>({id,body,user:owner});
  const prefix=[c(1,"/merge-queue delegate enable"),c(2,"/merge-queue ready 7 "+h1),c(3,"/merge-queue 8 "+h2)];
  const revoked=[...prefix,c(4,"/merge-queue delegate disable"),c(5,"/merge-queue delegate enable")];
  eq(parseQueue(revoked),[{n:8,sha:h2,ciOnly:false,approval:3}]);
  eq(parseQueue([...revoked,c(6,"/merge-queue ready 7 "+h3)]),[
    {n:8,sha:h2,ciOnly:false,approval:3},{n:7,sha:h3,ciOnly:false,approval:6,delegated:true,grant:5}
  ]);
  eq(parseQueue([...prefix,c(4,"/merge-queue cancel 7")]),[{n:8,sha:h2,ciOnly:false,approval:3}]);
});
test("delegated reports cannot replace manual owner approvals",()=>{
  eq(parseQueue([{id:1,user:owner,body:"/merge-queue delegate enable\n/merge-queue 7 "+h1},{id:2,user:owner,body:"/merge-queue ready 7 "+h2}]),
    [{n:7,sha:h1,ciOnly:false,approval:1}]);
});
test("delegated file scope is narrow and never permits deletions or mode changes",()=>{
  const d=["client/src/pages/Notes.jsx",blob(h1),blob(h2)];
  ok(delegatedScope([d,["ops/e2e/run.mjs",blob(h1),blob(h3)]]));
  ok(delegatedScope([["client/src/services/taskLibrary.js",blob(h1),blob(h2)],["client/tests/taskLibrary.test.mjs",blob(h1),blob(h3)]]));
  ok(!delegatedScope([["ops/e2e/run.mjs",blob(h1),blob(h3)]]));
  for(const path of ["server/a.js","client/src/firebase.js","client/src/services/api.js","client/package.json",".github/workflows/browser-e2e.yml","ops/merge-queue.mjs","client/vercel.json","docs/MERGE-QUEUE.md","client/src/context/AuthContext.jsx"]) {
    ok(!delegatedScope([d,[path,blob(h1),blob(h2)]]),path);
  }
  ok(!delegatedScope([[d[0],d[1],null]]));
  ok(!delegatedScope([[d[0],d[1],"blob:100755:"+h2]]));
  ok(!delegatedScope([[d[0],"blob:120000:"+h1,d[2]]]));
  ok(!delegatedScope(Array.from({length:13},()=>d)));
});
test("delegated candidate still requires owner-authored PR",()=>{
  ok(authorizedCandidate({user:owner},{delegated:true}));
  ok(!authorizedCandidate({user:{id:999,type:"User"}},{delegated:true}));
  ok(!authorizedCandidate({user:{id:OWNER,type:"Bot"}},{delegated:true}));
  ok(!authorizedCandidate({},{delegated:true}));
  ok(authorizedCandidate({},{}));
});
test("delegated ready entry merges only through ordinary gates",async()=>{
  const f=queueFixture({delegated:true});
  eq(await f.run(true),"merged");
  eq(f.writes,[{path:"pulls/7/merge",options:{method:"PUT",body:{sha:h1,merge_method:"merge"}}}]);
  for(const options of [{failed:true},{wrongAuthor:true},{delegateOutsideScope:true},{oldRunBase:true}]) {
    const blocked=queueFixture({delegated:true,...options});
    await blocked.run(true);
    eq(blocked.writes,[]);
  }
});
test("delegated entry syncs exact expected head; revocation before write stops both operations",async()=>{
  const f=queueFixture({delegated:true,behind:true});
  eq(await f.run(true),"waiting");
  eq(f.writes,[{path:"pulls/7/update-branch",options:{method:"PUT",body:{expected_head_sha:h1},expected:202}}]);
  for(const behind of [false,true]) {
    const blocked=queueFixture({delegated:true,behind,delegateRevoked:true});
    eq(await blocked.run(true),"waiting");
    eq(blocked.writes,[]);
  }
});

test("pending or conflicting queue head does not block a later verified merge",async()=>{
  for(const headPending of [true,false]){
    const f=queueFixture({secondReady:true,headPending});
    eq(await f.run(true),"merged");
    eq(f.writes,[{path:"pulls/7/merge",options:{method:"PUT",body:{sha:h1,merge_method:"merge"}}}]);
  }
});
test("pending candidate defers an unnecessary stale branch refresh",async()=>{
  const f=queueFixture({behind:true,secondReady:true,headPending:true});
  eq(await f.run(true),"waiting");
  eq(f.writes,[]);
});
test("late CI or status failure blocks write, external pending status blocks merge",async()=>{
  for(const options of [{statusChanged:true},{extraFailure:true},{otherStatusPending:true}]) {
    const f=queueFixture(options);await f.run(true);eq(f.writes,[]);
  }
});
test("stale privileged worker cannot mutate a newer main",async()=>{
  const f=queueFixture();
  eq(await f.run(true,{trustedMain:h3}),"waiting");
  eq(f.writes,[]);
});
test("native admission requires active separate grant, owner branch, exact head, and survives cancellation",()=>{
  const c=(id,body,user=owner)=>({id,body,user});
  const pr={number:7,user:owner,state:"open",merged:false,draft:false,head:{sha:h1,ref:"auto-merge/docs/readme",repo:{full_name:queueRepo}},base:{sha:h2,ref:"main",repo:{full_name:queueRepo}}};
  const d=c(1,"/merge-queue delegate enable"), n=c(2,"/merge-queue native enable");
  eq(nativeRequest(pr,parseLedger([d]),queueRepo),null);
  eq(nativeRequest(pr,parseLedger([n,d].map((v,i)=>({...v,id:i+1}))),queueRepo),null);
  const grant=parseLedger([d,n]);
  eq(nativeRequest(pr,grant,queueRepo),{n:7,sha:h1,ciOnly:false,delegated:true,native:true,grant:1,nativeGrant:2});
  for(const candidate of [{...pr,draft:true},{...pr,user:{id:999,type:"User"}},{...pr,head:{...pr.head,ref:"fix/readme"}},{...pr,head:{...pr.head,repo:{full_name:"someone/fork"}}}]) eq(nativeRequest(candidate,grant,queueRepo),null);
  for(const stop of ["/merge-queue cancel 7","/merge-queue native disable","/merge-queue delegate disable","/merge-queue 7 "+h1]) eq(nativeRequest(pr,parseLedger([d,n,c(3,stop)]),queueRepo),null);
  eq(nativeRequest(pr,parseLedger([d,n,c(3,"/merge-queue cancel 7"),c(4,"/merge-queue native disable"),c(5,"/merge-queue native enable")]),queueRepo),null);
});
test("native scope cannot change runtime, tests, security or privileged docs",()=>{
  ok(nativeScope([["README.md",blob(h1),blob(h2)]]));
  ok(nativeScope([["docs/FAQ.md",null,blob(h2)]]));
  for(const p of ["client/src/services/taskLibrary.js","client/tests/taskLibrary.test.mjs","docs/MERGE-QUEUE.md","docs/DEPLOYMENT-RUNBOOK.md",".github/workflows/browser-e2e.yml","ops/merge-queue.mjs"]) ok(!nativeScope([[p,blob(h1),blob(h2)]]),p);
  ok(!nativeScope([["README.md",blob(h1),null]]));
  ok(!nativeScope([["README.md",blob(h1),"blob:100755:"+h2]]));
});
test("native docs lane discovers, verifies, merges without per-PR comments; revocation fails closed",async()=>{
  const f=queueFixture({native:true});eq(await f.run(false),"merge");eq(f.writes,[]);
  const live=queueFixture({native:true});eq(await live.run(true),"merged");eq(live.writes,[{path:"pulls/7/merge",options:{method:"PUT",body:{sha:h1,merge_method:"merge"}}}]);
  for(const options of [{nativeRevoked:true},{wrongAuthor:true},{nativeWrongScope:true},{failed:true},{statusChanged:true}]) {
    const f=queueFixture({native:true,...options});await f.run(true);eq(f.writes,[]);
  }
});

test("owner pause/resume is separate from grants and can stop an in-flight decision",async()=>{
  const c=(id,body,user=owner)=>({id,body,user});
  const prefix=[c(1,"/merge-queue 7 "+h1),c(2,"/merge-queue pause")];
  ok(parseLedger(prefix).paused);
  ok(parseLedger([...prefix,c(3,"/merge-queue resume",{id:999,type:"User"})]).paused);
  ok(!parseLedger([...prefix,c(3,"/merge-queue resume")]).paused);
  eq(parseLedger(prefix).requests.length,1);
  for(const opts of [{paused:true},{pauseLate:true},{behind:true,pauseLate:true}]) {
    const f=queueFixture(opts);eq(await f.run(true),"waiting");eq(f.writes,[]);
  }
});
test("newest matching CI run wins even if a stale success appears first",()=>{
  const pr={number:7,head:{sha:h1}},old={id:11,event:"pull_request",head_sha:h1,head_repository:{full_name:queueRepo},pull_requests:[{number:7,head:{sha:h1},base:{sha:h2}}],status:"completed",conclusion:"success"};
  const newer={...old,id:12,conclusion:"failure"};
  eq(selectRun({workflow_runs:[old,newer]},pr,queueRepo,h2),newer);
  eq(selectRun({workflow_runs:[newer,old]},pr,queueRepo,h2),newer);
});
test("required job names must be unique; incomplete extra/status evidence never passes",()=>{
  const run={status:"completed",conclusion:"success"},job={name:"a",status:"completed",conclusion:"success"};
  eq(jobGate(run,{total_count:2,jobs:[job,job]},["a"]),"failed");
  eq(jobGate(run,{total_count:1,jobs:[job,job]},["a"]),"pending");
  ok(!completeStatuses({total_count:2,statuses:[{context:"Vercel",state:"success"}]}));
  ok(!completeStatuses({total_count:2,statuses:[{context:"Vercel",state:"success"},{context:"Vercel",state:"success"}]}));
  ok(completeStatuses({total_count:1,statuses:[{context:"Vercel",state:"success"}]}));
});
test("review requests and changes-requested decisions cannot be masked by comments",()=>{
  const r=(id,state,user=9)=>({id,state,user:{id:user}});
  eq(reviewState([r(1,"CHANGES_REQUESTED"),r(2,"COMMENTED")]),"failed");
  eq(reviewState([r(1,"CHANGES_REQUESTED"),r(2,"APPROVED",10)]),"failed");
  eq(reviewState([r(1,"CHANGES_REQUESTED"),r(2,"APPROVED")]),"success");
  eq(reviewState([r(1,"DISMISSED")]),"success");
  eq(reviewState([{id:1,state:"UNKNOWN",user:{id:9}}]),"pending");
});
test("late review, requested reviewers, incomplete status pagination and newest failed run stop writes",async()=>{
  for(const opts of [{reviewFailed:true},{reviewLate:true},{reviewRequested:true},{incompleteStatuses:true},{latestFailed:true},{behind:true,reviewFailed:true},{behind:true,reviewLate:true}]) {
    const f=queueFixture(opts);await f.run(true);eq(f.writes,[]);
  }
});
test("receipt binds exact head/base, authority, delta digest and run IDs",async()=>{
  const f=queueFixture();eq(await f.run(true),"merged");
  const line=f.logs.find(x=>x.startsWith("FINAL_EVIDENCE "));
  ok(line);
  const data=JSON.parse(line.slice("FINAL_EVIDENCE ".length));
  eq([data.pr,data.head,data.base,data.authority,data.lane],[7,h1,h2,1,"manual"]);
  ok(/^[a-f0-9]{64}$/.test(data.deltaSha256));
  eq(data.runs.map(r=>r.runId),[1,2]);
  ok(Object.values(data.gates).every(v=>v==="success"));
  const changed=receipt({number:7,head:{sha:h1}},h2,{approval:1},{changes:[["server/a.js",blob(h3),blob(h1)]]},{gates:data.gates,runs:data.runs});
  ok(changed.deltaSha256!==data.deltaSha256);
});
test("GET transient failures retry once, writes and rate limits never retry",async()=>{
  let calls=0;
  const response=(status)=>({status,ok:status>=200&&status<300,json:async()=>({status})});
  const api=githubApi(queueRepo,"fixture",{fetcher:async()=>response(++calls===1?503:200),sleep:async()=>{}});
  eq(await api("pulls/7"),{status:200});eq(calls,2);
  for(const [method,status] of [["PUT",503],["GET",429],["GET",403]]) {
    calls=0;
    const fail=githubApi(queueRepo,"fixture",{fetcher:async()=>{calls++;return response(status);},sleep:async()=>{}});
    await import("node:assert/strict").then(a=>a.rejects(fail("pulls/7",{method}),/GitHub API/));
    eq(calls,1);
  }
});
test("transport ambiguity and request budget stop mutation without retries",async()=>{
  const assert=(await import("node:assert/strict")).default;
  let calls=0;
  const lost=githubApi(queueRepo,"fixture",{fetcher:async()=>{calls++;throw Error("lost");},sleep:async()=>{}});
  await assert.rejects(lost("pulls/7/merge",{method:"PUT"}),/outcome uncertain/);eq(calls,1);
  const bounded=githubApi(queueRepo,"fixture",{maxRequests:1,fetcher:async()=>({ok:true,status:200,json:async()=>({})})});
  await bounded("pulls/7");
  await assert.rejects(bounded("pulls/7/merge",{method:"PUT"}),/budget exhausted/);
});
