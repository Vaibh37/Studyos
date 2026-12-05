import { auth } from "../firebase";
import { applyTheme, readTheme, THEME_EVENT } from "../services/theme";
import RecoveryBoundary from "../components/RecoveryBoundary";
import DialogSurface from "../components/DialogSurface";
import { loadModuleWithDeadline } from "../services/deadline";
import { watchFocusTimerTitle } from "../services/focusTimerTitle";
import { onboardingKey, shouldOfferOnboarding, writeOnboarding } from "../services/onboarding";
import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  Cloud,
  Menu,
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
  hasGuestData,
  getGuestDataSnapshot,
} from "../services/guestMigrationData";

const PersistentFocus = lazy(() => loadWorkspacePage("study-rooms"));
const WorkspaceSearch = lazy(() => loadModuleWithDeadline(() => import("../components/WorkspaceSearch")));
function SearchLoading({ onClose, failed = false }) {
  return <div className="delete-modal-overlay"><DialogSurface className="settings-v2-modal" aria-label="Workspace search" onDismiss={onClose}>
    <p role="status">{failed ? "Search couldn't load. Reload and try again." : "Opening workspace search…"}</p>
    <button type="button" className="settings-v2-secondary-button" onClick={onClose}>Close</button>
  </DialogSurface></div>;
}
const WorkspaceOnboarding = lazy(() => loadModuleWithDeadline(() => import("../components/WorkspaceOnboarding")));

// A separate lifetime from the route error boundary: room presence and audio
// survive navigation, but inactive users never load or fetch Focus off-route.
function WorkspaceFocusHost({ uid, page, pathname }) {
  const [roomActive, setRoomActive] = useState(() => Boolean(uid && readRoomSelection(sessionStorage, uid)));
  const view = page === "focus" || page === "study-rooms" ? page : "background";
  if (view === "background" && !roomActive) return null;

  return <RecoveryBoundary scope="route" silent={view === "background"}>
    <Suspense fallback={view === "background" ? null : <WorkspaceRouteLoading pathname={pathname} />}>
      <PersistentFocus view={view} onRoomActive={setRoomActive} />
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
  "exam",
  "calendar",
  "focus",
  "progress",
  "leaderboard",
  "study-rooms",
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
  exam: "Exam Lab",

  calendar:
    "Calendar",

  focus:
    "Focus",

  progress:
    "Progress",

  leaderboard:
    "Leaderboard",

  "study-rooms": "Study Rooms",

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

  useEffect(() => scheduleWorkspaceWarmup(location.pathname), [location.pathname]);
  const mainRef = useRef(null);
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

  const [retainedFor, setRetainedFor] = useState(null);
  const migrationRetained = Boolean(firebaseUser && retainedFor === firebaseUser);

  // The automatic tour is restricted to a fresh workspace's first dashboard
  // entry. Wait for guest migration to settle so the dialogs never compete.
  const tourKey = onboardingKey(firebaseUser, isGuest);
  const [migrationChecked, setMigrationChecked] = useState(isGuest);
  const autoTourAllowed = useRef(true);
  const [tourOpen, setTourOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    function keyDown(event) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k" &&
          !event.defaultPrevented && !document.querySelector('[aria-modal="true"], dialog[open]')) {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    document.addEventListener("keydown", keyDown);
    return () => document.removeEventListener("keydown", keyDown);
  }, []);
  useEffect(() => { setSearchOpen(false); }, [isGuest, firebaseUser]);

  useEffect(() => {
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
          const hasData = await hasGuestData();
          if (cancelled) return;
          if (hasData) {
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

  // Display the persisted, account-scoped timer even on other app pages.
  useEffect(() => {
    const key = isGuest
      ? "studyos_active_focus_timer:guest"
      : firebaseUser?.uid
        ? "studyos_active_focus_timer:account:" + firebaseUser.uid
        : null;
    if (!key) return;
    return watchFocusTimerTitle(key);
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
            const snapshot =
              await getGuestDataSnapshot();

            if (
              cancelled
            ) {
              return;
            }

            const count =
              getSnapshotCount(
                snapshot
              );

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
        migratingGuestData || migrationRetained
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

        // Upload code is only needed after the user approves the migration.
        const { migrateGuestDataToAccount } = await loadModuleWithDeadline(() => import("../services/guestMigration"));
        const result = await migrateGuestDataToAccount({
          user: firebaseUser,
          clearAfterSuccess:
            true,
        });

        // An old workspace must not navigate or dismiss the new account’s UI.
        if (auth.currentUser !== firebaseUser) return;

        if (result.guestDataRetained) {
          // All approved uploads succeeded, but the local workspace changed.
          // Don't offer another import in the same dialog: it could duplicate
          // records that are already in this account.
          setRetainedFor(firebaseUser);
          setGuestDataSignature("");
          try {
            const current = await getGuestDataSnapshot();
            if (auth.currentUser !== firebaseUser) return;
            setGuestDataCount(getSnapshotCount(current));
            setGuestDataSignature(buildGuestSignature(current));
          } catch (error) {
            // A failed refresh does not undo a successful cloud copy.
            console.error("Could not refresh retained guest data:", error);
          }
          return;
        }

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
        if (auth.currentUser !== firebaseUser) return;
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
      <div className="app app-shell-v2">
        <a className="workspace-skip-link" href="#workspace-main"
          onClick={event => { event.preventDefault(); mainRef.current?.focus(); }}>
          Skip to main content
        </a>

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
          onSearch={() => { setSidebarOpen(false); setSearchOpen(true); }}
          isOpen={
            sidebarOpen
          }
          onClose={() =>
            setSidebarOpen(
              false
            )
          }
        />

        <div className="app-shell-v2-content">

          <header className="app-shell-v2-mobile-bar">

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

          </header>

          <main id="workspace-main" ref={mainRef} className="main-content app-shell-v2-main" tabIndex={-1} aria-label={PAGE_LABELS[activePage]}>

            {!isGuest && <NetworkNotice />}
            <WorkspaceFocusHost key={isGuest ? "guest" : firebaseUser?.uid || "unknown"} uid={isGuest ? null : firebaseUser?.uid} page={routePage} pathname={location.pathname} />
            <RecoveryBoundary key={location.pathname} scope="route">
              <Suspense fallback={<WorkspaceRouteLoading pathname={location.pathname} />}>
                <Outlet context={{ openOnboarding }} />
              </Suspense>
            </RecoveryBoundary>

          </main>

        </div>

        <MobileBottomNav
          onSearch={() => setSearchOpen(true)}
          onMore={() =>
            setSidebarOpen(
              true
            )
          }
        />

      </div>

      {searchOpen && !tourOpen && !showGuestMigration && (
        <RecoveryBoundary scope="route" fallback={() => <SearchLoading failed onClose={() => setSearchOpen(false)} />}>
          <Suspense fallback={<SearchLoading onClose={() => setSearchOpen(false)} />}>
            <WorkspaceSearch key={tourKey} guest={isGuest} user={firebaseUser} onClose={() => setSearchOpen(false)} />
          </Suspense>
        </RecoveryBoundary>
      )}

      {tourOpen && !showGuestMigration && (
        <RecoveryBoundary scope="route">
          <Suspense fallback={null}>
            <WorkspaceOnboarding isGuest={isGuest}
              onDismiss={() => closeOnboarding("dismissed")}
              onComplete={() => closeOnboarding("completed")} />
          </Suspense>
        </RecoveryBoundary>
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
              {migrationRetained ? "Cloud copy complete" : "Move your guest data?"}
            </h2>

            {migrationRetained ? (
              <div className="settings-v2-notice settings-v2-notice-success" role="status">
                <div>
                  <strong>Guest data kept in this browser</strong>
                  <span>
                    The uploaded snapshot is now in your account. Guest data changed
                    during the transfer, so StudyOS did not remove any local records.
                    Review your account before importing again to avoid duplicates.
                  </span>
                </div>
              </div>
            ) : <>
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

            </>}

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
                {migrationRetained ? "Continue to my account" : "Start fresh"}
              </button>

              {!migrationRetained && <button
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
              </button>}

            </div>

            {!migrationRetained && <p className="app-shell-v2-migration-note">
              “Start fresh” does not
              delete your guest data.
              It stays in this browser.
            </p>}

          </DialogSurface>

        </div>
      )}
    </>
  );
}

export default StudyApp;