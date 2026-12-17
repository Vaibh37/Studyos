import { MAX_PDF_BYTES,validDocumentId } from "./documentStudyCore.mjs";
const DB="studyos-document-library-v1", STORE="pdfs", MAX_FILES=8, MAX_TOTAL=80*1024*1024;
let dbFlight;
function openDb() {
  if(dbFlight)return dbFlight;
  const flight=new Promise((resolve,reject)=>{
    let settled=false,request;
    const fail=error=>{if(!settled){settled=true;clearTimeout(timer);reject(error);}};
    const timer=setTimeout(()=>fail(Error("Local document storage took too long to open. Close other StudyOS tabs and try again.")),15_000);
    try{request=indexedDB.open(DB,1);}catch(error){fail(error);return;}
    request.onupgradeneeded=()=>{
      if(settled){request.transaction.abort();return;}
      const store=request.result.createObjectStore(STORE,{keyPath:["owner","id"]});
      store.createIndex("owner","owner");
    };
    request.onsuccess=()=>{
      const db=request.result;
      if(settled){db.close();return;}
      settled=true;clearTimeout(timer);
      db.onversionchange=()=>{db.close();if(dbFlight===flight)dbFlight=null;};
      db.onclose=()=>{if(dbFlight===flight)dbFlight=null;};
      resolve(db);
    };
    request.onerror=()=>fail(request.error);
    request.onblocked=()=>fail(Error("Close other StudyOS tabs before opening the local document library."));
  });
  dbFlight=flight;
  flight.catch(()=>{if(dbFlight===flight)dbFlight=null;});
  return flight;
}
function validate(owner,id) {
  if(typeof owner!=="string"||!owner||owner.length>180||(id!==undefined&&!validDocumentId(id)))throw Error("Invalid document scope.");
}
function metadata({owner,id,name,size,pages,lastPage,updatedAt}){return {owner,id,name,size,pages,lastPage,updatedAt};}
export async function listDocuments(owner) {
  validate(owner);
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE),req=tx.objectStore(STORE).index("owner").getAll(owner);
    req.onsuccess=()=>resolve(req.result.map(metadata).sort((a,b)=>b.updatedAt-a.updatedAt));
    req.onerror=()=>reject(req.error);
  });
}
export async function getDocumentFile(owner,id) {
  validate(owner,id);
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const request=db.transaction(STORE).objectStore(STORE).get([owner,id]);
    request.onsuccess=()=>resolve(request.result||null);
    request.onerror=()=>reject(request.error);
  });
}
// The same transaction measures the library and commits the user's explicitly
// requested file. No automatic uploads, eviction, or cross-account fallback.
export async function rememberDocument(owner,doc,file,lastPage) {
  validate(owner,doc.id);
  if(!(file instanceof Blob)||file.size<=0||file.size>MAX_PDF_BYTES)throw Error("PDF exceeds the local size limit.");
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE);
    let failure;
    const request=store.getAll();
    request.onsuccess=()=>{
      try{
        const others=request.result.filter(row=>!(row.owner===owner&&row.id===doc.id));
        if(others.length>=MAX_FILES||others.reduce((sum,row)=>sum+row.size,0)+file.size>MAX_TOTAL)
          throw Error("The device's PDF library is full (8 documents or 80 MB). Forget a remembered PDF first.");
        store.put({owner,id:doc.id,name:doc.name,size:file.size,pages:doc.pages,lastPage,updatedAt:Date.now(),file});
      }catch(error){failure=error;tx.abort();}
    };
    tx.oncomplete=()=>resolve();
    tx.onabort=tx.onerror=()=>reject(failure||tx.error||Error("Could not remember this PDF."));
  });
}
export async function updateDocumentPage(owner,id,page) {
  validate(owner,id);
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE),request=store.get([owner,id]);
    request.onsuccess=()=>{if(request.result)store.put({...request.result,lastPage:page,updatedAt:Date.now()});};
    tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}
export async function forgetDocument(owner,id) {
  validate(owner,id);
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).delete([owner,id]);
    tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}

export async function forgetAllDocuments(owner) {
  validate(owner);
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE);
    const request=store.index("owner").openKeyCursor(IDBKeyRange.only(owner));
    request.onsuccess=()=>{const cursor=request.result;if(cursor){store.delete(cursor.primaryKey);cursor.continue();}};
    tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}
