import { useEffect, useRef, useState } from "react";
import { drawStudyRecap, recapDuration } from "../services/studyRecap";
import DialogSurface from "./DialogSurface";
import { Download, X } from "./icons";
import "../styles/study-recap.css";

export default function StudyRecapDialog({ recap, onClose }) {
  const canvasRef = useRef(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    try { drawStudyRecap(canvasRef.current, recap); }
    catch (cause) { setError(cause?.message || "Could not prepare your recap."); }
  }, [recap]);
  async function download() {
    if (busy || error) return;
    setBusy(true);
    try {
      const blob = await new Promise((resolve, reject) => canvasRef.current.toBlob(value => value ? resolve(value) : reject(Error("Could not generate PNG.")), "image/png"));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = "studyos-weekly-recap.png";
      document.body.append(link); link.click(); link.remove();
      // Safari may open the blob after the click. Keep the short-lived URL
      // alive until the download has been handed off to the browser.
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (cause) { setError(cause?.message || "Could not download the recap."); }
    finally { setBusy(false); }
  }
  return <div className="study-recap-overlay">
    <DialogSurface as="section" className="study-recap-dialog" aria-labelledby="study-recap-heading" onDismiss={() => { if (!busy) onClose(); }}>
      <header><div><h2 id="study-recap-heading">Your weekly recap</h2><p>A snapshot of your last seven days.</p></div><button type="button" aria-label="Close recap" onClick={onClose} disabled={busy}><X size={20} /></button></header>
      <canvas ref={canvasRef} role="img" aria-label={`Weekly study recap, ${recap.range}: ${recapDuration(recap.totalSeconds)} focus, ${recap.activeDays} active ${recap.activeDays === 1 ? "day" : "days"}, ${recap.completed} completed ${recap.completed === 1 ? "task" : "tasks"}.`} />
      <p className="study-recap-privacy">Only dates and aggregate study metrics are included. No name, tasks, notes, subject titles or account details are shared. Nothing is posted automatically.</p>
      {error && <p role="alert" className="study-recap-error">{error}</p>}
      <button type="button" className="study-recap-download" onClick={download} disabled={busy || Boolean(error)}><Download size={18} /> {busy ? "Preparing…" : "Download PNG"}</button>
    </DialogSurface>
  </div>;
}
