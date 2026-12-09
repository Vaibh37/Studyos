import express from "express";
import { rateLimit } from "express-rate-limit";
import { createAuth0LinkConsent } from "./accountLinkConsent.mjs";
import authToken from "../utils/authToken.js";
const {validAuthToken}=authToken;

// This browser-only adapter is not mounted by default. The production caller
// must supply Firebase Admin SDK verification, the enrolled app IDs, private
// Mongo collections and exact provider configuration. It never accepts an
// MCP OAuth access token as a Firebase browser credential.
export function createAccountLinkRouter({
  verifyFirebaseIdToken,verifyAppCheckToken,appIds,clock=Date.now,mutationApprovalForSession,...consentOptions
}){
  if(typeof verifyFirebaseIdToken!=="function"||typeof verifyAppCheckToken!=="function"||
     !Array.isArray(appIds)||!appIds.length||appIds.some(id=>typeof id!=="string"||!id)||
     typeof clock!=="function")throw Error("Verified browser dependencies required");
  const apps=new Set(appIds);
  const origin=new URL(consentOptions.redirectUri).origin;
  const sessions=new WeakMap();
  const consent=createAuth0LinkConsent({...consentOptions,clock,verifyFirebaseSession:async req=>sessions.get(req)??null});
  const router=express.Router();
  const error=(res,status,message)=>res.status(status).json({message});
  router.use((req,res,next)=>{
    res.set({"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"});
    if(req.get("Origin")!==origin)return error(res,403,"StudyOS browser origin required.");
    if(req.method!=="POST")return error(res,405,"POST required.");
    if(!req.is("application/json"))return error(res,415,"JSON required.");
    next();
  });
  router.use(express.json({limit:"16kb",strict:true}));
  // A pre-auth IP budget and a separate authenticated account budget. These
  // are process-local, as in the existing backend; scaling needs a shared store.
  router.use(rateLimit({windowMs:60000,limit:30,standardHeaders:"draft-8",legacyHeaders:false}));
  router.use(async(req,res,next)=>{
    try{
      const header=req.get("Authorization"),appToken=req.get("X-Firebase-AppCheck");
      if(typeof header!=="string"||!header.startsWith("Bearer ")||!validAuthToken(header.slice(7)))return error(res,401,"StudyOS sign-in required.");
      if(typeof appToken!=="string"||!appToken||appToken.length>4096||/\s/.test(appToken))return error(res,403,"App verification required.");
      const app=await verifyAppCheckToken(appToken);
      if(!apps.has(app?.appId))return error(res,403,"App verification required.");
      const user=await verifyFirebaseIdToken(header.slice(7),true);
      const now=clock();
      if(typeof user?.uid!=="string"||!user.uid||user.uid.length>128||
         !Number.isSafeInteger(user.auth_time)||!Number.isSafeInteger(now)||
         user.auth_time*1000>now)return error(res,401,"Sign in to StudyOS again.");
      sessions.set(req,Object.freeze({uid:user.uid,auth_time:user.auth_time}));
      return next();
    }catch{return error(res,401,"Could not verify your StudyOS session.");}
  });
  router.use(rateLimit({windowMs:60000,limit:12,keyGenerator:req=>"account:"+sessions.get(req).uid,standardHeaders:"draft-8",legacyHeaders:false}));
  function action(path,operation,fields,{fresh=false,optional=[]}={}){
    router.post(path,async(req,res)=>{
      if (fresh && clock() - sessions.get(req).auth_time * 1000 > 300000) {
        return error(res,401,"Sign in to StudyOS again.");
      }
      const body=req.body;
      if(!body||Object.getPrototypeOf(body)!==Object.prototype||
         Object.keys(body).some(key=>!fields.includes(key)&&!optional.includes(key))||fields.some(k=>!Object.hasOwn(body,k)))return error(res,400,"Invalid connection request.");
      try{
        return res.json(await operation(req,body));
      }catch{
        // Do not expose OAuth codes, identity proofs, credentials or provider
        // errors to the browser, telemetry, or model.
        return error(res,400,"Connection could not be completed. Check the current connection before retrying.");
      }
    });
  }
  action("/start",consent.start,[],{fresh:true});
  action("/complete",consent.complete,["code","state"],{fresh:true});
  action("/approve",consent.approve,["approvalId","confirmed"],{fresh:true,optional:["allowTaskWrites","allowWorkspaceReads","allowWorkspaceWrites"]});
  action("/disconnect",consent.disconnect,["grantId"]);
  action("/status",async req=>({...await consent.status(req),...(consentOptions.taskWrites?{taskWritesAvailable:true,directTaskWrites:consentOptions.directOwnerTaskWrites===true}:{})}),[]);
  if(mutationApprovalForSession){
    action("/pending-writes",req=>mutationApprovalForSession.list(sessions.get(req)),[]);
    action("/approve-write",(req,body)=>mutationApprovalForSession.approve(sessions.get(req),body),["id","digest","confirmed"],{fresh:true});
  }
  router.use((err,req,res,next)=>{
    if(res.headersSent)return next(err);
    return error(res,err?.type==="entity.too.large"?413:400,"Invalid connection request.");
  });
  return router;
}
