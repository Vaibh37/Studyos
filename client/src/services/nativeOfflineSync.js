// Native-only, app-private persistent snapshots and a deliberately conservative
// outbox. Never send a queued write under another account or retry an uncertain
// creation/deletion. Reconcile remote changes before replaying an edit.
const SNAPSHOT_PATHS = new Set(["/api/tasks", "/api/notes", "/api/subjects", "/api/events", "/api/study-sessions"]);
const MUTABLE = { "/api/tasks": ["title","subjectId","priority","dueDate","dueTime","completed"], "/api/notes": ["title","content","subjectId","pinned"], "/api/events": ["title","date","type"], "/api/subjects": ["name","code","description","color"] };
const copy = value => JSON.parse(JSON.stringify(value));
const idOf = item => String(item?._id || "");
const isLocal = id => id.startsWith("offline-");
const normalize = (key,value) => {
  if (key === "subjectId") return String(value?._id || value || "");
  if (key === "dueDate" || key === "date") { const d = new Date(value); return value && Number.isFinite(+d) ? d.toISOString().slice(0,10) : null; }
  if (["completed","pinned"].includes(key)) return Boolean(value);
  return value ?? "";
};
const matches = (remote, payload) => !!remote && Object.entries(payload).every(([key,value]) => normalize(key,remote[key]) === normalize(key,value));
const mutation = (path,method) => {
  const m = /^(\/api\/(?:tasks|notes|events|subjects))(?:\/([^/?]+))?$/.exec(path);
  if (!m) return null;
  if (method === "POST" && !m[2]) return { list:m[1],id:"" };
  if (m[2] && (method === "DELETE" || (m[1]==="/api/tasks" && method==="PATCH") || (["/api/notes","/api/events","/api/subjects"].includes(m[1]) && method==="PUT"))) return {list:m[1],id:m[2]};
  return null;
};
const keyFor = uid => "studyos_native_outbox_v2:" + encodeURIComponent(uid);
const empty = () => ({ snapshots:{}, queue:[], aliases:{} });
export function createNativeOfflineSync({storage,getUser,isOnline,notify=()=>{}, now=Date.now, newId=()=>crypto.randomUUID()}) {
  let flight=null;
  const uidOf = user => typeof user?.uid==="string" && user.uid ? user.uid : "";
  const current = user => Boolean(uidOf(user)) && getUser()===user;
  const load = user => {
    if(!uidOf(user)) return empty();
    try {
      const raw=JSON.parse(storage.getItem(keyFor(uidOf(user))) || "null");
      if(raw?.snapshots && Array.isArray(raw.queue)) return {...raw,aliases:raw.aliases||{}};
    } catch {}
    return empty();
  };
  const save = (user,data,strict=false,signal=true) => {
    if(!current(user)) { if(strict)throw Error("Your account changed. Try again.");return false; }
    try { storage.setItem(keyFor(uidOf(user)),JSON.stringify(data)); }
    catch { if(strict)throw Error("Device storage is full. This change was not queued.");return false; }
    if(signal) notify();
    return true;
  };
  function status(user=getUser()) {
    const data=load(user);
    return { pending:data.queue.filter(x=>x.state==="pending"||(x.state==="sending"&&flight?.user===user)).length,
      blocked:data.queue.filter(x=>x.state==="blocked"||(x.state==="sending"&&flight?.user!==user)).map(x=>({id:x.opId,kind:x.list.split("/").at(-1),label:x.payload?.title || "Pending "+x.method.toLowerCase(),reason:x.reason || "A previous sync was interrupted. Check the server before trying again."})),
      cached:Object.keys(data.snapshots).length, syncing:flight?.user===user };
  }
  function project(data,path) {
    const raw=data.snapshots[path];
    if(!raw) return null;
    const values=new Map(raw.map(x=>[idOf(x),copy(x)]));
    for(const op of data.queue.filter(x=>x.list===path)){
      // Blocked versions stay available for the user's manual review.
      if(op.method==="DELETE") { if(op.state==="pending" || op.state==="sending") values.delete(op.id); }
      else values.set(op.id,{...(values.get(op.id)||op.base||{}),...op.local,_offlinePending:true});
    }
    return [...values.values()];
  }
  function cached(user,path) { return current(user) ? project(load(user),path) : null; }
  function record(user,path,values) {
    if(!current(user)||!SNAPSHOT_PATHS.has(path)||!Array.isArray(values))return false;
    const data=load(user);data.snapshots[path]=copy(values);return save(user,data,false,false);
  }
  function applyRemote(user,list,id,method,result) {
    if(!current(user))return;
    const data=load(user), rows=data.snapshots[list];
    if(!rows)return;
    data.snapshots[list]=rows.filter(item=>idOf(item)!==id && idOf(item)!==idOf(result));
    if(method!=="DELETE" && idOf(result))data.snapshots[list].unshift(copy(result));
    save(user,data,false,false);
  }
  function queuedMutation(user,path,options,method) {
    const spec=mutation(path,method);
    if(!current(user)||!spec)return null;
    const data=load(user);
    const related=data.queue.find(op=>op.list===spec.list&&op.id===spec.id);
    if(isOnline() && !related && !isLocal(spec.id)){let body={};try{body=JSON.parse(options.body||"{}");}catch{}if(!isLocal(String(body.subjectId||"")))return null;}
    if(!data.snapshots[spec.list])throw Error("Open this section online once before editing offline.");
    if(related && related.state!=="pending")throw Error("This item needs sync review in Android settings before it can be edited.");
    let payload={};
    if(method!=="DELETE"){
      try { payload=JSON.parse(options.body || "{}"); } catch {throw Error("Invalid offline edit");}
      if(!payload || typeof payload!=="object" || Array.isArray(payload) || Object.keys(payload).some(k=>!MUTABLE[spec.list].includes(k)))throw Error("This action requires an internet connection.");
    }
    const stamp=new Date(now()).toISOString();
    if(method==="POST"){
      const id="offline-"+newId();
      const local={_id:id,...(spec.list==="/api/tasks"?{completed:false,completedAt:null,priority:"medium"}:spec.list==="/api/notes"?{pinned:false}:{type:"other"}),...payload,createdAt:stamp,updatedAt:stamp};
      data.queue.push({opId:newId(),list:spec.list,id,method,payload,local,base:null,state:"pending"});
      save(user,data,true);return {value:{...local,_offlinePending:true}};
    }
    const previous=project(data,spec.list)?.find(x=>idOf(x)===spec.id);
    if(!previous)throw Error("This item isn't saved on your device.");
    if(method==="DELETE" && related?.method==="POST"){
      data.queue=data.queue.filter(x=>x!==related);save(user,data,true);return {value:null};
    }
    if(method==="DELETE"){
      if(related)Object.assign(related,{method:"DELETE",payload:{},local:previous});
      else data.queue.push({opId:newId(),list:spec.list,id:spec.id,method,payload:{},local:previous,base:previous,state:"pending"});
      save(user,data,true);return {value:null};
    }
    const local={...previous,...payload,updatedAt:stamp};
    if(Object.hasOwn(payload,"completed"))local.completedAt=payload.completed?stamp:null;
    if(related){
      related.payload={...related.payload,...payload};related.local=local;
    }else data.queue.push({opId:newId(),list:spec.list,id:spec.id,method,payload,local,base:previous,state:"pending"});
    save(user,data,true);return {value:{...local,_offlinePending:true}};
  }
  async function flush(user,request){
    if(!current(user)||!isOnline())return;
    if(flight)return flight.promise;
    const entry={user,promise:null};
    flight=entry;
    entry.promise=Promise.resolve().then(async()=>{
      // Interrupted writes are intentionally not retried automatically.
      let data=load(user);
      for(const op of data.queue)if(op.state==="sending"){op.state="blocked";op.reason="Sync was interrupted; the change may already exist on the server.";}
      save(user,data);
      while(current(user)&&isOnline()){
        data=load(user);
        const op=data.queue.find(x=>x.state==="pending");if(!op)break;
        let remote;
        try{remote=await request(op.list,{cache:"no-store"},user);}catch{break;}
        if(!current(user)||!isOnline())break;
        data=load(user);
        const latest=data.queue.find(x=>x.opId===op.opId);
        if(!latest || latest.state!=="pending")continue;
        data.snapshots[op.list]=copy(remote);
        const original=remote.find(x=>idOf(x)===latest.id);
        if(latest.method!=="POST"){
          if((latest.method==="DELETE"&&!original)||(latest.method!=="DELETE"&&matches(original,latest.payload))){
            data.queue=data.queue.filter(x=>x.opId!==latest.opId);save(user,data,true);continue;
          }
          if(!original || !latest.base?.updatedAt || original.updatedAt!==latest.base.updatedAt){
            latest.state="blocked";latest.reason="Changed on another device. Review this item before syncing.";save(user,data,true);continue;
          }
        }
        latest.state="sending";save(user,data,true);
        try{
          const payload={...latest.payload};
          if(typeof payload.subjectId==="string"&&isLocal(payload.subjectId)){
            if(!data.aliases[payload.subjectId])throw Error("The related subject needs sync review");
            payload.subjectId=data.aliases[payload.subjectId];
          }
          if(latest.method==="POST"&&latest.list==="/api/tasks")delete payload.completed;
          const result=await request(latest.method==="POST"?latest.list:latest.list+"/"+latest.id,
            {method:latest.method,...(latest.method==="DELETE"?{}:{body:JSON.stringify(payload)})},user);
          if(!current(user))break;
          data=load(user);
          if(latest.method!=="DELETE"&&!idOf(result))throw Error("Server result could not be verified");
          data.queue=data.queue.filter(x=>x.opId!==latest.opId);
          data.snapshots[latest.list]=(data.snapshots[latest.list]||[]).filter(x=>idOf(x)!==latest.id&&idOf(x)!==idOf(result));
          if(latest.method!=="DELETE")data.snapshots[latest.list].unshift(copy(result));
          if(latest.method==="POST"){
            data.aliases[latest.id]=idOf(result);
            if(latest.list==="/api/subjects"){for(const pending of data.queue){if(pending.payload?.subjectId===latest.id)pending.payload.subjectId=idOf(result);if(pending.local?.subjectId===latest.id)pending.local.subjectId=idOf(result);}}
            while(Object.keys(data.aliases).length>500)delete data.aliases[Object.keys(data.aliases)[0]];
            if(latest.list==="/api/tasks"&&latest.payload.completed===true&&!result.completed){
              data.queue.push({opId:newId(),list:latest.list,id:idOf(result),method:"PATCH",payload:{completed:true},local:{...result,completed:true,completedAt:latest.local.completedAt},base:result,state:"pending"});
            }
          }
          save(user,data,true);
        }catch(error){
          if(!current(user))break;
          data=load(user);const failed=data.queue.find(x=>x.opId===latest.opId);
          if(failed){failed.state="blocked";failed.reason=error.uncertain?"The server may have saved this change. Check before retrying.":"The change could not be verified or was rejected. Review it before retrying.";save(user,data,true);}
          if(!isOnline())break;
        }
      }
    }).finally(()=>{if(flight===entry)flight=null;notify();});
    notify();return entry.promise;
  }
  function discard(user,id) {
    const data=load(user),op=data.queue.find(x=>x.opId===id);
    if(!op||op.state==="pending"||op.state==="sending")return false;
    data.queue=data.queue.filter(x=>x.opId!==id);return save(user,data,true);
  }
  function clear(uid) {
    if(typeof uid!=="string"||!uid)return;
    storage.removeItem(keyFor(uid));notify();
  }
  function resolveId(user,id) { return current(user) ? load(user).aliases[id] || id : id; }
  function resolvePath(user,path,method) {
    const spec=mutation(path,method);
    const replacement=spec?.id && resolveId(user,spec.id);
    return replacement && replacement!==spec.id ? spec.list+"/"+replacement : path;
  }
  return {cached,record,queuedMutation,applyRemote,flush,status,discard,mutation,resolveId,resolvePath,clear};
}
