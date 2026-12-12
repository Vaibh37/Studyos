import { createRemoteJWKSet, jwtVerify } from "jose";
import accountTools from "./accountTools.js";
import grants from "./accountGrantStore.js";
const { scopes: knownScopes } = accountTools;
const grantExpiresAt=(grant,owner)=>grants.isPersistentGrant(grant,owner)?Infinity:grant.expiresAt;

// Resource-server verification only. It does not issue tokens, automatically
// link accounts, or accept Firebase ID tokens from MCP clients.
const known=new Set(knownScopes);
const sameScopeSet=(a,b)=>a.length===b.length&&a.every(s=>b.includes(s));
const nonempty=(v,max)=>typeof v==="string"&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const safeScopes=v=>Array.isArray(v)&&v.length>0&&v.length<=known.size&&new Set(v).size===v.length&&v.every(s=>known.has(s));
function httpsUrl(value){
  const url=new URL(value);
  if(url.protocol!=="https:"||url.username||url.password||url.hash||url.search||url.href!==value)throw Error("MCP requires a canonical HTTPS URL");
  return url;
}
// Preserve the exact configured issuer string for JWT and grant validation.
// Some providers, including Auth0, publish an origin with a trailing slash.
function issuerOrigin(issuer){
  const url=new URL(issuer);
  if(url.protocol!=="https:"||!(issuer===url.origin||issuer===url.origin+"/"))throw Error("Use the configured OAuth issuer origin");
  return url.origin;
}
const initialAuth0ReadScopes=new Set(["studyos:overview:read","studyos:tasks:read"]);
const auth0IdentityScopes = new Set(["openid", "profile", "email", "address", "phone",
  "name", "given_name", "family_name", "nickname", "email_verified", "picture", "created_at", "identities"]);

function accessScopes(scope, auth0Scopes) {
  if (typeof scope !== "string" || scope.length > 1024) return null;
  const scopes = scope.split(" ");
  if (new Set(scopes).size !== scopes.length) return null;
  if (!auth0Scopes) return safeScopes(scopes) ? scopes : null;
  const permissions = scopes.filter(value => !auth0IdentityScopes.has(value));
  return permissions.length && permissions.every(value => auth0Scopes.has(value)) ? permissions : null;
}

function matchesAudience(audience, resource, issuer, auth0ReadOnly) {
  if (audience === resource) return true;
  if (!Array.isArray(audience) || !audience.includes(resource)) return false;
  if (audience.length === 1) return true;
  // Auth0 can add its own UserInfo audience when ChatGPT requests OIDC.
  return auth0ReadOnly && audience.length === 2 && audience.includes(issuer + "userinfo");
}
function requireConfig({issuer,resource,jwksUrl,clientIds,lookupGrant,checkTokenActive,getFirebaseUser,clock,revocationPolicy}){
  const origin=issuerOrigin(issuer);
  httpsUrl(resource);
  if(!["introspection","auth0-read-only-grant"].includes(revocationPolicy))throw Error("Unsupported token revocation policy");
  if(revocationPolicy==="auth0-read-only-grant"){
    const host=new URL(origin).hostname;
    if(!host.endsWith(".auth0.com")||issuer!==origin+"/"||jwksUrl!==origin+"/.well-known/jwks.json"||checkTokenActive!==undefined)throw Error("Invalid Auth0 read-only configuration");
  }
  const jwks=httpsUrl(jwksUrl);
  if(jwks.origin!==origin)throw Error("Use the configured issuer's JWKS origin");
  if(!Array.isArray(clientIds)||!clientIds.length||clientIds.some(id=>!nonempty(id,1024))||
      new Set(clientIds).size!==clientIds.length||typeof lookupGrant!=="function"||(revocationPolicy==="introspection"&&typeof checkTokenActive!=="function")||
      typeof getFirebaseUser!=="function"||typeof clock!=="function")throw Error("MCP account authorization configuration is incomplete");
}
function matchingGrant(g,claims,permissions,config,at,persistentOwner){
  return g&&g.revokedAt==null&&g.issuer===config.issuer&&g.resource===config.resource&&g.subject===claims.sub&&
    g.clientId===claims.client_id&&nonempty(g.uid,128)&&nonempty(g.id,128)&&
    Number.isSafeInteger(g.authorizedAt)&&g.authorizedAt<=at&&
    Number.isSafeInteger(g.expiresAt)&&grantExpiresAt(g,persistentOwner)>at&&
    claims.iat > Math.floor(g.authorizedAt / 1000) &&
    safeScopes(g.scopes) && permissions.every(scope => g.scopes.includes(scope));
}
export function createAccountAuthorization({
  issuer,resource,jwksUrl,clientIds,lookupGrant,checkTokenActive,getFirebaseUser,
  clock=Date.now,keyResolver,revocationPolicy="introspection",allowedSubject,taskWrites=false,persistentOwner,workspaceAccess=false,findRenewedAccess
}){
  const config={issuer,resource,jwksUrl,clientIds,lookupGrant,checkTokenActive,getFirebaseUser,clock,revocationPolicy};
  requireConfig(config);
  const clients=new Set(clientIds);
  const auth0Scopes=revocationPolicy==="auth0-read-only-grant"
    ? new Set([...initialAuth0ReadScopes,...(taskWrites?["studyos:tasks:write"]:[]),
      ...(workspaceAccess?[accountTools.workspaceReadScope,accountTools.workspaceWriteScope]:[])]) : null;
  // The production resolver is pinned to the configured HTTPS location. JWT
  // headers cannot choose a JWKS URL. Injection is for offline signed tests.
  const keys=keyResolver??createRemoteJWKSet(new URL(jwksUrl),{timeoutDuration:3000,cooldownDuration:30000,cacheMaxAge:600000});
  const verified=new WeakSet();
  function principalForGrant(g,permissions,expiresAt){
    const principal=Object.freeze({uid:g.uid,issuer,audience:resource,subject:g.subject,clientId:g.clientId,
      grantId:g.id,authorizedAt:g.authorizedAt,grantScopes:Object.freeze([...g.scopes]),
      scopes:Object.freeze([...permissions]),expiresAt:Math.min(expiresAt,grantExpiresAt(g,persistentOwner))});
    verified.add(principal);
    return principal;
  }
  async function active(p){
    if(!p||!verified.has(p)||p.expiresAt<=clock())return false;
    // An explicit link record must still exist and match on EVERY call.
    const g=await lookupGrant({issuer,subject:p.subject,clientId:p.clientId,resource});
    if(!g||g.id!==p.grantId||g.uid!==p.uid||g.revokedAt!=null||g.authorizedAt!==p.authorizedAt||
       g.issuer!==issuer||g.resource!==resource||g.subject!==p.subject||g.clientId!==p.clientId||
       !safeScopes(g.scopes)||!sameScopeSet(g.scopes,p.grantScopes)||!Number.isSafeInteger(g.expiresAt)||grantExpiresAt(g,persistentOwner)<=clock())return false;
    if(auth0Scopes&&g.scopes.some(s=>!auth0Scopes.has(s)))return false;
    // Firebase account existence, disablement and session invalidation are
    // checked separately from external OAuth token verification.
    const user=await getFirebaseUser(p.uid);
    if(!user||user.uid!==p.uid||user.disabled!==false)return false;
    // Firebase omits this field if it has no revocation timestamp. When it
    // exists, reject grants from the revocation second as the order is unknown.
    if (user.tokensValidAfterTime === undefined) return true;
    const revokedAt = Date.parse(user.tokensValidAfterTime);
    return Number.isFinite(revokedAt) && Math.floor(p.authorizedAt / 1000) > Math.floor(revokedAt / 1000);
  }
  async function renewablePrincipal(row,expiresAt){
    if(!findRenewedAccess||!persistentOwner||row?.uid!==persistentOwner.uid||row.subject!==persistentOwner.subject||
      !clients.has(row.clientId)||!safeScopes(row.scopes)||!row.scopes.every(s=>auth0Scopes?.has(s)))return null;
    const g=await lookupGrant({issuer,resource,subject:row.subject,clientId:row.clientId});
    if(!g||g.id!==row.grantId||g.uid!==row.uid||g.authorizedAt!==row.authorizedAt||!safeScopes(g.scopes)||
      !row.scopes.every(s=>g.scopes.includes(s)))return null;
    const principal=principalForGrant(g,row.scopes,expiresAt);
    return await active(principal)?principal:null;
  }
  async function resolveAccessToken(token, missingGrantResult = null){
    try{
      if(!nonempty(token,4096)||/\s/.test(token))return null;
      const at=clock();
      if(findRenewedAccess&&token.startsWith("sos-access_")){
        const row=await findRenewedAccess(token);
        if(!Number.isSafeInteger(row?.accessExpiresAt)||row.accessExpiresAt<=at||row.accessExpiresAt-at>600000)return null;
        return await renewablePrincipal(row,row.accessExpiresAt);
      }
      const {payload,protectedHeader}=await jwtVerify(token,keys,{
        issuer,audience:resource,algorithms:["RS256"],requiredClaims:["iss","sub","aud","exp","iat","jti","client_id","scope"],
        currentDate:new Date(at),clockTolerance:0,maxTokenAge:"10m"
      });
      const auth0ReadOnly = revocationPolicy === "auth0-read-only-grant";
      const permissions = accessScopes(payload.scope, auth0Scopes);
      // Accept RFC 9068 access tokens bound to the configured resource.
      if(!["at+jwt","application/at+jwt"].includes(protectedHeader.typ)||
        protectedHeader.jku!==undefined||protectedHeader.x5u!==undefined||
        !matchesAudience(payload.aud,resource,issuer,auth0ReadOnly)||
        !nonempty(payload.sub,256)||(allowedSubject!==undefined&&payload.sub!==allowedSubject)||
        !nonempty(payload.jti,256)||!clients.has(payload.client_id)||
        !Number.isSafeInteger(payload.iat)||!Number.isSafeInteger(payload.exp)||
        payload.iat*1000>at||payload.exp*1000<=at||payload.exp-payload.iat>600||
        !permissions)return null;
      // Existing introspection mode remains mandatory by default. Auth0 JWTs
      // are not individually introspectable/revocable; this explicitly opted-in
      // mode permits only the initial read scopes and still checks the exact
      // persisted grant and active Firebase account on every request. No write
      // privileges, fake introspection result, or fallback on provider failure.
      if(!auth0ReadOnly&&await checkTokenActive(token,payload)!==true)return null;
      const g=await lookupGrant({issuer,subject:payload.sub,clientId:payload.client_id,resource});
      if (!g) return missingGrantResult;
      if(!matchingGrant(g,payload,permissions,config,at,persistentOwner))return null;
      if(auth0Scopes&&g.scopes.some(s=>!auth0Scopes.has(s)))return null;
      const principal=principalForGrant(g,permissions,payload.exp*1000);
      return await active(principal)?principal:null;
    }catch{return null;}
  }
  async function verifyActiveAccount(principal){try{return await active(principal);}catch{return false;}}
  return Object.freeze({
    verifyAccessToken: token => resolveAccessToken(token),
    resolveAccessToken,
    verifyActiveAccount,
    async verifyRenewalGrant(record){return !!await renewablePrincipal(record,clock()+600000);},
  });
}
export function protectedResourceMetadata({issuer,resource,allowedScopes=knownScopes}){
  issuerOrigin(issuer);
  const resourceUrl=httpsUrl(resource);
  if(!safeScopes(allowedScopes))throw Error("Invalid OAuth metadata configuration");
  return {resource:resourceUrl.href,authorization_servers:[issuer],scopes_supported:[...allowedScopes],bearer_methods_supported:["header"]};
}
