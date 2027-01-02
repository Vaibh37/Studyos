import DialogSurface from "./DialogSurface";
import { ArrowRight, BarChart3, Cloud, HardDrive, ListChecks, Timer } from "./icons";
import "./WorkspaceOnboarding.css";

const features = [
  { icon: ListChecks, title: "Plan your day", description: "Organize tasks, subjects and notes." },
  { icon: Timer, title: "Find your focus", description: "Start a study session with the focus timer." },
  { icon: BarChart3, title: "See your progress", description: "Review your study time and activity." },
];

export default function WorkspaceOnboarding({ isGuest, onDismiss, onComplete }) {
  const StorageIcon = isGuest ? HardDrive : Cloud;

  return (
    <div className="workspace-tour-overlay">
      <DialogSurface className="workspace-tour" aria-labelledby="workspace-tour-title"
        aria-describedby="workspace-tour-description"
        initialFocus="#workspace-tour-title" onDismiss={onDismiss}>
        <header className="workspace-tour-header">
          <h2 id="workspace-tour-title" tabIndex={-1}>Welcome to StudyOS</h2>
          <p id="workspace-tour-description">Here’s how to make the most of your study space.</p>
        </header>
        <ul className="workspace-tour-features">
          {features.map(({ icon: Icon, title, description }) => (
            <li key={title}>
              <span className="workspace-tour-icon"><Icon size={22} aria-hidden="true" /></span>
              <div>
                <strong>{title}</strong>
                <p>{description}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="workspace-tour-storage">
          <StorageIcon size={18} aria-hidden="true" />
          <p>{isGuest
            ? "Your guest study data stays in this browser. Sign in later to move it to your account."
            : "Your study data saves to your account."}</p>
        </div>
        <footer className="workspace-tour-footer">
          <button type="button" className="workspace-tour-primary" onClick={onComplete}>
            Get started <ArrowRight size={18} aria-hidden="true" />
          </button>
          <button type="button" className="workspace-tour-skip" onClick={onDismiss}>Skip tour</button>
        </footer>
      </DialogSurface>
    </div>
  );
}
