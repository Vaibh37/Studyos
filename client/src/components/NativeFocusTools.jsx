import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, LayoutDashboard, Moon, RefreshCw, Speaker, Timer, X } from "./icons";
import DialogSurface from "./DialogSurface";
import { AmbientControls, PomodoroControls, StrictFocusControls, useDeviceStatus } from "./AndroidDeviceSettings";
import { hasNativeDevice } from "../services/nativeDevice";
import "./NativeFocusTools.css";

function ToolTile({ Icon, label, note, onClick, disabled, active = false, ...props }) {
  return <button type="button" className="focus-tools-tile" disabled={disabled} onClick={onClick} {...props}>
    <span className={"focus-tools-symbol"+(active?" is-active":"")} aria-hidden="true"><Icon size={23} /></span>
    <span className="focus-tools-tile-copy"><strong>{label}</strong><small>{note}</small></span>
  </button>;
}

export default function NativeFocusTools({ timerActive, timerRunning, zenDisabled, onZen, refreshing, onRefresh }) {
  const [slot, setSlot] = useState(null);
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState("menu");
  const [status] = useDeviceStatus();
  const headingAction = useRef(null);
  const available = hasNativeDevice();
  const pomodoro = status?.pomodoro;
  const playing = !!status?.ambientPlaying;
  const active = !!status?.protectionActive || !!pomodoro?.active || playing;
  const attention = !!status && status.focusMode !== "normal" && !status.blockerAllowed;
  const title = section === "pomodoro" ? "Pomodoro cycles" : section === "ambient" ? "Ambient audio" : "Focus tools";

  // The shell owns the real app bar. Keep the controller local to Focus and
  // portal only its launcher, so the timer does not acquire another toolbar row.
  useLayoutEffect(() => {
    setSlot(document.getElementById("native-focus-tools-slot"));
  }, []);

  useLayoutEffect(() => {
    if (open) headingAction.current?.focus({ preventScroll: true });
  }, [open, section]);

  function close() { setOpen(false); setSection("menu"); }
  function back() { if (section === "menu") close(); else setSection("menu"); }
  function launchZen() { close(); onZen(); }

  const launcher = <button type="button" className="native-icon-button focus-tools-launcher"
    aria-label="Focus tools" aria-haspopup="dialog" aria-expanded={open} aria-controls="focus-tools-dialog"
    title="Focus tools" onClick={() => { setSection("menu"); setOpen(true); }}>
    <LayoutDashboard size={24} weight="regular" aria-hidden="true" />
    {(active || attention) && <span className={"focus-tools-dot"+(attention?" needs-attention":"")} aria-hidden="true" />}
  </button>;

  return <>
    {slot ? createPortal(launcher, slot) : <div className="focus-tools-fallback">{launcher}</div>}
    {createPortal(<div className="focus-tools-backdrop" hidden={!open} data-dialog-backdrop="" onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <DialogSurface className="focus-tools-sheet" id="focus-tools-dialog" active={open}
        aria-labelledby="focus-tools-title" onDismiss={back}>
        <header className="focus-tools-header">
          <div className="focus-tools-title"><span>FOCUS WORKSPACE</span><h2 id="focus-tools-title">{title}</h2></div>
          <button ref={headingAction} type="button" className="focus-tools-dismiss"
            onClick={back} aria-label={section==="menu"?"Close focus tools":"Back to focus tools"}>
            {section==="menu"?<X size={21}/>:<ArrowLeft size={21}/>}
          </button>
        </header>
        <div className="focus-tools-body">
          <div hidden={section!=="menu"}>
            <p className="focus-tools-description">Set up your study environment.</p>
            <div className="focus-tools-grid">
              <StrictFocusControls inFocus timerRunning={timerRunning} />
              <ToolTile Icon={Moon} label="Zen mode" note="Distraction-free" disabled={zenDisabled} onClick={launchZen} aria-label="Enter Zen mode" />
              <ToolTile Icon={Timer} label="Pomodoro" note={!available?"Unavailable":pomodoro?.active?(pomodoro.stage==="break"?"Break active":"Focus active"):"Focus & breaks"} active={!!pomodoro?.active} disabled={!available} onClick={()=>setSection("pomodoro")} />
              <ToolTile Icon={Speaker} label="Ambient audio" note={!available?"Unavailable":playing?"Playing":"Background sound"} active={playing} disabled={!available} onClick={()=>setSection("ambient")} />
            </div>
            <button type="button" className="focus-tools-refresh" disabled={refreshing} onClick={onRefresh} aria-label="Refresh study sessions">
              <RefreshCw size={16} className={refreshing?"v2f-spin":""} aria-hidden="true" />{refreshing?"Refreshing…":"Refresh sessions"}
            </button>
          </div>
          <div className="focus-tools-panel" hidden={section!=="pomodoro"}>
            <PomodoroControls embedded timerActive={timerActive} />
          </div>
          <div className="focus-tools-panel" hidden={section!=="ambient"}>
            <AmbientControls embedded inFocus />
          </div>
        </div>
      </DialogSurface>
    </div>, document.body)}
  </>;
}
