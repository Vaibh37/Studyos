import express from "express";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const renewalCollection = "mcpAccountRenewals";
const accessPrefix = "sos-access_";
const accessLifetime = 600000;
const retryGrace = 10000;
const digestPattern = /^[A-Za-z0-9_-]{43}$/;
const refreshPattern = /^sos-refresh_([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;
const validValue = (value,max) => typeof value === "string" && value.length > 0 && value.length <= max && !/\s/.test(value);
const exact = (a,b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));

export function createAccountRenewal({collection,issuer,resource,clientId,callback,owner,secret,withGrant,clock=Date.now,fetchImpl=fetch}) {
  if(!/^[a-f0-9]{64}$/.test(secret)||!owner?.uid||!owner?.subject||!/^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[a-zA-Z0-9_-]+)$/.test(callback))throw Error("Invalid StudyOS renewal configuration");
  const endpoint=new URL("oauth/token",issuer);
  const key=Buffer.from(secret,"hex");
  const hmac=(kind,value)=>createHmac("sha256",key).update(kind).update("\0").update(value).digest("base64url");
  const random=()=>randomBytes(32).toString("base64url");
  const signedRefresh=(id,nonce)=>`sos-refresh_${id}.${nonce}.${hmac("signature",`${id}.${nonce}`)}`;
  const accessToken=refresh=>accessPrefix+hmac("access",refresh);
  const credentials=(id,nonce)=>{
    const refresh=signedRefresh(id,nonce),access=accessToken(refresh);
    return {refresh,access,refreshHash:hmac("refresh",refresh),accessHash:hmac("stored-access",access)};
  };
  const matchesOwner=principal=>principal?.uid===owner.uid&&principal.subject===owner.subject&&principal.clientId===clientId;
  const response=(res,status,body)=>res.status(status).json(body);
  const invalidGrant=res=>response(res,400,{error:"invalid_grant"});

  function router(authorization) {
    const routes=express.Router();
    const parse=express.urlencoded({extended:false,limit:"8kb",parameterLimit:10});
    routes.post("/",(req,res,next)=>{
      res.set({"Cache-Control":"no-store","Pragma":"no-cache","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"});
      if(!req.is("application/x-www-form-urlencoded")||req.get("Origin")||req.get("Authorization"))return response(res,400,{error:"invalid_request"});
      return parse(req,res,error=>error?response(res,400,{error:"invalid_request"}):next());
    },async(req,res)=>{
      const body=req.body;
      if(!body||body.client_id!==clientId||!validValue(body.client_secret,2048))return response(res,401,{error:"invalid_client"});
      if(body.resource!==undefined&&body.resource!==resource)return response(res,400,{error:"invalid_target"});
      const clientHash=hmac("client",body.client_secret);
      try {
        if(body.grant_type==="authorization_code"){
          if(body.redirect_uri!==callback||!validValue(body.code,4096)||!validValue(body.code_verifier,128)||
            Object.keys(body).some(name=>!["grant_type","client_id","client_secret","redirect_uri","code","code_verifier","resource"].includes(name)))return response(res,400,{error:"invalid_request"});
          // Verify the client's credentials and redeem the one-use PKCE code
          // with the configured upstream provider. Never log a provider reply.
          const upstream=await fetchImpl(endpoint,{method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
            headers:{"content-type":"application/x-www-form-urlencoded",accept:"application/json"},body:new URLSearchParams(body)});
          if(!upstream.ok)return invalidGrant(res);
          const payload=await upstream.json();
          const principal=await authorization.verifyAccessToken(payload.access_token);
          if(!matchesOwner(principal))return invalidGrant(res);
          const id=random(), issued=credentials(id,random());
          // Only hashes survive issuance. The existing signed access and ID
          // tokens remain the first response so the client sees the Auth0 issuer.
          const saved=await withGrant(principal,session=>collection.replaceOne({uid:principal.uid},{id,uid:principal.uid,grantId:principal.grantId,subject:principal.subject,
            clientId,clientHash,scopes:principal.scopes,authorizedAt:principal.authorizedAt,refreshHash:issued.refreshHash},{upsert:true,session}));
          if(!saved)return invalidGrant(res);
          return response(res,200,{access_token:payload.access_token,token_type:"Bearer",expires_in:Math.max(0,Math.floor((principal.expiresAt-clock())/1000)),
            scope:principal.scopes.join(" "),refresh_token:issued.refresh,...(typeof payload.id_token==="string"?{id_token:payload.id_token}:{})});
        }
        if(body.grant_type!=="refresh_token")return response(res,400,{error:"unsupported_grant_type"});
        if(typeof body.refresh_token!=="string"||Object.keys(body).some(name=>!["grant_type","client_id","client_secret","refresh_token","resource","scope"].includes(name)))return response(res,400,{error:"invalid_request"});
        const match=refreshPattern.exec(body.refresh_token);
        if(!match||!exact(match[3],hmac("signature",`${match[1]}.${match[2]}`)))return invalidGrant(res);
        const id=match[1],rawRefresh=body.refresh_token;
        const currentHash=hmac("refresh",rawRefresh);
        const row=await collection.findOne({id});
        if(!matchesOwner(row)||!exact(clientHash,row.clientHash))return invalidGrant(res);
        if(body.scope!==undefined&&(typeof body.scope!=="string"||body.scope.split(" ").sort().join(" ")!==[...row.scopes].sort().join(" ")))return response(res,400,{error:"invalid_scope"});
        if(!await authorization.verifyRenewalGrant(row))return invalidGrant(res);
        const now=clock();
        const next=credentials(id,hmac("rotate",rawRefresh));
        const rotated=await collection.findOneAndUpdate({id,refreshHash:currentHash},{$set:{refreshHash:next.refreshHash,
          accessHash:next.accessHash,accessExpiresAt:now+accessLifetime,previousHash:currentHash,rotatedAt:now}},{returnDocument:"after"});
        const result=rotated??await collection.findOne({id});
        // Allow a bounded retransmission of the same exchange. A later reuse
        // invalidates the family without affecting the underlying account link.
        if(!result||result.previousHash!==currentHash||result.refreshHash!==next.refreshHash||now-result.rotatedAt>retryGrace){
          if(result)await collection.deleteOne({id,refreshHash:result.refreshHash});
          return invalidGrant(res);
        }
        return response(res,200,{access_token:next.access,token_type:"Bearer",expires_in:Math.max(0,Math.floor((result.accessExpiresAt-clock())/1000)),
          scope:row.scopes.join(" "),refresh_token:next.refresh});
      }catch{return response(res,503,{error:"temporarily_unavailable"});}
    });
    return routes;
  }
  return Object.freeze({
    async ensureIndexes(){await collection.createIndex({id:1},{unique:true});await collection.createIndex({accessHash:1},{unique:true,sparse:true});await collection.createIndex({uid:1},{unique:true});},
    async findAccess(token){
      if(!token.startsWith(accessPrefix)||!digestPattern.test(token.slice(accessPrefix.length)))return null;
      return collection.findOne({accessHash:hmac("stored-access",token),accessExpiresAt:{$gt:clock()}});
    },
    router,
  });
}
