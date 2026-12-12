import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../context/AuthContext";
import { auth } from "../firebase";
import apiRequest from "../services/api";

const path="/api/mcp-link";
const api=(action,body={})=>apiRequest(path+"/"+action,{method:"POST",body:JSON.stringify(body),cache:"no-store"});
const callbackPath="/mcp-link";
const issuer="https://studyos37.us.auth0.com";
function readCallback(){
  const q=new URLSearchParams(window.location.search);
  return {code:q.get("code"),state:q.get("state"),failed:q.has("error")};
}

export default function McpAccountLink(){
  const {firebaseUser,loading}=useAuth();
  const [callback,setCallback]=useState(readCallback);
  const [review,setReview]=useState(null);
  const [connections,setConnections]=useState([]);
  const [loaded,setLoaded]=useState(false);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const [allowTaskWrites,setAllowTaskWrites]=useState(false);
  const [allowWorkspaceReads,setAllowWorkspaceReads]=useState(false);
  const [allowWorkspaceWrites,setAllowWorkspaceWrites]=useState(false);
  const [pendingWrites,setPendingWrites]=useState(null);
  const [directTaskWrites,setDirectTaskWrites]=useState(false);
  const owner=useRef(null);
  const uid=firebaseUser?.uid;
  const enabled=import.meta.env.VITE_STUDYOS_MCP_READ_ONLY_ENABLED==="true";
  useEffect(()=>{
    if(window.location.pathname===callbackPath&&window.location.search)window.history.replaceState(window.history.state,"",callbackPath);
  },[]);
  useEffect(()=>{
    owner.current=uid;
    setReview(null);setConfirmed(false);setConnections([]);setLoaded(false);setMessage("");
    setAllowTaskWrites(false);setAllowWorkspaceReads(false);setAllowWorkspaceWrites(false);setPendingWrites(null);setDirectTaskWrites(false);
    return ()=>{owner.current=null;};
  },[uid]);
  async function perform(fn){
    const expected=uid;
    if(busy||!expected||auth.currentUser?.uid!==expected)return;
    setBusy(true);setMessage("");
    try{
      const result=await fn();
      if(owner.current!==expected||auth.currentUser?.uid!==expected)return;
      return result;
    }catch(e){
      if(owner.current===expected)setMessage(e?.status===401?"Sign in to StudyOS again, then reopen this page.":"Could not complete the connection request. Check its status before trying again.");
    }finally{setBusy(false);}
  }
  async function status(){
    const r=await api("status");
    if(owner.current===uid&&auth.currentUser?.uid===uid){setConnections(r.connections??[]);setDirectTaskWrites(r.directTaskWrites===true);setLoaded(true);}
  }
  const start=()=>perform(async()=>{
    const r=await api("start");
    if(owner.current!==uid||auth.currentUser?.uid!==uid)return;
    const url=new URL(r.authorizeUrl);
    if(url.origin!==issuer||url.pathname!=="/authorize"||url.username||url.password||url.hash)throw Error("Invalid authorization link");
    window.location.assign(url.href);
  });
  const finish=()=>perform(async()=>{
    const r=await api("complete",{code:callback.code,state:callback.state});
    if(owner.current!==uid||auth.currentUser?.uid!==uid)return;
    setCallback({});setReview(r);setConfirmed(false);setAllowTaskWrites(false);setAllowWorkspaceReads(false);setAllowWorkspaceWrites(false);
  });
  const approve=()=>perform(async()=>{
    if(!confirmed||!review)return;
    await api("approve",{approvalId:review.approvalId,confirmed:true,...(allowTaskWrites?{allowTaskWrites:true}:{}),
      ...(allowWorkspaceReads?{allowWorkspaceReads:true}:{}),...(allowWorkspaceWrites?{allowWorkspaceWrites:true}:{})});
    if(owner.current!==uid||auth.currentUser?.uid!==uid)return;
    setReview(null);setConfirmed(false);setAllowTaskWrites(false);await status();
    setMessage(allowWorkspaceReads||allowWorkspaceWrites?"Account linked with the selected workspace permissions.":
      allowTaskWrites?(review.directTaskWrites?"Account linked with task creation and editing.":"Account linked with approval for individual task changes."):"Read-only account linked. You can now connect the approved ChatGPT plugin.");
  });
  const disconnect=id=>perform(async()=>{
    await api("disconnect",{grantId:id});
    if(owner.current!==uid||auth.currentUser?.uid!==uid)return;
    setPendingWrites(null);await status();setMessage("Connection status refreshed.");
  });
  const refreshPending=()=>perform(async()=>{
    await status();
    const result=await api("pending-writes");
    if(owner.current===uid&&auth.currentUser?.uid===uid)setPendingWrites(result.pending);
  });
  const approveWrite=change=>perform(async()=>{
    const result=await api("approve-write",{id:change.id,digest:change.digest,confirmed:true});
    if(owner.current!==uid||auth.currentUser?.uid!==uid)return;
    setPendingWrites(current=>current?.filter(item=>item.id!==change.id)??[]);
    setMessage(result.approved?"Approved. Ask ChatGPT to retry that exact change once.":"This approval has expired or the connection changed.");
  });
  const hasTaskWrites=connections.some(c=>c.scopes?.includes("studyos:tasks:write"));
  return <main className="settings-v2" style={{maxWidth:"42rem",margin:"2rem auto",padding:"1rem"}}>
    <h1>Connect StudyOS to ChatGPT</h1>
    <p>Manage how ChatGPT can access your StudyOS workspace.</p>
    {!enabled?<p role="status">Account linking is not available yet.</p>:loading?<p role="status">Checking your StudyOS sign-in…</p>:!uid?<p><Link to="/get-started">Sign in to StudyOS</Link>, then return to this page.</p>:<>
      <p>ChatGPT can read workspace counts and tasks through an approved connection.</p>
      {callback.failed&&<p role="alert">Auth0 sign-in was cancelled or failed. Start a new connection.</p>}
      {callback.code&&callback.state?<button type="button" disabled={busy} onClick={finish}>Review account connection</button>:!review&&<button type="button" disabled={busy} onClick={start}>Link Auth0 account</button>}
      {review&&<section aria-label="Connection approval">
        <h2>Approve account connection</h2>
        <p>Auth0 account: {review.auth0Email}</p>
        <p>Permissions: read workspace overview and study tasks for your currently signed-in StudyOS account.</p>
        {review.keepLinked&&<p>This connection stays active until you disconnect it.</p>}
        <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> I approve this account connection and these read permissions.</label>
        {review.taskWritesAvailable&&<div><label><input type="checkbox" checked={allowTaskWrites} disabled={busy} onChange={e=>setAllowTaskWrites(e.target.checked)}/> {review.directTaskWrites?"Allow ChatGPT to create and edit tasks I request.":"Allow ChatGPT to propose task creation and edits. Approve each change in StudyOS before it is saved."}</label></div>}
        {review.workspaceAccessAvailable&&<>
          <div><label><input type="checkbox" checked={allowWorkspaceReads} disabled={busy} onChange={e=>setAllowWorkspaceReads(e.target.checked)}/> Allow ChatGPT to read my subjects, note contents, calendar events, flashcards, study sessions and progress.</label></div>
          <div><label><input type="checkbox" checked={allowWorkspaceWrites} disabled={busy} onChange={e=>setAllowWorkspaceWrites(e.target.checked)}/> Allow ChatGPT to save the subjects, notes, calendar events, flashcard changes, ratings and exam plans I request.</label></div>
        </>}
        <div><button type="button" disabled={busy||!confirmed} onClick={approve}>Approve connection</button> <button type="button" disabled={busy} onClick={()=>{setReview(null);setConfirmed(false);}}>Cancel</button></div>
      </section>}
      <section aria-label="Active connections">
        <h2>Connections</h2>
        <button type="button" disabled={busy} onClick={()=>perform(status)}>Check connections</button>
        {loaded&&connections.length===0&&<p>No active connections.</p>}
        {connections.map(c=><div key={c.id}><p>{c.scopes?.includes("studyos:tasks:write")?(directTaskWrites?"Read and task-write access":"Read access and approved task changes"):"Read access"} {c.expiresAt===null?"until you disconnect":`until ${new Date(c.expiresAt).toLocaleString()}`}</p>
          {c.scopes?.includes("studyos:workspace:read")&&<p>Includes subjects, notes, calendar, flashcards and progress reads.</p>}
          {c.scopes?.includes("studyos:workspace:write")&&<p>Includes the workspace changes you request.</p>}
          <button type="button" disabled={busy} onClick={()=>disconnect(c.id)}>Disconnect</button></div>)}
      </section>
      {hasTaskWrites&&!directTaskWrites&&<section aria-label="Pending task changes">
        <h2>Pending task changes</h2>
        <button type="button" disabled={busy} onClick={refreshPending}>Check pending changes</button>
        {pendingWrites?.length===0&&<p>No task changes are waiting for approval.</p>}
        {pendingWrites?.map(change=><article key={change.id}>
          <h3>{change.tool==="create_task"?"Create task":"Edit task"}</h3>
          <dl>{Object.entries(change.args).map(([field,value])=><div key={field}><dt>{field}</dt><dd>{JSON.stringify(value)}</dd></div>)}</dl>
          <button type="button" disabled={busy} onClick={()=>approveWrite(change)}>Approve this change</button>
        </article>)}
      </section>}
      {message&&<p role="status">{message}</p>}
      {busy&&<p role="status">Verifying connection…</p>}
    </>}
    <p><Link to="/app/dashboard">Return to StudyOS</Link></p>
  </main>;
}
