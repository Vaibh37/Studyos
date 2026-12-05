import { callDevice, watchDevice, hasNativeDevice } from "../services/nativeDevice";
import apiRequest from "../services/api";
import { localDb } from "../services/localDb";
import { focusScope, hasNativeFocus, watchNativeFocus, readNativeFocus } from "../services/nativeFocus";
import { applyTheme, readTheme, THEME_EVENT } from "../services/theme";
import RecoveryBoundary from "../components/RecoveryBoundary";
import DialogSurface from "../components/DialogSurface";
import WorkspaceOnboarding from "../components/WorkspaceOnboarding";
import AndroidWorkspaceOnboarding from "../components/AndroidWorkspaceOnboarding";
import { isAndroidPreview } from "../services/androidPreview";
import { requestNativeBack } from "../components/NativeBackBridge";
import useNativeWorkspaceScroll from "../components/useNativeWorkspaceScroll";
import { setNativeTourActive } from "../services/nativeTourActivity";
import { onboardingKey, shouldOfferOnboarding, writeOnboarding } from "../services/onboarding";
import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  Cloud,
  Menu,
  ArrowLeft,
  Settings as SettingsIcon,
} from "../components/icons";

import {
  Outlet,
  useLocation,
  useNavigate,
} from "react-router";

import "../styles/v2.css";
import "../styles/typography-v2.css";
import "../styles/mobile/mobile-shell.css";

import Sidebar from "../components/Sidebar";
import { WorkspaceRouteLoading } from "../components/WorkspaceStates";
import { loadWorkspacePage, scheduleWorkspaceWarmup } from "../services/routePreload";
import NetworkNotice from "../components/NetworkNotice";
import MobileBottomNav from "../components/mobile/MobileBottomNav";
import { readRoomSelection } from "../services/roomAmbience";

import {
  useAuth,
} from "../context/AuthContext";

import {
  getGuestDataSnapshot,
  getGuestDataCount,
  migrateGuestDataToAccount,
} from "../services/guestMigration";

const PersistentFocus = lazy(() => loadWorkspacePage("study-rooms"));

// A separate lifetime from the route error boundary: room presence and audio
// survive navigation, but inactive users never load or fetch Focus off-route.
function WorkspaceFocusHost({ uid, page, pathname, isGuest }) {
  const [roomActive, setRoomActive] = useState(() => Boolean(uid && readRoomSelection(sessionStorage, uid)));
  const [timerActive, setTimerActive] = useState(() => {
    if (!hasNativeFocus()) return false;
    try {
      const timer = JSON.parse(localStorage.getItem("studyos_active_focus_timer:" + focusScope(isGuest, uid)) || "null");
      return ["running", "paused"].includes(timer?.status);
    } catch { return false; }
  });
  useEffect(()=>{if(!hasNativeFocus())return; const check=()=>readNativeFocus(focusScope(isGuest,uid)).then(r=>{if(r?.state?.awaitingImport)setTimerActive(true);});void check();return watchNativeFocus(check);},[isGuest,uid]);
  const view = page === "focus" || page === "study-rooms" ? page : "background";
  if (view === "background" && !roomActive && !timerActive) return null;

  return <RecoveryBoundary scope="route" silent={view === "background"}>
    <Suspense fallback={view === "background" ? null : <WorkspaceRouteLoading pathname={pathname} />}>
      <PersistentFocus view={view} onRoomActive={setRoomActive} onTimerActive={setTimerActive} />
    </Suspense>
  </RecoveryBoundary>;
}

// =========================================================
// APPLICATION PAGE LABELS
// =========================================================

const VALID_PAGES = [
  "dashboard",
  "tasks",
  "subjects",
  "notes",
  "flashcards",
  "calendar",
  "focus",
  "progress",
  "leaderboard",
  "study-rooms",
  "groups",
  "chats",
  "security",
  "settings",
];

const PAGE_LABELS = {
  dashboard:
    "Dashboard",

  tasks:
    "Tasks",

  subjects:
    "Subjects",

  notes:
    "Notes",

  flashcards: "Flashcards",

  calendar:
    "Calendar",

  focus:
    "Focus",

  progress:
    "Progress",

  leaderboard:
    "Leaderboard",

  "study-rooms": "Study Rooms",
  groups: "Study Groups",
  chats: "Chats",
  security: "Security",

  settings:
    "Settings",
};

// =========================================================
// COUNT GUEST DATA
// =========================================================

const getSnapshotCount =
  (
    snapshot
  ) => {
    return (
      snapshot.tasks.length +
      snapshot.subjects.length +
      snapshot.notes.length +
      snapshot.events.length +
      snapshot.studySessions.length + snapshot.flashcardDecks.length
    );
  };

// =========================================================
// GUEST SNAPSHOT SIGNATURE
// =========================================================

const buildGuestSignature =
  (
    snapshot
  ) => {
    const normalize =
      (
        items
      ) => {
        return items
          .map(
            (
              item
            ) => {
              return [
                item?._id ||
                  "",

                item?.updatedAt ||
                  "",

                item?.createdAt ||
                  "",
              ].join(
                ":"
              );
            }
          )
          .sort();
      };

    return JSON.stringify({
      tasks:
        normalize(
          snapshot.tasks
        ),

      subjects:
        normalize(
          snapshot.subjects
        ),

      notes:
        normalize(
          snapshot.notes
        ),

      events:
        normalize(
          snapshot.events
        ),

      studySessions:
        normalize(
          snapshot.studySessions
        ),
      flashcardDecks: normalize(snapshot.flashcardDecks),
    });
  };

// =========================================================
// STUDY APP SHELL
// =========================================================

function StudyApp() {
  const {
    firebaseUser,
    onboardingRevision,
    isAuthenticated,
    isGuest,
  } = useAuth();

  const location =
    useLocation();

  const mainRef = useRef(null);
  useNativeWorkspaceScroll(mainRef);
  const lastPath = useRef(location.pathname);
  useEffect(() => {
    if (lastPath.current === location.pathname) return;
    lastPath.current = location.pathname;
    const frame = requestAnimationFrame(() => {
      const main = mainRef.current;
      if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.pathname]);

  const navigate =
    useNavigate();

  // Native widget and notification tap targets navigate to the real Focus view.
  useEffect(() => watchNativeFocus(() => {}, (route,sharedText) => navigate("/app/" + route,{state:sharedText?{sharedText}:undefined})), [navigate]);
  useEffect(()=>{
    if(!hasNativeDevice())return;
    let busy=false,live=true;const scope=focusScope(isGuest,firebaseUser?.uid);
    if(!scope)return;
    const drain=async()=>{if(busy||!live)return;busy=true;try{const {ids}=await callDevice("agendaActions",{scope});for(const id of ids||[]){if(!live)break;try{
      let result;if(isGuest){const task=await localDb.getOne("tasks",id);if(task)result=await localDb.put("tasks",{...task,completed:true,completedAt:new Date().toISOString(),updatedAt:new Date().toISOString()});}
      else result=await apiRequest("/api/tasks/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({completed:true})});
      if(!live)break;if(result?.completed){await callDevice("acknowledgeTask",{scope,id});window.dispatchEvent(new Event("studyos-tasks-updated"));}
    }catch{}}}catch{}finally{busy=false;}};
    void drain();const stop=watchDevice(drain);window.addEventListener("online",drain);return()=>{live=false;stop();window.removeEventListener("online",drain);};
  },[isGuest,firebaseUser?.uid]);

  // =======================================================
  // CURRENT ROUTE
  // =======================================================

  const routeParts =
    location.pathname
      .split(
        "/"
      )
      .filter(
        Boolean
      );

  const routePage =
    routeParts[1]?.toLowerCase();

  const activePage =
    VALID_PAGES.includes(
      routePage
    )
      ? routePage
      : "dashboard";

  // =======================================================
  // MOBILE NAVIGATION
  // =======================================================

  const [
    sidebarOpen,
    setSidebarOpen,
  ] = useState(
    false
  );

  // =======================================================
  // GUEST MIGRATION
  // =======================================================

  const [
    showGuestMigration,
    setShowGuestMigration,
  ] = useState(
    false
  );

  const [
    guestDataCount,
    setGuestDataCount,
  ] = useState(
    0
  );

  const [
    guestDataSignature,
    setGuestDataSignature,
  ] = useState(
    ""
  );

  const [
    migratingGuestData,
    setMigratingGuestData,
  ] = useState(
    false
  );

  const [
    migrationError,
    setMigrationError,
  ] = useState(
    ""
  );

  // The automatic tour is restricted to a fresh workspace's first dashboard
  // entry. Wait for guest migration to settle so the dialogs never compete.
  const tourKey = onboardingKey(firebaseUser, isGuest);
  const [migrationChecked, setMigrationChecked] = useState(isGuest);
  const autoTourAllowed = useRef(true);
  const [tourOpen, setTourOpen] = useState(false);
  const nativeTourOpen = isAndroidPreview && tourOpen && !showGuestMigration;
  useLayoutEffect(() => {
    if (!nativeTourOpen) return;
    setNativeTourActive(true);
    return () => setNativeTourActive(false);
  }, [nativeTourOpen]);
  useEffect(() => {
    if (nativeTourOpen) return;
    return scheduleWorkspaceWarmup(location.pathname);
  }, [location.pathname, nativeTourOpen]);

  useEffect(() => {
    // Native guest first-run onboarding is handled before this shell mounts.
    // New cloud accounts wait for the existing guest-migration check.
    if (isAndroidPreview && isGuest) return;
    if (routePage && routePage !== "dashboard") {
      autoTourAllowed.current = false;
      if (shouldOfferOnboarding(localStorage, firebaseUser, isGuest)) {
        writeOnboarding(localStorage, tourKey, "dismissed");
      }
      return;
    }
    if (!autoTourAllowed.current || routePage !== "dashboard" || !migrationChecked ||
        showGuestMigration || !shouldOfferOnboarding(localStorage, firebaseUser, isGuest)) return;
    let cancelled = false;
    const offer = async () => {
      let eligible = shouldOfferOnboarding(localStorage, firebaseUser, isGuest);
      if (eligible && isGuest) {
        try {
          const snapshot = await getGuestDataSnapshot();
          if (cancelled) return;
          if (getSnapshotCount(snapshot) > 0) {
            writeOnboarding(localStorage, tourKey, "dismissed");
            eligible = false;
          }
        } catch { eligible = false; }
      }
      if (cancelled || !autoTourAllowed.current) return;
      autoTourAllowed.current = false;
      if (eligible && !document.querySelector('[data-dialog-surface][aria-modal="true"]')) {
        setTourOpen(true);
      }
    };
    void offer();
    return () => { cancelled = true; };
  }, [onboardingRevision, routePage, migrationChecked, showGuestMigration, isGuest, firebaseUser, tourKey]);

  function openOnboarding() {
    autoTourAllowed.current = false;
    setTourOpen(true);
  }

  function closeOnboarding(status) {
    writeOnboarding(localStorage, tourKey, status);
    setTourOpen(false);
  }

  // Display the persisted, account-scoped timer even on other browser pages.
  useEffect(() => {
    if (isAndroidPreview) return;
    const key = isGuest
      ? "studyos_active_focus_timer:guest"
      : firebaseUser?.uid
        ? "studyos_active_focus_timer:account:" + firebaseUser.uid
        : null;
    if (!key) return;
    const originalTitle = document.title;
    let ownedTitle = null;
    const restore = () => {
      if (ownedTitle !== null && document.title === ownedTitle) document.title = originalTitle;
      ownedTitle = null;
    };
    const tick = () => {
      try {
        const timer = JSON.parse(localStorage.getItem(key) || "null");
        if (!timer || !["running", "paused"].includes(timer.status)) {
          restore();
          return;
        }
        const seconds = timer.status === "running"
          ? Math.ceil((Number(timer.targetEndAt) - Date.now()) / 1000)
          : Number(timer.remainingSeconds);
        if (!Number.isFinite(seconds)) { restore(); return; }
        const safe = Math.max(0, Math.floor(seconds));
        const hours = Math.floor(safe / 3600);
        const minutes = String(Math.floor(safe % 3600 / 60)).padStart(2, "0");
        const secs = String(safe % 60).padStart(2, "0");
        const time = (hours ? hours + ":" : "") + minutes + ":" + secs;
        ownedTitle = safe === 0 ? "Focus complete — StudyOS"
          : time + (timer.status === "paused" ? " · Paused" : "") + " — StudyOS";
        if (document.title !== ownedTitle) document.title = ownedTitle;
      } catch {
        restore();
      }
    };
    tick();
    const interval = window.setInterval(tick, 250);
    window.addEventListener("storage", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("storage", tick);
      document.removeEventListener("visibilitychange", tick);
      restore();
    };
  }, [isGuest, firebaseUser?.uid]);

  // =======================================================
  // THEME
  // =======================================================

  useEffect(() => {
    const syncTheme = () => applyTheme(readTheme());
    syncTheme();
    window.addEventListener(THEME_EVENT, syncTheme);
    window.addEventListener("storage", syncTheme);
    return () => {
      window.removeEventListener(THEME_EVENT, syncTheme);
      window.removeEventListener("storage", syncTheme);
    };
  }, []);

  // =======================================================
  // CLOSE DRAWER AFTER ROUTE CHANGE
  // =======================================================

  useEffect(
    () => {
      setSidebarOpen(
        false
      );
    },
    [
      location.pathname,
    ]
  );

  // =======================================================
  // MOBILE DRAWER BEHAVIOR
  // =======================================================

  useEffect(
    () => {
      const media =
        window.matchMedia(
          "(max-width: 900px)"
        );

      const closeOnDesktop =
        () => {
          if (
            !media.matches
          ) {
            setSidebarOpen(
              false
            );
          }
        };

      closeOnDesktop();

      media.addEventListener(
        "change",
        closeOnDesktop
      );

      return () => {
        media.removeEventListener(
          "change",
          closeOnDesktop
        );
      };
    },
    []
  );

  // =======================================================
  // LOCK PAGE WHILE DRAWER OPEN
  // =======================================================

  useEffect(
    () => {
      const media =
        window.matchMedia(
          "(max-width: 900px)"
        );

      if (
        sidebarOpen &&
        media.matches
      ) {
        document.body.style.overflow =
          "hidden";
      } else {
        document.body.style.overflow =
          "";
      }

      return () => {
        document.body.style.overflow =
          "";
      };
    },
    [
      sidebarOpen,
    ]
  );

  // =======================================================
  // ESC CLOSE
  // =======================================================

  useEffect(
    () => {
      if (
        !sidebarOpen
      ) {
        return undefined;
      }

      const handleKeyDown =
        (
          event
        ) => {
          if (
            event.key ===
            "Escape"
          ) {
            setSidebarOpen(
              false
            );
          }
        };

      window.addEventListener(
        "keydown",
        handleKeyDown
      );

      return () => {
        window.removeEventListener(
          "keydown",
          handleKeyDown
        );
      };
    },
    [
      sidebarOpen,
    ]
  );

  // =======================================================
  // CHECK GUEST DATA AFTER LOGIN
  // =======================================================

  useEffect(
    () => {
      let cancelled =
        false;

      const checkGuestData =
        async () => {
          if (
            !isAuthenticated ||
            !firebaseUser?.uid
          ) {
            if (
              !cancelled
            ) {
              setShowGuestMigration(
                false
              );

              setGuestDataCount(
                0
              );

              setGuestDataSignature(
                ""
              );

              setMigrationError(
                ""
              );
            }

            return;
          }

          try {
            const snapshot = isAndroidPreview && await getGuestDataCount() === 0
              ? null : await getGuestDataSnapshot();

            if (
              cancelled
            ) {
              return;
            }

            const count = snapshot ? getSnapshotCount(snapshot) : 0;

            if (
              count ===
              0
            ) {
              setShowGuestMigration(
                false
              );

              setGuestDataCount(
                0
              );

              setGuestDataSignature(
                ""
              );

              return;
            }

            const signature =
              buildGuestSignature(
                snapshot
              );

            const skipKey =
              `studyos_guest_migration_skip:${firebaseUser.uid}`;

            const skippedSignature =
              localStorage.getItem(
                skipKey
              );

            setGuestDataCount(
              count
            );

            setGuestDataSignature(
              signature
            );

            setMigrationError(
              ""
            );

            setShowGuestMigration(
              skippedSignature !==
                signature
            );
          } catch (
            guestDataError
          ) {
            console.error(
              "Guest migration check failed:",
              guestDataError
            );

            if (
              !cancelled
            ) {
              setShowGuestMigration(
                false
              );
            }
          }
        };

      checkGuestData().finally(() => {
        if (!cancelled) setMigrationChecked(true);
      });

      return () => {
        cancelled =
          true;
      };
    },
    [
      isAuthenticated,
      firebaseUser?.uid,
    ]
  );

  // =======================================================
  // MOVE GUEST DATA
  // =======================================================

  const moveGuestData =
    async () => {
      if (
        migratingGuestData
      ) {
        return;
      }

      try {
        setMigratingGuestData(
          true
        );

        setMigrationError(
          ""
        );

        await migrateGuestDataToAccount({
          clearAfterSuccess:
            true,
        });

        if (
          firebaseUser?.uid
        ) {
          localStorage.removeItem(
            `studyos_guest_migration_skip:${firebaseUser.uid}`
          );
        }

        setGuestDataCount(
          0
        );

        setGuestDataSignature(
          ""
        );

        setShowGuestMigration(
          false
        );

        setSidebarOpen(
          false
        );

        navigate(
          "/app/dashboard",
          {
            replace:
              true,
          }
        );
      } catch (
        migrationFailure
      ) {
        console.error(
          "Guest migration failed:",
          migrationFailure
        );

        setMigrationError(
          migrationFailure.message ||
            "StudyOS couldn't move all guest data. Your guest data has not been cleared, so you can retry."
        );
      } finally {
        setMigratingGuestData(
          false
        );
      }
    };

  // =======================================================
  // START FRESH
  // =======================================================

  const startFresh =
    () => {
      if (
        migratingGuestData
      ) {
        return;
      }

      if (
        firebaseUser?.uid &&
        guestDataSignature
      ) {
        localStorage.setItem(
          `studyos_guest_migration_skip:${firebaseUser.uid}`,
          guestDataSignature
        );
      }

      setMigrationError(
        ""
      );

      setShowGuestMigration(
        false
      );
    };

  // =======================================================
  // UI
  // =======================================================

  return (
    <>
      <div className={`app app-shell-v2${isAndroidPreview ? " native-app-shell" : ""}`} style={nativeTourOpen ? { display: "none" } : undefined}>
        <a className="workspace-skip-link" href="#workspace-main"
          onClick={event => { event.preventDefault(); mainRef.current?.focus(); }}>
          Skip to main content
        </a>

        {!isAndroidPreview && <>
        <button
          type="button"
          className={`app-shell-v2-backdrop ${
            sidebarOpen
              ? "is-visible"
              : ""
          }`}
          onClick={() =>
            setSidebarOpen(
              false
            )
          }
          aria-label="Close navigation"
          tabIndex={
            sidebarOpen
              ? 0
              : -1
          }
        />

        <Sidebar
          isOpen={
            sidebarOpen
          }
          onClose={() =>
            setSidebarOpen(
              false
            )
          }
        />

        </>}
        <div className="app-shell-v2-content">

          {isAndroidPreview ? <header className="native-workspace-bar">
            <div className="native-workspace-leading">
              {activePage === "dashboard" ? <div className="native-wordmark"><span className="native-brand-mark">S</span><strong>StudyOS</strong></div>
                : <><button type="button" className="native-icon-button" aria-label="Go back" onClick={requestNativeBack}><ArrowLeft size={20} /></button><span className="native-workspace-title">{PAGE_LABELS[activePage]}</span></>}
            </div>
            {activePage === "dashboard" && <button type="button" className="native-icon-button" aria-label="Settings" onClick={() => navigate("/app/settings")}><SettingsIcon size={20} /></button>}
            {activePage === "focus" && <div id="native-focus-tools-slot" />}
            {activePage === "tasks" && <div id="native-task-tools-slot" />}
            {activePage === "progress" && <div id="native-progress-refresh-slot" />}
          </header> : <header className="app-shell-v2-mobile-bar">

            <button
              type="button"
              className="app-shell-v2-menu-button"
              onClick={() =>
                setSidebarOpen(
                  true
                )
              }
              aria-label="Open navigation"
              aria-expanded={
                sidebarOpen
              }
            >
              <Menu
                size={20}
              />
            </button>

            <div className="app-shell-v2-mobile-brand">

              <div className="app-shell-v2-mobile-logo">
                S
              </div>

              <strong>
                StudyOS
              </strong>

            </div>

            <span className="app-shell-v2-mobile-page">
              {PAGE_LABELS[
                activePage
              ]}
            </span>

          </header>}

          <main id="workspace-main" ref={mainRef} className="main-content app-shell-v2-main" tabIndex={-1} aria-label={PAGE_LABELS[activePage]}>

            {!isGuest && <NetworkNotice />}
            <WorkspaceFocusHost key={isGuest ? "guest" : firebaseUser?.uid || "unknown"} uid={isGuest ? null : firebaseUser?.uid} isGuest={isGuest} page={routePage} pathname={location.pathname} />
            <RecoveryBoundary key={location.pathname} scope="route">
              <Suspense fallback={<WorkspaceRouteLoading pathname={location.pathname} />}>
                <Outlet context={{ openOnboarding }} />
              </Suspense>
            </RecoveryBoundary>

          </main>

        </div>

        <MobileBottomNav
          onMore={() =>
            setSidebarOpen(
              true
            )
          }
        />

      </div>

      {tourOpen && !showGuestMigration && (
        isAndroidPreview ? <AndroidWorkspaceOnboarding isGuest={isGuest}
          onDismiss={() => closeOnboarding("dismissed")}
          onComplete={() => closeOnboarding("completed")} /> : <WorkspaceOnboarding isGuest={isGuest}
          onDismiss={() => closeOnboarding("dismissed")}
          onComplete={() => closeOnboarding("completed")} />
      )}

      {showGuestMigration && (
        <div className="delete-modal-overlay">

          <DialogSurface onDismiss={undefined} initialFocus=".settings-v2-secondary-button" aria-labelledby="guest-migration-heading"
            className="settings-v2-modal"
            onClick={(
              event
            ) =>
              event.stopPropagation()
            }
          >

            <div className="settings-v2-modal-icon settings-v2-modal-icon-neutral">

              <Cloud
                size={22}
              />

            </div>

            <h2 id="guest-migration-heading">
              Move your guest data?
            </h2>

            <p>
              StudyOS found{" "}

              <strong>
                {guestDataCount}
              </strong>{" "}

              {guestDataCount ===
              1
                ? "guest item"
                : "guest items"}{" "}

              saved in this browser.
            </p>

            <p>
              You can move them into
              your signed-in account
              or start with your
              account data as it is.
            </p>

            <p>
              Moving data adds the
              guest records to your
              account. Existing cloud
              data will not be
              deleted.
            </p>

            {migrationError && (
              <div className="settings-v2-notice settings-v2-notice-error">

                <div>

                  <strong>
                    Migration failed
                  </strong>

                  <span>
                    {migrationError}
                  </span>

                </div>

              </div>
            )}

            <div className="settings-v2-modal-actions">

              <button
                type="button"
                className="settings-v2-secondary-button"
                disabled={
                  migratingGuestData
                }
                onClick={
                  startFresh
                }
              >
                Start fresh
              </button>

              <button
                type="button"
                className="settings-v2-primary-button"
                disabled={
                  migratingGuestData
                }
                onClick={
                  moveGuestData
                }
              >
                {migratingGuestData
                  ? "Moving data..."
                  : "Move my data"}
              </button>

            </div>

            <p className="app-shell-v2-migration-note">
              “Start fresh” does not
              delete your guest data.
              It stays in this browser.
            </p>

          </DialogSurface>

        </div>
      )}
    </>
  );
}

export default StudyApp;