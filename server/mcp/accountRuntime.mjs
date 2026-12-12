import accountTools from "./accountTools.js";
import accountData from "./accountData.js";
import grants from "./accountGrantStore.js";
import approvals from "./mutationApproval.js";
import {createAccountAuthorization} from "./accountAuthorization.mjs";
import {createLinkConsentStore,linkConsentCollection} from "./accountLinkConsent.mjs";
import {createAccountLinkRouter} from "./accountLinkRouter.mjs";
import {createAccountTransport} from "./sdk-package/accountTransport.mjs";
import {createAccountRenewal,renewalCollection} from "./accountRenewal.mjs";

export const mcpSyntheticDatabaseName = "studyos_mcp_synthetic";

function readDiscoveryConfig(env) {
  const issuer = env.STUDYOS_MCP_ISSUER;
  const resource = env.STUDYOS_MCP_RESOURCE;
  const issuerUrl = new URL(issuer);
  const resourceUrl = new URL(resource);
  if (issuerUrl.protocol !== "https:" || issuer !== issuerUrl.origin + "/" ||
      !issuerUrl.hostname.endsWith(".auth0.com") || issuerUrl.port ||
      resourceUrl.protocol !== "https:" || resource !== resourceUrl.origin + "/mcp/account") {
    throw Error("Invalid StudyOS account MCP discovery configuration");
  }
  return { issuer, resource };
}

export function readAccountMcpConfig(env){
  if(env.STUDYOS_MCP_READ_ONLY_ENABLED!=="true")return null;
  const { issuer, resource } = readDiscoveryConfig(env);
  const linkClientId=env.STUDYOS_MCP_LINK_CLIENT_ID,mcpClientId=env.STUDYOS_MCP_CHATGPT_CLIENT_ID,
    redirectUri=env.STUDYOS_MCP_LINK_REDIRECT_URI,appId=env.STUDYOS_MCP_WEB_APP_ID;
  const connection = env.STUDYOS_MCP_LINK_AUTH0_CONNECTION;
  if (connection !== undefined && !/^[A-Za-z0-9_-]{1,128}$/.test(connection)) {
    throw Error("Invalid Auth0 linking connection");
  }
  const https=value=>{const u=new URL(value);if(u.protocol!=="https:"||u.href!==value||u.username||u.password||u.search||u.hash)throw Error("Invalid MCP URL");return u;};
  const callback=https(redirectUri);
  if(callback.pathname!=="/mcp-link"||callback.origin!==env.FRONTEND_URL||
     ![linkClientId,mcpClientId,appId].every(v=>typeof v==="string"&&v.length>0&&v.length<=1024&&!/\s/.test(v))||
     linkClientId===mcpClientId)throw Error("Invalid account MCP configuration");
  const testUids = env.STUDYOS_MCP_TEST_FIREBASE_UIDS?.split(",").map(uid => uid.trim());
  if (testUids && (testUids.length !== 2 || new Set(testUids).size !== 2 ||
      testUids.some(uid => !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)))) {
    throw Error("StudyOS MCP testing requires two distinct Firebase account IDs");
  }
  const ownerUid = env.STUDYOS_MCP_OWNER_FIREBASE_UID;
  const ownerSubject = env.STUDYOS_MCP_OWNER_AUTH0_SUBJECT;
  const taskWrites=env.STUDYOS_MCP_TASK_WRITES_ENABLED==="true";
  const keepOwnerLinked=env.STUDYOS_MCP_KEEP_OWNER_LINKED==="true";
  const directOwnerTaskWrites=env.STUDYOS_MCP_DIRECT_OWNER_TASK_WRITES==="true";
  const workspaceAccess=env.STUDYOS_MCP_OWNER_WORKSPACE_ACCESS==="true";
  const keepOAuthSession=env.STUDYOS_MCP_KEEP_OAUTH_SESSION==="true";
  if(keepOAuthSession&&!keepOwnerLinked)throw Error("Renewable OAuth requires a persistent owner grant");
  if(keepOwnerLinked&&!ownerUid)throw Error("Persistent MCP access requires an owner rollout");
  if(directOwnerTaskWrites&&(!ownerUid||!taskWrites))throw Error("Direct task writes require an enabled owner rollout");
  if(workspaceAccess&&!directOwnerTaskWrites)throw Error("Workspace access requires the pinned direct-write owner rollout");
  if(taskWrites&&!ownerUid&&!testUids)throw Error("MCP task writes require a restricted rollout");
  if (ownerUid !== undefined || ownerSubject !== undefined) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(ownerUid ?? "") ||
        !/^[A-Za-z0-9_-]+\|[^\s\x00-\x1f\x7f]+$/.test(ownerSubject ?? "") || ownerSubject.length > 256) {
      throw Error("StudyOS MCP owner rollout requires one Firebase UID and one Auth0 subject");
    }
    // Retain synthetic settings across deployments so older releases remain
    // restricted to the isolated database if Render rolls back this version.
    return Object.freeze({issuer,resource,linkClientId,mcpClientId,redirectUri,appId,connection,ownerUid,ownerSubject,taskWrites,keepOwnerLinked,directOwnerTaskWrites,workspaceAccess,keepOAuthSession});
  }
  return Object.freeze({issuer,resource,linkClientId,mcpClientId,redirectUri,appId,connection,taskWrites,
    testUids: testUids ? Object.freeze(testUids) : undefined});
}

export function createAccountMcpDiscoveryRuntime(env) {
  if (env.STUDYOS_MCP_DISCOVERY_ENABLED !== "true" || env.STUDYOS_MCP_READ_ONLY_ENABLED === "true") return null;
  const { issuer, resource } = readDiscoveryConfig(env);
  const transport = createAccountTransport({
    issuer,
    resource,
    run: (name, _args, bearer) => {
      if (!bearer) {
        const tool = accountTools.toolDefinitions.find(definition => definition.name === name);
        return accountTools.accountOAuthChallenge(401, tool.securitySchemes[0].scopes[0], transport.metadataUrl);
      }
      return {
        isError: true,
        content: [{ type: "text", text: "StudyOS account access is disabled." }],
        structuredContent: { status: 503 },
      };
    },
  });
  return Object.freeze({ resource, transport, close: () => transport.close() });
}

function createAccountBudget(clock,limit){
  const accounts=new Map();
  return uid=>{
    const now=clock(),window=Math.floor(now/60000);
    const old=accounts.get(uid);
    if(old?.window===window){
      if(old.count>=limit)return false;
      old.count++;return true;
    }
    if(accounts.size>=2000)for(const [key,value] of accounts)if(value.window!==window)accounts.delete(key);
    if(!accounts.has(uid)&&accounts.size>=2000)return false;
    accounts.set(uid,{window,count:1});return true;
  };
}

export async function createAccountMcpRuntime({env,db,mongoClient,firebaseAuth,verifyAppCheckToken,data,testDatabase,clock=Date.now,keyResolver}){
  const config=readAccountMcpConfig(env);
  if(!config)return null;
  if(!db||typeof db.command!=="function"||typeof db.collection!=="function"||typeof firebaseAuth?.verifyIdToken!=="function"||typeof firebaseAuth?.getUser!=="function"||
     typeof verifyAppCheckToken!=="function"||typeof mongoClient?.withSession!=="function")throw Error("Account MCP requires production identity and storage");
  const topology = await db.command({ hello: 1 });
  if (!Number.isInteger(topology.logicalSessionTimeoutMinutes) ||
      !(topology.setName || topology.msg === "isdbgrid")) {
    throw Error("Account MCP requires MongoDB transactions");
  }
  const {issuer,resource,mcpClientId,linkClientId,redirectUri,appId,connection,testUids,ownerUid,ownerSubject,taskWrites,keepOwnerLinked,directOwnerTaskWrites,workspaceAccess,keepOAuthSession}=config;
  const allowed = new Set(testUids);
  const allowsUser = uid => ownerUid ? uid === ownerUid : !testUids || allowed.has(uid);
  if (testUids) {
    if (!testDatabase || testDatabase.client !== mongoClient || testDatabase.databaseName !== mcpSyntheticDatabaseName ||
        db.databaseName === testDatabase.databaseName || !data) {
      throw Error("StudyOS MCP testing requires an isolated database and read adapter");
    }
    db = testDatabase;
  } else if (testDatabase) {
    throw Error("An isolated test database requires explicit test accounts");
  }
  const persistentOwner=keepOwnerLinked?{uid:ownerUid,subject:ownerSubject}:undefined;
  const grantStore=grants.createAccountGrantStore(db.collection(grants.accountGrantCollection),{issuer,resource,clientIds:[mcpClientId],clock,persistentOwner});
  const consentStore=createLinkConsentStore(db.collection(linkConsentCollection));
  await grantStore.ensureIndexes();await consentStore.ensureIndexes();
  if(persistentOwner)await grantStore.retainActiveOwnerLink();
  const withTransaction=operation=>mongoClient.withSession(session=>
    session.withTransaction(()=>operation(session),{writeConcern:{w:"majority"}}));
  const renewal=keepOAuthSession?createAccountRenewal({collection:db.collection(renewalCollection),issuer,resource,
    clientId:mcpClientId,callback:env.STUDYOS_MCP_CHATGPT_CALLBACK,owner:persistentOwner,secret:env.STUDYOS_MCP_RENEWAL_SECRET,clock,
    withGrant:(principal,operation)=>withTransaction(async session=>
      await grantStore.lockRenewal(principal,session)?operation(session):false)}):undefined;
  if(renewal)await renewal.ensureIndexes();
  const authorization=createAccountAuthorization({
    issuer,resource,jwksUrl:issuer+".well-known/jwks.json",clientIds:[mcpClientId],
    revocationPolicy:"auth0-read-only-grant",lookupGrant:q=>grantStore.lookupGrant(q),
    allowedSubject:ownerSubject,taskWrites,keyResolver,persistentOwner,workspaceAccess,findRenewedAccess:renewal?.findAccess,
    getFirebaseUser:uid=>allowsUser(uid)?firebaseAuth.getUser(uid):null,clock
  });
  const account=data??accountData.loadAccountData(),budget=createAccountBudget(clock,20);
  let executeMutation,mutationApprovalForSession;
  if(taskWrites){
    const approvalStore=approvals.createMongoApprovalStore(db.collection(approvals.mutationApprovalCollection));
    await approvalStore.ensureIndexes();
    // The router supplies the session only after Firebase and App Check verification.
    const gate=approvals.createMutationApprovalGate({store:approvalStore,verifyBrowserUser:async session=>session.uid,clock});
    const writeBudget=createAccountBudget(clock,8);
    const activeWriteGrant=async uid=>(await grantStore.listForUser(uid)).find(grant=>grant.scopes.includes("studyos:tasks:write"));
    if(!directOwnerTaskWrites)mutationApprovalForSession={
      async list(session){
        const grant=await activeWriteGrant(session.uid);
        return {pending:grant?await gate.listPending(session,grant.id):[]};
      },
      async approve(session,body){
        const grant=await activeWriteGrant(session.uid);
        return {approved:body.confirmed===true&&!!grant&&await gate.approve(session,body,grant.id)};
      }
    };
    executeMutation=async operation=>{
      const {principal,tool,args}=operation;
      const scope=["create_task","update_task"].includes(tool)?"studyos:tasks:write":
        workspaceAccess&&accountTools.workspaceToolScope(tool)===accountTools.workspaceWriteScope?accountTools.workspaceWriteScope:null;
      if(!scope)return {status:403,data:{}};
      if(!writeBudget(principal.uid))return {status:429,data:{}};
      return withTransaction(async session=>{
        if(!await authorization.verifyActiveAccount(principal))return {status:403,data:{}};
        if(!await grantStore.lockWrite(principal,session,scope))return {status:403,data:{}};
        const save=()=>account.write(tool,args,principal.uid,session);
        if(directOwnerTaskWrites){
          if(principal.uid!==ownerUid||principal.subject!==ownerSubject)return {status:403,data:{}};
          return gate.executeOnce(operation,session,save);
        }
        if(!await gate.confirmMutation(operation,session))return null;
        return save();
      });
    };
  }
  const metadataUrl=new URL(resource).origin+"/.well-known/oauth-protected-resource/mcp/account";
  const run=accountTools.createAccountToolRunner({
    issuer,resource,metadataUrl,accountLinkUrl:redirectUri,now:clock,
    executeMutation,workspaceAccess,
    verifyAccessToken: token => authorization.resolveAccessToken(token, accountTools.accountLinkRequired),
    verifyActiveAccount: authorization.verifyActiveAccount,
    data:{
      async read(name,args,uid){
        if(!budget(uid))return {status:429,data:{}};
        return account.read(name,args,uid);
      },
      async write(){return {status:403,data:{}};}
    }
  });
  const transport=createAccountTransport({issuer,resource,run,taskWrites,workspaceAccess});
  const linkRouter=createAccountLinkRouter({
    issuer,redirectUri,linkClientId,mcpClientId,store:consentStore,grantStore,appIds:[appId],clock,
    allowedSubject:ownerSubject,connection,taskWrites,mutationApprovalForSession,persistentOwner,directOwnerTaskWrites,workspaceAccess,
    // Consume approval and change the grant together. A disconnect must
    // not leave a consumed approval free to create a grant after it returns.
    withLinkTransaction:withTransaction,
    verifyFirebaseIdToken:async (token,revoke)=>{
      const user = await firebaseAuth.verifyIdToken(token,revoke);
      return allowsUser(user.uid) ? user : null;
    },
    verifyAppCheckToken
  });
  return Object.freeze({transport,linkRouter,tokenRouter:renewal?.router(authorization),resource,close:()=>transport.close()});
}

// Adapt the existing Express JSON parser to the official Web Request
// transport. Never forward cookies or Firebase/App Check credentials.
export async function serveAccountMcp(runtime,req,res){
  if(!runtime)return res.status(503).json({message:"StudyOS account MCP unavailable."});
  try{
    const endpoint=new URL(runtime.resource);
    const url=new URL(req.originalUrl,endpoint.origin);
    const headers=new Headers();
    for(const [name,value] of Object.entries(req.headers)){
      if(typeof value==="string"&&(["host","origin","accept","content-type","authorization"].includes(name)||name.startsWith("mcp-")))headers.set(name,value);
    }
    if(headers.get("host")!==endpoint.host||url.origin!==endpoint.origin)return res.status(403).json({message:"Invalid MCP origin."});
    const init={method:req.method,headers};
    if(req.method==="POST"&&req.body!==undefined)init.body=JSON.stringify(req.body);
    const response=await runtime.transport.fetch(new Request(url,init));
    for(const [key,value] of response.headers)if(!["connection","transfer-encoding","content-length","content-encoding","set-cookie"].includes(key))res.set(key,value);
    res.status(response.status);
    if(req.method==="HEAD"||response.body===null)return res.end();
    return res.end(Buffer.from(await response.arrayBuffer()));
  }catch{return res.status(500).json({message:"Account MCP request failed."});}
}
