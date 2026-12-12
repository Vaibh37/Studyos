"use strict";
const { randomUUID }=require("node:crypto");
const { scopes: knownScopes }=require("./accountTools");
const supported=new Set(knownScopes);
const accountGrantCollection = "mcpAccountGrants";
const text=(v,n)=>typeof v==="string"&&v.length>0&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v);
const isPersistentGrant=(grant,owner)=>!!owner&&grant.keepLinked===true&&grant.uid===owner.uid&&grant.subject===owner.subject;

// Private persistence for explicitly linked identities. This is not a login
// endpoint: only a trusted OAuth/Firebase consent adapter may create grants.
// Never pass a browser body or model arguments directly to linkFromConsent.
function createAccountGrantStore(collection,{issuer,resource,clientIds,clock=Date.now,persistentOwner}){
  const canonicalHttps=v=>{try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}};
  if(!collection||!canonicalHttps(issuer)||!canonicalHttps(resource)||!Array.isArray(clientIds)||!clientIds.length||
      clientIds.some(x=>!text(x,1024))||typeof clock!=="function")throw Error("Invalid grant store configuration");
  const clients=new Set(clientIds);
  const identity=(subject,clientId)=>({issuer,resource,subject,clientId});
  const validIdentity=(subject,clientId)=>text(subject,256)&&clients.has(clientId);
  const validScopes=scopes=>Array.isArray(scopes)&&scopes.length>0&&scopes.length<=supported.size&&
    new Set(scopes).size===scopes.length&&scopes.every(x=>supported.has(x));
  const safeTime=()=>{const n=clock();if(!Number.isSafeInteger(n)||n<0)throw Error("Invalid grant clock");return n;};
  const activeExpiry=now=>persistentOwner?{$or:[{expiresAt:{$gt:now}},{...persistentOwner,keepLinked:true}]}:{expiresAt:{$gt:now}};
  return Object.freeze({
    async ensureIndexes(){
      await collection.createIndex({issuer:1,resource:1,subject:1,clientId:1},{unique:true});
      await collection.createIndex({uid:1,id:1},{unique:true});
    },
    async lookupGrant(q){
      if(!q||q.issuer!==issuer||q.resource!==resource||!validIdentity(q.subject,q.clientId))return null;
      return collection.findOne({...identity(q.subject,q.clientId),revokedAt:null,...activeExpiry(safeTime())},{projection:{_id:0}});
    },
    async retainActiveOwnerLink(){
      if(!persistentOwner)return;
      // Existing consent keeps its original account, scopes, ID and timestamp.
      // Expired or revoked links require new user consent.
      await collection.updateOne({issuer,resource,clientId:{$in:clientIds},...persistentOwner,
        revokedAt:null,expiresAt:{$gt:safeTime()}},{$set:{keepLinked:true}});
    },
    async linkFromConsent({uid,subject,clientId,scopes,expiresAt},session){
      const now=safeTime();
      if(!text(uid,128)||!validIdentity(subject,clientId)||!validScopes(scopes)||
          !Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>30*86400000)throw Error("Invalid verified consent");
      const key=identity(subject,clientId);
      const grant={...key,uid,id:randomUUID(),authorizedAt:now,expiresAt,scopes:[...scopes].sort(),revokedAt:null};
      grant.keepLinked=!!persistentOwner&&uid===persistentOwner.uid&&subject===persistentOwner.subject;
      // A different Firebase account must not silently take over an identity,
      // even if it knows the external subject or the prior grant was revoked.
      try{
        await collection.updateOne({...key,uid},{$set:grant},{upsert:true,session});
      }catch(e){
        if(e?.code===11000)throw Error("Account link conflict");
        throw e;
      }
      return grant;
    },
    async listForUser(uid){
      if(!text(uid,128))return [];
      const rows=await collection.find({issuer,resource,uid,revokedAt:null,...activeExpiry(safeTime())},{projection:{_id:0,id:1,uid:1,subject:1,authorizedAt:1,expiresAt:1,scopes:1,keepLinked:1}}).sort({authorizedAt:-1}).limit(20).toArray();
      return rows.map(({id,authorizedAt,expiresAt,scopes,...grant})=>({id,authorizedAt,scopes,expiresAt:isPersistentGrant(grant,persistentOwner)?null:expiresAt}));
    },
    async lockRenewal(principal,session){
      const {uid,grantId,subject,clientId,authorizedAt,expiresAt}=principal;
      if(!session||uid!==persistentOwner?.uid||subject!==persistentOwner.subject||
        !validIdentity(subject,clientId)||safeTime()>=expiresAt)return false;
      const result=await collection.updateOne({...identity(subject,clientId),uid,id:grantId,authorizedAt,
        revokedAt:null,keepLinked:true},{$inc:{oauthSessionSequence:1}},{session});
      return result.matchedCount===1;
    },
    async lockWrite(principal,session,scope){
      const {uid,grantId,subject,clientId,authorizedAt,expiresAt}=principal;
      if(!session||!supported.has(scope)||!scope.endsWith(":write")||!principal.scopes.includes(scope)||
        !validIdentity(subject,clientId)||safeTime()>=expiresAt)return false;
      // Force a write conflict against disconnect, grant rotation and deletion.
      const r=await collection.updateOne({ ...identity(subject,clientId),uid,id:grantId,authorizedAt,
        revokedAt:null,...activeExpiry(safeTime()),scopes:scope },{$inc:{taskWriteSequence:1}},{session});
      return r.matchedCount===1;
    },
    async disconnect(uid,id,session){
      if(!text(uid,128)||!text(id,128))return false;
      const r=await collection.updateOne({issuer,resource,uid,id,revokedAt:null},{$set:{revokedAt:safeTime()}},{session});
      return r.modifiedCount===1;
    },
    async eraseUser(uid){
      if(!text(uid,128))throw Error("Invalid account");
      return (await collection.deleteMany({uid})).deletedCount;
    }
  });
}
module.exports={accountGrantCollection,createAccountGrantStore,isPersistentGrant};
