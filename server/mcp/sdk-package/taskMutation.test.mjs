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

test("pinned workspace tools use scoped production handlers in an isolated database",async()=>{
  assert.equal(process.env.STUDYOS_MCP_TEST_MONGO_URI,mongoUri,"Use a disposable local replica set");
  const connection=(await mongoose.connect(mongoUri)).connection;
  const firebaseApp=initializeApp({projectId:"demo-studyos-workspace"});
  const keys=await generateKeyPair("RS256");
  const issued=Math.floor(Date.now()/1000)-1;
  let now=Date.now(),runtime;
  const subject="auth0|workspace-owner";
  const read="studyos:workspace:read",write="studyos:workspace:write";
  const clientIds=[clientId];
  const clock=()=>now;
  try{
    const grantStore=grants.createAccountGrantStore(connection.db.collection(grants.accountGrantCollection),
      {issuer,resource,clientIds,clock:()=>issued*1000-5000});
    await grantStore.ensureIndexes();
    const grant=await grantStore.linkFromConsent({uid:alice,subject,clientId,scopes:[read,write],expiresAt:now+600000});
    const auth=scope=>new SignJWT({iss:issuer,aud:resource,sub:subject,client_id:clientId,scope,
      iat:issued,exp:issued+580,jti:"workspace-fixture"}).setProtectedHeader({alg:"RS256",typ:"at+jwt"}).sign(keys.privateKey);
    const token=await auth(read+" "+write),readToken=await auth(read);
    runtime=await createAccountMcpRuntime({clock,db:connection.db,mongoClient:connection.getClient(),keyResolver:async()=>keys.publicKey,
      env:{STUDYOS_MCP_READ_ONLY_ENABLED:"true",STUDYOS_MCP_TASK_WRITES_ENABLED:"true",STUDYOS_MCP_DIRECT_OWNER_TASK_WRITES:"true",
        STUDYOS_MCP_OWNER_WORKSPACE_ACCESS:"true",STUDYOS_MCP_OWNER_FIREBASE_UID:alice,STUDYOS_MCP_OWNER_AUTH0_SUBJECT:subject,
        STUDYOS_MCP_ISSUER:issuer,STUDYOS_MCP_RESOURCE:resource,STUDYOS_MCP_CHATGPT_CLIENT_ID:clientId,
        STUDYOS_MCP_LINK_CLIENT_ID:"fixture-link",STUDYOS_MCP_LINK_REDIRECT_URI:origin+"/mcp-link",STUDYOS_MCP_WEB_APP_ID:"fixture-app",FRONTEND_URL:origin},
      firebaseAuth:{getUser:async uid=>({uid,disabled:false}),verifyIdToken:async()=>null},verifyAppCheckToken:async()=>null,
    });
    const rpc=async(method,params={},access=token)=>{
      const response=await runtime.transport.fetch(new Request(resource,{method:"POST",headers:{authorization:"Bearer "+access,
        "content-type":"application/json",accept:"application/json, text/event-stream"},
        body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}));
      const raw=await response.text();
      return JSON.parse(raw.split("\n").find(line=>line.startsWith("data: "))?.slice(6)??raw).result;
    };
    const call=async(name,args={},access=token)=>(await rpc("tools/call",{name,arguments:args},access)).structuredContent;
    const catalog=(await rpc("tools/list")).tools;
    assert.equal(catalog.length,25);
    assert.equal(catalog.some(tool=>/^delete_|^reset_/.test(tool.name)),false);
    assert.deepEqual(catalog.find(tool=>tool.name==="get_note")._meta.securitySchemes[0].scopes,[read]);
    assert.deepEqual(catalog.find(tool=>tool.name==="create_note")._meta.securitySchemes[0].scopes,[write]);
    assert.equal((await call("create_subject",{name:"Fixture subject"},readToken)).status,403);
    const created=await call("create_subject",{name:"Fixture subject"});
    assert.equal(created.item.name,"Fixture subject");
    assert.equal((await call("list_subjects")).items.length,1);
    const note=await call("create_note",{title:"Fixture note",content:"Initial text",subjectId:created.item._id,operationId:"f".repeat(32)});
    assert.equal((await call("update_note",{id:note.item._id,expectedRevision:0,content:"Edited text"})).saved,true);
    assert.equal((await call("get_note",{id:note.item._id})).content,"Edited text");
    assert.equal((await call("list_notes")).items.length,1);
    const eventArgs={title:"Fixture meeting",date:"2026-12-10",type:"study"};
    const outcomes=await Promise.all([call("create_calendar_event",eventArgs),call("create_calendar_event",eventArgs)]);
    assert.equal(outcomes.filter(result=>result.replayed).length,1);
    const event=outcomes.find(result=>result.item).item;
    assert.equal((await call("update_calendar_event",{id:event._id,expectedRevision:event.revision,date:"2026-12-11"})).saved,true);
    assert.equal((await call("list_calendar_events",{from:"2026-12-11",to:"2026-12-11"})).items.length,1);
    now+=61000;
    const deck=await call("create_flashcard_deck",{deckId:"workspace-deck",name:"Workspace deck",cards:[{id:"one",front:"One",back:"First"}]});
    assert.equal(deck.saved,true);
    const added=await call("add_flashcards",{deckId:deck.deckId,revision:deck.revision,cards:[{id:"two",front:"Two",back:"Second"}]});
    const edited=await call("edit_flashcard",{deckId:deck.deckId,revision:added.revision,cardId:"two",card:{front:"Two",back:"New text"}});
    const renamed=await call("rename_flashcard_deck",{deckId:deck.deckId,revision:edited.revision,name:"Renamed deck"});
    const reviewed=await call("review_flashcard",{deckId:deck.deckId,revision:renamed.revision,cardId:"one",rating:"good"});
    assert.equal(reviewed.saved,true);
    assert.equal((await call("list_flashcards",{deckId:deck.deckId})).cards[1].back,"New text");
    assert.equal((await call("list_flashcard_decks")).items[0].name,"Renamed deck");
    assert.deepEqual((await call("list_study_sessions")).items,[]);
    assert.equal((await call("get_study_progress",{from:"2026-12-10",to:"2026-12-11"})).sessions,0);
    assert.equal((await call("get_visit_streak")).count,0);
    const examPlan={planId:"workspace-fixture-plan",name:"Fixture exam",examDate:"2026-12-15",dailyMinutes:60,topic:0,minutes:30};
    const plan=await call("save_exam_plan",{items:[
      {title:"Learn fixture",dueDate:"2026-12-10",examPlan:{...examPlan,item:0,kind:"learn"}},
      {title:"Review fixture",dueDate:"2026-12-11",examPlan:{...examPlan,item:1,kind:"review",minutes:10}},
    ]});
    assert.equal(plan.tasks.length,2);
    const other=await data.loadAccountData().write("create_calendar_event",{title:"Second account",date:"2026-12-11"},bob);
    assert.equal((await call("update_calendar_event",{id:String(other.data.item._id),expectedRevision:0,title:"Cross-account edit"})).status,404);
    assert.equal(await grantStore.disconnect(alice,grant.id),true);
    assert.equal((await call("list_notes")).status,403);
  }finally{
    await runtime?.close();
    await connection.dropDatabase();
    await mongoose.disconnect();
    await deleteApp(firebaseApp);
  }
});
