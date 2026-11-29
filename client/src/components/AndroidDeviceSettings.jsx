import { useEffect, useState } from "react";
import { Bell, LockKeyhole, Timer, Database } from "./icons";
import { callDevice, deviceStatus, hasNativeDevice, watchDevice } from "../services/nativeDevice";
import { nativeSyncStatus, syncNativeStudyData, discardNativeSync } from "../services/api";
import { useAuth } from "../context/AuthContext";
import "./AndroidDeviceSettings.css";

const sounds = [{value:"rain",label:"Rain"},{value:"ocean",label:"Ocean waves"},{value:"brown",label:"Brown noise"},{value:"fan",label:"Soft fan"}];
const timeString = minute => String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
function useDeviceStatus() {
  const [status,setStatus]=useState(null);
  useEffect(()=>{
    let live=true;
    const refresh=()=>deviceStatus().then(value=>{if(live&&value)setStatus(value);});
    void refresh();
    const stop=watchDevice(refresh);
    return ()=>{live=false;stop();};
  },[]);
  return [status,setStatus];
}
export function useNativeSyncStatus() {
  const [status,setStatus]=useState(nativeSyncStatus);
  useEffect(()=>{
    const update=()=>setStatus(nativeSyncStatus());
    window.addEventListener("studyos-offline-sync",update);
    window.addEventListener("online",update);
    window.addEventListener("offline",update);
    update();
    return ()=>{window.removeEventListener("studyos-offline-sync",update);window.removeEventListener("online",update);window.removeEventListener("offline",update);};
  },[]);
  return status;
}
const Panel = ({title,description,Icon,children}) => <div className="settings-v2-panel android-device-panel">
  <div className="settings-v2-panel-header"><div><h3>{title}</h3><p>{description}</p></div>{Icon && <Icon size={21}/>}</div>{children}
</div>;
const Row = ({title,description,children}) => <div className="settings-v2-row"><div className="settings-v2-row-copy"><strong>{title}</strong><span>{description}</span></div>{children}</div>;
export function NativeReminderSettings(){
  const [status,setStatus]=useDeviceStatus(),[time,setTime]=useState("19:00"),[enabled,setEnabled]=useState(false),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{if(status){setTime(timeString(status.reminderMinute));setEnabled(status.reminderEnabled);}},[status?.reminderEnabled,status?.reminderMinute]);
  async function save(){
    if(!time||busy)return;setBusy(true);setMessage("");
    try {const [hour,minute]=time.split(":").map(Number);const result=await callDevice("reminder",{enabled,minute:hour*60+minute});setStatus(result);
      setMessage(enabled?"Daily reminder scheduled.":"Daily reminder turned off.");}
    catch(error){setMessage(error?.message||"Could not save reminder.");}finally{setBusy(false);}
  }
  return <Panel title="Study reminder" description="A daily alert from Android, even when StudyOS isn't open." Icon={Bell}>
    <Row title="Daily reminder" description="Uses your device's local time and notification permissions.">
      <input aria-label="Enable daily study reminder" type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)} disabled={!status||busy}/>
    </Row>
    <Row title="Reminder time" description="Choose when to start your next study session.">
      <input type="time" aria-label="Reminder time" value={time} onChange={e=>setTime(e.target.value)} disabled={!status||busy}/>
    </Row>
    <div className="android-device-actions"><button className="settings-v2-secondary-button" disabled={!status||busy||!time} onClick={save}>Save reminder</button>{message&&<span role="status">{message}</span>}</div>
  </Panel>;
}
export function AmbientControls({inFocus=false}){
  const [status]=useDeviceStatus(),[kind,setKind]=useState("rain"),[volume,setVolume]=useState(35),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  useEffect(()=>{if(status){setKind(status.ambientKind);setVolume(status.ambientVolume);}},[status?.ambientKind,status?.ambientVolume]);
  const playing=status?.ambientPlaying===true;
  const command=async (stop=false)=>{
    if(busy)return;setBusy(true);setMessage("");
    try {await callDevice(stop?"stopAmbient":"playAmbient",stop?{}:{kind,volume});}
    catch(e){setMessage(e?.message||"Audio unavailable");}finally{setBusy(false);}
  };
  const content=<div className="android-ambient-controls">
    <label><span>Sound</span><select aria-label="Ambient sound" value={kind} onChange={e=>setKind(e.target.value)}>{sounds.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
    <label><span>Volume · {volume}%</span><input type="range" min="0" max="100" value={volume} onChange={e=>setVolume(Number(e.target.value))} aria-label="Ambient volume"/></label>
    <div className="android-device-actions"><button className="settings-v2-secondary-button" disabled={busy||!status} onClick={()=>void command(false)}>{playing?"Apply sound":"Play sound"}</button>{playing&&<button className="settings-v2-secondary-button" disabled={busy} onClick={()=>void command(true)}>Stop</button>}</div>
    <p>{playing?"Playing in background.":"Audio continues while the phone is locked or you use another app."} Stop from the media notification anytime.</p>
    {message&&<p role="status">{message}</p>}
  </div>;
  if(!hasNativeDevice())return null;
  return inFocus ? <details className="android-ambient-focus"><summary>Ambient audio {playing?"· Playing":""}</summary>{content}</details> : <Panel title="Ambient audio" description="Original noise loops, played by Android." Icon={Timer}>{content}</Panel>;
}
function SyncPanel(){
  const state=useNativeSyncStatus(),{isGuest}=useAuth(),[message,setMessage]=useState("");
  if(isGuest)return <Panel title="Offline data" description="Guest workspace data is stored on your device." Icon={Database}><Row title="Local storage" description="Sign in to sync a cloud workspace."><span>Ready</span></Row></Panel>;
  async function sync(){setMessage("");try{await syncNativeStudyData();setMessage(navigator.onLine===false?"You're offline. Changes are retained on this device.":"Sync check finished.");}catch{setMessage("Could not finish sync. Pending changes are retained.");}}
  return <Panel title="Offline sync" description="Study data saved on this device; pending task, note and calendar edits sync when the app reconnects." Icon={Database}>
    <Row title={state.syncing?"Syncing…":state.pending?state.pending+" pending changes":"Sync status"} description={state.cached+" cached study sections · "+state.blocked.length+" need review"}>
      <button className="settings-v2-secondary-button" disabled={state.syncing||navigator.onLine===false} onClick={sync}>Sync now</button>
    </Row>
    {state.blocked.map(item=><div className="android-sync-review" key={item.id}><strong>{item.label}</strong><span>{item.reason}</span>
      <button className="settings-v2-secondary-button" onClick={()=>{if(window.confirm("Discard this local pending version? This will not undo anything already saved on the server.")){discardNativeSync(item.id);setMessage("Local pending version discarded.");for(const r of ["tasks","notes","events"])window.dispatchEvent(new Event("studyos-"+r+"-updated"));}}}>Discard local version</button>
    </div>)}
    {message&&<p className="android-device-message" role="status">{message}</p>}
    <p className="android-device-message">Open a section online first. Tasks, notes and calendar events can be edited offline. Changing subjects and verified focus saves still require a connection.</p>
  </Panel>;
}
export default function AndroidDeviceSettings(){
  const [status,setStatus]=useDeviceStatus(),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  async function run(method,params){
    if(busy)return;setBusy(true);setMessage("");
    try{const next=await callDevice(method,params);if(method==="addTile")setMessage(next?.result===2?"StudyOS Focus was added.":next?.result===1?"StudyOS Focus is already in Quick Settings.":"Tile was not added. You can also add it from Quick Settings edit mode.");else setStatus(next);}
    catch(error){setMessage(error?.message||"Android setting unavailable.");}finally{setBusy(false);}
  }
  return <section className="settings-v2-section-stack">
    <Panel title="Device security" description="Protect your workspace when leaving the app." Icon={LockKeyhole}>
      <Row title="App lock" description="Biometrics or your device credential. Authentication is handled by Android.">
        <button className="settings-v2-secondary-button" disabled={!status||busy||(!status.lockAvailable&&!status.lockEnabled)} onClick={()=>run("changeLock",{enabled:!status.lockEnabled})}>{status?.lockEnabled?"Turn off":"Turn on"}</button>
      </Row>
      <p className="android-device-message">{status?.lockAvailable===false?"Set a secure lock screen on your phone first.":"Locks on app restart and when returning from the background. Screenshots are disabled while enabled."}</p>
    </Panel>
    <Panel title="Native experience" description="Make StudyOS feel like an Android app." Icon={Timer}>
      <Row title="Haptic feedback" description="Subtle feedback on taps, following system settings."><input aria-label="Haptic feedback" type="checkbox" checked={!!status?.haptics} disabled={!status||busy} onChange={e=>run("hapticPreference",{enabled:e.target.checked})}/></Row>
      <Row title="Quick Settings tile" description="Open Focus or pause/resume your active timer from the notification shade."><button className="settings-v2-secondary-button" disabled={!status||busy} onClick={()=>run("addTile",{})}>Add tile</button></Row>
      <Row title="Home screen widgets" description="Long-press your launcher, select Widgets, then StudyOS Focus or StudyOS Overview."/>
      <Row title="Immersive Zen" description="Zen hides Android's system bars and keeps the display awake. Swipe an edge to reveal them."/>
      {message&&<p className="android-device-message" role="status">{message}</p>}
    </Panel>
    <AmbientControls/>
    <SyncPanel/>
  </section>;
}
