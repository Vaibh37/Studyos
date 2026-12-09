import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import mongoose from "mongoose";
import { generateKeyPair, SignJWT } from "jose";
import { deleteApp, initializeApp } from "firebase-admin/app";
import data from "../accountData.js";
import grants from "../accountGrantStore.js";
import { createAccountMcpRuntime, mcpSyntheticDatabaseName } from "../accountRuntime.mjs";

const mongoUri="mongodb://127.0.0.1:27018/studyos_mcp_transaction_ci?directConnection=true";
const issuer="https://studyos-fixture.us.auth0.com/";
const resource="https://studyos-fixture.example.test/mcp/account";
const origin="https://studyos.example.test";
const clientId="fixture-chatgpt";
const alice="fixture-alice", bob="fixture-bob";
const writeScope="studyos:tasks:write";

test("signed task writes require exact browser approval and commit once on isolated MongoDB",async()=>{
  assert.equal(process.env.STUDYOS_MCP_TEST_MONGO_URI,mongoUri,"Use a disposable local replica set");
  const connection=await mongoose.createConnection(mongoUri).asPromise();
  const synthetic=connection.useDb(mcpSyntheticDatabaseName);
  const mongoClient=connection.getClient();
  const keyPair=await generateKeyPair("RS256");
  let now=Date.now();
  const nowSeconds=Math.floor(now/1000);
  const clock=()=>now;
  const env={
    STUDYOS_MCP_READ_ONLY_ENABLED:"true",STUDYOS_MCP_TASK_WRITES_ENABLED:"true",
    STUDYOS_MCP_TEST_FIREBASE_UIDS:`${alice},${bob}`,STUDYOS_MCP_ISSUER:issuer,
    STUDYOS_MCP_RESOURCE:resource,STUDYOS_MCP_LINK_REDIRECT_URI:origin+"/mcp-link",
    STUDYOS_MCP_CHATGPT_CLIENT_ID:clientId,STUDYOS_MCP_LINK_CLIENT_ID:"fixture-link",
    STUDYOS_MCP_WEB_APP_ID:"fixture-app",FRONTEND_URL:origin,
  };
  const fixtureFirebaseApp=initializeApp({projectId:"demo-studyos-mcp-write"});
  let runtime, server, failAfterWrite=false;
  try{
    const account=data.loadAccountTestData(synthetic);
    const grantStore=grants.createAccountGrantStore(synthetic.db.collection(grants.accountGrantCollection),{issuer,resource,clientIds:[clientId],clock:()=>now-5000});
    await grantStore.ensureIndexes();
    const grant=await grantStore.linkFromConsent({uid:alice,subject:"auth0|fixture-alice",clientId,
      scopes:["studyos:tasks:read",writeScope],expiresAt:now+600000});
    const token=await new SignJWT({iss:issuer,aud:resource,sub:"auth0|fixture-alice",client_id:clientId,
      iat:nowSeconds-1,exp:nowSeconds+150,jti:"fixture-jti",scope:writeScope})
      .setProtectedHeader({alg:"RS256",typ:"at+jwt"}).sign(keyPair.privateKey);
    runtime=await createAccountMcpRuntime({env,db:connection.db,mongoClient,testDatabase:synthetic.db,clock,keyResolver:async()=>keyPair.publicKey,
      data:{...account,async write(...args){const result=await account.write(...args);if(failAfterWrite)throw Error("Rollback fixture");return result;}},
      firebaseAuth:{getUser:async uid=>({uid,disabled:false}),verifyIdToken:async value=>({uid:value==="fixture.alice.token"?alice:bob,auth_time:nowSeconds-10})},
      verifyAppCheckToken:async value=>({appId:value==="fixture-attestation"?"fixture-app":"unknown-app"}),
    });
    const app=express();app.use(runtime.linkRouter);
    server=app.listen(0,"127.0.0.1");await once(server,"listening");
    const browser=async(action,body={},uid=alice,attestation="fixture-attestation")=>{
      const result=await fetch(`http://127.0.0.1:${server.address().port}/${action}`,{method:"POST",
        headers:{origin,authorization:`Bearer fixture.${uid===alice?"alice":"bob"}.token`,"x-firebase-appcheck":attestation,"content-type":"application/json"},body:JSON.stringify(body)});
      return {status:result.status,...await result.json()};
    };
    const call=async(method,params)=>{
      const response=await runtime.transport.fetch(new Request(resource,{method:"POST",
        headers:{authorization:"Bearer "+token,"content-type":"application/json",accept:"application/json, text/event-stream"},
        body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}));
      const raw=await response.text();
      return JSON.parse(raw.split("\n").find(line=>line.startsWith("data: "))?.slice(6)??raw).result;
    };
    const create=title=>call("tools/call",{name:"create_task",arguments:{title}});
    const count=()=>synthetic.db.collection("tasks").countDocuments({userId:alice});
    const list=await call("tools/list",{});
    assert.deepEqual(list.tools.map(t=>t.name).sort(),["create_task","get_task","get_workspace_overview","list_tasks","update_task"]);
    assert.equal(await count(),0);
    assert.equal((await create("Approved fixture")).structuredContent.status,403);
    assert.equal(await count(),0);
    assert.equal((await browser("pending-writes",{},alice,"invalid")).status,403);
    assert.deepEqual((await browser("pending-writes",{},bob)).pending,[]);
    const [change]= (await browser("pending-writes")).pending;
    const approval={id:change.id,digest:change.digest,confirmed:true};
    assert.deepEqual(change.args,{title:"Approved fixture"});
    assert.equal((await browser("approve-write",approval,bob)).approved,false);
    assert.equal((await browser("approve-write",{...approval,confirmed:false})).approved,false);
    assert.equal((await browser("approve-write",approval)).approved,true);
    assert.equal((await create("Altered fixture")).structuredContent.status,403);
    failAfterWrite=true;
    assert.equal((await create("Approved fixture")).structuredContent.status,500);
    assert.equal(await count(),0);
    failAfterWrite=false;
    const results=await Promise.all([create("Approved fixture"),create("Approved fixture")]);
    assert.equal(results.filter(result=>result.structuredContent?.saved).length,1);
    assert.equal(await count(),1);
    assert.equal(await connection.db.collection("tasks").countDocuments(),0);
    const saved=results.find(result=>result.structuredContent?.saved).structuredContent.item;
    const other=await account.write("create_task",{title:"Other account fixture"},bob);
    now+=61000;
    const update=(id,expectedRevision,title)=>call("tools/call",{name:"update_task",arguments:{id,expectedRevision,title}});
    const approvePending=async title=>{
      const {pending}=await browser("pending-writes");
      const {id,digest}=pending.find(item=>item.args.title===title);
      assert.equal((await browser("approve-write",{id,digest,confirmed:true})).approved,true);
    };
    assert.equal((await update(saved._id,saved.revision,"Approved edit")).structuredContent.status,403);
    await approvePending("Approved edit");
    assert.equal((await update(saved._id,saved.revision,"Approved edit")).structuredContent.item.title,"Approved edit");
    assert.equal((await update(saved._id,saved.revision,"Stale edit")).structuredContent.status,403);
    await approvePending("Stale edit");
    assert.equal((await update(saved._id,saved.revision,"Stale edit")).structuredContent.status,409);
    assert.equal((await update(String(other.data.item._id),0,"Cross-account edit")).structuredContent.status,403);
    await approvePending("Cross-account edit");
    assert.equal((await update(String(other.data.item._id),0,"Cross-account edit")).structuredContent.status,404);
    assert.equal((await account.read("get_task",{id:String(other.data.item._id)},bob)).data.title,"Other account fixture");
    assert.equal(await grantStore.disconnect(alice,grant.id),true);
    assert.equal((await create("Revoked fixture")).structuredContent.status,403);
    assert.equal(await count(),1);
    assert.deepEqual((await browser("pending-writes")).pending,[]);

    await runtime.close();
    runtime=undefined;
    const ownerEnv={...env,STUDYOS_MCP_OWNER_FIREBASE_UID:alice,STUDYOS_MCP_OWNER_AUTH0_SUBJECT:"auth0|fixture-alice",
      STUDYOS_MCP_DIRECT_OWNER_TASK_WRITES:"true"};
    const ownerGrantStore=grants.createAccountGrantStore(connection.db.collection(grants.accountGrantCollection),
      {issuer,resource,clientIds:[clientId],clock:()=>nowSeconds*1000-5000});
    await ownerGrantStore.ensureIndexes();
    const ownerGrant=await ownerGrantStore.linkFromConsent({uid:alice,subject:"auth0|fixture-alice",clientId,
      scopes:[writeScope],expiresAt:now+600000});
    runtime=await createAccountMcpRuntime({env:ownerEnv,db:connection.db,mongoClient,clock,keyResolver:async()=>keyPair.publicKey,
      data:data.loadAccountTestData(connection),firebaseAuth:{getUser:async uid=>({uid,disabled:false}),verifyIdToken:async()=>null},
      verifyAppCheckToken:async()=>null,
    });
    const direct=await Promise.all([create("Direct task fixture"),create("Direct task fixture")]);
    assert.equal(direct.filter(result=>result.structuredContent.saved).length,2);
    assert.equal(direct.filter(result=>result.structuredContent.replayed).length,1);
    const created=direct.find(result=>result.structuredContent.item).structuredContent.item;
    assert.equal(direct.find(result=>result.structuredContent.replayed).structuredContent.taskId,created._id);
    assert.equal(await connection.db.collection("tasks").countDocuments(),1);
    const edit=await update(created._id,created.revision,"Direct edit fixture");
    assert.equal(edit.structuredContent.item.title,"Direct edit fixture");
    assert.equal(await ownerGrantStore.disconnect(alice,ownerGrant.id),true);
    assert.equal((await create("Direct revoked fixture")).structuredContent.status,403);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    await runtime?.close();
    await synthetic.dropDatabase();
    await connection.dropDatabase();
    await connection.close();
    await deleteApp(fixtureFirebaseApp);
  }
});
