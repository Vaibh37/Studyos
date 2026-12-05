import { auth } from "../firebase";
import { OFFLINE_KEY, offlineMarker, offlineEnabled, emitOfflineChange } from "./offlinePreference";
import { OFFLINE_PATHS, NOTE_PATH, SUMMARY_PATH, viewList, queueNote, commitNote, markConflict, reconcileNote, limitVault, sameFields, fieldsOf } from "./offlineCore.mjs";

const DB = "studyos-offline-v1", STORE = "workspace", KEY = "active", LOCK = "studyos-offline-workspace";
const now = () => new Date().toISOString();
const changed = () => { emitOfflineChange(); window.dispatchEvent(new Event("studyos-offline-synced")); };
let database;
function openDb() {
  return database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { database = null; throw error; });
}
const sameMarker = (a,b) => a?.owner === b?.owner && a?.generation === b?.generation;
function assertUser(user, marker) {
  if (!user || auth.currentUser !== user || (marker && (!offlineEnabled(user) || !sameMarker(marker, offlineMarker()))))
    throw Error("Your offline account changed. Reopen StudyOS.");
}
async function transaction(update) {
  const db = await openDb();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(STORE,"readwrite");
    const store = tx.objectStore(STORE);
    let result, failure;
    store.get(KEY).onsuccess = event => {
      try {
        const operation = update(event.target.result);
        result = operation.result;
        if (operation.erase) store.delete(KEY);
        else if (operation.vault) store.put(limitVault(operation.vault), KEY);
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = tx.onerror = () => reject(failure || tx.error || Error("Offline storage could not be saved."));
  });
}
async function access(user, update, marker = offlineMarker()) {
  assertUser(user,marker);
  if (!marker || !offlineEnabled(user)) throw Error("Offline workspace is not enabled.");
  const result = await transaction(vault => {
    assertUser(user,marker);
    if (!vault || !sameMarker(vault, marker)) throw Error("Offline download is missing. Re-enable it in Settings.");
    return update(vault);
  });
  assertUser(user,marker);
  return result;
}
const locked = fn => {
  if (!navigator.locks) throw Error("This browser does not support safe offline editing.");
  return navigator.locks.request(LOCK, fn);
};
export async function preparePublicShell() {
  if (!navigator.serviceWorker || !window.isSecureContext) throw Error("Offline access requires HTTPS or localhost.");
  const registration = await navigator.serviceWorker.register("/studyos-offline-sw.js",{scope:"/"});
  if (registration.active?.state === "activated") return;
  let timer;
  try {
    await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("Offline download didn't finish. Try again while connected.")), 45_000);
    })]);
  } finally { clearTimeout(timer); }
}
export async function prepareOffline(user, request) {
  if (!navigator.onLine) throw Error("Connect to download your workspace first.");
  return locked(async () => {
    assertUser(user);
    if (offlineEnabled(user)) return;
    const capability = await request(NOTE_PATH+"/offline-capability",{cache:"no-store"});
    if (capability?.version!==1) throw Error("This backend does not support offline note sync yet.");
    const results = await Promise.all(OFFLINE_PATHS.map(path => request(path,{cache:"no-store"})));
    assertUser(user);
    if (!results.every(Array.isArray)) throw Error("Could not download complete study data.");
    await preparePublicShell();
    assertUser(user);
    const marker = {owner:user.uid,generation:crypto.randomUUID()};
    await transaction(() => {
      assertUser(user);
      return {vault:{...marker,lists:Object.fromEntries(OFFLINE_PATHS.map((path,i)=>[path,{at:now(),rows:results[i]}])),pending:{}}};
    });
    try { assertUser(user); localStorage.setItem(OFFLINE_KEY,JSON.stringify(marker)); }
    catch (error) { await erase(marker); throw error; }
    emitOfflineChange();
  });
}
async function erase(marker) {
  await transaction(vault => ({erase: Boolean(vault && sameMarker(vault,marker))}));
}
export function clearOfflineForScope(user) {
  if (auth.currentUser !== user) return;
  const marker=offlineMarker();
  if (!marker || marker.owner===user?.uid) return;
  localStorage.removeItem(OFFLINE_KEY);
  emitOfflineChange();
  void erase(marker).catch(()=>{});
}
export async function offlineStatus(user) {
  if (!offlineEnabled(user)) return {enabled:false,pending:0,conflicts:0};
  return access(user,vault => ({result:{enabled:true,pending:Object.keys(vault.pending).length,
    conflicts:Object.values(vault.pending).filter(p=>p.state==="conflict").length,
    downloaded:(vault.lists[NOTE_PATH]?.rows||[]).length}}));
}
export async function guardOfflineLogout(user) {
  if (!offlineEnabled(user)) return;
  await disableOffline(user);

}
export async function disableOffline(user, discard = false) {
  return locked(async () => {
    const marker=offlineMarker();
    assertUser(user,marker);
    if (!offlineEnabled(user)) return;
    if (!discard && (await offlineStatus(user)).pending) throw Error("Sync or remove pending offline notes in Settings → Data & Backup first.");
    await erase(marker);
    if (sameMarker(marker,offlineMarker())) localStorage.removeItem(OFFLINE_KEY);
    emitOfflineChange();
  });
}
export async function readOfflineList(user,path) {
  return access(user,vault=>({result:viewList(vault,path)}));
}
export async function rememberOfflineList(user,path,rows) {
  return access(user,vault=>{
    if (path === SUMMARY_PATH) {
      // Summary is not a full snapshot, but pending notes belong in its counts.
      const old=vault.lists[NOTE_PATH];
      vault.lists[NOTE_PATH]={at:now(),rows};
      const result=viewList(vault,path);
      vault.lists[NOTE_PATH]=old;
      return {result};
    }
    vault.lists[path]={at:now(),rows};
    const result=viewList(vault,path);
    return {vault,result};
  });
}
export async function rememberMutation(user,path,method,data) {
  if (/^\/api\/account(?:\/|$)/.test(path) && method==="DELETE" && (data?.deleted===true || path==="/api/account")) {
    const marker=offlineMarker();
    if (offlineEnabled(user)) { localStorage.removeItem(OFFLINE_KEY); emitOfflineChange(); await erase(marker); }
    return;
  }
  const listPath=OFFLINE_PATHS.find(p=>path===p || path.startsWith(p+"/"));
  if (!listPath) return;
  await access(user,vault=>{
    const list=vault.lists[listPath];
    if(!list) return {};
    if (data?._id && (method==="POST" || method==="PUT" || method==="PATCH")) {
      list.rows=[data,...list.rows.filter(r=>r._id!==data._id)];
    } else if(method==="DELETE" && path.slice(listPath.length+1).match(/^[a-f0-9]{24}$/i)) {
      list.rows=list.rows.filter(r=>r._id!==path.slice(listPath.length+1));
    } else return {};
    list.at=now();
    return {vault};
  });
}
async function reserve(user) {
  const nonce=crypto.randomUUID().replace(/-/g,"");
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("studyos-offline-note-v1\0"+user.uid+"\0"+nonce));
  return {nonce,newId:[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,"0")).join("").slice(0,24)};
}
export async function saveOfflineNote(user,original,fields) {
  const result=await locked(async()=>{
    const marker=offlineMarker();
    const identity=original?{}:await reserve(user);
    return access(user,vault=>({vault,result:queueNote(vault,original,fields,{...identity,now:now()})}),marker);
  });
  emitOfflineChange();
  return result;
}
export async function resolveOfflineConflict(user,id,keepBoth) {
  await locked(async()=>{
    const marker=offlineMarker(), identity=keepBoth?await reserve(user):{};
    await access(user,vault=>{
      const item=vault.pending[id];
      if(item?.state!=="conflict") throw Error("This conflict has already changed.");
      delete vault.pending[id];
      if(keepBoth) queueNote(vault,null,fieldsOf(item.local),{...identity,now:now()});
      return {vault};
    },marker);
  });
  changed();
}
export async function syncOfflineNotes(user,request) {
  if (!offlineEnabled(user)||!navigator.onLine) return;
  await locked(async()=>{
    const marker=offlineMarker();
    if(!offlineEnabled(user)||auth.currentUser!==user) return;
    const pending=await access(user,vault=>({result:Object.values(vault.pending).filter(p=>p.state==="pending")}),marker);
    let didChange=false;
    const controller=new AbortController();
    const abort=()=>controller.abort();
    window.addEventListener("offline",abort,{once:true});
    try {
      for(const item of pending) {
        if(!navigator.onLine) break;
        assertUser(user,marker);
        let remote=null;
        try { remote=await request(NOTE_PATH+"/"+item.id,{cache:"no-store",signal:controller.signal}); }
        catch(error) { if(error.status!==404) throw error; }
        const action=reconcileNote(item,remote);
        if(action==="conflict" || action==="committed") {
          await access(user,vault=>{
            if(action==="committed") commitNote(vault,item.id,remote,now());
            else markConflict(vault,item.id,remote,now());
            return {vault};
          },marker);
          didChange=true;
          continue;
        }
        if(action==="create") await access(user,vault=>{
          vault.pending[item.id].attempted=true;
          return {vault};
        },marker);
        try {
          assertUser(user,marker);
          const saved=await request(action==="create"?NOTE_PATH:NOTE_PATH+"/"+item.id,{
            signal:controller.signal,method:action==="create"?"POST":"PUT",
            body:JSON.stringify({...fieldsOf(item.local),...(action==="create"?{offlineNonce:item.nonce}:{expectedRevision:item.baseRevision})})
          });
          if(saved?._id!==item.id || !sameFields(item.local,saved)) throw Error("Sync response did not match the offline note.");
          await access(user,vault=>{commitNote(vault,item.id,saved,now());return {vault};},marker);
          didChange=true;
        } catch(error) {
          if(![404,409].includes(error.status)) throw error;
          assertUser(user,marker);
          let latest=null;
          try { latest=await request(NOTE_PATH+"/"+item.id,{cache:"no-store",signal:controller.signal}); }
          catch(e) { if(e.status!==404) throw e; }
          await access(user,vault=>{
            if(latest && sameFields(item.local,latest)) commitNote(vault,item.id,latest,now());
            else markConflict(vault,item.id,latest,now());
            return {vault};
          },marker);
          didChange=true;
        }
      }
    } finally { window.removeEventListener("offline",abort); if(didChange) changed(); else emitOfflineChange(); }
  });
}
