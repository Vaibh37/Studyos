import { useEffect, useLayoutEffect, useState } from "react";
import { useLocation } from "react-router";
import { getStartupPage, loadWorkspacePage } from "../services/routePreload";
import { onboardingKey, shouldOfferOnboarding, writeOnboarding } from "../services/onboarding";
import { setNativeTourActive } from "../services/nativeTourActivity";
import AndroidWorkspaceOnboarding from "./AndroidWorkspaceOnboarding";

const key = onboardingKey(null, true);
const isDashboardEntry = pathname => {
  const normalized = pathname.toLowerCase().replace(/\/$/, "");
  return normalized === "/app/dashboard" || (normalized === "/app" && getStartupPage() === "dashboard");
};

// Resolve first-run eligibility before rendering the workspace. The native
// onboarding owns the only screen, so Dashboard, sidebar, Focus and their
// background effects don't mount until the tour has finished.
export default function AndroidFirstRunGate({ children }) {
  const { pathname } = useLocation();
  const [phase, setPhase] = useState(() => shouldOfferOnboarding(localStorage, null, true) ? "checking" : "workspace");
  const ownsScreen = phase !== "workspace";
  useLayoutEffect(() => {
    if (!ownsScreen) return;
    setNativeTourActive(true);
    return () => setNativeTourActive(false);
  }, [ownsScreen]);
  useEffect(() => {
    if (phase !== "checking") return;
    let cancelled = false;
    const close = () => {
      if (cancelled) return;
      writeOnboarding(localStorage, key, "dismissed");
      setPhase("workspace");
    };
    if (!isDashboardEntry(pathname)) { close(); return; }
    // Existing local study records must not get an automatic first-run tour.
    const inspect = async () => {
      try {
        const { getGuestDataCount } = await import("../services/guestMigration");
        const count = await getGuestDataCount();
        if (cancelled) return;
        if (count === 0) setPhase("tour");
        else close();
      } catch { close(); }
    };
    // A storage timeout must never trap someone on an intro screen.
    const timeout = window.setTimeout(close, 2500);
    void inspect();
    return () => { cancelled = true; window.clearTimeout(timeout); };
  }, [phase, pathname]);
  const finish = status => {
    void loadWorkspacePage(getStartupPage()).catch(() => {});
    writeOnboarding(localStorage, key, status);
    setPhase("workspace");
  };
  if (phase === "checking") return <div className="android-tour android-tour-checking" role="status"><strong>StudyOS</strong></div>;
  if (phase === "tour") return <AndroidWorkspaceOnboarding onDismiss={() => finish("dismissed")} onComplete={() => finish("completed")} />;
  return children;
}
