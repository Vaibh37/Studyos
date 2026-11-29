import { useEffect, useState } from "react";
import { Bell, LockKeyhole, Timer, Database, ShieldCheck, ShieldAlert, Search, Check, ChevronDown } from "./icons";
import { callDevice, deviceStatus, hasNativeDevice, watchDevice } from "../services/nativeDevice";
import { nativeSyncStatus, syncNativeStudyData, discardNativeSync } from "../services/api";
import { deckSyncStatus, syncNativeDecks, discardDeckSync } from "../services/nativeDeckSync";
import { useAuth } from "../context/AuthContext";
import { AndroidPermissionDialog } from "./AndroidPermissionSetup";
import { readNativeFocusPermissions } from "../services/nativeFocus";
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
export function PomodoroControls({timerActive=false}){
  const [status,setStatus]=useDeviceStatus(),[focus,setFocus]=useState(25),[rest,setRest]=useState(5),[cycles,setCycles]=useState(4),[now,setNow]=useState(Date.now()),[message,setMessage]=useState("");
  const p=status?.pomodoro,active=!!p?.active;
  useEffect(()=>{if(!active)return;const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[active]);
  const seconds=Math.max(0,Math.ceil(((p?.deadline||0)-now)/1000));
  async function run(){try{setStatus(await callDevice(active?"stopPomodoro":"startPomodoro",active?{}:{focus:Number(focus),rest:Number(rest),cycles:Number(cycles)}));setMessage("");}catch(e){setMessage(e.message);}}
  if(!hasNativeDevice())return null;
  return <details className="android-ambient-focus" open={active||undefined}><summary>Pomodoro cycles {active?"· "+p.stage:""}</summary><div className="android-ambient-controls">
    {active?<><strong>{p.stage==="break"?"Break":"Focus"} · {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</strong><p>{p.left} focus intervals left. Cycles advance automatically using Android alarms.</p></>:<>
    <label><span>Focus minutes</span><input type="number" min="1" max="120" value={focus} onChange={e=>setFocus(e.target.value)}/></label>
    <label><span>Break minutes</span><input type="number" min="1" max="60" value={rest} onChange={e=>setRest(e.target.value)}/></label>
    <label><span>Cycles</span><input type="number" min="1" max="8" value={cycles} onChange={e=>setCycles(e.target.value)}/></label></>}
    <button className="settings-v2-secondary-button" disabled={!status||(!active&&timerActive)} onClick={run}>{active?"Stop cycles":"Start personal Pomodoro"}</button><p>Personal history only; no verified leaderboard credit. Completed focus intervals are saved locally, even if the app is closed.</p>{message&&<p role="status">{message}</p>}
  </div></details>;
}
const PROTECTION_MODES = [
  {id:"normal", title:"Off", description:"Use your phone normally."},
  {id:"selective", title:"Block distractions", description:"Block only the apps you select."},
  {id:"strict", title:"Strict", description:"Block every app except your allowlist."},
];
export function StrictFocusControls({inFocus=false}){
  const [status,setStatus]=useDeviceStatus();
  const [apps,setApps]=useState([]),[appsError,setAppsError]=useState(false),[appsLoading,setAppsLoading]=useState(true);
  const [mode,setMode]=useState("normal"),[packages,setPackages]=useState([]),[query,setQuery]=useState("");
  const [dnd,setDnd]=useState(false),[countdown,setCountdown]=useState(true),[minutes,setMinutes]=useState(25),[autoReturn,setAutoReturn]=useState(false);
  const [message,setMessage]=useState(""),[busy,setBusy]=useState(false),[permissionDialog,setPermissionDialog]=useState(null);
  const storedMode=status?.focusMode||"normal";
  useEffect(()=>{
    if(!status)return;
    setMode(storedMode);setPackages(status.focusPackages||[]);setDnd(!!status.focusDnd);
    setCountdown(status.countdown!==false);setMinutes(status.focusMinutes||25);setAutoReturn(status.focusAutoReturn??(storedMode==="strict"));
  },[storedMode,status?.focusDnd,status?.countdown,status?.focusMinutes,status?.focusAutoReturn,JSON.stringify(status?.focusPackages)]);
  useEffect(()=>{
    let active=true;
    if(hasNativeDevice())callDevice("listApps").then(r=>{if(active)setApps((r.apps||[]).sort((a,b)=>a.label.localeCompare(b.label)));})
      .catch(()=>{if(active)setAppsError(true);}).finally(()=>{if(active)setAppsLoading(false);});
    return()=>{active=false;};
  },[]);
  const missing=status&&!status.blockerAllowed;
  const active=!!status?.protectionActive;
  const requested=!!status?.protectionRequested;
  const ready=!!status?.blockerAllowed;
  const selected=packages.length,filtered=apps.filter(a=>a.label.toLowerCase().includes(query.trim().toLowerCase()));
  const stateLabel=!status?"Checking":active?"Active":requested?(status.protectionService==="starting"?"Starting":"Not running"):storedMode==="normal"?"Off":missing?"Access needed":"Ready";
  const issue=requested&&!active?(status?.protectionIssue||(!ready?"Usage access and overlay access are required.":"Protection has not started. Return to StudyOS and resume the timer.")):status?.protectionIssue;
  const dirty=!!status&&(mode!==storedMode||JSON.stringify([...packages].sort())!==JSON.stringify([...(status.focusPackages||[])].sort())||dnd!==!!status.focusDnd||countdown!==(status.countdown!==false)||Number(minutes)!==(status.focusMinutes||25)||autoReturn!==(status.focusAutoReturn??(storedMode==="strict")));
  const toggleMode=id=>{if(mode===id)return;setMode(id);setPackages([]);setQuery("");setAutoReturn(id==="strict");setMessage("");};
  const togglePackage=pkg=>setPackages(prev=>prev.includes(pkg)?prev.filter(x=>x!==pkg):[...prev,pkg]);
  async function save(){
    setBusy(true);setMessage("");
    try{
      const result=await callDevice("configureProtection",{mode,packages,dnd,minutes:Number(minutes),countdown,autoReturn:mode!=="normal"&&autoReturn});
      setStatus(result);
      setMessage(result.focusMode==="normal"?"App blocking is off.":result.blockerAllowed?"Protection saved. Start a focus session to activate it.":"Saved. App blocking needs Android access.");
    }catch(e){setMessage(e.message||"Could not save settings.");}finally{setBusy(false);}
  }
  async function reviewAccess(){
    setPermissionDialog({...await readNativeFocusPermissions(),...status});
  }
  async function closeAccess(){setPermissionDialog(null);const latest=await deviceStatus();if(latest)setStatus(latest);}
  async function release(){
    setBusy(true);try{setStatus(await callDevice("emergencyExit"));setMessage("Protection released for this session.");}
    catch(e){setMessage(e.message||"Could not release protection.");}finally{setBusy(false);}
  }
  if(!hasNativeDevice())return null;
  const content=<div className="focus-protection-content">
    <div className="focus-protection-caption"><span>MODE</span><span>Applies while your timer runs</span></div>
    <div className="focus-protection-modes" role="radiogroup" aria-label="Focus mode">
      {PROTECTION_MODES.map(item=><label className={`focus-mode-option${mode===item.id?" is-selected":""}`} key={item.id}>
        <input type="radio" name={inFocus?"focus-mode":"settings-focus-mode"} value={item.id} checked={mode===item.id} onChange={()=>toggleMode(item.id)} disabled={!status||busy}/>
        <span className="focus-mode-copy"><strong>{item.title}</strong><small>{item.description}</small></span>
        <span className="focus-mode-radio" aria-hidden="true">{mode===item.id&&<Check size={13} weight="bold"/>}</span>
      </label>)}
    </div>
    {mode!=="normal"&&<>
      <div className="focus-protection-apps">
        <div className="focus-protection-app-heading"><div><strong>{mode==="strict"?"Allowed apps":"Blocked apps"}</strong><small>{mode==="strict"?(selected===0?"All non-essential apps will be blocked":`${selected} allowed · all other apps blocked`):`${selected} selected for blocking`}</small></div>{selected>0&&<button type="button" onClick={()=>setPackages([])}>Clear</button>}</div>
        <label className="focus-app-search"><Search size={17}/><input type="search" aria-label="Search installed apps" placeholder="Search apps" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="focus-app-list" aria-label="Installed apps">{appsLoading?<p>Loading apps…</p>:appsError?<p>Android could not load your installed apps.</p>:!filtered.length?<p>No matching apps.</p>:filtered.map(a=><label className="focus-app-row" key={a.packageName}>
          <span className="focus-app-avatar" aria-hidden="true">{a.label.trim().slice(0,1).toUpperCase()}</span><span className="focus-app-name">{a.label}</span>
          <input type="checkbox" checked={packages.includes(a.packageName)} onChange={()=>togglePackage(a.packageName)} aria-label={a.label}/>
          <span className="focus-app-check" aria-hidden="true">{packages.includes(a.packageName)&&<Check size={14} weight="bold"/>}</span>
        </label>)}</div>
      </div>
      <label className="focus-protection-switch"><span><strong>Return to StudyOS automatically</strong><small>Show the focus overlay, then return when Android allows it.</small></span><input type="checkbox" checked={autoReturn} onChange={e=>setAutoReturn(e.target.checked)} role="switch"/><span className="focus-switch-track" aria-hidden="true"/></label>
      {missing&&<div className="focus-protection-notice"><ShieldAlert size={19}/><div><strong>App blocking needs access</strong><small>{!status.usageAllowed?"Usage access required. ":""}{!status.overlayAllowed?"Display over other apps required.":""}</small><button onClick={reviewAccess}>Review permissions</button></div></div>}
    </>}
    <details className="focus-protection-advanced">
      <summary>More settings <ChevronDown size={15}/></summary>
      <label className="focus-protection-switch"><span><strong>Do Not Disturb</strong><small>{dnd&&!status?.dndAllowed?"Grant access in Android permissions.":"Reduce interruptions during study."}</small></span><input type="checkbox" checked={dnd} onChange={e=>setDnd(e.target.checked)} role="switch"/><span className="focus-switch-track" aria-hidden="true"/></label>
      <label className="focus-protection-switch"><span><strong>Countdown notification</strong><small>Show your remaining focus time.</small></span><input type="checkbox" checked={countdown} onChange={e=>setCountdown(e.target.checked)} role="switch"/><span className="focus-switch-track" aria-hidden="true"/></label>
      <label className="focus-protection-duration"><span>Quick tile duration</span><input type="number" min="1" max="120" value={minutes} onChange={e=>setMinutes(e.target.value)}/><small>min</small></label>
    </details>
    {issue&&<p className="focus-protection-error" role="status">{issue}</p>}
    <button className="focus-protection-save" disabled={!dirty||busy||!status} onClick={save}>{busy?"Saving…":dirty?"Save protection":"Settings saved"}</button>
    {active&&<button className="focus-protection-release" disabled={busy} onClick={release}>Release blocking for this session</button>}
    {message&&<p className="focus-protection-feedback" role="status">{message}</p>}
    <p className="focus-protection-note">Calls, system settings and StudyOS remain available. Blocking pauses or ends with your timer. Android may restrict overlays on secure screens.</p>
    {permissionDialog&&<AndroidPermissionDialog initial={permissionDialog} onClose={closeAccess}/>}
  </div>;
  const heading=<><span className="focus-protection-icon"><ShieldCheck size={20}/></span><span className="focus-protection-title"><strong>Focus protection</strong><small>{PROTECTION_MODES.find(m=>m.id===storedMode)?.title||"Off"}{active?" · Blocking apps":storedMode==="strict"?" · Allowlist":""}</small></span><span className={`focus-protection-status${active?" is-active":""}`}>{stateLabel}</span></>;
  return inFocus?<details className="focus-protection-card"><summary>{heading}<ChevronDown className="focus-protection-chevron" size={18}/></summary>{content}</details>:<section className="focus-protection-card"><header>{heading}</header>{content}</section>;
}
function SyncPanel(){
  const state=useNativeSyncStatus(),decks=deckSyncStatus(),{isGuest}=useAuth(),[message,setMessage]=useState("");
  if(isGuest)return <Panel title="Offline data" description="Guest workspace data is stored on your device." Icon={Database}><Row title="Local storage" description="Sign in to sync a cloud workspace."><span>Ready</span></Row></Panel>;
  async function sync(){setMessage("");try{await Promise.all([syncNativeStudyData(),syncNativeDecks()]);setMessage(navigator.onLine===false?"You're offline. Changes are retained on this device.":"Sync check finished.");}catch{setMessage("Could not finish sync. Pending changes are retained.");}}
  return <Panel title="Offline sync" description="Study data saved on this device; pending task, note, subject and calendar edits sync when the app reconnects." Icon={Database}>
    <Row title={state.syncing?"Syncing…":(state.pending+decks.pending)?(state.pending+decks.pending)+" pending changes":"Sync status"} description={state.cached+" cached study sections · "+(state.blocked.length+decks.blocked.length)+" need review"}>
      <button className="settings-v2-secondary-button" disabled={state.syncing||navigator.onLine===false} onClick={sync}>Sync now</button>
    </Row>
    {decks.blocked.map(item=><div className="android-sync-review" key={item.id}><strong>{item.label}</strong><span>{item.reason}</span><button className="settings-v2-secondary-button" onClick={()=>{if(window.confirm("Discard all pending edits for this deck?"))discardDeckSync(item.id);}}>Discard local edits</button></div>)}
    {state.blocked.map(item=><div className="android-sync-review" key={item.id}><strong>{item.label}</strong><span>{item.reason}</span>
      <button className="settings-v2-secondary-button" onClick={()=>{if(window.confirm("Discard this local pending version? This will not undo anything already saved on the server.")){discardNativeSync(item.id);setMessage("Local pending version discarded.");for(const r of ["tasks","notes","events"])window.dispatchEvent(new Event("studyos-"+r+"-updated"));}}}>Discard local version</button>
    </div>)}
    {message&&<p className="android-device-message" role="status">{message}</p>}
    <p className="android-device-message">Open a section online first. Tasks, notes, subjects, calendar events and opened flashcard decks can be edited offline. Verified leaderboard credit requires a connection.</p>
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
      {status?.materialAvailable&&<Row title="Material You color" description="Use your Android wallpaper accent for native chrome."><input type="checkbox" checked={!!status.materialYou} onChange={e=>run("materialYou",{enabled:e.target.checked})}/></Row>}
      <Row title="Haptic feedback" description="Subtle feedback on taps, following system settings."><input aria-label="Haptic feedback" type="checkbox" checked={!!status?.haptics} disabled={!status||busy} onChange={e=>run("hapticPreference",{enabled:e.target.checked})}/></Row>
      <Row title="Quick Settings tile" description="Start a personal focus timer or pause/resume your active timer from the notification shade."><button className="settings-v2-secondary-button" disabled={!status||busy} onClick={()=>run("addTile",{})}>Add tile</button></Row>
      <Row title="Home screen widgets" description="Long-press your launcher, select Widgets, then StudyOS Focus, Daily tasks, Progress, or Flashcards."/>
      <Row title="Task, exam and flashcard alerts" description="Due reminders for recently synchronized data. Complete or snooze tasks from the notification."><input type="checkbox" checked={status?.agendaReminders!==false} disabled={!status||busy} onChange={e=>run("agendaReminders",{enabled:e.target.checked})}/></Row>
      <Row title="Immersive Zen" description="Zen hides Android's system bars and keeps the display awake. Swipe an edge to reveal them."/>
      {message&&<p className="android-device-message" role="status">{message}</p>}
    </Panel>
    <Panel title="App maintenance" description="Preview upgrades and local diagnostics." Icon={Database}><Row title="Verify update APK" description="Check a newer APK’s package identity and signing certificate. Installation is handled separately by Android."><button className="settings-v2-secondary-button" disabled={busy} onClick={()=>run("verifyUpdate",{})}>Select APK</button></Row><Row title="Native crash diagnostics" description="Local exception class and stack only; no content or automatic upload."><button className="settings-v2-secondary-button" onClick={async()=>{try{const {text}=await callDevice("crashDiagnostics");setMessage(text);}catch(e){setMessage(e.message);}}}>View</button></Row>{message&&<pre style={{whiteSpace:"pre-wrap",fontSize:12}}>{message}</pre>}</Panel>
    <StrictFocusControls/>
    <AmbientControls/>
    <SyncPanel/>
  </section>;
}
