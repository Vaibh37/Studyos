const test=require("node:test");
const assert=require("node:assert/strict");
const {generateKeyPair,SignJWT}=require("jose");
const {createAccountAuthorization,protectedResourceMetadata}=require("../mcp/accountAuthorization.mjs");
const {createAccountToolRunner,accountLinkRequired}=require("../mcp/accountTools");
const issuer="https://auth.example.test",resource="https://mcp.example.test/mcp",jwksUrl=issuer+"/jwks";
const clientId="https://chatgpt.com/oauth/client.json",scope="studyos:tasks:read";
const now=Date.parse("2026-12-08T10:00:00Z");
const t=Math.floor(now/1000);
let keys;
async function signed(overrides={},header={},key){
  keys??=await generateKeyPair("RS256");
  return new SignJWT({iss:issuer,sub:"external-subject",aud:resource,iat:t-10,exp:t+300,jti:"fixture-id",client_id:clientId,scope,...overrides})
    .setProtectedHeader({alg:"RS256",typ:"at+jwt",...header}).sign(key??keys.privateKey);
}
function fixture(overrides={}){
  let grant={id:"grant-a",uid:"firebase-alice",issuer,resource,subject:"external-subject",clientId,authorizedAt:now-20000,expiresAt:now+600000,scopes:[scope],revokedAt:null};
  let user={uid:"firebase-alice",disabled:false,tokensValidAfterTime:new Date(now-60000).toISOString()};
  let active=true;
  const calls=[];
  const auth=createAccountAuthorization({issuer,resource,jwksUrl,clientIds:[clientId],clock:()=>now,keyResolver:async()=>keys.publicKey,
    lookupGrant:async q=>{calls.push(q);return grant;},getFirebaseUser:async()=>user,checkTokenActive:async()=>active,...overrides});
  return {auth,calls,setGrant:g=>grant=g,getGrant:()=>grant,setUser:u=>user=u,getUser:()=>user,setTokenActive:v=>active=v};
}
test("verify real signed access token and resolve explicit linked account, not JWT subject or email",async()=>{
  const f=fixture(),token=await signed({email:"another@example.test",uid:"wrong-firebase-account"});
  const p=await f.auth.verifyAccessToken(token);
  assert.equal(p.uid,"firebase-alice");assert.deepEqual(p.scopes,[scope]);
  assert.equal(p.subject,"external-subject");assert.equal(p.audience,resource);
  assert.equal(await f.auth.verifyActiveAccount(p),true);
  assert.equal(await f.auth.verifyActiveAccount({...p}),false);
  assert.deepEqual(f.calls[0],{issuer,subject:"external-subject",clientId,resource});
});
test("deny wrong signature, issuer, audience, client, type, expiry, future issuance, scope, and token lifetime",async()=>{
  const f=fixture();
  const other=await generateKeyPair("RS256");
  const tokens=await Promise.all([
    signed({}, {}, other.privateKey),signed({iss:"https://other.example.test"}),signed({aud:"https://other.example.test/mcp"}),
    signed({aud:[resource,"https://other.example.test/mcp"]}),signed({client_id:"unknown"}),signed({}, {typ:"JWT"}),
    signed({exp:t-1}),signed({iat:t+1}),signed({exp:t+601}),signed({scope:"studyos:tasks:read studyos:admin:write"}),
    signed({scope:"studyos:tasks:read studyos:notes:read"}),signed({scope:scope+" "+scope}),
    signed({}, {jku:"https://other.example.test/jwks"})
  ]);
  for(const token of tokens)assert.equal(await f.auth.verifyAccessToken(token),null);
});
test("deny revoked token, unlinked or mismatched grant, disabled or revoked Firebase account; recheck live grant",async()=>{
  const token=await signed(),f=fixture();
  const p=await f.auth.verifyAccessToken(token);assert.ok(p);
  f.setTokenActive(false);assert.equal(await f.auth.verifyAccessToken(token),null);f.setTokenActive(true);
  const original=f.getGrant();f.setGrant({...original,revokedAt:now});assert.equal(await f.auth.verifyActiveAccount(p),false);
  assert.equal(await f.auth.verifyAccessToken(token),null);
  f.setGrant(null);assert.equal(await f.auth.verifyAccessToken(token),null);
  f.setGrant({...original,subject:"someone-else"});assert.equal(await f.auth.verifyAccessToken(token),null);
  f.setGrant(original);
  const u=f.getUser();f.setUser({...u,disabled:true});assert.equal(await f.auth.verifyAccessToken(token),null);
  f.setUser({...u,tokensValidAfterTime:new Date(now).toISOString()});assert.equal(await f.auth.verifyAccessToken(token),null);
  f.setUser({...u,tokensValidAfterTime:new Date(original.authorizedAt).toISOString()});
  assert.equal(await f.auth.verifyAccessToken(token),null);
  f.setUser({...u,tokensValidAfterTime:"invalid"});
  assert.equal(await f.auth.verifyAccessToken(token),null);
  f.setUser({uid:u.uid,disabled:false});
  assert.ok(await f.auth.verifyAccessToken(token));
  f.setGrant({...original,authorizedAt:(t-10)*1000+500});
  assert.equal(await f.auth.verifyAccessToken(token),null);
  assert.ok(await f.auth.verifyAccessToken(await signed({iat:t-9})));
  f.setUser(null);assert.equal(await f.auth.verifyAccessToken(token),null);
});
test("the actual account runner gets only the linked Firebase owner and denies unconfirmed writes",async()=>{
  const f=fixture(),seen=[],run=createAccountToolRunner({issuer,resource,metadataUrl:"https://mcp.example.test/.well-known/oauth-protected-resource",
    now:()=>now,...f.auth,data:{read:async(name,args,uid)=>{seen.push(uid);return {status:200,data:{items:[]}};},write:async()=>{throw Error("Never called");}}});
  const token=await signed();
  assert.equal((await run("list_tasks",{},token)).isError,undefined);
  assert.deepEqual(seen,["firebase-alice"]);
  assert.equal((await run("list_tasks",{userId:"other"},token)).structuredContent.status,400);
  assert.equal((await run("create_task",{title:"test"},token)).structuredContent.status,403);
  f.setGrant({...f.getGrant(),revokedAt:now});
  assert.equal((await run("list_tasks",{},token)).structuredContent.status,401);
});
test("metadata is exact and configuration fails closed without trusted verifier inputs",()=>{
  assert.deepEqual(protectedResourceMetadata({issuer,resource,allowedScopes:[scope]}),{resource,authorization_servers:[issuer],scopes_supported:[scope],bearer_methods_supported:["header"]});
  assert.throws(()=>fixture({jwksUrl:"https://untrusted.example.test/jwks"}));
  assert.throws(()=>fixture({checkTokenActive:undefined}));
  assert.throws(()=>fixture({clientIds:[]}));
});

test("a verified OAuth token without a StudyOS grant points to account linking without requesting OAuth again", async () => {
  const f = fixture();
  const token = await signed();
  const linkUrl = "https://studyos.example.test/mcp-link";
  const run = createAccountToolRunner({
    issuer, resource, now: () => now,
    metadataUrl: "https://mcp.example.test/.well-known/oauth-protected-resource",
    accountLinkUrl: linkUrl,
    verifyAccessToken: token => f.auth.resolveAccessToken(token, accountLinkRequired),
    verifyActiveAccount: f.auth.verifyActiveAccount,
    data: {
      read() { assert.fail("An unlinked token cannot read data"); },
      write() { assert.fail("An unlinked token cannot write data"); },
    },
  });
  f.setGrant(null);
  assert.equal(await f.auth.verifyAccessToken(token), null);
  const link = await run("list_tasks", {}, token);
  assert.equal(link.structuredContent.status, 403);
  assert.ok(link.content[0].text.includes(linkUrl));
  assert.equal(link._meta, undefined);
  const bad = await run("list_tasks", {}, await signed({ exp: t - 1 }));
  assert.equal(bad.structuredContent.status, 401);
  assert.ok(bad._meta["mcp/www_authenticate"]);
});

test("owner rollout rejects another signed subject before granting access or prompting to link", async () => {
  const f = fixture({ allowedSubject: "external-subject" });
  assert.ok(await f.auth.verifyAccessToken(await signed()));
  const original = f.getGrant();
  f.setGrant({ ...original, subject: "other-subject" });
  const other = await signed({ sub: "other-subject" });
  const calls = f.calls.length;
  assert.equal(await f.auth.resolveAccessToken(other, accountLinkRequired), null);
  assert.equal(f.calls.length, calls);
});

test("only the persistent owner grant outlives its original date and tokens still expire",async()=>{
  const token=await signed();
  const persistentOwner={uid:"firebase-alice",subject:"external-subject"};
  const f=fixture({persistentOwner});
  const marked={...f.getGrant(),expiresAt:now-1,keepLinked:true};
  f.setGrant(marked);
  const principal=await f.auth.verifyAccessToken(token);
  assert.equal(principal.expiresAt,(t+300)*1000);
  assert.equal(await f.auth.verifyAccessToken(await signed({exp:t-1})),null);
  assert.equal(await f.auth.verifyActiveAccount(principal),true);
  f.setGrant({...marked,revokedAt:now});
  assert.equal(await f.auth.verifyActiveAccount(principal),false);
  for(const grant of [{...marked,uid:"firebase-bob"},{...marked,keepLinked:false}]){
    f.setGrant(grant);
    assert.equal(await f.auth.verifyAccessToken(token),null);
  }
  const disabled=fixture();
  disabled.setGrant(marked);
  assert.equal(await disabled.auth.verifyAccessToken(token),null);
});

test("origin issuer with trailing slash stays exact across discovery, tokens and grant lookup",async()=>{
  const slashIssuer=issuer+"/";
  const base=fixture();
  base.setGrant({...base.getGrant(),issuer:slashIssuer});
  const f=fixture({issuer:slashIssuer,lookupGrant:async q=>q.issuer===slashIssuer?base.getGrant():null});
  const token=await signed({iss:slashIssuer});
  const verified=await f.auth.verifyAccessToken(token);
  assert.ok(verified);
  assert.equal(verified.issuer,slashIssuer);
  assert.equal(await f.auth.verifyAccessToken(await signed()),null);
  assert.deepEqual(protectedResourceMetadata({issuer:slashIssuer,resource,allowedScopes:[scope]}).authorization_servers,[slashIssuer]);
  for(const invalid of [issuer+"/path",issuer+"//",issuer+"/?x=1",issuer+"/#fragment","http://auth.example.test/","https://user@auth.example.test/"]){
    assert.throws(()=>fixture({issuer:invalid}));
    assert.throws(()=>protectedResourceMetadata({issuer:invalid,resource,allowedScopes:[scope]}));
  }
});

test("explicit Auth0 read-only mode requires a live scoped grant and active Firebase identity",async()=>{
  const auth0Issuer="https://studyos-test.us.auth0.com/";
  const auth0Keys=auth0Issuer+".well-known/jwks.json";
  const base=fixture();
  const original={...base.getGrant(),issuer:auth0Issuer,scopes:[scope,"studyos:overview:read"]};
  base.setGrant(original);
  const config={issuer:auth0Issuer,jwksUrl:auth0Keys,revocationPolicy:"auth0-read-only-grant",checkTokenActive:undefined,
    lookupGrant:async q=>q.issuer===auth0Issuer?base.getGrant():null,getFirebaseUser:async()=>base.getUser()};
  const f=fixture(config);
  const token=await signed({iss:auth0Issuer});
  const p=await f.auth.verifyAccessToken(token);
  assert.ok(p);
  assert.equal(p.uid,"firebase-alice");
  assert.equal(await f.auth.verifyActiveAccount(p),true);
  const userinfo=auth0Issuer+"userinfo";
  const oidcToken=await signed({iss:auth0Issuer,aud:[userinfo,resource],scope:"openid email profile "+scope});
  assert.deepEqual((await f.auth.verifyAccessToken(oidcToken)).scopes,[scope]);
  for (const overrides of [
    {aud:userinfo},
    {aud:[resource,resource]},
    {aud:[resource,userinfo,"https://other.example.test"]},
    {aud:[resource,"https://other.auth0.com/userinfo"]},
    {scope:"openid email"},
    {scope:"openid openid "+scope},
    {scope:"openid "+scope+" studyos:tasks:write"},
    {scope:scope+" offline_access"}
  ]) assert.equal(await f.auth.verifyAccessToken(await signed({iss:auth0Issuer,...overrides})),null);
  base.setGrant({...original,revokedAt:now});
  assert.equal(await f.auth.verifyActiveAccount(p),false);
  assert.equal(await f.auth.verifyAccessToken(token),null);
  base.setGrant({...original,scopes:[scope,"studyos:tasks:write"]});
  assert.equal(await f.auth.verifyAccessToken(token),null);
  assert.equal(await f.auth.verifyAccessToken(await signed({iss:auth0Issuer,scope:"studyos:tasks:write"})),null);
  base.setGrant(original);
  base.setUser({...base.getUser(),disabled:true});
  assert.equal(await f.auth.verifyAccessToken(token),null);
  assert.throws(()=>fixture({...config,revocationPolicy:"unknown"}));
  assert.throws(()=>fixture({...config,jwksUrl:"https://other.auth0.com/.well-known/jwks.json"}));
  assert.throws(()=>fixture({...config,issuer:"https://example.test/"}));
  assert.throws(()=>fixture({...config,checkTokenActive:async()=>true}));
});

test("Auth0 consent requires separate PKCE login, exact signed identity, fresh Firebase session and one-time approval",async()=>{
  const {createAuth0LinkConsent}=await import("../mcp/accountLinkConsent.mjs");
  const linkIssuer="https://studyos-fixture.us.auth0.com/",linkClient="studyos-link-fixture",redirectUri="https://studyos-fixture.example.test/mcp-link";
  const key=await generateKeyPair("RS256");let row,nonce,token,grantArgs,exchanges=0,grants=0;
  const session={};
  let failGrant=false,transactions=0;
  const withLinkTransaction=async operation=>{
    transactions++;
    const before=row;
    try{return await operation(session);}
    catch(error){row=before;throw error;}
  };
  const store={
    async start(r){row=r;},
    async claim(uid,stateHash,at){if(row?.uid!==uid||row.phase!=="authorize"||row.stateHash!==stateHash||row.expiresAt<=at)return null;const r=row;row={...row,phase:"exchanging"};return r;},
    async finish(uid,id,r,at){if(row?.uid!==uid||row.attemptId!==id||row.phase!=="exchanging"||row.expiresAt<=at)return false;row=r;return true;},
    async approve(uid,id,at,tx){assert.equal(tx,session);if(row?.uid!==uid||row.attemptId!==id||row.phase!=="confirm"||row.expiresAt<=at)return null;const r=row;row=null;return r;},
    async erase(){row=null;}
  };
  const makeProof=overrides=>new SignJWT({iss:linkIssuer,aud:linkClient,sub:"fixture-external",nonce,iat:t,exp:t+120,auth_time:t,email:"fixture@example.test",email_verified:true,...overrides}).setProtectedHeader({alg:"RS256",typ:"JWT"}).sign(key.privateKey);
  const consent=createAuth0LinkConsent({issuer:linkIssuer,redirectUri,linkClientId:linkClient,mcpClientId:clientId,store,withLinkTransaction,
    allowedSubject:"fixture-external",connection:"Fixture-Closed-Realm",
    grantStore:{async linkFromConsent(args,tx){assert.equal(tx,session);if(failGrant)throw Error("Fixture grant failure");grants++;grantArgs=args;return {id:"grant-fixture",expiresAt:args.expiresAt};},async disconnect(uid,id,tx){assert.equal(tx,session);return uid==="firebase-alice"&&id==="grant-fixture";},async listForUser(uid){assert.equal(uid,"firebase-alice");return [];}},
    verifyFirebaseSession:async request=>request==="alice"?{uid:"firebase-alice",auth_time:t}:request==="bob"?{uid:"firebase-bob",auth_time:t}:null,
    clock:()=>now,keyResolver:async()=>key.publicKey,
    fetchImpl:async (url,options)=>{exchanges++;assert.equal(url.href,linkIssuer+"oauth/token");assert.equal(options.body.get("client_id"),linkClient);assert.equal(options.body.get("code_verifier").length,43);return new Response(JSON.stringify({id_token:token}),{status:200});}
  });
  await assert.rejects(()=>consent.start("unauthenticated"));
  const start=await consent.start("alice"),url=new URL(start.authorizeUrl);
  assert.equal(url.searchParams.get("code_challenge_method"),"S256");
  assert.equal(url.searchParams.get("max_age"),"0");
  assert.equal(url.searchParams.get("connection"),"Fixture-Closed-Realm");
  nonce=url.searchParams.get("nonce");token=await makeProof({});
  const args={code:"synthetic-code",state:url.searchParams.get("state")};
  await assert.rejects(()=>consent.complete("bob",args));assert.equal(exchanges,0);
  const approval=await consent.complete("alice",args);
  assert.equal(approval.auth0Email,"fixture@example.test");assert.equal(grants,0);
  await assert.rejects(()=>consent.complete("alice",args));assert.equal(exchanges,1);
  await assert.rejects(()=>consent.approve("bob",{approvalId:approval.approvalId,confirmed:true}));
  await assert.rejects(()=>consent.approve("alice",{approvalId:approval.approvalId,confirmed:false}));
  failGrant=true;
  await assert.rejects(()=>consent.approve("alice",{approvalId:approval.approvalId,confirmed:true}),/Fixture grant failure/);
  failGrant=false;
  const linked=await consent.approve("alice",{approvalId:approval.approvalId,confirmed:true,uid:"firebase-bob",scopes:["studyos:tasks:write"]});
  assert.equal(linked.linked,true);assert.equal(grantArgs.uid,"firebase-alice");assert.equal(grantArgs.subject,"fixture-external");
  assert.deepEqual(grantArgs.scopes,["studyos:overview:read","studyos:tasks:read"]);assert.equal(grants,1);
  await assert.rejects(()=>consent.approve("alice",{approvalId:approval.approvalId,confirmed:true}));
  const beforeDisconnect=transactions;
  assert.deepEqual(await consent.disconnect("alice",{grantId:"grant-fixture"}),{disconnected:true});
  assert.equal(transactions,beforeDisconnect+1);
  for(const overrides of [{nonce:"wrong"},{aud:clientId},{auth_time:t-301},{email_verified:false},{iss:"https://other.example.test/"},{sub:"other-subject"}]){
    const next=new URL((await consent.start("alice")).authorizeUrl);nonce=next.searchParams.get("nonce");token=await makeProof(overrides);
    await assert.rejects(()=>consent.complete("alice",{code:"fixture-code",state:next.searchParams.get("state")}));
  }
  assert.equal(grants,1);
});

test("task-write scope requires an enabled rollout and explicit account-link consent", async () => {
  const {createAuth0LinkConsent}=await import("../mcp/accountLinkConsent.mjs");
  const issued=[];
  const config={issuer:"https://studyos-fixture.us.auth0.com/",redirectUri:"https://studyos.example.test/mcp-link",
    linkClientId:"fixture-link",mcpClientId:clientId,clock:()=>now,
    store:{start(){},claim(){},finish(){},erase(){},async approve(){return {subject:"auth0|fixture-alice"};}},
    grantStore:{disconnect(){},listForUser(){},async linkFromConsent(grant){issued.push(grant);return {...grant,id:"fixture-grant"};}},
    verifyFirebaseSession:async()=>({uid:"firebase-alice",auth_time:t}),withLinkTransaction:async operation=>operation({}),
  };
  const approvalId="11111111-1111-1111-1111-111111111111";
  const consent={approvalId,confirmed:true};
  await assert.rejects(()=>createAuth0LinkConsent(config).approve({}, {...consent,allowTaskWrites:true}),/unavailable/);
  const enabled=createAuth0LinkConsent({...config,taskWrites:true,allowedSubject:"auth0|fixture-alice"});
  await assert.rejects(()=>enabled.approve({}, {...consent,allowTaskWrites:"true"}),/unavailable/);
  await enabled.approve({},consent);
  await enabled.approve({}, {...consent,allowTaskWrites:true});
  assert.deepEqual(issued.map(grant=>grant.scopes),[
    ["studyos:overview:read","studyos:tasks:read"],
    ["studyos:overview:read","studyos:tasks:read","studyos:tasks:write"],
  ]);
});

test("OAuth renewal preserves the owner grant, rotates credentials and rejects reuse",async()=>{
  const {createAccountRenewal}=await import("../mcp/accountRenewal.mjs");
  const express=require("express");
  const callback="https://chatgpt.com/connector_platform_oauth_redirect";
  const issuer="https://fixture-renewal.auth0.com/";
  const owner={uid:"firebase-alice",subject:"external-subject"};
  let clock=now,stored,renewal;
  const matches=q=>stored&&Object.entries(q).every(([k,v])=>v?.$gt!==undefined?stored[k]>v.$gt:stored[k]===v);
  const collection={
    async findOne(q){return matches(q)?{...stored}:null;},
    async replaceOne(_q,row){stored={...row};},
    async findOneAndUpdate(q,update){if(!matches(q))return null;Object.assign(stored,update.$set);return {...stored};},
    async deleteOne(q){if(matches(q))stored=null;},
  };
  const f=fixture({clock:()=>clock,persistentOwner:owner,findRenewedAccess:token=>renewal.findAccess(token),
    issuer,resource,revocationPolicy:"auth0-read-only-grant",checkTokenActive:undefined,jwksUrl:issuer+".well-known/jwks.json"});
  const grant={...f.getGrant(),issuer,keepLinked:true};
  f.setGrant(grant);
  const providerToken=await signed({iss:issuer});
  renewal=createAccountRenewal({collection,issuer,resource,clientId,callback,owner,secret:"f".repeat(64),withGrant:async (_,save)=>{await save();return true;},clock:()=>clock,
    fetchImpl:async(url,request)=>{
      assert.equal(url.href,issuer+"oauth/token");
      assert.equal(request.body.get("code_verifier"),"fixture-pkce");
      return Response.json({access_token:providerToken,id_token:"fixture-id-token"});
    }});
  const app=express();app.use(renewal.router(f.auth));
  const server=app.listen(0,"127.0.0.1");
  await new Promise(resolve=>server.once("listening",resolve));
  const submit=async fields=>{
    const res=await fetch(`http://127.0.0.1:${server.address().port}`,{method:"POST",body:new URLSearchParams({client_id:clientId,client_secret:"fixture-client-secret",resource,...fields})});
    assert.equal(res.headers.get("cache-control"),"no-store");
    return {status:res.status,...await res.json()};
  };
  const start=()=>submit({grant_type:"authorization_code",redirect_uri:callback,code:"fixture-code",code_verifier:"fixture-pkce"});
  const refresh=(token,fields={})=>submit({grant_type:"refresh_token",refresh_token:token,...fields});
  try{
    const initial=await start();
    assert.equal(initial.access_token,providerToken);
    assert.ok(!JSON.stringify(stored).includes(initial.refresh_token));
    assert.ok(!JSON.stringify(stored).includes("fixture-client-secret"));
    clock+=800000;
    assert.equal(await f.auth.verifyAccessToken(providerToken),null);
    assert.equal((await refresh(initial.refresh_token,{client_secret:"wrong"})).error,"invalid_grant");
    const next=await refresh(initial.refresh_token);
    assert.equal(next.status,200);
    assert.equal((await f.auth.verifyAccessToken(next.access_token)).uid,owner.uid);
    assert.equal((await refresh(initial.refresh_token)).refresh_token,next.refresh_token);
    clock+=11000;
    assert.equal((await refresh(initial.refresh_token)).error,"invalid_grant");
    assert.equal(await f.auth.verifyAccessToken(next.access_token),null);
    clock=now;
    const current=await start();
    const renewed=await refresh(current.refresh_token);
    f.setGrant({...grant,id:"different-grant",authorizedAt:clock-20000});
    assert.equal((await refresh(renewed.refresh_token)).error,"invalid_grant");
    assert.equal(await f.auth.verifyAccessToken(renewed.access_token),null);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test("browser account-link routes require exact origin, enrolled App Check, recent verified Firebase identity and strict arguments",async()=>{
  const express=require("express"),http=require("node:http");
  const {createAccountLinkRouter}=await import("../mcp/accountLinkRouter.mjs");
  const origin="https://studyos-fixture.example.test",redirectUri=origin+"/app/mcp-link";
  let writes=0,seenUid,authCalls=0;
  const router=createAccountLinkRouter({
    issuer:"https://studyos-fixture.us.auth0.com/",redirectUri,linkClientId:"link-fixture",mcpClientId:clientId,
    appIds:["fixture-enrolled-app"],clock:()=>now,keyResolver:async()=>keys.publicKey,
    withLinkTransaction:async operation=>operation({}),
    verifyAppCheckToken:async token=>({appId:token==="attested"?"fixture-enrolled-app":"other-app"}),
    verifyFirebaseIdToken:async(token,checkRevoked)=>{
      authCalls++;assert.equal(checkRevoked,true);
      if(token==="invalid")throw Error("Invalid token");
      return {uid:"firebase-alice",auth_time:token==="stale"?t-301:t};
    },
    store:{async start(row){writes++;seenUid=row.uid;},async claim(){return null;},async finish(){return false;},async approve(){return null;},async erase(){}},
    grantStore:{async linkFromConsent(){throw Error("Not reached");},async disconnect(uid,id){return uid==="firebase-alice"&&id==="fixture-grant";},async listForUser(uid){assert.equal(uid,"firebase-alice");return [];}}
  });
  const app=express();app.use("/api/mcp-link",router);
  const server=http.createServer(app);
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base="http://127.0.0.1:"+server.address().port+"/api/mcp-link";
  const headers={"Origin":origin,"Authorization":"Bearer fixture","X-Firebase-AppCheck":"attested","Content-Type":"application/json"};
  async function post(path,body,overrides={}){
    const response=await fetch(base+path,{method:"POST",headers:{...headers,...overrides},body:JSON.stringify(body)});
    assert.equal(response.headers.get("cache-control"),"no-store");
    return {status:response.status,body:await response.json()};
  }
  try{
    assert.equal((await post("/start",{},{"Origin":"https://other.example.test"})).status,403);
    assert.equal((await post("/start",{},{"Authorization":""})).status,401);
    assert.equal((await post("/start",{},{"X-Firebase-AppCheck":"not-enrolled"})).status,403);
    assert.equal(authCalls,0);
    assert.equal((await post("/start",{},{"Authorization":"Bearer invalid"})).status,401);
    assert.equal((await post("/start",{},{"Authorization":"Bearer stale"})).status,401);
    assert.equal((await post("/complete",{code:"fixture",state:"a".repeat(43)},{"Authorization":"Bearer stale"})).status,401);
    assert.equal((await post("/approve",{approvalId:"a".repeat(36),confirmed:true},{"Authorization":"Bearer stale"})).status,401);
    assert.deepEqual((await post("/status",{},{"Authorization":"Bearer stale"})).body,{connections:[]});
    assert.deepEqual((await post("/disconnect",{grantId:"fixture-grant"},{"Authorization":"Bearer stale"})).body,{disconnected:true});
    assert.equal((await post("/start",{uid:"firebase-bob"})).status,400);
    assert.equal((await post("/approve",{approvalId:"x",confirmed:true,scopes:["studyos:tasks:write"]})).status,400);
    assert.equal(writes,0);
    assert.deepEqual((await post("/status",{})).body,{connections:[]});
    const started=await post("/start",{});
    assert.equal(started.status,200);assert.equal(writes,1);assert.equal(seenUid,"firebase-alice");
    const url=new URL(started.body.authorizeUrl);
    assert.equal(url.searchParams.get("redirect_uri"),redirectUri);assert.equal(url.searchParams.get("code_challenge_method"),"S256");
    assert.equal((await post("/complete",{code:"fixture",state:"a".repeat(43)})).status,400);
    assert.equal((await post("/approve",{approvalId:"a".repeat(36),confirmed:true})).status,400);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
