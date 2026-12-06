import { preloadWorkspacePath } from "../../services/routePreload";
import { lazy, Suspense, useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router";
import {
  CheckSquare,
  LayoutDashboard,
  MoreHorizontal,
  Timer,
  Trophy,
} from "../icons";
import { moreItems } from "./moreItems";
import RecoveryBoundary from "../RecoveryBoundary";
import { loadModuleWithDeadline } from "../../services/deadline";
const MobileMoreSheet = lazy(() => loadModuleWithDeadline(() => import("./MobileMoreSheet")));

const navItems = [
  { label: "Home", to: "/app/dashboard", icon: LayoutDashboard },
  { label: "Tasks", to: "/app/tasks", icon: CheckSquare },
  { label: "Focus", to: "/app/focus", icon: Timer },
  { label: "Rank", to: "/app/leaderboard", icon: Trophy },
];

export default function MobileBottomNav({ onSearch }) {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 900px)");
    const onChange = () => {
      if (!media.matches) setMoreOpen(false);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const moreActive = moreItems.some(({ to }) =>
    pathname === to || pathname.startsWith(to + "/")
  );

  return (
    <>
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        <div className="mobile-bottom-nav-inner">
          {navItems.map(({ label, to, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              onPointerEnter={() => preloadWorkspacePath(to)}
              onFocus={() => preloadWorkspacePath(to)}
              onPointerDown={() => preloadWorkspacePath(to)}
              className={({ isActive }) =>
                `mobile-bottom-nav-item${isActive ? " is-active" : ""}`
              }
            >
              {({ isActive }) => (
                <>
                  <span className="mobile-bottom-nav-icon">
                    <Icon size={23} weight={isActive ? "fill" : "regular"} aria-hidden="true" />
                  </span>
                  <span className="mobile-bottom-nav-label">{label}</span>
                </>
              )}
            </NavLink>
          ))}
          <button
            type="button"
            className={`mobile-bottom-nav-item${moreOpen || moreActive ? " is-active" : ""}`}
            onClick={() => setMoreOpen(value => !value)}
            aria-label="More navigation"
            aria-haspopup="dialog"
            aria-controls={moreOpen ? "mobile-more-sheet" : undefined}
            aria-expanded={moreOpen}
            aria-current={moreActive ? "true" : undefined}
          >
            <span className="mobile-bottom-nav-icon">
              <MoreHorizontal size={24} weight="bold" aria-hidden="true" />
            </span>
            <span className="mobile-bottom-nav-label">More</span>
          </button>
        </div>
      </nav>
      {moreOpen && <RecoveryBoundary scope="route" fallback={() => <p role="alert" style={{ position: "fixed", bottom: 85, right: 12, padding: 12, background: "var(--color-surface)", zIndex: 81 }}>Menu unavailable. Reload to try again.</p>}>
        <Suspense fallback={null}><MobileMoreSheet onClose={() => setMoreOpen(false)} onSearch={() => { setMoreOpen(false); onSearch?.(); }} /></Suspense>
      </RecoveryBoundary>}
    </>
  );
}
