import { createRemoteJWKSet, jwtVerify } from "jose";
import accountTools from "./accountTools.js";
const { scopes: knownScopes } = accountTools;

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
function requireConfig({issuer,resource,jwksUrl,clientIds,lookupGrant,checkTokenActive,getFirebaseUser,clock}){
  const origin=issuerOrigin(issuer);
  httpsUrl(resource);
  const jwks=httpsUrl(jwksUrl);
  if(jwks.origin!==origin)throw Error("Use the configured issuer's JWKS origin");
  if(!Array.isArray(clientIds)||!clientIds.length||clientIds.some(id=>!nonempty(id,1024))||
      new Set(clientIds).size!==clientIds.length||typeof lookupGrant!=="function"||typeof checkTokenActive!=="function"||
      typeof getFirebaseUser!=="function"||typeof clock!=="function")throw Error("MCP account authorization configuration is incomplete");
}
function matchingGrant(g,claims,config,at){
  return g&&g.revokedAt==null&&g.issuer===config.issuer&&g.resource===config.resource&&g.subject===claims.sub&&
    g.clientId===claims.client_id&&nonempty(g.uid,128)&&nonempty(g.id,128)&&
    Number.isSafeInteger(g.authorizedAt)&&g.authorizedAt<=at&&
    Number.isSafeInteger(g.expiresAt)&&g.expiresAt>at&&
    claims.iat*1000>=g.authorizedAt-999&&safeScopes(g.scopes)&&claims.scope.split(" ").every(s=>g.scopes.includes(s));
}
export function createAccountAuthorization({
  issuer,resource,jwksUrl,clientIds,lookupGrant,checkTokenActive,getFirebaseUser,
  clock=Date.now,keyResolver
}){
  const config={issuer,resource,jwksUrl,clientIds,lookupGrant,checkTokenActive,getFirebaseUser,clock};
  requireConfig(config);
  const clients=new Set(clientIds);
  // The production resolver is pinned to the configured HTTPS location. JWT
  // headers cannot choose a JWKS URL. Injection is for offline signed tests.
  const keys=keyResolver??createRemoteJWKSet(new URL(jwksUrl),{timeoutDuration:3000,cooldownDuration:30000,cacheMaxAge:600000});
  const verified=new WeakSet();
  async function active(p){
    if(!p||!verified.has(p)||p.expiresAt<=clock())return false;
    // An explicit link record must still exist and match on EVERY call.
    const g=await lookupGrant({issuer,subject:p.subject,clientId:p.clientId,resource});
    if(!g||g.id!==p.grantId||g.uid!==p.uid||g.revokedAt!=null||g.authorizedAt!==p.authorizedAt||
       g.issuer!==issuer||g.resource!==resource||g.subject!==p.subject||g.clientId!==p.clientId||
       !safeScopes(g.scopes)||!sameScopeSet(g.scopes,p.grantScopes)||!Number.isSafeInteger(g.expiresAt)||g.expiresAt<=clock())return false;
    // Firebase account existence, disablement and session invalidation are
    // checked separately from external OAuth token verification.
    const user=await getFirebaseUser(p.uid);
    if(!user||user.uid!==p.uid||user.disabled!==false)return false;
    const revokedAt=Date.parse(user.tokensValidAfterTime);
    return Number.isFinite(revokedAt)&&p.authorizedAt>=revokedAt;
  }
  async function verifyAccessToken(token){
    try{
      if(!nonempty(token,4096)||/\s/.test(token))return null;
      const at=clock();
      const {payload,protectedHeader}=await jwtVerify(token,keys,{
        issuer,audience:resource,algorithms:["RS256"],requiredClaims:["iss","sub","aud","exp","iat","jti","client_id","scope"],
        currentDate:new Date(at),clockTolerance:0,maxTokenAge:"10m"
      });
      // RFC 9068 access tokens, not ID tokens; no multi-resource audience.
      if(!["at+jwt","application/at+jwt"].includes(protectedHeader.typ)||
        protectedHeader.jku!==undefined||protectedHeader.x5u!==undefined||
        !(payload.aud===resource||(Array.isArray(payload.aud)&&payload.aud.length===1&&payload.aud[0]===resource))||
        !nonempty(payload.sub,256)||!nonempty(payload.jti,256)||!clients.has(payload.client_id)||
        !Number.isSafeInteger(payload.iat)||!Number.isSafeInteger(payload.exp)||
        payload.iat*1000>at||payload.exp*1000<=at||payload.exp-payload.iat>600||
        typeof payload.scope!=="string"||!safeScopes(payload.scope.split(" ")))return null;
      // The configured issuer must confirm token activity, not merely have
      // signed the JWT. This callback is a trusted server-side integration
      // (e.g. RFC 7662 introspection), never derived from request arguments.
      if(await checkTokenActive(token,payload)!==true)return null;
      const g=await lookupGrant({issuer,subject:payload.sub,clientId:payload.client_id,resource});
      if(!matchingGrant(g,payload,config,at))return null;
      const principal=Object.freeze({
        uid:g.uid,issuer,audience:resource,subject:payload.sub,clientId:payload.client_id,
        grantId:g.id,authorizedAt:g.authorizedAt,grantScopes:Object.freeze([...g.scopes]),
        scopes:Object.freeze(payload.scope.split(" ")),expiresAt:Math.min(payload.exp*1000,g.expiresAt)
      });
      verified.add(principal);
      return await active(principal)?principal:null;
    }catch{return null;}
  }
  async function verifyActiveAccount(principal){try{return await active(principal);}catch{return false;}}
  return Object.freeze({verifyAccessToken,verifyActiveAccount});
}
export function protectedResourceMetadata({issuer,resource,allowedScopes=knownScopes}){
  issuerOrigin(issuer);
  const resourceUrl=httpsUrl(resource);
  if(!safeScopes(allowedScopes))throw Error("Invalid OAuth metadata configuration");
  return {resource:resourceUrl.href,authorization_servers:[issuer],scopes_supported:[...allowedScopes],bearer_methods_supported:["header"]};
}
