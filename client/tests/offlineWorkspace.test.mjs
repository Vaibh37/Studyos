import test from "node:test";
import assert from "node:assert/strict";
import { NOTE_PATH, SUMMARY_PATH, queueNote, viewList, reconcileNote, commitNote, markConflict, limitVault, MAX_PENDING } from "../src/services/offlineCore.mjs";
import { createStudyApiClient } from "../src/services/studyApiClient.js";
const note={_id:"aaaaaaaaaaaaaaaaaaaaaaaa", title:"A",content:"Original",subjectId:null,pinned:false,__v:4};
const vault=()=>({owner:"alice",generation:"g",lists:{[NOTE_PATH]:{at:"t",rows:[structuredClone(note)]}},pending:{}});
const time="2026-12-05T10:00:00.000Z";
test("offline edits survive serialization and preserve the first revision for CAS",()=>{
  let v=vault();
  const first=queueNote(v,note,{...note,content:"One"},{now:time});
  v=JSON.parse(JSON.stringify(v));
  queueNote(v,first,{...first,content:"Two"},{now:time});
  const pending=v.pending[note._id];
  assert.equal(pending.baseRevision,4);
  assert.equal(pending.local.content,"Two");
  assert.equal(viewList(v,NOTE_PATH).length,1);
  assert.equal(viewList(v,NOTE_PATH)[0]._offlinePending,true);
  assert(!("content" in viewList(v,SUMMARY_PATH)[0]));
  assert.equal(reconcileNote(pending,note),"update");
  assert.equal(reconcileNote(pending,{...note,__v:5,content:"Cloud changed"}),"conflict");
  assert.equal(reconcileNote(pending,{...note,__v:5,content:"Two"}),"committed");
  assert.throws(()=>queueNote(v,note,{...note,content:"Stale tab"},{now:time}),{status:409});
});
test("conflicts preserve both copies; discarding pending reveals the latest cloud version",()=>{
  const v=vault();
  const edited=queueNote(v,note,{...note,content:"Offline text"},{now:time});
  const remote={...note,content:"Cloud text",__v:5};
  markConflict(v,note._id,remote,time);
  assert.equal(viewList(v,NOTE_PATH)[0]._offlineConflict,true);
  queueNote(v,edited,{...edited,content:"Still safe"},{now:time});
  assert.equal(v.pending[note._id].state,"conflict");
  delete v.pending[note._id];
  assert.equal(viewList(v,NOTE_PATH)[0].content,"Cloud text");
});
test("uncertain creates verify stable ID and never resurrect a possibly deleted note",()=>{
  const v=vault(), id="bbbbbbbbbbbbbbbbbbbbbbbb";
  const local=queueNote(v,null,{title:"New note",content:"Local"},{now:time,newId:id,nonce:"c".repeat(32)});
  assert.equal(reconcileNote(v.pending[id],null),"create");
  v.pending[id].attempted=true;
  assert.equal(reconcileNote(v.pending[id],null),"conflict");
  assert.equal(reconcileNote(v.pending[id],{...local,content:"Changed"}),"conflict");
  assert.equal(reconcileNote(v.pending[id],{...local,__v:2}),"committed");
  commitNote(v,id,{...local,__v:2},time);
  assert.equal(Object.keys(v.pending).length,0);
  assert.equal(viewList(v,NOTE_PATH).filter(n=>n._id===id).length,1);
});
test("bounded queues reject excess pending records",()=>{
  const v=vault();
  for(let i=0;i<=MAX_PENDING;i++) queueNote(v,null,{title:"Note"+i},{now:time,newId:String(i),nonce:"a".repeat(32)});
  assert.throws(()=>limitVault(v),/full/);
});
test("offline list access is opt-in and direct backup reads are never replaced by cached content",async()=>{
  const user={getIdToken:async()=>"token"}, snapshot=[note];
  let connected=false,requests=0;
  const api=createStudyApiClient({
    apiUrl:"https://test.invalid",getUser:()=>user,getAppCheckToken:async()=>null,
    isOnline:()=>connected,fetcher:async()=>{requests++;return {ok:false,status:403,json:async()=>({})};},
    offline:{enabled:u=>u===user,read:async()=>snapshot,remember:async()=>{throw Error("unexpected")}}
  });
  assert.deepEqual(await api.readStudyData(NOTE_PATH),snapshot);
  assert.equal(requests,0);
  await assert.rejects(api.apiRequest(NOTE_PATH),{status:403});
  connected=true;
  await assert.rejects(api.readStudyData(NOTE_PATH,{fresh:true}),{status:403});
  assert.equal(requests,2);
});

test("unverified offline note sync responses retain pending edits", async () => {
  const { commitNote, NOTE_PATH } = await import("../src/services/offlineCore.mjs");
  const local={_id:"owned",title:"Draft",content:"unsynced"}, v={pending:{owned:{local}},lists:{[NOTE_PATH]:{rows:[{...local,content:"cloud"}]}}};
  const before=structuredClone(v);
  assert.throws(()=>commitNote(v,"owned",{_id:"wrong"},"now"),/verified/);
  assert.deepEqual(v,before);
});

test("enforce offline capacity using UTF-8 bytes rather than character count", async () => {
  const { limitVault, MAX_BYTES } = await import("../src/services/offlineCore.mjs");
  const vault = { pending: {}, lists: { notes: "é".repeat(MAX_BYTES / 2) } };
  assert.ok(JSON.stringify(vault).length < MAX_BYTES);
  assert.throws(() => limitVault(vault), /Offline workspace is full/);
  assert.equal(limitVault({ pending: {}, lists: {} }).pending instanceof Object, true);
});

test("require an actual string generation for offline account opt-in", async () => {
  const { offlineEnabled } = await import("../src/services/offlinePreference.js");
  const property = Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  let marker = { owner: "alice", generation: ["aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"] };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => JSON.stringify(marker) } });
  try {
    assert.equal(offlineEnabled({ uid: "alice" }), false);
    marker.generation = marker.generation[0]; assert.equal(offlineEnabled({ uid: "alice" }), true);
    assert.equal(offlineEnabled({ uid: "bob" }), false);
  } finally { if(property) Object.defineProperty(globalThis,"localStorage",property); else delete globalThis.localStorage; }
});

test("fail closed when optional offline preference JSON cannot be decoded", async () => {
  const {offlineEnabled,offlineMarker}=await import("../src/services/offlinePreference.js");
  const desc=Object.getOwnPropertyDescriptor(globalThis,"localStorage");Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem(){return "{"}}});
  try {assert.equal(offlineMarker(),null);assert.equal(offlineEnabled({uid:"alice"}),false);} finally {if(desc)Object.defineProperty(globalThis,"localStorage",desc);else delete globalThis.localStorage;}
});
