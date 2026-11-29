import test from "node:test";
import assert from "node:assert/strict";
import { createNativeOfflineSync } from "../src/services/nativeOfflineSync.js";
import { createStudyApiClient } from "../src/services/studyApiClient.js";
const stamp="2026-11-29T10:00:00.000Z";
const a={uid:"a",getIdToken:async()=>"token-a"},b={uid:"b",getIdToken:async()=>"token-b"};
const task={_id:"task1",title:"Read",completed:false,updatedAt:stamp};
const note={_id:"note1",title:"Original",content:"hello",pinned:false,updatedAt:stamp};
function fixture(){
  const store=new Map();let user=a,online=true,id=0;
  const storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  const make=()=>createNativeOfflineSync({storage,getUser:()=>user,isOnline:()=>online,now:()=>Date.parse("2026-11-29T11:00:00Z"),newId:()=>String(++id)});
  return {get user(){return user;},set user(v){user=v;},get online(){return online;},set online(v){online=v;},make,store,storage,getUser:()=>user,isOnline:()=>online};
}
const change=(sync,user,path,method,body)=>sync.queuedMutation(user,path,{body:JSON.stringify(body)},method);
test("native cache survives process reload and does not cross accounts",()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/tasks",[task]);s.record(a,"/api/notes",[note]);
 f.online=false;assert.equal(f.make().cached(a,"/api/tasks")[0].title,"Read");f.user=b;
 assert.equal(s.cached(a,"/api/tasks"),null);assert.equal(s.cached(b,"/api/tasks"),null);
 assert.equal(s.queuedMutation(a,"/api/tasks/task1",{body:"{}"},"PATCH"),null);
});
test("task updates persist and sync only after remote version matches",async()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/tasks",[task]);f.online=false;
 const pending=change(s,a,"/api/tasks/task1","PATCH",{completed:true}).value;
 assert.equal(pending.completed,true);assert.equal(pending._offlinePending,true);
 const restarted=f.make();assert.equal(restarted.cached(a,"/api/tasks")[0].completed,true);
 f.online=true;let writes=0;
 await restarted.flush(a,async(path,options)=>{if(!options.method)return [task];writes++;return {...task,completed:true,updatedAt:"2026-11-29T11:00:01Z"};});
 assert.equal(writes,1);assert.equal(restarted.status().pending,0);assert.equal(restarted.cached(a,"/api/tasks")[0]._offlinePending,undefined);
});
test("remote conflicts preserve local note and never overwrite server",async()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/notes",[note]);f.online=false;change(s,a,"/api/notes/note1","PUT",{title:"local"});
 f.online=true;await s.flush(a,async(path,options)=>{assert.equal(options.method,undefined);return [{...note,title:"remote",updatedAt:"2026-11-29T12:00:00Z"}];});
 assert.equal(s.status().blocked.length,1);assert.equal(s.cached(a,"/api/notes")[0].title,"local");
 s.discard(a,s.status().blocked[0].id);assert.equal(s.cached(a,"/api/notes")[0].title,"remote");
});
test("offline creates merge subsequent edits and uncertain writes are not replayed",async()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/notes",[]);f.online=false;
 const local=change(s,a,"/api/notes","POST",{title:"New",content:""}).value;
 change(s,a,"/api/notes/"+local._id,"PUT",{title:"New edited",content:"body"});
 f.online=true;let writes=0;
 const request=async(path,options)=>{if(!options.method)return [];writes++;assert.equal(JSON.parse(options.body).content,"body");throw Object.assign(Error("timeout"),{uncertain:true});};
 await s.flush(a,request);await f.make().flush(a,request);
 assert.equal(writes,1);assert.equal(s.status().blocked.length,1);
});
test("offline create followed by delete never contacts server",async()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/tasks",[]);f.online=false;
 const local=change(s,a,"/api/tasks","POST",{title:"Temporary"}).value;
 change(s,a,"/api/tasks/"+local._id,"DELETE",{});f.online=true;
 await s.flush(a,()=>assert.fail("unexpected request"));
 assert.equal(s.status().pending,0);assert.deepEqual(s.cached(a,"/api/tasks"),[]);
});
test("offline API uses cached study reads and queues explicit supported edits, but not verified sessions",async()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/tasks",[task]);f.online=false;
 const client=createStudyApiClient({apiUrl:"http://local",getUser:f.getUser,isOnline:f.isOnline,offlineSync:s,getAppCheckToken:async()=>null,fetcher:async()=>{throw TypeError("offline");}});
 assert.equal((await client.readStudyData("/api/tasks"))[0].title,"Read");
 assert.equal((await client.apiRequest("/api/tasks/task1",{method:"PATCH",body:'{"completed":true}'}))._offlinePending,true);
 await assert.rejects(client.apiRequest("/api/study-sessions",{method:"POST",body:"{}"}),{uncertain:true});
});
test("new offline task can be completed and obtains its server ID without duplicate create",async()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/tasks",[]);f.online=false;
 const local=change(s,a,"/api/tasks","POST",{title:"New"}).value;
 change(s,a,"/api/tasks/"+local._id,"PATCH",{completed:true});
 f.online=true;let remote=[],writes=[];
 await s.flush(a,async(path,opt)=>{
   if(!opt.method)return remote;
   writes.push(opt.method);
   if(opt.method==="POST"){assert.equal(JSON.parse(opt.body).completed,undefined);remote=[{...task,_id:"server",title:"New"}];return remote[0];}
   remote=[{...remote[0],completed:true}];return remote[0];
 });
 assert.deepEqual(writes,["POST","PATCH"]);assert.equal(s.resolveId(a,local._id),"server");assert.equal(s.cached(a,"/api/tasks")[0].completed,true);
});

test("offline subject creation resolves dependent task references before uploading",async()=>{
 const f=fixture(),s=f.make();s.record(a,"/api/subjects",[]);s.record(a,"/api/tasks",[]);f.online=false;
 const subject=change(s,a,"/api/subjects","POST",{name:"Physics",color:"#aabbcc"}).value;
 change(s,a,"/api/tasks","POST",{title:"Motion",subjectId:subject._id});
 f.online=true;const requests=[];
 await s.flush(a,async(path,opt)=>{if(!opt.method)return [];const body=JSON.parse(opt.body);requests.push([path,body]);return {_id:path.endsWith("subjects")?"real-subject":"real-task",...body};});
 assert.equal(requests[1][1].subjectId,"real-subject");assert.equal(s.status().pending,0);
});
