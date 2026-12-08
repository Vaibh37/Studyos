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
  const owner=useRef(null);
  const uid=firebaseUser?.uid;
  const enabled=import.meta.env.VITE_STUDYOS_MCP_READ_ONLY_ENABLED==="true";
  useEffect(()=>{
    if(window.location.pathname===callbackPath&&window.location.search)window.history.replaceState(window.history.state,"",callbackPath);
  },[]);
  useEffect(()=>{
    owner.current=uid;
    setReview(null);setConfirmed(false);setConnections([]);setLoaded(false);setMessage("");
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
    if(owner.current===uid&&auth.currentUser?.uid===uid){setConnections(r.connections??[]);setLoaded(true);}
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
    setCallback({});setReview(r);setConfirmed(false);
  });
  const approve=()=>perform(async()=>{
    if(!confirmed||!review)return;
    await api("approve",{approvalId:review.approvalId,confirmed:true});
    if(owner.current!==uid||auth.currentUser?.uid!==uid)return;
    setReview(null);setConfirmed(false);await status();setMessage("Read-only account linked. You can now connect the approved ChatGPT plugin.");
  });
  const disconnect=id=>perform(async()=>{
    await api("disconnect",{grantId:id});
    if(owner.current!==uid||auth.currentUser?.uid!==uid)return;
    await status();setMessage("Connection status refreshed.");
  });
  return <main className="settings-v2" style={{maxWidth:"42rem",margin:"2rem auto",padding:"1rem"}}>
    <h1>Connect StudyOS to ChatGPT</h1>
    <p>Manage an optional read-only connection. Your StudyOS account and existing sign-in stay unchanged.</p>
    {!enabled?<p role="status">Account linking is not available yet.</p>:loading?<p role="status">Checking your StudyOS sign-in…</p>:!uid?<p><Link to="/get-started">Sign in to StudyOS</Link>, then return to this page.</p>:<>
      <p>Only workspace counts and task information are shared. This connection cannot edit or delete study data.</p>
      {callback.failed&&<p role="alert">Auth0 sign-in was cancelled or failed. Start a new connection.</p>}
      {callback.code&&callback.state?<button type="button" disabled={busy} onClick={finish}>Review account connection</button>:!review&&<button type="button" disabled={busy} onClick={start}>Link Auth0 account</button>}
      {review&&<section aria-label="Connection approval">
        <h2>Approve read-only connection</h2>
        <p>Auth0 account: {review.auth0Email}</p>
        <p>Permissions: read workspace overview and study tasks for your currently signed-in StudyOS account.</p>
        <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> I approve this account connection and these read permissions.</label>
        <div><button type="button" disabled={busy||!confirmed} onClick={approve}>Approve connection</button> <button type="button" disabled={busy} onClick={()=>{setReview(null);setConfirmed(false);}}>Cancel</button></div>
      </section>}
      <section aria-label="Active connections">
        <h2>Connections</h2>
        <button type="button" disabled={busy} onClick={()=>perform(status)}>Check connections</button>
        {loaded&&connections.length===0&&<p>No active connections.</p>}
        {connections.map(c=><div key={c.id}><p>Read-only access until {new Date(c.expiresAt).toLocaleString()}</p><button type="button" disabled={busy} onClick={()=>disconnect(c.id)}>Disconnect</button></div>)}
      </section>
      {message&&<p role="status">{message}</p>}
      {busy&&<p role="status">Verifying connection…</p>}
    </>}
    <p><Link to="/app/dashboard">Return to StudyOS</Link></p>
  </main>;
}
