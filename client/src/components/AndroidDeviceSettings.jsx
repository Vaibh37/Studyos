import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import DialogSurface from "./DialogSurface";
import { Bell, LockKeyhole, Timer, Database, ShieldCheck, ShieldAlert, Search, Check, ChevronDown, ChevronRight, ArrowLeft, X } from "./icons";
import { callDevice, deviceStatus, hasNativeDevice, watchDevice } from "../services/nativeDevice";
import { nativeSyncStatus, syncNativeStudyData, discardNativeSync } from "../services/api";
import { deckSyncStatus, syncNativeDecks, discardDeckSync } from "../services/nativeDeckSync";
import { useAuth } from "../context/AuthContext";
import "./AndroidDeviceSettings.css";

const sounds = [{value:"rain",label:"Rain"},{value:"ocean",label:"Ocean waves"},{value:"brown",label:"Brown noise"},{value:"fan",label:"Soft fan"}];
const timeString = minute => String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
export function useDeviceStatus() {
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
export function AmbientControls({inFocus=false,embedded=false}){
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
  if(embedded)return content;
  return inFocus ? <details className="android-ambient-focus"><summary>Ambient audio {playing?"· Playing":""}</summary>{content}</details> : <Panel title="Ambient audio" description="Original noise loops, played by Android." Icon={Timer}>{content}</Panel>;
}
export function PomodoroControls({timerActive=false,embedded=false}){
  const [status,setStatus]=useDeviceStatus(),[focus,setFocus]=useState(25),[rest,setRest]=useState(5),[cycles,setCycles]=useState(4),[now,setNow]=useState(Date.now()),[message,setMessage]=useState("");
  const p=status?.pomodoro,active=!!p?.active;
  useEffect(()=>{if(!active)return;const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[active]);
  const seconds=Math.max(0,Math.ceil(((p?.deadline||0)-now)/1000));
  async function run(){try{setStatus(await callDevice(active?"stopPomodoro":"startPomodoro",active?{}:{focus:Number(focus),rest:Number(rest),cycles:Number(cycles)}));setMessage("");}catch(e){setMessage(e.message);}}
  if(!hasNativeDevice())return null;
  const content=<div className="android-ambient-controls">
    {active?<><strong>{p.stage==="break"?"Break":"Focus"} · {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</strong><p>{p.left} focus intervals left. Cycles advance automatically using Android alarms.</p></>:<>
    <label><span>Focus minutes</span><input type="number" min="1" max="120" value={focus} onChange={e=>setFocus(e.target.value)}/></label>
    <label><span>Break minutes</span><input type="number" min="1" max="60" value={rest} onChange={e=>setRest(e.target.value)}/></label>
    <label><span>Cycles</span><input type="number" min="1" max="8" value={cycles} onChange={e=>setCycles(e.target.value)}/></label></>}
    <button className="settings-v2-secondary-button" disabled={!status||(!active&&timerActive)} onClick={run}>{active?"Stop cycles":"Start personal Pomodoro"}</button><p>Personal history only; no verified leaderboard credit. Completed focus intervals are saved locally, even if the app is closed.</p>{message&&<p role="status">{message}</p>}
  </div>;
  if(embedded)return content;
  return <details className="android-ambient-focus" open={active||undefined}><summary>Pomodoro cycles {active?"· "+p.stage:""}</summary>{content}</details>;
}
const PROTECTION_MODES = [
  {id:"normal", title:"Off", description:"No app restrictions."},
  {id:"selective", title:"Block selected apps", description:"Choose the distractions to block."},
  {id:"strict", title:"Block all apps", description:"Only StudyOS, essential apps and your allowlist."},
];
const TEST_RESULTS = {
  launching:"Opening your test app…", detected:"App detected. Waiting for overlay…",
  overlay_attached:"Overlay attached.", return_requested:"Overlay attached. Returning to StudyOS…",
  returned:"Passed: app detected, overlay attached and StudyOS resumed.",
  overlay_only:"Overlay attached, but automatic return was not confirmed.",
  no_event:"Test failed: no foreground app event was detected.",
  detected_no_overlay:"Test failed: the app was detected but no overlay attached.",
  overlay_failed:"Test failed: Android refused the overlay.",
  stopped:"Test stopped because protection ended.",
  launch_failed:"Android could not open the test app.",
};
const ModeSwitch=({title,description,checked,onChange})=><label className="fp-switch fp-row"><span><strong>{title}</strong><small>{description}</small></span><input type="checkbox" role="switch" checked={checked} onChange={e=>onChange(e.target.checked)}/><i aria-hidden="true"/></label>;
export function StrictFocusControls({inFocus=false,timerRunning=false}){
  const [status,setStatus]=useDeviceStatus(),[screen,setScreen]=useState(""),[apps,setApps]=useState(null),[appsError,setAppsError]=useState(false);
  const [mode,setMode]=useState("normal"),[packages,setPackages]=useState([]),[query,setQuery]=useState("");
  const [dnd,setDnd]=useState(false),[countdown,setCountdown]=useState(true),[minutes,setMinutes]=useState(25),[autoReturn,setAutoReturn]=useState(false);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const storedMode=status?.focusMode||"normal", active=!!status?.protectionActive, ready=!!status?.blockerAllowed;
  const requested=!!status?.protectionRequested;
  const stateLabel=!status?"Checking":storedMode==="normal"?"Off":!ready?"Access needed":active?"Monitoring":status?.protectionReleased?"Released":requested||timerRunning?"Not running":"Ready";
  const issue=status?.protectionIssue||(storedMode!=="normal"&&timerRunning&&!status?.protectionTimerRunning?"The native timer has not synchronized. Pause and resume focus.":requested&&!active&&ready?"Protection service is not running. Retry below.":"");
  const result=TEST_RESULTS[status?.protectionTest]||"";
  const dirty=!!status&&(mode!==storedMode||JSON.stringify([...packages].sort())!==JSON.stringify([...(status.focusPackages||[])].sort())||dnd!==!!status.focusDnd||countdown!==(status.countdown!==false)||Number(minutes)!==(status.focusMinutes||25)||autoReturn!==(status.focusAutoReturn??(storedMode==="strict")));
  const open=()=>{
    if(!status)return;
    setMode(storedMode);setPackages(status.focusPackages||[]);setDnd(!!status.focusDnd);
    setCountdown(status.countdown!==false);setMinutes(status.focusMinutes||25);setAutoReturn(status.focusAutoReturn??(storedMode==="strict"));
    setMessage("");setScreen("settings");
  };
  const close=()=>setScreen("");
  function toggleMode(next){if(next===mode)return;setMode(next);setPackages([]);setAutoReturn(next!=="normal");}
  function togglePackage(pkg){setPackages(prev=>prev.includes(pkg)?prev.filter(p=>p!==pkg):[...prev,pkg]);}
  async function loadApps(next){
    setQuery("");setMessage("");setScreen(next);
    if(apps&&!appsError)return;
    setAppsError(false);
    try{const r=await callDevice("listApps");setApps((r.apps||[]).sort((a,b)=>a.label.localeCompare(b.label)));}
    catch{setAppsError(true);}
  }
  async function command(method,params={},after){
    if(busy)return;
    setBusy(true);setMessage("");
    try{const next=await callDevice(method,params);if(next)setStatus(next);after?.(next);}
    catch(error){setMessage(error?.message||"Android action did not complete.");}
    finally{setBusy(false);}
  }
  const save=()=>command("configureProtection",{mode,packages,dnd,minutes:Math.max(1,Math.min(120,Number(minutes)||25)),countdown,autoReturn:mode!=="normal"&&autoReturn},next=>{
    setMessage(next.focusMode==="normal"?"Blocking is off.":next.blockerAllowed?"Settings saved.":"Saved. Complete both access grants below.");
    if(next.focusMode==="normal"||next.blockerAllowed)close();
  });
  const test=app=>command("testProtection",{packageName:app.packageName},()=>setScreen("settings"));
  const filtered=(apps||[]).filter(a=>a.label.toLowerCase().includes(query.trim().toLowerCase())&&(screen!=="test"||(storedMode==="strict"?!(status?.focusPackages||[]).includes(a.packageName):(status?.focusPackages||[]).includes(a.packageName))));
  if(!hasNativeDevice())return null;
  const sectionTitle=screen==="apps"?(mode==="strict"?"Allowed apps":"Blocked apps"):screen==="test"?"Test blocker":"Focus protection";
  const modeTitle=PROTECTION_MODES.find(m=>m.id===storedMode)?.title||"Off";
  const compactMode=storedMode==="strict"?"All apps":storedMode==="selective"?"Selected":"";
  return <>
    <button type="button" className={"fp-entry"+(inFocus?" fp-entry-focus":"")} onClick={open} disabled={!status}
      aria-label={inFocus?`App blocking: ${status?modeTitle+", ":""}${stateLabel}`:undefined} aria-haspopup="dialog">
      <span className={"fp-entry-icon"+(active?" active":"")} aria-hidden="true"><ShieldCheck size={21} weight={active?"fill":"regular"}/></span>
      {inFocus?<span className="fp-entry-copy"><strong>App blocking</strong><small className="fp-entry-meta">
        {status&&compactMode&&<span>{compactMode} · </span>}<span className={"fp-entry-status"+(active?" active":"")}>{stateLabel}</span>
      </small></span>:<>
        <span className="fp-entry-copy"><strong>App blocking</strong><small>{modeTitle}{active?" · During focus":""}</small></span>
        <span className={"fp-entry-status"+(active?" active":"")}>{stateLabel}</span><ChevronRight size={16}/>
      </>}
    </button>
    {screen&&createPortal(<div className="fp-backdrop" onClick={e=>{if(e.target===e.currentTarget)close();}}>
      <DialogSurface className="fp-sheet" aria-labelledby="fp-heading" onDismiss={screen==="settings"?close:()=>setScreen("settings")}>
        <header className="fp-top"><button type="button" className="fp-icon-button" aria-label={screen==="settings"?"Close focus protection":"Back"} onClick={screen==="settings"?close:()=>setScreen("settings")}>{screen==="settings"?<X size={22}/>:<ArrowLeft size={22}/>}</button><span>FOCUS</span><span className="fp-top-spacer"/></header>
        <div className="fp-scroll">
          <div className="fp-heading"><h2 id="fp-heading">{sectionTitle}</h2><p>{screen==="settings"?"Choose what happens when you leave StudyOS.":screen==="test"?"Open a blocked app to check detection, overlay and return.":mode==="strict"?"Only these apps can be used during focus.":"Selected apps will be blocked during focus."}</p></div>
          {screen==="settings"?<>
            <div className="fp-group-label">Blocking mode</div>
            <div className="fp-group" role="radiogroup" aria-label="Blocking mode">{PROTECTION_MODES.map(item=><label key={item.id} className={"fp-row fp-mode"+(mode===item.id?" selected":"")}><input type="radio" name="fp-mode" value={item.id} checked={mode===item.id} onChange={()=>toggleMode(item.id)}/><span><strong>{item.title}</strong><small>{item.description}</small></span><i aria-hidden="true">{mode===item.id&&<Check size={15} weight="bold"/>}</i></label>)}</div>
            {mode!=="normal"&&<>
              <div className="fp-group-label">Behavior</div>
              <div className="fp-group">
                <button type="button" className="fp-row fp-row-button" onClick={()=>loadApps("apps")}><span><strong>{mode==="strict"?"Allowed apps":"Blocked apps"}</strong><small>{packages.length?packages.length+" selected":mode==="strict"?"No exceptions added":"None selected"}</small></span><ChevronRight size={18}/></button>
                <ModeSwitch title="Return automatically" description="Return to the timer after a blocked app opens." checked={autoReturn} onChange={setAutoReturn}/>
              </div>
              {!ready&&<div className="fp-access"><ShieldAlert size={20}/><div><strong>Finish Android setup</strong><p>Both grants are needed for the blocker. No extra prompts on your timer.</p>
                {!status?.usageAllowed&&<button onClick={()=>command("requestUsageAccess")}>Grant usage access <ChevronRight size={15}/></button>}
                {!status?.overlayAllowed&&<button onClick={()=>command("requestOverlayAccess")}>Allow display over apps <ChevronRight size={15}/></button>}
              </div></div>}
              <div className="fp-group-label">Diagnostics</div>
              <div className="fp-group"><div className="fp-row fp-diagnostic"><span><strong>{dirty?"Unsaved changes":stateLabel}</strong><small>{dirty?"Save settings to apply this mode.":active?"Service running. Test below to verify actual blocking.":!ready?"Complete access setup.":status?.protectionReleased?"Released for this session.":issue||"Start a focus session to enable blocking."}</small></span><span className={"fp-dot"+(active?" active":"")}/></div>
                {issue&&active&&<p className="fp-result">{issue}</p>}
                {requested&&!active&&ready&&<button className="fp-row fp-row-button" disabled={busy} onClick={()=>command("retryProtection")}><span><strong>Retry protection service</strong></span><ChevronRight size={18}/></button>}
                <button type="button" className="fp-row fp-row-button" disabled={!active||dirty||busy} onClick={()=>loadApps("test")}><span><strong>Test blocker</strong><small>{dirty?"Save your changes first.":active?"Open a blocked app and verify the result.":"Available during an active focus session."}</small></span><ChevronRight size={18}/></button>
                {result&&<p role="status" className={"fp-result"+(status.protectionTest==="returned"?" success":"")}>{result}</p>}
                {active&&<button className="fp-row fp-row-button fp-release" disabled={busy} onClick={()=>command("emergencyExit",{},()=>setMessage("Blocking released for this session."))}><span><strong>Release for this session</strong></span></button>}
              </div>
            </>}
            <details className="fp-advanced"><summary>Advanced settings <ChevronDown size={16}/></summary><div className="fp-group">
              <ModeSwitch title="Do Not Disturb" description="Reduce interruptions during study." checked={dnd} onChange={setDnd}/>
              {dnd&&!status?.dndAllowed&&<button className="fp-row fp-row-button" onClick={()=>command("requestDnd")}><span>Grant Do Not Disturb access</span><ChevronRight size={18}/></button>}
              <ModeSwitch title="Countdown notification" description="Show remaining focus time." checked={countdown} onChange={setCountdown}/>
              <label className="fp-row fp-duration"><span><strong>Quick tile duration</strong></span><input type="number" min="1" max="120" value={minutes} onChange={e=>setMinutes(e.target.value)}/> min</label>
            </div></details>
            <p className="fp-note">Calls, launcher, Android settings and StudyOS remain available. The blocker ends with your session. Some secure Android screens may hide overlays.</p>
          </>:<>
            <label className="fp-search"><Search size={19}/><input type="search" aria-label="Search installed apps" placeholder="Search installed apps" value={query} onChange={e=>setQuery(e.target.value)}/></label>
            {screen==="apps"&&<div className="fp-selection"><span>{packages.length} selected</span><button onClick={()=>setPackages([])} disabled={!packages.length}>Clear all</button></div>}
            <div className="fp-group fp-app-list" aria-label="Installed apps">{appsError?<p className="fp-result">Could not load apps. <button onClick={()=>loadApps(screen)}>Retry</button></p>:apps===null?<p className="fp-result">Loading installed apps…</p>:!filtered.length?<p className="fp-result">{query?"No matching apps.":"No eligible apps."}</p>:filtered.map(a=>{
              const avatar=a.icon?<img className="fp-app-icon" src={a.icon} alt="" loading="lazy"/>:<span className="fp-app-icon fp-app-fallback" aria-hidden="true">{a.label.slice(0,1).toUpperCase()}</span>;
              return screen==="test"?<button type="button" className="fp-row fp-app-row fp-row-button" key={a.packageName} disabled={busy} onClick={()=>test(a)}>{avatar}<span><strong>{a.label}</strong></span><ChevronRight size={17}/></button>:<label className="fp-row fp-app-row" key={a.packageName}>{avatar}<span><strong>{a.label}</strong></span><input type="checkbox" aria-label={a.label} checked={packages.includes(a.packageName)} onChange={()=>togglePackage(a.packageName)}/><i aria-hidden="true">{packages.includes(a.packageName)&&<Check size={15} weight="bold"/>}</i></label>;
            })}</div>
          </>}
          {message&&<p className="fp-feedback" role="status">{message}</p>}
        </div>
        {screen!=="test"&&<footer className="fp-footer"><button type="button" disabled={busy||!status} onClick={screen==="apps"?()=>setScreen("settings"):dirty?save:close}>{screen==="apps"?"Done":busy?"Saving…":dirty?"Save settings":"Done"}</button></footer>}
      </DialogSurface>
    </div>,document.body)}
  </>;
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
      <p className="android-device-message">{status?.lockAvailable===false?"Set a secure lock screen on your phone first.":"Locks on app restart and when returning from the background."}</p>
      {typeof status?.screenshotProtectionEnabled==="boolean"&&<Row title="Screenshot protection" description="Block screenshots and screen recordings in StudyOS. When off, the visible lock screen can also be captured on Android 10 and later. App lock still hides recent-app previews.">
        <input aria-label="Screenshot protection" type="checkbox" checked={status.screenshotProtectionEnabled} disabled={busy} onChange={e=>run("changeScreenshotProtection",{enabled:e.target.checked})}/>
      </Row>}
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
