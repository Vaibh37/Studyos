import { Capacitor } from "@capacitor/core";
import { auth } from "../firebase";
import { applyDeckAction, makeDeck, summarizeDeck, MAX_DECKS } from "./flashcardCore.mjs";
import apiRequest from "./api";
const enabled=()=>Capacitor.getPlatform()==="android"&&!!auth.currentUser?.uid;
const key=uid=>"studyos_native_decks_v3:"+uid;
const load=uid=>{try{return JSON.parse(localStorage.getItem(key(uid))||"null")||{list:null,decks:{},queue:[]};}catch{return {list:null,decks:{},queue:[]};}};
const send=(path,method,payload)=>apiRequest(path,{method,cache:"no-store",...(payload?{body:JSON.stringify(payload)}:{})});
const notify=()=>window.dispatchEvent(new Event("studyos-offline-sync"));
const save=(uid,data)=>{if(auth.currentUser?.uid!==uid)throw Error("Your account changed.");localStorage.setItem(key(uid),JSON.stringify(data));notify();};
const offline=()=>navigator.onLine===false;
const summarize=data=>{const values=new Map((data.list||[]).map(d=>[d._id,d]));for(const d of Object.values(data.decks))values.set(d._id,summarizeDeck(d));for(const op of data.queue)if(op.method==="DELETE"&&op.state!=="blocked")values.delete(op.id);return [...values.values()];};
let flight=null;
export function deckSyncStatus(){if(!enabled())return {pending:0,blocked:[]};const d=load(auth.currentUser.uid);return {pending:d.queue.filter(x=>x.state==="pending"||x.state==="sending").length,blocked:d.queue.filter(x=>x.state==="blocked").map(x=>({id:x.opId,label:"Flashcard deck",reason:x.reason}))};}
export async function nativeDeckRequest(path,method,payload){
  if(!enabled())return send(path,method,payload);
  const uid=auth.currentUser.uid,id=path.split("/")[3],data=load(uid),related=data.queue.some(x=>x.id===id);
  if(method==="GET"){
    if(id&&related&&data.decks[id])return data.decks[id];
    if(!offline()){try{const result=await send(path,method);const latest=load(uid);if(id){if(!latest.queue.some(x=>x.id===id))latest.decks[id]=result;}else {latest.list=result;const ids=new Set(result.map(x=>x._id));for(const id of Object.keys(latest.decks))if(!ids.has(id)&&!latest.queue.some(x=>x.id===id))delete latest.decks[id];}save(uid,latest);return id?(latest.decks[id]||result):summarize(latest);}catch(e){if(!offline()&&!["NETWORK","TIMEOUT","OFFLINE"].includes(e.code))throw e;}}
    if(id&&data.decks[id])return data.decks[id];
    if(!id&&data.list!==null)return summarize(data);
    throw Error("Open this deck online once to make it available offline.");
  }
  const queued=offline()||related;
  if(!queued){const result=await send(path,method,payload);const latest=load(uid);if(method==="DELETE"){if(id){delete latest.decks[id];latest.list=(latest.list||[]).filter(x=>x._id!==id);}else {latest.list=[];latest.decks={};}}else latest.decks[result._id]=result;save(uid,latest);return result;}
  if(data.queue.some(x=>x.id===id&&x.state!=="pending"))throw Error("This deck needs sync review in Settings.");
  if(!id&&method==="DELETE")throw Error("Clearing the whole deck library requires a connection.");
  let result,opId=crypto.randomUUID(),deckId=id;
  if(method==="POST"){if(summarize(data).length>=MAX_DECKS)throw Error("Deck limit reached.");result=makeDeck(payload);deckId=result._id;data.list??=[];data.decks[deckId]=result;}
  else if(method==="PATCH"){if(!data.decks[id])throw Error("Open the deck online first.");result=applyDeckAction(data.decks[id],payload);data.decks[id]=result;}
  else if(method==="DELETE"){if(!data.decks[id])throw Error("Open this deck online first.");result=null;}
  else throw Error("Unsupported offline operation");
  data.queue.push({opId,id:deckId,path,method,payload,baseRevision:data.decks[deckId]?.revision,state:"pending"});save(uid,data);
  return result;
}
export async function syncNativeDecks(){
  if(!enabled()||offline()||flight)return flight;
  const uid=auth.currentUser.uid;
  flight=(async()=>{
    let data=load(uid);for(const op of data.queue)if(op.state==="sending"){op.state="blocked";op.reason="Interrupted sync. Verify the server version before discarding.";}save(uid,data);
    while(auth.currentUser?.uid===uid&&!offline()){
      data=load(uid);const op=data.queue.find(x=>x.state==="pending"&&!data.queue.some(y=>y.id===x.id&&y.state==="blocked"));if(!op)break;
      if(op.method==="DELETE"){try{const remote=await send(op.path,"GET");if(remote.revision!==op.baseRevision){op.state="blocked";op.reason="Deck changed on another device.";save(uid,data);continue;}}catch{break;}}
      op.state="sending";save(uid,data);
      try{const result=await send(op.path,op.method,op.payload);if(auth.currentUser?.uid!==uid)break;data=load(uid);data.queue=data.queue.filter(x=>x.opId!==op.opId);if(!data.queue.some(x=>x.id===op.id)){if(op.method==="DELETE"){delete data.decks[op.id];data.list=(data.list||[]).filter(x=>x._id!==op.id);}else data.decks[op.id]=result;}save(uid,data);}
      catch(e){if(auth.currentUser?.uid!==uid)break;data=load(uid);const failed=data.queue.find(x=>x.opId===op.opId);if(failed){failed.state="blocked";failed.reason="Deck changed or sync could not be verified. Local version retained.";save(uid,data);}if(offline())break;}
    }
  })().finally(()=>{flight=null;notify();});
  return flight;
}
export function discardDeckSync(opId){if(!enabled())return;const uid=auth.currentUser.uid,data=load(uid),op=data.queue.find(x=>x.opId===opId&&x.state==="blocked");if(!op)return;data.queue=data.queue.filter(x=>x.id!==op.id);delete data.decks[op.id];data.list=(data.list||[]).filter(x=>x._id!==op.id);save(uid,data);}
if(typeof window!=="undefined"){window.addEventListener("online",()=>void syncNativeDecks().catch(()=>{}));window.setInterval(()=>{if(deckSyncStatus().pending)void syncNativeDecks().catch(()=>{});},60000);document.addEventListener("visibilitychange",()=>{if(!document.hidden)void syncNativeDecks().catch(()=>{});});}
