import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import accountTools from "./accountTools.js";

// Private StudyOS consent flow. Auth0 remains the identity provider; this
// module neither issues access tokens nor changes the existing login system.
const scopes=Object.freeze(["studyos:overview:read","studyos:tasks:read"]);
const lifetime=5*60*1000;
export const linkConsentCollection = "mcpLinkConsent";
const random=()=>randomBytes(32).toString("base64url");
const hash=s=>createHash("sha256").update(s).digest("base64url");
const bounded=(s,max)=>typeof s==="string"&&s.length>0&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
function https(s){
  const u=new URL(s);
  if(u.protocol!=="https:"||u.href!==s||u.username||u.password||u.search||u.hash)throw Error("Invalid link configuration");
  return u;
}
export function createLinkConsentStore(collection){
  return Object.freeze({
    async ensureIndexes(){
      await collection.createIndex({uid:1},{unique:true});
      await collection.createIndex({expiresAt:1},{expireAfterSeconds:0});
    },
    async start(row){
      // The unique UID index prevents an upsert from replacing a deletion
      // marker or creating another consent row alongside it.
      await collection.replaceOne({uid:row.uid,phase:{$ne:"deleting"}},row,{upsert:true});
    },
    async claim(uid,stateHash,now){
      return collection.findOneAndUpdate({uid,stateHash,phase:"authorize",expiresAt:{$gt:now}},{$set:{phase:"exchanging"},$unset:{stateHash:"",verifier:"",nonce:""}},{returnDocument:"before"});
    },
    async finish(uid,attemptId,row,now){
      const result=await collection.replaceOne({uid,attemptId,phase:"exchanging",expiresAt:{$gt:now}},row);
      return result.matchedCount===1;
    },
    async approve(uid,attemptId,now,session){
      return collection.findOneAndDelete({uid,attemptId,phase:"confirm",expiresAt:{$gt:now}},{session});
    },
    async erase(uid,session){
      return collection.deleteMany({uid,phase:{$ne:"deleting"}},{session});
    },
    async blockForAccountDeletion(uid) {
      // Replacing the pending row conflicts with an in-flight approval's
      // transactional delete. Once this succeeds, no approval can create a
      // grant after the deletion route has erased the user's grants.
      try {
        await collection.replaceOne({ uid, phase: { $ne: "deleting" } }, { uid, phase: "deleting" }, { upsert: true });
      } catch (error) {
        if (error?.code !== 11000 || !await collection.findOne({ uid, phase: "deleting" })) throw error;
      }
    },
    async finishAccountDeletion(uid) {
      // Keep blocking requests that passed Firebase verification just
      // before identity deletion. The marker contains no OAuth data.
      await collection.updateOne({ uid, phase: "deleting" }, {
        $set: { expiresAt: new Date(Date.now() + 2 * lifetime) },
      });
    }
  });
}
export function createAuth0LinkConsent({
  issuer,redirectUri,linkClientId,mcpClientId,store,grantStore,
  verifyFirebaseSession,withLinkTransaction,clock=Date.now,fetchImpl=fetch,keyResolver,allowedSubject,connection,taskWrites=false,persistentOwner,directOwnerTaskWrites=false,workspaceAccess=false
}){
  const origin=https(issuer);
  https(redirectUri);
  if(!origin.hostname.endsWith(".auth0.com")||origin.pathname!=="/"||
     !bounded(linkClientId,1024)||!bounded(mcpClientId,1024)||linkClientId===mcpClientId||
     typeof verifyFirebaseSession!=="function"||typeof withLinkTransaction!=="function"||
     !["start","claim","finish","approve","erase"].every(k=>typeof store?.[k]==="function")||
     !["linkFromConsent","disconnect","listForUser"].every(k=>typeof grantStore?.[k]==="function"))throw Error("Invalid consent configuration");
  const keys=keyResolver??createRemoteJWKSet(new URL(".well-known/jwks.json",origin));
  const at=()=>{const n=clock();if(!Number.isSafeInteger(n))throw Error("Invalid clock");return n;};
  async function browser(request, { fresh = true } = {}){
    // Inject the existing server-side Firebase token verifier, with revocation
    // checking and verified App Check. Never take UID/auth_time from JSON.
    const p=await verifyFirebaseSession(request);
    const now=at();
    if (!bounded(p?.uid, 128) || !Number.isSafeInteger(p.auth_time) || p.auth_time * 1000 > now ||
        (fresh && now - p.auth_time * 1000 > lifetime)) throw Error("StudyOS sign-in required");
    return p.uid;
  }
  return Object.freeze({
    async start(request){
      const uid=await browser(request),now=at();
      const state=random(),nonce=random(),verifier=random(),attemptId=randomUUID();
      await store.start({uid,attemptId,phase:"authorize",stateHash:hash(state),nonce,verifier,createdAt:now,expiresAt:new Date(now+lifetime)});
      const url=new URL("authorize",origin);
      url.search=new URLSearchParams({response_type:"code",client_id:linkClientId,redirect_uri:redirectUri,
        scope:"openid email",state,nonce,code_challenge:hash(verifier),code_challenge_method:"S256",prompt:"login",max_age:"0"}).toString();
      if(connection!==undefined)url.searchParams.set("connection",connection);
      return {authorizeUrl:url.href,expiresAt:now+lifetime};
    },
    async complete(request,{code,state}={}){
      const uid=await browser(request),now=at();
      if(!bounded(code,4096)||typeof state!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(state))throw Error("Invalid authorization response");
      const pending=await store.claim(uid,hash(state),new Date(now));
      if(!pending)throw Error("Authorization expired or already used");
      // Provider authorization-code exchange for a separate registered public
      // PKCE client. The ChatGPT OAuth client secret is never used here.
      const response=await fetchImpl(new URL("oauth/token",origin),{
        method:"POST",headers:{"content-type":"application/x-www-form-urlencoded","accept":"application/json"},
        body:new URLSearchParams({grant_type:"authorization_code",client_id:linkClientId,redirect_uri:redirectUri,code,code_verifier:pending.verifier}),
        redirect:"error",signal:AbortSignal.timeout(8000)
      });
      if(!response.ok)throw Error("Auth0 authorization failed");
      const body=await response.text();
      if(body.length>65536)throw Error("Invalid authorization response");
      const {id_token}=JSON.parse(body);
      if(!bounded(id_token,16384))throw Error("Missing Auth0 identity proof");
      const verifiedAt=at();
      const {payload,protectedHeader}=await jwtVerify(id_token,keys,{issuer,audience:linkClientId,
        algorithms:["RS256"],requiredClaims:["sub","iat","exp","nonce","auth_time"],currentDate:new Date(verifiedAt),maxTokenAge:"5m",clockTolerance:0});
      if(payload.aud!==linkClientId||payload.nonce!==pending.nonce||
         (payload.azp!==undefined&&payload.azp!==linkClientId)||
         protectedHeader.jku!==undefined||protectedHeader.x5u!==undefined||
         !bounded(payload.sub,256)||(allowedSubject!==undefined&&payload.sub!==allowedSubject)||
         !Number.isSafeInteger(payload.auth_time)||
         payload.auth_time*1000<pending.createdAt-1000||payload.auth_time*1000>verifiedAt||
         payload.email_verified!==true||!bounded(payload.email,320))throw Error("Auth0 identity proof rejected");
      // Email is display-only. Identity uses the verified issuer and subject.
      // No grant is written until a fresh Firebase-authenticated browser
      // explicitly confirms the displayed identity and the two read scopes.
      const approval={uid,attemptId:pending.attemptId,phase:"confirm",subject:payload.sub,email:payload.email,
        expiresAt:new Date(Math.min(pending.expiresAt.getTime(),verifiedAt+lifetime))};
      if(!await store.finish(uid,pending.attemptId,approval,new Date(verifiedAt)))throw Error("Authorization expired or superseded");
      return {approvalId:approval.attemptId,auth0Email:approval.email,scopes:[...scopes],expiresAt:approval.expiresAt.getTime(),...(taskWrites?{taskWritesAvailable:true,directTaskWrites:directOwnerTaskWrites}:{}),...(persistentOwner?{keepLinked:true}:{}),...(workspaceAccess?{workspaceAccessAvailable:true}:{})};
    },
    async approve(request,{approvalId,confirmed,allowTaskWrites=false,allowWorkspaceReads=false,allowWorkspaceWrites=false}={}){
      const uid=await browser(request);
      if(confirmed!==true||typeof approvalId!=="string"||!/^[a-f0-9-]{36}$/.test(approvalId))throw Error("Explicit account-link approval required");
      if(typeof allowTaskWrites!=="boolean"||(allowTaskWrites&&!taskWrites))throw Error("Task write permission is unavailable");
      if(typeof allowWorkspaceReads!=="boolean"||typeof allowWorkspaceWrites!=="boolean"||
        (!workspaceAccess&&(allowWorkspaceReads||allowWorkspaceWrites)))throw Error("Workspace permission is unavailable");
      return withLinkTransaction(async session=>{
        const now=at();
        const approved=await store.approve(uid,approvalId,new Date(now),session);
        if(!approved||(allowedSubject!==undefined&&approved.subject!==allowedSubject))throw Error("Account-link approval expired or already used");
        const grantedScopes=[...scopes,...(allowTaskWrites?["studyos:tasks:write"]:[]),
          ...(allowWorkspaceReads?[accountTools.workspaceReadScope]:[]),...(allowWorkspaceWrites?[accountTools.workspaceWriteScope]:[])];
        const grant=await grantStore.linkFromConsent({uid,subject:approved.subject,clientId:mcpClientId,
          scopes:grantedScopes,expiresAt:now+7*86400000},session);
        return {linked:true,grantId:grant.id,scopes:grantedScopes,expiresAt:grant.keepLinked?null:grant.expiresAt};
      });
    },
    async status(request){
      const uid=await browser(request,{fresh:false});
      return {connections:await grantStore.listForUser(uid)};
    },
    async disconnect(request,{grantId}={}){
      const uid=await browser(request,{fresh:false});
      return withLinkTransaction(async session=>{
        await store.erase(uid,session);
        return {disconnected:await grantStore.disconnect(uid,grantId,session)};
      });
    }
  });
}
