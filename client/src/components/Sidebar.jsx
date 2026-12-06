import { preloadWorkspacePath } from "../services/routePreload";
import { useEffect, useState, useSyncExternalStore } from "react";

import {
  BarChart3,
  BookOpen,
  Cards,
  CalendarDays,
  CheckSquare,
  FileText,
  LayoutDashboard,
  MessageCircle,
  Settings,
  Search,
  Timer,
  Trophy,
  UsersRound,
  GraduationCap,
  PanelLeftClose,
  PanelLeftOpen,
} from "./icons";

import { NavLink } from "react-router";

import "../styles/global-polish.css";
import "../styles/sidebar-clean.css";

const groups = [
  {
    label: "Study",
    items: [
      ["Dashboard", "/app/dashboard", LayoutDashboard],
      ["Tasks", "/app/tasks", CheckSquare],
      ["Focus", "/app/focus", Timer],
      ["Notes", "/app/notes", FileText],
      ["Flashcards", "/app/flashcards", Cards],
    ],
  },
  {
    label: "Organize",
    items: [
      ["Subjects", "/app/subjects", BookOpen],
      ["Calendar", "/app/calendar", CalendarDays],
      ["Progress", "/app/progress", BarChart3],
    ],
  },
  {
    label: "Community",
    items: [
      ["Study Rooms", "/app/study-rooms", GraduationCap],
      ["Study Groups", "/app/groups", UsersRound],
      ["Chats", "/app/chats", MessageCircle],
      ["Leaderboard", "/app/leaderboard", Trophy],
    ],
  },
];

function FocusNavStatus({ indicator }) {
  const timer = useSyncExternalStore(indicator.subscribe, indicator.getSnapshot);
  return timer ? <span id="desktop-focus-timer" className={"ss-focus-time " + timer.status} title={timer.description} aria-label={timer.description}>{timer.label}</span> : null;
}

const STORAGE_KEY = "studyos_sidebar_collapsed";

function Sidebar({ onSearch, focusIndicator }) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        String(collapsed)
      );
    } catch {
      // Sidebar works even without browser storage.
    }
  }, [collapsed]);

  function renderLink([label, to, Icon]) {
    return (
      <NavLink
        key={to}
        to={to}
        onPointerEnter={() => preloadWorkspacePath(to)}
        onFocus={() => preloadWorkspacePath(to)}
        onPointerDown={() => preloadWorkspacePath(to)}
        end
        aria-label={label}
        aria-describedby={to === "/app/focus" ? "desktop-focus-timer" : undefined}
        title={collapsed ? label : undefined}
        className={({ isActive }) =>
          `nav-item${isActive ? " active" : ""}`
        }
      >
        <Icon
          size={19}
          aria-hidden="true"
        />

        <span>{label}</span>
        {to === "/app/focus" && focusIndicator && <FocusNavStatus indicator={focusIndicator} />}
      </NavLink>
    );
  }

  return (
    <aside
      className={`sidebar app-shell-v2-sidebar study-sidebar${
        collapsed ? " is-collapsed" : ""}`}
      aria-label="StudyOS navigation"
    >

      {/* BRAND */}

      <div className="sidebar-logo app-shell-v2-sidebar-header">

        <NavLink
          to="/app/dashboard"
          className="app-shell-v2-brand"
          aria-label="Open Dashboard"
        >

          <span
            className="logo-mark"
            aria-hidden="true"
          >
            S
          </span>

          <span className="app-shell-v2-brand-name">
            StudyOS
          </span>

        </NavLink>

        {/* DESKTOP COLLAPSE */}

        <button
          type="button"
          className="ss-collapse"
          aria-label={
            collapsed
              ? "Expand sidebar"
              : "Collapse sidebar"
          }
          aria-expanded={!collapsed}
          aria-controls="study-sidebar-nav"
          title={
            collapsed
              ? "Expand sidebar"
              : "Collapse sidebar"
          }
          onClick={() =>
            setCollapsed(value => !value)
          }
        >

          {collapsed ? (
            <PanelLeftOpen size={18} />
          ) : (
            <PanelLeftClose size={18} />
          )}

        </button>

      </div>

      {/* NAVIGATION GROUPS */}

      <div className="app-shell-v2-nav-section">

        <nav
          id="study-sidebar-nav"
          className="sidebar-nav app-shell-v2-nav"
          aria-label="Main navigation"
        >

          <button type="button" className="nav-item" onClick={onSearch} aria-label="Search workspace" title="Search workspace (Ctrl/⌘ K)">
            <Search size={19} aria-hidden="true" /><span>Search</span><kbd className="ss-search-shortcut" aria-hidden="true">Ctrl K</kbd>
          </button>
          {groups.map(group => (

            <div
              key={group.label}
              className="ss-group"
              role="group"
              aria-label={group.label}
            >

              <span
                className="app-shell-v2-nav-label"
                aria-hidden="true"
              >
                {group.label}
              </span>

              {group.items.map(renderLink)}

            </div>

          ))}

        </nav>

      </div>

      {/* SETTINGS */}

      <div className="sidebar-bottom">

        <nav aria-label="Preferences">

          {renderLink([
            "Settings",
            "/app/settings",
            Settings,
  Search,
          ])}

        </nav>

      </div>

    </aside>
  );
}

export default Sidebar;