import DialogSurface from "./DialogSurface";
import "./WorkspaceOnboarding.css";

export default function WorkspaceOnboarding({ isGuest, onDismiss, onComplete }) {
  return (
    <div className="workspace-tour-overlay" onClick={event => {
      if (event.target === event.currentTarget) onDismiss();
    }}>
      <DialogSurface className="workspace-tour" aria-labelledby="workspace-tour-title"
        aria-describedby={isGuest ? "workspace-tour-description" : undefined}
        initialFocus="#workspace-tour-title" onDismiss={onDismiss}>
        <h2 id="workspace-tour-title" tabIndex={-1}>Welcome to StudyOS</h2>
        {isGuest && <p id="workspace-tour-description">Guest data stays in this browser.</p>}
        <button type="button" className="workspace-tour-primary" onClick={onComplete}>Get started</button>
      </DialogSurface>
    </div>
  );
}
