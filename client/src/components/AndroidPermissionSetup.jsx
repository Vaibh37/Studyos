import { Capacitor } from "@capacitor/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import DialogSurface from "./DialogSurface";
import { Bell, CheckCircle2, Timer, LockKeyhole } from "./icons";
import { callDevice, deviceStatus, hasNativeDevice } from "../services/nativeDevice";
import { setNativeTourActive } from "../services/nativeTourActivity";
import { readNativeFocusPermissions, enableNativeFocusNotifications, openNativeAlarmSettings, openNativeAppPermissionSettings, watchNativeFocus } from "../services/nativeFocus";
import { completeNativePermissionSetup, runNativePermissionSetup, shouldOfferNativePermissionSetup } from "../services/nativePermissionSetup";
import "./AndroidPermissionSetup.css";

const items = [
  { key: "notifications", status: "notificationsAllowed", Icon: Bell, title: "Notifications", detail: "Show focus countdowns and completion alerts, even when StudyOS is closed." },
  { key: "accessibility", status: "accessibilityAllowed", Icon: LockKeyhole, title: "App blocking (optional)", detail: "Detect foreground app names only during focus. No screen content or typing is read. Enable StudyOS Focus protection in Android Accessibility." },
  { key: "dnd", status: "dndAllowed", Icon: Bell, title: "Do Not Disturb (optional)", detail: "Allow StudyOS to silence interruptions during focus. Calls and alarms remain allowed." },
  { key: "install", status: "installAllowed", Icon: LockKeyhole, title: "Verified APK updates (optional)", detail: "Allow StudyOS to hand a newer, matching-signature APK to Android’s installer. Only for preview builds." },
  { key: "exact", status: "exactAllowed", Icon: Timer, title: "Alarms & reminders", detail: "Deliver timer alerts on time when the phone is locked or in power-saving mode." },
];

export function AndroidPermissionDialog({ initial, firstRun = false, onClose }) {
  const [selected, setSelected] = useState({ notifications: true, exact: true, lock: false, accessibility:false, dnd:false, install:false });
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const finish = () => {
    if (working.current) return;
    if (firstRun) completeNativePermissionSetup(localStorage);
    onClose();
  };
  async function continueSetup() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    // Mark before handing off to Android Settings: even a process recreation
    // must not force the user to accept or repeatedly decline permissions.
    if (firstRun) completeNativePermissionSetup(localStorage);
    try {
      await runNativePermissionSetup(initial, selected, {
        notifications: enableNativeFocusNotifications,
        exact: openNativeAlarmSettings,
      });
      for (const [key, field, method] of [["accessibility","accessibilityAllowed","requestAccessibility"],["dnd","dndAllowed","requestDnd"],["install","installAllowed","requestInstallAccess"]]) {
        if(selected[key] && !initial?.[field]) { try { await callDevice(method); } catch {} }
      }
      if (selected.lock && initial?.lockAvailable && !initial?.lockEnabled) {
        try { await callDevice("changeLock",{enabled:true}); } catch {}
      }
    } finally {
      working.current = false;
      setBusy(false);
      onClose();
    }
  }
  return createPortal(
    <div className={`native-permission-overlay${firstRun ? " is-setup" : ""}`}>
      <DialogSurface className="native-permission-card" aria-labelledby="permission-title" aria-describedby="permission-description"
        onDismiss={finish} initialFocus="#permission-title">
        <div className="native-permission-brand"><span aria-hidden="true">S</span> StudyOS</div>
        <h1 id="permission-title" tabIndex={-1}>{firstRun ? "Set up Android" : "Android permissions"}</h1>
        <p id="permission-description">Choose what StudyOS can use on your device. You can change these anytime in Settings.</p>
        <div className="native-permission-list">
          {items.map(({ key, status, Icon, title, detail }) => {
            const granted = initial?.[status] === true;
            return <label key={key} className="native-permission-row">
              <span className="native-permission-icon"><Icon size={21} /></span>
              <span className="native-permission-copy"><strong>{title}</strong><small>{detail}</small>{granted && <small className="native-permission-allowed-label">Already allowed</small>}</span>
              {granted ? <span className="native-permission-granted" aria-label="Already allowed"><CheckCircle2 size={21} /></span>
                : <input type="checkbox" checked={!!selected[key]} disabled={busy}
                    aria-label={title} onChange={event => setSelected(current => ({ ...current, [key]: event.target.checked }))} />}
            </label>;
          })}
          {hasNativeDevice() && <label className="native-permission-row">
            <span className="native-permission-icon"><LockKeyhole size={21}/></span>
            <span className="native-permission-copy"><strong>App lock</strong><small>Optional fingerprint, face or device credential.</small>{initial?.lockEnabled && <small className="native-permission-allowed-label">Already enabled</small>}{initial?.lockAvailable===false && <small>Set up a secure screen lock first.</small>}</span>
            {initial?.lockEnabled ? <span className="native-permission-granted"><CheckCircle2 size={21}/></span> : <input type="checkbox" aria-label="Enable app lock" checked={selected.lock} disabled={busy||!initial?.lockAvailable} onChange={e=>setSelected(x=>({...x,lock:e.target.checked}))}/>}
          </label>}
        </div>
        <p className="native-permission-footnote">{!initial && "Permission status could not be read; Android will check what is already allowed. "}Optional. Android may open separate system permission screens. The focus timer still works without these permissions.</p>
        <div className="native-permission-actions">
          <button type="button" className="native-permission-secondary" disabled={busy} onClick={finish}>{firstRun ? "Not now" : "Cancel"}</button>
          <button type="button" className="native-permission-primary" disabled={busy} onClick={continueSetup}>{busy ? "Check Android settings…" : initial?.notificationsAllowed && initial?.exactAllowed && !selected.lock && !selected.accessibility && !selected.dnd && !selected.install ? "Done" : "Continue"}</button>
        </div>
      </DialogSurface>
    </div>, document.body
  );
}

// Installation-wide review before any route, including sign-in. Previously
// allowed permissions must still be visible, and slow/unavailable bridge
// calls must never silently dismiss setup.
export default function AndroidPermissionSetup({ children }) {
  const [phase, setPhase] = useState(() => Capacitor.getPlatform() === "android" && shouldOfferNativePermissionSetup(localStorage) ? "checking" : "done");
  const [initial, setInitial] = useState(null);
  const ownsScreen = phase !== "done";
  useLayoutEffect(() => {
    if (!ownsScreen) return;
    setNativeTourActive(true);
    return () => setNativeTourActive(false);
  }, [ownsScreen]);
  useEffect(() => {
    if (phase !== "checking") return;
    let cancelled = false;
    const show = state => {
      if (cancelled) return;
      window.clearTimeout(timeout);
      setInitial(state);
      setPhase("setup");
    };
    const timeout = window.setTimeout(() => show(null), 600);
    Promise.all([readNativeFocusPermissions(),deviceStatus()]).then(([permissions,device]) => show(permissions ? {...permissions,...device} : device || null), () => show(null));
    return () => { cancelled = true; window.clearTimeout(timeout); };
  }, [phase]);
  if (phase === "checking") return <div className="native-permission-loading" role="status"><strong>StudyOS</strong><span>Preparing your workspace…</span></div>;
  if (phase === "setup") return <AndroidPermissionDialog initial={initial} firstRun onClose={() => setPhase("done")} />;
  return children;
}

// The only location where users can revisit the permission setup afterwards.
export function AndroidPermissionSettings() {
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const [next,device] = await Promise.all([readNativeFocusPermissions(),deviceStatus()]);
      if (active && next) setStatus({...next,...device});
    };
    void refresh();
    const stop = watchNativeFocus(refresh);
    return () => { active = false; stop(); };
  }, []);
  async function close() {
    setOpen(false);
    const [next,device] = await Promise.all([readNativeFocusPermissions(),deviceStatus()]);
    if (next) setStatus({...next,...device});
  }
  return <section className="settings-v2-section-stack">
    <div className="settings-v2-panel">
      <div className="settings-v2-panel-header"><div><h3>Android permissions</h3><p>Manage device access for background focus alerts.</p></div><Bell size={21} /></div>
      {items.map(({ key, status: field, title, detail }) => <div className="settings-v2-row" key={key}>
        <div className="settings-v2-row-copy"><strong>{title}</strong><span>{detail}</span></div>
        <span className={`settings-v2-status-badge settings-v2-notification-${status?.[field] ? "granted" : "default"}`}>{!status ? "Checking…" : status[field] ? "Allowed" : "Not allowed"}</span>
      </div>)}
      <div className="settings-v2-row"><div className="settings-v2-row-copy"><strong>Permission setup</strong><span>Review or enable the optional permissions.</span></div>
        <button type="button" className="settings-v2-secondary-button" disabled={!status} onClick={() => setOpen(true)}>Manage</button></div>
      <div className="settings-v2-row"><div className="settings-v2-row-copy"><strong>Device settings</strong><span>Change or revoke app permissions using Android settings.</span></div>
        <button type="button" className="settings-v2-secondary-button" onClick={async () => {
          const next = await openNativeAppPermissionSettings();
          if (next) setStatus(next);
        }}>Open</button></div>
    </div>
    {open && <AndroidPermissionDialog initial={status} onClose={close} />}
  </section>;
}
