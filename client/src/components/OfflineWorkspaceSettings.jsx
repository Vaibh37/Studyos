import { useEffect, useState } from "react";
import { HardDrive } from "./icons";
import { OFFLINE_EVENT, offlineEnabled } from "../services/offlinePreference";
import { noteDrafts } from "../services/noteDrafts";
import { prepareOffline, preparePublicShell, offlineStatus, disableOffline } from "../services/offlineWorkspace";
import apiRequest, { runOfflineSync, invalidateStudyData } from "../services/api";

export default function OfflineWorkspaceSettings({user,isGuest}) {
  const [status,setStatus]=useState({enabled:offlineEnabled(user),pending:0,conflicts:0});
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [online,setOnline]=useState(navigator.onLine);
  const [guestReady,setGuestReady]=useState(false);
  useEffect(()=>{
    let active=true;
    const refresh=()=>{
      setOnline(navigator.onLine);
      if (isGuest) {
        void navigator.serviceWorker?.getRegistration().then(r=>{if(active)setGuestReady(r?.active?.state==="activated");}).catch(()=>{});
      } else {
        void offlineStatus(user).then(s=>{if(active)setStatus(s);}).catch(e=>{if(active)setMessage(e.message);});
      }
    };
    refresh();
    for(const event of [OFFLINE_EVENT,"storage","online","offline"]) window.addEventListener(event,refresh);
    return()=>{active=false;for(const event of [OFFLINE_EVENT,"storage","online","offline"]) window.removeEventListener(event,refresh);};
  },[user,isGuest]);
  const action=async task=>{
    setBusy(true);setMessage("");
    try{await task();}
    catch(error){setMessage(error.message||"Offline setup failed. Try again on a connected production build.");}
    finally{setBusy(false);}
  };
  return <div className="settings-v2-panel">
    <div className="settings-v2-panel-header">
      <div><h3>Offline workspace</h3><p>Keep studying when Wi-Fi goes away.</p></div><HardDrive size={21}/>
    </div>
    <p>{isGuest ? "Your guest data already lives here. Download the app itself so you can reopen it without internet." : "Download Notes, Tasks, Subjects, Calendar and study history to this trusted browser. Create and edit notes offline; they sync automatically when you reconnect."}</p>
    {!isGuest&&<p>Other downloaded study data is read-only offline. Private copies are stored on this device, not encrypted separately. Signing out removes them; pending edits must be synced or explicitly removed first.</p>}
    {status.enabled&&<p role="status">{status.conflicts ? `${status.conflicts} note(s) need review in Notes. ` : ""}{status.pending ? `${status.pending} waiting to sync` : "Ready for offline study"}</p>}
    {message&&<p role="status">{message}</p>}
    <div className="settings-v2-action-row">
      {isGuest ? <button className="settings-v2-secondary-button" disabled={busy||!online||guestReady} onClick={()=>action(async()=>{await preparePublicShell();setGuestReady(true);})}>{busy?"Downloading…":guestReady?"App ready offline":"Download app for offline use"}</button> :
      status.enabled ? <>
        {status.pending>status.conflicts&&<button className="settings-v2-primary-button" disabled={busy||!online} onClick={()=>action(async()=>{await runOfflineSync(user);setStatus(await offlineStatus(user));})}>Sync now</button>}
        <button className="settings-v2-secondary-button" disabled={busy} onClick={()=>action(async()=>{
          if(noteDrafts.hasUnsaved(user))throw Error("Save or discard your unsaved note draft first.");
          const current=await offlineStatus(user);
          if(current.pending&&!window.confirm(`Remove offline copies and discard ${current.pending} unsynced note(s)? Cloud notes will not be deleted.`))return;
          await disableOffline(user,Boolean(current.pending));invalidateStudyData();setStatus({enabled:false,pending:0,conflicts:0});
        })}>Remove offline access</button>
      </> : <button className="settings-v2-primary-button" disabled={busy||!online||!user} onClick={()=>action(async()=>{await prepareOffline(user,apiRequest);invalidateStudyData();setStatus(await offlineStatus(user));})}>{busy?"Downloading…":"Make available offline"}</button>}
    </div>
  </div>;
}
