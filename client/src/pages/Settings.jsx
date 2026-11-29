import { hasNativeFocus } from "../services/nativeFocus";
import { hasNativeDevice, callDevice } from "../services/nativeDevice";
import AndroidDeviceSettings, { NativeReminderSettings } from "../components/AndroidDeviceSettings";
import { AndroidPermissionSettings } from "../components/AndroidPermissionSetup";
import { scrollWorkspaceToTop } from "../services/workspaceScroll";
import { clearDecks, exportDecks, restoreDecks } from "../services/flashcards";
import { applyTheme, readTheme, saveTheme, ILLUSTRATED_THEMES } from "../services/theme";
import { readProfileName, writeProfileName, clearProfileName } from "../services/profileName";
import { noteDrafts, GUEST_DRAFT_SCOPE } from "../services/noteDrafts";
import { withDeadline } from "../services/deadline";
import DialogSurface from "../components/DialogSurface";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useSearchParams } from "react-router";
import {
  BadgeCheck,
  Bell,
  BookOpen,
  CalendarDays,
  Coffee,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileText,
  HardDrive,
  ListChecks,
  LogOut,
  Moon,
  Cloud,
  CloudRain,
  Palette,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Sun,
  Star,
  Target,
  Timer,
  Trophy,
  Trash2,
  Upload,
  UserRound,
  XCircle,
} from "../components/icons";

import { useAuth } from "../context/AuthContext";
import apiRequest, { API_URL, nativeSyncStatus, clearNativeStudyData, readStudyData } from "../services/api";
import {
  createLocalId,
  localDb,
} from "../services/localDb";

import {
  createCalendarEvent,
  getCalendarEvents,
} from "../services/calendarData";

import {
  createStudySession,
  getStudySessions,
} from "../services/studySessionData";

import LeaderboardSettings from "../components/LeaderboardSettings";
import DeleteAccountSettings from "../components/DeleteAccountSettings";
import StudySelect from "../components/StudySelect";

import "./Settings.mobile.css";

// =========================================================
// LOCAL PREFERENCES
// =========================================================

const PREFERENCE_KEYS = [
  "studyos_name",
  "studyos_theme",
  "studyos_study_goal",
  "studyos_priority",
  "studyos_study_reminders",
  "studyos_deadline_reminders",
  "studyos_focus_duration",
  "studyos_startup_page",
];

// =========================================================
// STARTUP PAGES
// =========================================================

const VALID_STARTUP_PAGES = [
  "dashboard",
  "tasks",
  "subjects",
  "notes",
  "calendar",
  "focus",
  "progress",
  "leaderboard",
  "settings",
];

const STARTUP_PAGE_OPTIONS = [
  {
    value: "dashboard",
    label: "Dashboard",
  },
  {
    value: "tasks",
    label: "Tasks",
  },
  {
    value: "subjects",
    label: "Subjects",
  },
  {
    value: "notes",
    label: "Notes",
  },
  {
    value: "calendar",
    label: "Calendar",
  },
  {
    value: "focus",
    label: "Focus",
  },
  {
    value: "progress",
    label: "Progress",
  },
  {
    value: "leaderboard",
    label: "Leaderboard",
  },
  {
    value: "settings",
    label: "Settings",
  },
];

// =========================================================
// SETTINGS
// =========================================================

function Settings() {
  const { openOnboarding } = useOutletContext();
  const {
    firebaseUser,
    isAuthenticated,
    isGuest,
    logout,
  } = useAuth();

  // =======================================================
  // ACCOUNT
  // =======================================================

  const [
    loggingOut,
    setLoggingOut,
  ] = useState(false);

  // =======================================================
  // PROFILE
  // =======================================================

  const [
    name,
    setName,
  ] = useState(() => readProfileName(localStorage, firebaseUser, isGuest));

  // =======================================================
  // APPEARANCE
  // =======================================================

  const [
    theme,
    setTheme,
  ] = useState(readTheme);

  // =======================================================
  // STUDY PREFERENCES
  // =======================================================

  const [
    dailyGoalHours,
    setDailyGoalHours,
  ] = useState(() => {
    const stored =
      Number(
        localStorage.getItem(
          "studyos_study_goal"
        )
      );

    return (
      Number.isFinite(
        stored
      ) &&
      stored > 0
        ? stored
        : 2
    );
  });

  const [
    focusDuration,
    setFocusDuration,
  ] = useState(() => {
    const stored =
      Number(
        localStorage.getItem(
          "studyos_focus_duration"
        )
      );

    return (
      Number.isFinite(
        stored
      ) &&
      stored >= 1 &&
      stored <= 720
        ? Math.round(
            stored
          )
        : 50
    );
  });

  const [
    startupPage,
    setStartupPage,
  ] = useState(() => {
    const stored =
      localStorage.getItem(
        "studyos_startup_page"
      );

    return VALID_STARTUP_PAGES.includes(
      stored
    )
      ? stored
      : "dashboard";
  });

  // =======================================================
  // STATUS
  // =======================================================

  const [
    saved,
    setSaved,
  ] = useState(false);

  const [
    message,
    setMessage,
  ] = useState("");

  const [
    error,
    setError,
  ] = useState("");

  const [
    backendStatus,
    setBackendStatus,
  ] = useState(
    "checking"
  );

  const [
    checkingStatus,
    setCheckingStatus,
  ] = useState(false);

  const [
    dataCounts,
    setDataCounts,
  ] = useState({
    tasks: 0,
    subjects: 0,
    notes: 0,
    events: 0,
    sessions: 0,
  });

  // =======================================================
  // NOTIFICATIONS
  // =======================================================

  const getNotificationStatus =
    () => {
      if (
        !(
          "Notification"
          in window
        )
      ) {
        return "unsupported";
      }

      return Notification.permission;
    };

  const [
    notificationStatus,
    setNotificationStatus,
  ] = useState(
    getNotificationStatus
  );

  // =======================================================
  // BACKUP
  // =======================================================

  const fileInputRef =
    useRef(null);

  const [
    exporting,
    setExporting,
  ] = useState(false);

  const [
    importing,
    setImporting,
  ] = useState(false);

  const [
    pendingBackup,
    setPendingBackup,
  ] = useState(null);

  const [
    showImportModal,
    setShowImportModal,
  ] = useState(false);

  // =======================================================
  // RESET
  // =======================================================

  const [
    showResetModal,
    setShowResetModal,
  ] = useState(false);

  // =======================================================
  // DELETE ALL
  // =======================================================

  const [
    showDeleteAllModal,
    setShowDeleteAllModal,
  ] = useState(false);

  const [
    deleteText,
    setDeleteText,
  ] = useState("");

  const [
    deletingAll,
    setDeletingAll,
  ] = useState(false);

  // =======================================================
  // SETTINGS SECTION
  // =======================================================

  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [isCompact, setIsCompact] = useState(
    () => window.matchMedia("(max-width: 900px)").matches
  );
  const headingRef = useRef(null);
  const sectionListRef = useRef(null);
  const previousMobileSection = useRef(null);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");
    const sync = () => setIsCompact(query.matches);
    query.addEventListener("change", sync);
    sync();
    return () => query.removeEventListener("change", sync);
  }, []);

  // =======================================================
  // MESSAGE HELPERS
  // =======================================================

  const showSuccessMessage =
    (
      text
    ) => {
      setError("");
      setMessage(text);

      window.setTimeout(
        () => {
          setMessage("");
        },
        3000
      );
    };

  const showErrorMessage =
    (
      text
    ) => {
      setMessage("");
      setError(text);
    };

  // =======================================================
  // AUTH PROVIDER
  // =======================================================

  const getAuthProviderLabel =
    () => {
      const providerId =
        firebaseUser
          ?.providerData
          ?.[0]
          ?.providerId;

      if (
        providerId ===
        "google.com"
      ) {
        return "Google";
      }

      if (
        providerId ===
        "twitter.com"
      ) {
        return "X";
      }

      if (
        providerId ===
        "password"
      ) {
        return "Email & Password";
      }

      return isAuthenticated
        ? "Firebase"
        : "Guest";
    };

  // =======================================================
  // LOGOUT
  // =======================================================

  const handleLogout =
    async () => {
      if (
        loggingOut
      ) {
        return;
      }

      if (noteDrafts.hasUnsaved(isGuest ? GUEST_DRAFT_SCOPE : firebaseUser)) {
        showErrorMessage("You have an unsaved note draft. Save or discard it in Notes before signing out.");
        return;
      }

      try {
        setLoggingOut(
          true
        );

        setError("");
        setMessage("");

        await logout();
      } catch (
        logoutError
      ) {
        console.error(
          "Logout failed:",
          logoutError
        );

        showErrorMessage(
          "Couldn't sign out. Please try again."
        );
      } finally {
        setLoggingOut(
          false
        );
      }
    };

  // =======================================================
  // FIREBASE DISPLAY NAME
  // =======================================================

  useEffect(() => {
    setName(readProfileName(localStorage, firebaseUser, isGuest));
  }, [firebaseUser?.uid, firebaseUser?.displayName, isGuest]);

  // =======================================================
  // THEME
  // =======================================================

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const changeTheme =
    (
      newTheme
    ) => {
      setTheme(
        newTheme
      );

      saveTheme(newTheme);

      showSuccessMessage(
        `Switched to ${newTheme} theme`
      );
    };

  // =======================================================
  // SAVE PROFILE
  // =======================================================

  const saveProfile =
    (
      event
    ) => {
      event.preventDefault();

      const cleanName =
        name.trim();

      writeProfileName(localStorage, firebaseUser, isGuest, cleanName);

      setName(
        cleanName
      );

      window.dispatchEvent(
        new Event(
          "studyos-name-updated"
        )
      );

      setSaved(
        true
      );

      showSuccessMessage(
        "Profile saved successfully"
      );

      window.setTimeout(
        () => {
          setSaved(
            false
          );
        },
        2000
      );
    };

  // =======================================================
  // STARTUP PAGE
  // =======================================================

  const changeStartupPage =
    (
      page
    ) => {
      if (
        !VALID_STARTUP_PAGES.includes(
          page
        )
      ) {
        return;
      }

      setStartupPage(
        page
      );

      localStorage.setItem(
        "studyos_startup_page",
        page
      );

      window.dispatchEvent(
        new Event(
          "studyos-preferences-updated"
        )
      );

      showSuccessMessage(
        "Startup page saved"
      );
    };

  // =======================================================
  // STUDY SETTINGS
  // =======================================================

  const saveStudyPreferences =
    (
      event
    ) => {
      event.preventDefault();

      const goal =
        Number(
          dailyGoalHours
        );

      const duration =
        Number(
          focusDuration
        );

      if (
        !Number.isFinite(
          goal
        ) ||
        goal < 0.25 ||
        goal > 24
      ) {
        showErrorMessage(
          "Daily study goal must be between 0.25 and 24 hours."
        );

        return;
      }

      if (
        !Number.isFinite(
          duration
        ) ||
        duration < 1 ||
        duration > 720
      ) {
        showErrorMessage(
          "Default Focus duration must be between 1 and 720 minutes."
        );

        return;
      }

      const cleanGoal =
        Math.round(
          goal * 100
        ) /
        100;

      const cleanDuration =
        Math.round(
          duration
        );

      setDailyGoalHours(
        cleanGoal
      );

      setFocusDuration(
        cleanDuration
      );

      localStorage.setItem(
        "studyos_study_goal",
        String(
          cleanGoal
        )
      );

      localStorage.setItem(
        "studyos_focus_duration",
        String(
          cleanDuration
        )
      );

      window.dispatchEvent(
        new Event(
          "studyos-focus-settings-updated"
        )
      );

      window.dispatchEvent(
        new Event(
          "studyos-preferences-updated"
        )
      );

      showSuccessMessage(
        "Study preferences saved"
      );
    };

  // =======================================================
  // DATA READERS
  // =======================================================

  const getTasksData =
    async () => {
      return isGuest
        ? localDb.getAll(
            "tasks"
          )
        : apiRequest(
            "/api/tasks"
          );
    };

  const getSubjectsData =
    async () => {
      return isGuest
        ? localDb.getAll(
            "subjects"
          )
        : apiRequest(
            "/api/subjects"
          );
    };

  const getNotesData =
    async () => {
      return isGuest
        ? localDb.getAll(
            "notes"
          )
        : apiRequest(
            "/api/notes"
          );
    };

  const getEventsData =
    async () => {
      return getCalendarEvents(
        isGuest
      );
    };

  const getSessionsData =
    async () => {
      return getStudySessions(
        isGuest
      );
    };

  const getAllStudyData =
    async () => {
      const [
        tasks,
        subjects,
        notes,
        events,
        studySessions,
      ] =
        await Promise.all([
          getTasksData(),
          getSubjectsData(),
          getNotesData(),
          getEventsData(),
          getSessionsData(),
        ]);

      return {
        tasks:
          Array.isArray(
            tasks
          )
            ? tasks
            : [],

        subjects:
          Array.isArray(
            subjects
          )
            ? subjects
            : [],

        notes:
          Array.isArray(
            notes
          )
            ? notes
            : [],

        events:
          Array.isArray(
            events
          )
            ? events
            : [],

        studySessions:
          Array.isArray(
            studySessions
          )
            ? studySessions
            : [],
      };
    };

  // =======================================================
  // GLOBAL DATA EVENTS
  // =======================================================

  const dispatchStudyDataUpdated =
    () => {
      [
        "studyos-tasks-updated",
        "studyos-subjects-updated",
        "studyos-notes-updated",
        "studyos-events-updated",
        "studyos-sessions-updated",
      ].forEach(
        (
          eventName
        ) => {
          window.dispatchEvent(
            new Event(
              eventName
            )
          );
        }
      );
    };

  // =======================================================
  // SYSTEM STATUS
  // =======================================================

  const refreshSystemStatus =
    async (
      showMessage = false
    ) => {
      try {
        setCheckingStatus(
          true
        );

        const healthResponse =
          await withDeadline(signal => fetch(`${API_URL}/api/health`, { signal }), { timeoutMs: 30_000 });

        if (
          !healthResponse.ok
        ) {
          throw new Error(
            "Backend health check failed"
          );
        }

        setBackendStatus(
          "online"
        );

        const {
          tasks,
          subjects,
          notes,
          events,
          studySessions,
        } =
          await getAllStudyData();

        setDataCounts({
          tasks:
            tasks.length,

          subjects:
            subjects.length,

          notes:
            notes.length,

          events:
            events.length,

          sessions:
            studySessions.length,
        });

        if (
          showMessage
        ) {
          showSuccessMessage(
            "System status refreshed"
          );
        }
      } catch (
        statusError
      ) {
        console.error(
          "System status error:",
          statusError
        );

        setBackendStatus(
          "offline"
        );

        if (
          showMessage
        ) {
          showErrorMessage(
            "StudyOS backend appears to be offline."
          );
        }
      } finally {
        setCheckingStatus(
          false
        );
      }
    };

  useEffect(() => {
    refreshSystemStatus(
      false
    );
  }, [
    isGuest,
  ]);

  // =======================================================
  // NOTIFICATION PERMISSION
  // =======================================================

  const requestNotificationPermission =
    async () => {
      if (
        !(
          "Notification"
          in window
        )
      ) {
        setNotificationStatus(
          "unsupported"
        );

        showErrorMessage(
          "This browser does not support notifications."
        );

        return;
      }

      try {
        const permission =
          await Notification
            .requestPermission();

        setNotificationStatus(
          permission
        );

        if (
          permission ===
          "granted"
        ) {
          showSuccessMessage(
            "Browser notifications enabled"
          );
        } else if (
          permission ===
          "denied"
        ) {
          showErrorMessage(
            "Notification permission was denied. You can change it from your browser site settings."
          );
        }
      } catch (
        notificationError
      ) {
        console.error(
          notificationError
        );

        showErrorMessage(
          "Couldn't request notification permission."
        );
      }
    };

  // =======================================================
  // TEST NOTIFICATION
  // =======================================================

  const testNotification =
    () => {
      if (
        !(
          "Notification"
          in window
        ) ||
        Notification.permission !==
          "granted"
      ) {
        showErrorMessage(
          "Enable browser notifications first."
        );

        return;
      }

      try {
        new Notification(
          "StudyOS",
          {
            body:
              "Notifications are working correctly.",
          }
        );

        showSuccessMessage(
          "Test notification sent"
        );
      } catch (
        notificationError
      ) {
        console.error(
          notificationError
        );

        showErrorMessage(
          "Couldn't send the test notification."
        );
      }
    };

  // =======================================================
  // EXPORT BACKUP
  // =======================================================

  const exportBackup =
    async () => {
      try {
        setExporting(
          true
        );

        setError("");
        setMessage("");

        const {
          tasks,
          subjects,
          notes,
          events,
          studySessions,
        } =
          await (hasNativeDevice()&&!isGuest ? Promise.all(["tasks","subjects","notes","events"].map(async key=>[key,await readStudyData("/api/"+key)]).concat([getStudySessions(false,{cache:true}).then(rows=>["studySessions",rows])])).then(Object.fromEntries) : getAllStudyData());

        const preferences = {};

        PREFERENCE_KEYS.forEach(
          (
            key
          ) => {
            const value = key === "studyos_name"
              ? readProfileName(localStorage, firebaseUser, isGuest)
              : localStorage.getItem(key);

            if (
              value !==
              null
            ) {
              preferences[
                key
              ] =
                value;
            }
          }
        );

        const flashcardDecks = await exportDecks(isGuest);

        const backup = {
          app:
            "StudyOS",

          version:
            2,

          exportedAt:
            new Date()
              .toISOString(),

          preferences,

          data: {
            tasks,
            subjects,
            notes,
            events,
            studySessions,
            flashcardDecks,
          },
        };

        if(hasNativeDevice()){await callDevice("saveBackup",{name:"studyos-backup-"+new Date().toISOString().slice(0,10)+".json",text:JSON.stringify(backup,null,2)});showSuccessMessage("StudyOS backup exported");return;}
        const blob =
          new Blob(
            [
              JSON.stringify(
                backup,
                null,
                2
              ),
            ],
            {
              type:
                "application/json",
            }
          );

        const url =
          URL.createObjectURL(
            blob
          );

        const link =
          document.createElement(
            "a"
          );

        const date =
          new Date()
            .toISOString()
            .slice(
              0,
              10
            );

        link.href =
          url;

        link.download =
          `studyos-backup-${date}.json`;

        document.body.appendChild(
          link
        );

        link.click();

        link.remove();

        URL.revokeObjectURL(
          url
        );

        showSuccessMessage(
          "StudyOS backup exported"
        );
      } catch (
        backupError
      ) {
        console.error(
          "Backup export failed:",
          backupError
        );

        showErrorMessage(
          "Couldn't export your StudyOS backup."
        );
      } finally {
        setExporting(
          false
        );
      }
    };

  // =======================================================
  // READ BACKUP
  // =======================================================

  const handleBackupFile =
    async (
      event
    ) => {
      const file =
        event.target
          .files?.[0];

      event.target.value =
        "";

      if (
        !file
      ) {
        return;
      }

      try {
        const backup =
          JSON.parse(
            await file.text()
          );

        if (
          backup?.app !==
            "StudyOS" ||
          !backup?.data
        ) {
          throw new Error(
            "This is not a valid StudyOS backup."
          );
        }

        setPendingBackup(
          backup
        );

        setShowImportModal(
          true
        );

        setError("");
        setMessage("");
      } catch (
        fileError
      ) {
        console.error(
          "Backup read error:",
          fileError
        );

        showErrorMessage(
          fileError.message ||
            "Invalid backup file."
        );
      }
    };

  // =======================================================
  // IMPORT BACKUP
  // =======================================================

  const importBackup =
    async () => {
      if (
        !pendingBackup
      ) {
        return;
      }

      try {
        setImporting(
          true
        );

        setError("");
        setMessage("");

        const {
          tasks = [],
          subjects = [],
          notes = [],
          events = [],
          studySessions = [],
          flashcardDecks = [],
        } =
          pendingBackup.data;

        const subjectIdMap =
          new Map();

        // =================================================
        // SUBJECTS
        // =================================================

        for (
          const subject
          of subjects
        ) {
          const subjectData = {
            name:
              subject.name ||
              "Untitled Subject",

            code:
              subject.code ||
              "",

            description:
              subject.description ||
              "",

            color:
              subject.color ||
              "#6366f1",
          };

          let createdSubject;

          if (
            isGuest
          ) {
            const now =
              new Date()
                .toISOString();

            createdSubject = {
              _id:
                createLocalId(),

              ...subjectData,

              createdAt:
                now,

              updatedAt:
                now,
            };

            await localDb.put(
              "subjects",
              createdSubject
            );
          } else {
            createdSubject =
              await apiRequest(
                "/api/subjects",
                {
                  method:
                    "POST",

                  body:
                    JSON.stringify(
                      subjectData
                    ),
                }
              );
          }

          if (
            subject?._id &&
            createdSubject?._id
          ) {
            subjectIdMap.set(
              String(
                subject._id
              ),
              createdSubject._id
            );
          }
        }

        // =================================================
        // NOTES
        // =================================================

        for (
          const note
          of notes
        ) {
          const mappedSubjectId =
            note.subjectId
              ? subjectIdMap.get(
                  String(
                    note.subjectId
                  )
                ) ||
                null
              : null;

          const noteData = {
            title:
              note.title ||
              "Untitled Note",

            content:
              note.content ||
              "",

            subjectId:
              mappedSubjectId,

            subjectName:
              mappedSubjectId
                ? note.subjectName ||
                  ""
                : "",

            pinned:
              Boolean(
                note.pinned
              ),
          };

          if (
            isGuest
          ) {
            const now =
              new Date()
                .toISOString();

            await localDb.put(
              "notes",
              {
                _id:
                  createLocalId(),

                ...noteData,

                createdAt:
                  now,

                updatedAt:
                  now,
              }
            );
          } else {
            await apiRequest(
              "/api/notes",
              {
                method:
                  "POST",

                body:
                  JSON.stringify({
                    title:
                      noteData.title,

                    content:
                      noteData.content,

                    subjectId:
                      noteData.subjectId,

                    pinned:
                      noteData.pinned,
                  }),
              }
            );
          }
        }

        // =================================================
        // EVENTS
        // =================================================

        for (
          const calendarEvent
          of events
        ) {
          await createCalendarEvent(
            isGuest,
            {
              title:
                calendarEvent.title ||
                "Untitled Event",

              date:
                calendarEvent.date,

              type:
                calendarEvent.type ||
                "other",
            }
          );
        }

        // =================================================
        // TASKS
        // =================================================

        for (
          const task
          of tasks
        ) {
          const mappedSubjectId =
            task.subjectId
              ? subjectIdMap.get(
                  String(
                    task.subjectId
                  )
                ) ||
                null
              : null;

          const taskData = {
            title:
              task.title ||
              "Untitled Task",

            subjectId:
              mappedSubjectId,

            subjectName:
              mappedSubjectId
                ? task.subjectName ||
                  ""
                : "",

            priority:
              [
                "low",
                "medium",
                "high",
              ].includes(
                task.priority
              )
                ? task.priority
                : "medium",

            dueDate:
              task.dueDate ||
              null,

            dueTime:
              task.dueTime ||
              "",

            completed:
              Boolean(
                task.completed
              ),

            completedAt:
              task.completed
                ? task.completedAt ||
                  null
                : null,
          };

          if (
            isGuest
          ) {
            const now =
              new Date()
                .toISOString();

            await localDb.put(
              "tasks",
              {
                _id:
                  createLocalId(),

                ...taskData,

                createdAt:
                  now,

                updatedAt:
                  now,
              }
            );
          } else {
            const createdTask =
              await apiRequest(
                "/api/tasks",
                {
                  method:
                    "POST",

                  body:
                    JSON.stringify({
                      title:
                        taskData.title,

                      subjectId:
                        taskData.subjectId,

                      priority:
                        taskData.priority,

                      dueDate:
                        taskData.dueDate,

                      dueTime:
                        taskData.dueTime,
                    }),
                }
              );

            if (
              taskData.completed
            ) {
              await apiRequest(
                `/api/tasks/${createdTask._id}`,
                {
                  method:
                    "PATCH",

                  body:
                    JSON.stringify({
                      completed:
                        true,
                    }),
                }
              );
            }
          }
        }

        // =================================================
        // STUDY SESSIONS
        // =================================================

        for (
          const session
          of studySessions
        ) {
          const mappedSubjectId =
            session.subjectId
              ? subjectIdMap.get(
                  String(
                    session.subjectId
                  )
                ) ||
                null
              : null;

          await createStudySession(
            isGuest,
            {
              subjectId:
                mappedSubjectId,

              subjectName:
                session.subjectName ||
                "General Study",

              plannedMinutes:
                Number(
                  session.plannedMinutes
                ) ||
                1,

              durationSeconds:
                Number(
                  session.durationSeconds
                ) ||
                1,

              startedAt:
                session.startedAt,

              endedAt:
                session.endedAt,
              ...(hasNativeDevice() && session.personal ? {runId:"personal-"+createLocalId()} : {}),
            }
          );
        }

        if (flashcardDecks.length) await restoreDecks(isGuest, flashcardDecks);

        // =================================================
        // PREFERENCES
        // =================================================

        if (
          pendingBackup
            .preferences &&
          typeof pendingBackup
            .preferences ===
            "object"
        ) {
          Object.entries(
            pendingBackup
              .preferences
          ).forEach(
            ([
              key,
              value,
            ]) => {
              if (
                PREFERENCE_KEYS.includes(
                  key
                )
              ) {
                if (key === "studyos_name") {
                  writeProfileName(localStorage, firebaseUser, isGuest, value);
                } else {
                  localStorage.setItem(key, String(value));
                }
              }
            }
          );

          setName(readProfileName(localStorage, firebaseUser, isGuest));

          setTheme(readTheme());

          const importedGoal =
            Number(
              localStorage.getItem(
                "studyos_study_goal"
              )
            );

          setDailyGoalHours(
            Number.isFinite(
              importedGoal
            ) &&
            importedGoal > 0
              ? importedGoal
              : 2
          );

          const importedFocusDuration =
            Number(
              localStorage.getItem(
                "studyos_focus_duration"
              )
            );

          setFocusDuration(
            Number.isFinite(
              importedFocusDuration
            ) &&
            importedFocusDuration >=
              1 &&
            importedFocusDuration <=
              720
              ? Math.round(
                  importedFocusDuration
                )
              : 50
          );

          const importedStartup =
            localStorage.getItem(
              "studyos_startup_page"
            );

          setStartupPage(
            VALID_STARTUP_PAGES.includes(
              importedStartup
            )
              ? importedStartup
              : "dashboard"
          );

          window.dispatchEvent(
            new Event(
              "studyos-name-updated"
            )
          );

          window.dispatchEvent(
            new Event(
              "studyos-theme-updated"
            )
          );

          window.dispatchEvent(
            new Event(
              "studyos-focus-settings-updated"
            )
          );

          window.dispatchEvent(
            new Event(
              "studyos-preferences-updated"
            )
          );
        }

        dispatchStudyDataUpdated();

        setShowImportModal(
          false
        );

        setPendingBackup(
          null
        );

        await refreshSystemStatus(
          false
        );

        showSuccessMessage(
          "Backup imported successfully"
        );
      } catch (
        importError
      ) {
        console.error(
          "Import failed:",
          importError
        );

        showErrorMessage(
          importError.message ||
            "Backup import failed."
        );
      } finally {
        setImporting(
          false
        );
      }
    };

  // =======================================================
  // DIAGNOSTICS
  // =======================================================

  const copyDiagnostics =
    async () => {
      const diagnostics = {
        app:
          "StudyOS",

        mode:
          isGuest
            ? "guest"
            : "account",

        timestamp:
          new Date()
            .toISOString(),

        backend:
          backendStatus,

        api:
          API_URL,

        notificationPermission:
          notificationStatus,

        theme,

        preferences: {
          dailyGoalHours,
          focusDuration,
          startupPage,
        },

        data:
          dataCounts,

        browser:
          navigator.userAgent,
      };

      try {
        await navigator
          .clipboard
          .writeText(
            JSON.stringify(
              diagnostics,
              null,
              2
            )
          );

        showSuccessMessage(
          "Diagnostics copied"
        );
      } catch (
        clipboardError
      ) {
        console.error(
          clipboardError
        );

        showErrorMessage(
          "Couldn't copy diagnostics."
        );
      }
    };

  // =======================================================
  // RESET PREFERENCES
  // =======================================================

  const resetPreferences =
    () => {
      PREFERENCE_KEYS.forEach(
        (
          key
        ) => {
          if (key === "studyos_name") {
            clearProfileName(localStorage, firebaseUser, isGuest);
          } else {
            localStorage.removeItem(key);
          }
        }
      );

      setName(readProfileName(localStorage, firebaseUser, isGuest));
      setTheme("dark");

      setDailyGoalHours(
        2
      );

      setFocusDuration(
        50
      );

      setStartupPage(
        "dashboard"
      );

      applyTheme("dark");

      window.dispatchEvent(
        new Event(
          "studyos-name-updated"
        )
      );

      window.dispatchEvent(
        new Event(
          "studyos-theme-updated"
        )
      );

      window.dispatchEvent(
        new Event(
          "studyos-focus-settings-updated"
        )
      );

      window.dispatchEvent(
        new Event(
          "studyos-preferences-updated"
        )
      );

      setShowResetModal(
        false
      );

      showSuccessMessage(
        "Preferences reset"
      );
    };

  // =======================================================
  // DELETE COLLECTION
  // =======================================================

  const deleteCollection =
    async (
      endpoint,
      storeName
    ) => {
      if (
        isGuest
      ) {
        await localDb.clear(
          storeName
        );

        return;
      }

      if (
        endpoint ===
        "study-sessions"
      ) {
        await apiRequest(
          "/api/study-sessions",
          {
            method:
              "DELETE",
          }
        );

        return;
      }

      const items =
        await apiRequest(
          `/api/${endpoint}`
        );

      if (
        !Array.isArray(
          items
        )
      ) {
        return;
      }

      for (
        const item
        of items
      ) {
        await apiRequest(
          `/api/${endpoint}/${item._id}`,
          {
            method:
              "DELETE",
          }
        );
      }
    };

  // =======================================================
  // DELETE ALL
  // =======================================================

  const deleteAllStudyData =
    async () => {
      if (
        deleteText !==
        "DELETE"
      ) {
        return;
      }

      try {
        setDeletingAll(
          true
        );
        const offline=nativeSyncStatus();
        if(!isGuest && (offline.syncing || offline.pending || offline.blocked.length)) {
          throw Error("Resolve pending Android offline changes before deleting all study data.");
        }

        await Promise.all([
          clearDecks(isGuest),
          deleteCollection(
            "tasks",
            "tasks"
          ),

          deleteCollection(
            "subjects",
            "subjects"
          ),

          deleteCollection(
            "notes",
            "notes"
          ).then(() => noteDrafts.clear(isGuest ? GUEST_DRAFT_SCOPE : firebaseUser)),

          deleteCollection(
            "events",
            "events"
          ),

          deleteCollection(
            "study-sessions",
            "studySessions"
          ),
        ]);

        if(!isGuest) clearNativeStudyData(firebaseUser?.uid);
        dispatchStudyDataUpdated();

        setShowDeleteAllModal(
          false
        );

        setDeleteText("");

        await refreshSystemStatus(
          false
        );

        showSuccessMessage(
          isGuest
            ? "All guest StudyOS data deleted"
            : "All account StudyOS data deleted"
        );
      } catch (
        deleteError
      ) {
        console.error(
          "Delete all failed:",
          deleteError
        );

        showErrorMessage(
          "Couldn't delete all data. Some records may still remain."
        );
      } finally {
        setDeletingAll(
          false
        );
      }
    };

  // =======================================================
  // NOTIFICATION LABEL
  // =======================================================

  const getNotificationLabel =
    () => {
      if (
        notificationStatus ===
        "granted"
      ) {
        return "Enabled";
      }

      if (
        notificationStatus ===
        "denied"
      ) {
        return "Blocked";
      }

      if (
        notificationStatus ===
        "unsupported"
      ) {
        return "Unsupported";
      }

      return "Not enabled";
    };

  // =======================================================
  // COUNTS
  // =======================================================

  const totalStoredItems =
    dataCounts.tasks +
    dataCounts.subjects +
    dataCounts.notes +
    dataCounts.events +
    dataCounts.sessions;

  // =======================================================
  // SETTINGS SECTIONS
  // =======================================================

  const settingsSections = [
    {
      id:
        "account",

      label:
        "Account",

      description:
        "Identity and sign out",

      icon:
        BadgeCheck,
    },

    {
      id:
        "general",

      label:
        "General",

      description:
        "Profile and overview",

      icon:
        UserRound,
    },

    {
      id:
        "appearance",

      label:
        "Appearance",

      description:
        "Theme and interface",

      icon:
        Palette,
    },

    {
      id:
        "focus",

      label:
        "Focus & Goals",

      description:
        "Study targets and timer",

      icon:
        Target,
    },

    {
      id:
        "leaderboard",

      label:
        "Leaderboard",

      description:
        "Competition and privacy",

      icon:
        Trophy,
    },

    {
      id:
        "notifications",

      label:
        "Notifications",

      description:
        hasNativeDevice() ? "Permissions and study reminders" : "Browser alerts",

      icon:
        Bell,
    },

    ...(hasNativeDevice() ? [{id:"android", label:"Android", description:"Device lock, audio and offline sync", icon:HardDrive}] : []),
    {
      id:
        "data",

      label:
        "Data & Backup",

      description:
        "Storage and restore",

      icon:
        Database,
    },

    {
      id:
        "system",

      label:
        "System",

      description:
        "API and diagnostics",

      icon:
        Server,
    },

    {
      id:
        "danger",

      label:
        "Danger Zone",

      description:
        "Reset and deletion",

      icon:
        ShieldAlert,
    },
  ];

  const requestedSection = settingsSections.find(
    section => section.id === searchParams.get("section")
  );
  const activeSectionMeta = requestedSection || settingsSections[0];
  const activeSection = activeSectionMeta.id;
  const ActiveSectionIcon = activeSectionMeta.icon;
  const mobileDetail = isCompact && Boolean(requestedSection);
  const mobileSectionId = mobileDetail ? activeSection : null;

  function openSettingsSection(sectionId) {
    if (!isCompact && sectionId === activeSection) return;
    const next = new URLSearchParams(searchParams);
    next.set("section", sectionId);
    setSearchParams(next, {
      // Desktop retains a single settings history entry; phones push a detail
      // entry so the system/browser Back button returns to the menu.
      replace: !isCompact,
      state: isCompact
        ? { ...location.state, settingsMenuEntry: true }
        : location.state,
    });
  }

  function returnToSettings() {
    if (location.state?.settingsMenuEntry) {
      navigate(-1);
      return;
    }

    // A directly opened section URL has no guaranteed menu entry before it.
    const next = new URLSearchParams(searchParams);
    next.delete("section");
    setSearchParams(next, { replace: true });
  }

  useEffect(() => {
    const previous = previousMobileSection.current;
    previousMobileSection.current = mobileSectionId;
    if (!isCompact || previous === mobileSectionId) return;

    // Move keyboard focus with the mobile navigation, including browser Back.
    const frame = requestAnimationFrame(() => {
      scrollWorkspaceToTop("instant");
      if (mobileSectionId) {
        headingRef.current?.focus({ preventScroll: true });
      } else if (previous) {
        sectionListRef.current
          ?.querySelector(`[data-section="${previous}"]`)
          ?.focus({ preventScroll: true });
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [isCompact, mobileSectionId]);

  // =======================================================
  // UI
  // =======================================================

  return (
    <div className={`dashboard settings-page settings-v2-page settings-clean${mobileDetail ? " settings-mobile-detail" : ""}`}>

      {/* ===================================================
          HEADER
      =================================================== */}

      <header className="dashboard-header settings-v2-header">

        <div className="settings-v2-header-copy">
          {mobileDetail && (
            <button
              type="button"
              className="settings-v2-mobile-back"
              aria-label="Back to Settings"
              onClick={returnToSettings}
            >
              <ChevronLeft size={20} aria-hidden="true" />
              Settings
            </button>
          )}

          <h1 ref={headingRef} tabIndex={-1}>
            {mobileDetail ? activeSectionMeta.label : "Settings"}
          </h1>

          <p>
            {mobileDetail
              ? activeSectionMeta.description
              : "Manage your account and preferences."}
          </p>

        </div>

      </header>

      {/* ===================================================
          SUCCESS
      =================================================== */}

      {message && (
        <div className="settings-v2-notice settings-v2-notice-success" role="status">

          <CheckCircle2
            size={19}
          />

          <span>
            {message}
          </span>

        </div>
      )}

      {/* ===================================================
          ERROR
      =================================================== */}

      {error && (
        <div className="settings-v2-notice settings-v2-notice-error" role="alert">

          <XCircle
            size={19}
          />

          <div>

            <strong>
              Something went wrong
            </strong>

            <span>
              {error}
            </span>

          </div>

          <button
            type="button"
            onClick={() =>
              setError("")
            }
          >
            Dismiss
          </button>

        </div>
      )}

      {/* ===================================================
          SETTINGS SHELL
      =================================================== */}

      <div className="settings-v2-shell">

        {/* =================================================
            SETTINGS NAV
        ================================================= */}

        <aside
          className="settings-v2-nav"
          aria-label="Settings sections"
        >

          <div className="settings-v2-nav-heading">

            <span>
              Settings
            </span>

            <small>
              {totalStoredItems}
              {" stored items"}
            </small>

          </div>

          <div className="settings-v2-nav-list" ref={sectionListRef}>

            {settingsSections.map(
              (
                section
              ) => {
                const Icon =
                  section.icon;

                const isActive =
                  !isCompact && activeSection === section.id;

                return (
                  <button
                    key={
                      section.id
                    }
                    type="button"
                    data-section={section.id}
                    className={`settings-v2-nav-item ${
                      isActive
                        ? "active"
                        : ""
                    }`}
                    onClick={() => openSettingsSection(section.id)}
                    aria-current={
                      isActive
                        ? "page"
                        : undefined
                    }
                  >

                    <span className="settings-v2-nav-icon">

                      <Icon
                        size={18}
                      />

                    </span>

                    <span className="settings-v2-nav-copy">

                      <strong>
                        {section.label}
                      </strong>

                      <small>
                        {section.description}
                      </small>

                    </span>

                    <ChevronRight
                      size={18}
                      className="settings-v2-nav-chevron"
                      aria-hidden="true"
                    />

                  </button>
                );
              }
            )}

          </div>

          <div className="settings-v2-nav-footer">

            <div className="settings-v2-nav-footer-mark">
              S
            </div>

            <div>

              <strong>
                StudyOS
              </strong>

              <span>
                Local development build
              </span>

            </div>

          </div>

        </aside>

        {/* =================================================
            CONTENT
        ================================================= */}

        {(!isCompact || mobileDetail) && (
        <section className="settings-v2-content" aria-label={activeSectionMeta.label}>

          <div className="settings-v2-section-heading">

            <div className="settings-v2-section-icon">

              <ActiveSectionIcon
                size={21}
              />

            </div>

            <div>

              <h2>
                {activeSectionMeta.label}
              </h2>

              <p>
                {activeSectionMeta.description}
              </p>

            </div>

          </div>

          {/* ===============================================
              ACCOUNT
          ================================================ */}

          {activeSection ===
            "account" && (
            <section className="settings-v2-section-stack">

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      {isAuthenticated
                        ? "Signed-in account"
                        : "Guest session"}
                    </h3>

                    <p>
                      {isAuthenticated
                        ? "Firebase handles your sign-in and your cloud study data is private to this account."
                        : "Guest mode stores study data only in this browser using IndexedDB."}
                    </p>

                  </div>

                  {isAuthenticated ? (
                    <Cloud
                      size={21}
                    />
                  ) : (
                    <UserRound
                      size={21}
                    />
                  )}

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      {isAuthenticated
                        ? firebaseUser
                            ?.displayName ||
                          "StudyOS user"
                        : "Guest"}
                    </strong>

                    <span>
                      {isAuthenticated
                        ? firebaseUser
                            ?.email ||
                          "No email available"
                        : "No account or email is connected to this session."}
                    </span>

                  </div>

                  <div className="settings-v2-row-actions">

                    <span className="settings-v2-status-badge settings-v2-provider-badge">

                      {isAuthenticated
                        ? getAuthProviderLabel()
                        : "Guest"}

                    </span>

                  </div>

                </div>

                {isAuthenticated && (
                  <div className="settings-v2-info-panel">

                    <BadgeCheck
                      size={18}
                    />

                    <div>

                      <strong>
                        Account protection is active
                      </strong>

                      <p>
                        Firebase verifies
                        your sign-in and
                        your MongoDB study
                        data is scoped to
                        this account.
                      </p>

                    </div>

                  </div>
                )}

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      {isAuthenticated
                        ? "Sign out"
                        : "Exit guest mode"}
                    </strong>

                    <span>
                      {isAuthenticated
                        ? "Ends this Firebase session and returns to the StudyOS welcome screen."
                        : "Returns to the welcome screen so you can choose an account or use Guest again."}
                    </span>

                  </div>

                  <button
                    type="button"
                    className="settings-v2-secondary-button"
                    onClick={
                      handleLogout
                    }
                    disabled={
                      loggingOut
                    }
                  >

                    <LogOut
                      size={16}
                    />

                    {loggingOut
                      ? "Signing out..."
                      : isAuthenticated
                        ? "Sign out"
                        : "Exit guest"}

                  </button>

                </div>

                <div className="settings-v2-row">
                  <div className="settings-v2-row-copy">
                    <strong>Privacy and optional analytics</strong>
                    <span>Review how StudyOS handles your information and change your browser's analytics preference.</span>
                  </div>
                  <Link className="settings-v2-secondary-button" to="/privacy">
                    Privacy settings
                  </Link>
                </div>

                {isAuthenticated && <DeleteAccountSettings />}

              </div>

            </section>
          )}

          {/* ===============================================
              GENERAL
          ================================================ */}

          {activeSection ===
            "general" && (
            <section className="settings-v2-section-stack">

              {/* PROFILE */}

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      Profile
                    </h3>

                    <p>
                      This is the name
                      StudyOS uses on
                      your dashboard
                      greeting.
                    </p>

                  </div>

                  <UserRound
                    size={21}
                  />

                </div>

                <form
                  className="settings-v2-form"
                  onSubmit={
                    saveProfile
                  }
                >

                  <label className="settings-v2-field">

                    <span>
                      Display name
                    </span>

                    <small>
                      Maximum 50 characters.
                    </small>

                    <input
                      type="text"
                      placeholder="Enter your name"
                      value={
                        name
                      }
                      maxLength={50}
                      onChange={(
                        event
                      ) =>
                        setName(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  <div className="settings-v2-form-footer">

                    <span className="settings-v2-form-hint">

                      {name.trim()
                        ? `Dashboard greeting: ${name.trim()}`
                        : "No name will be shown in the dashboard greeting."}

                    </span>

                    <button
                      type="submit"
                      className="settings-v2-primary-button"
                    >
                      {saved
                        ? "Saved"
                        : "Save profile"}
                    </button>

                  </div>

                </form>

              </div>

              {/* STARTUP */}

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      Startup
                    </h3>

                    <p>
                      Choose which page
                      StudyOS opens to
                      after a fresh
                      reload.
                    </p>

                  </div>

                  <Timer
                    size={21}
                  />

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      Startup page
                    </strong>

                    <span>
                      This takes effect
                      the next time
                      StudyOS is opened
                      or reloaded.
                    </span>

                  </div>

                  <div className="settings-v2-row-actions">

                    <StudySelect
                      value={
                        startupPage
                      }
                      onChange={
                        changeStartupPage
                      }
                      options={
                        STARTUP_PAGE_OPTIONS
                      }
                      placeholder="Startup page"
                      className="settings-v2-startup-select"
                      ariaLabel="Choose startup page"
                    />

                  </div>

                </div>

              </div>

              <div className="settings-v2-panel">
                <div className="settings-v2-panel-header">
                  <div>
                    <h3>Get started</h3>
                    <p>Learn the basics or revisit the workspace tour.</p>
                  </div>
                  <BookOpen size={21} />
                </div>
                <div className="settings-v2-row">
                  <div className="settings-v2-row-copy">
                    <strong>Workspace tour</strong>
                    <span>A quick introduction to planning, focus and progress.</span>
                  </div>
                  <button type="button" className="settings-v2-secondary-button" onClick={openOnboarding}>
                    Replay tour
                  </button>
                </div>
              </div>

              {/* OVERVIEW */}

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      StudyOS overview
                    </h3>

                    <p>
                      A live snapshot of
                      data currently
                      stored by your app.
                    </p>

                  </div>

                  <HardDrive
                    size={21}
                  />

                </div>

                <div className="settings-v2-stat-grid">

                  <StatItem
                    icon={
                      ListChecks
                    }
                    label="Tasks"
                    value={
                      dataCounts.tasks
                    }
                  />

                  <StatItem
                    icon={
                      BookOpen
                    }
                    label="Subjects"
                    value={
                      dataCounts.subjects
                    }
                  />

                  <StatItem
                    icon={
                      FileText
                    }
                    label="Notes"
                    value={
                      dataCounts.notes
                    }
                  />

                  <StatItem
                    icon={
                      CalendarDays
                    }
                    label="Events"
                    value={
                      dataCounts.events
                    }
                  />

                  <StatItem
                    icon={
                      Timer
                    }
                    label="Focus sessions"
                    value={
                      dataCounts.sessions
                    }
                  />

                </div>

              </div>

            </section>
          )}

          {/* ===============================================
              APPEARANCE
          ================================================ */}

          {activeSection ===
            "appearance" && (
            <section className="settings-v2-section-stack">

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      Theme
                    </h3>

                    <p>
                      Choose the visual
                      theme used across
                      StudyOS.
                    </p>

                  </div>

                  <Palette
                    size={21}
                  />

                </div>

                <div className="settings-v2-theme-grid">

                  <ThemeButton
                    theme="dark"
                    activeTheme={
                      theme
                    }
                    label="Dark"
                    description="Low-light StudyOS interface"
                    icon={
                      Moon
                    }
                    onClick={
                      changeTheme
                    }
                  />

                  <ThemeButton
                    theme="light"
                    activeTheme={
                      theme
                    }
                    label="Light"
                    description="Bright StudyOS interface"
                    icon={
                      Sun
                    }
                    onClick={
                      changeTheme
                    }
                  />

                  <ThemeButton
                    theme="coffee"
                    activeTheme={theme}
                    label="Coffee"
                    description="Warm cream and espresso tones"
                    icon={Coffee}
                    onClick={changeTheme}
                  />

                  <ThemeButton
                    theme="cloud"
                    activeTheme={theme}
                    label="Cloud"
                    description="Soft skies and sunlit clouds"
                    icon={Cloud}
                    onClick={changeTheme}
                  />

                  <ThemeButton
                    theme="rain"
                    activeTheme={theme}
                    label="Rain"
                    description="Rainy windows and city lights"
                    icon={CloudRain}
                    onClick={changeTheme}
                  />

                  <ThemeButton
                    theme="stargaze"
                    activeTheme={theme}
                    label="Stargaze"
                    description="Quiet nights beneath the stars"
                    icon={Star}
                    onClick={changeTheme}
                  />

                  {ILLUSTRATED_THEMES.map(({ id, label, description }) => (
                    <ThemeButton
                      key={id}
                      theme={id}
                      activeTheme={theme}
                      label={label}
                      description={description}
                      icon={Palette}
                      wallpaper
                      onClick={changeTheme}
                    />
                  ))}

                </div>

              </div>

              <div className="settings-v2-info-panel">

                <Palette
                  size={18}
                />

                <div>

                  <strong>
                    Theme changes save instantly
                  </strong>

                  <p>
                    You do not need a
                    separate save button
                    after changing theme.
                  </p>

                </div>

              </div>

            </section>
          )}

          {/* ===============================================
              FOCUS
          ================================================ */}

          {activeSection ===
            "focus" && (
            <section className="settings-v2-section-stack">

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      Study targets
                    </h3>

                    <p>
                      These values feed
                      directly into
                      Progress and new
                      Focus sessions.
                    </p>

                  </div>

                  <Target
                    size={21}
                  />

                </div>

                <form
                  className="settings-v2-form"
                  onSubmit={
                    saveStudyPreferences
                  }
                >

                  <label className="settings-v2-field">

                    <span>
                      Daily study goal
                    </span>

                    <small>
                      Used by the Progress
                      daily-goal meter.
                    </small>

                    <div className="settings-v3-unit-field">

                      <input
                        type="number"
                        min="0.25"
                        max="24"
                        step="0.25"
                        value={
                          dailyGoalHours
                        }
                        onChange={(
                          event
                        ) =>
                          setDailyGoalHours(
                            event.target.value
                          )
                        }
                      />

                      <span>
                        hours / day
                      </span>

                    </div>

                  </label>

                  <label className="settings-v2-field">

                    <span>
                      Default Focus duration
                    </span>

                    <small>
                      Used whenever a
                      fresh Focus timer
                      opens.
                    </small>

                    <div className="settings-v3-unit-field">

                      <input
                        type="number"
                        min="1"
                        max="720"
                        step="1"
                        value={
                          focusDuration
                        }
                        onChange={(
                          event
                        ) =>
                          setFocusDuration(
                            event.target.value
                          )
                        }
                      />

                      <span>
                        minutes
                      </span>

                    </div>

                  </label>

                  <div className="settings-v2-form-footer">

                    <span className="settings-v2-form-hint">

                      Progress goal:{" "}
                      {dailyGoalHours ||
                        0}
                      h
                      {" · "}
                      Focus default:{" "}
                      {focusDuration ||
                        0}
                      m

                    </span>

                    <button
                      type="submit"
                      className="settings-v2-primary-button"
                    >
                      Save study preferences
                    </button>

                  </div>

                </form>

              </div>

            </section>
          )}

          {/* ===============================================
              LEADERBOARD
          ================================================ */}

          {activeSection ===
            "leaderboard" && (
            <LeaderboardSettings />
          )}

          {/* ===============================================
              NOTIFICATIONS
          ================================================ */}

          {activeSection === "android" && hasNativeDevice() && <AndroidDeviceSettings />}
          {activeSection ===
            "notifications" && (hasNativeFocus() ? <><AndroidPermissionSettings />{hasNativeDevice() && <NativeReminderSettings />}</> :
            <section className="settings-v2-section-stack">

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      Browser notifications
                    </h3>

                    <p>
                      StudyOS needs
                      browser permission
                      before it can show
                      desktop notifications.
                    </p>

                  </div>

                  <Bell
                    size={21}
                  />

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      Permission
                    </strong>

                    <span>
                      Current browser
                      notification
                      permission.
                    </span>

                  </div>

                  <div className="settings-v2-row-actions">

                    <span
                      className={`settings-v2-status-badge settings-v2-notification-${notificationStatus}`}
                    >
                      {getNotificationLabel()}
                    </span>

                    {notificationStatus !==
                      "granted" &&
                      notificationStatus !==
                        "unsupported" && (
                        <button
                          type="button"
                          className="settings-v2-secondary-button"
                          onClick={
                            requestNotificationPermission
                          }
                        >
                          Enable notifications
                        </button>
                      )}

                  </div>

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      Test notification
                    </strong>

                    <span>
                      Send a desktop
                      notification to
                      verify everything
                      works.
                    </span>

                  </div>

                  <button
                    type="button"
                    className="settings-v2-secondary-button"
                    onClick={
                      testNotification
                    }
                    disabled={
                      notificationStatus !==
                      "granted"
                    }
                  >

                    <Bell
                      size={16}
                    />

                    Send test

                  </button>

                </div>

              </div>

              {notificationStatus ===
                "denied" && (
                <div className="settings-v2-warning-panel">

                  <ShieldAlert
                    size={18}
                  />

                  <div>

                    <strong>
                      Notifications are blocked by the browser
                    </strong>

                    <p>
                      Re-enable permission
                      from your browser
                      site settings, then
                      test again.
                    </p>

                  </div>

                </div>
              )}

            </section>
          )}

          {/* ===============================================
              DATA
          ================================================ */}

          {activeSection ===
            "data" && (
            <section className="settings-v2-section-stack">

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      Stored study data
                    </h3>

                    <p>
                      {isGuest
                        ? "Live counts from this browser's guest IndexedDB storage."
                        : "Live counts from your private StudyOS cloud data."}
                    </p>

                  </div>

                  <Database
                    size={21}
                  />

                </div>

                <div className="settings-v2-data-list">

                  <DataItem
                    icon={
                      ListChecks
                    }
                    label="Tasks"
                    value={
                      dataCounts.tasks
                    }
                  />

                  <DataItem
                    icon={
                      BookOpen
                    }
                    label="Subjects"
                    value={
                      dataCounts.subjects
                    }
                  />

                  <DataItem
                    icon={
                      FileText
                    }
                    label="Notes"
                    value={
                      dataCounts.notes
                    }
                  />

                  <DataItem
                    icon={
                      CalendarDays
                    }
                    label="Calendar events"
                    value={
                      dataCounts.events
                    }
                  />

                  <DataItem
                    icon={
                      Timer
                    }
                    label="Focus sessions"
                    value={
                      dataCounts.sessions
                    }
                  />

                </div>

              </div>

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      Backup & restore
                    </h3>

                    <p>
                      Keep a portable
                      JSON backup of your
                      StudyOS data and
                      local preferences.
                    </p>

                  </div>

                  <HardDrive
                    size={21}
                  />

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      Export StudyOS backup
                    </strong>

                    <span>
                      Downloads tasks,
                      subjects, notes, flashcards,
                      events, Focus
                      sessions and
                      preferences.
                    </span>

                  </div>

                  <button
                    type="button"
                    className="settings-v2-primary-button"
                    disabled={
                      exporting
                    }
                    onClick={
                      exportBackup
                    }
                  >

                    <Download
                      size={16}
                    />

                    {exporting
                      ? "Exporting..."
                      : "Export backup"}

                  </button>

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      Import StudyOS backup
                    </strong>

                    <span>
                      Adds records from a
                      StudyOS JSON backup
                      to current data.
                    </span>

                  </div>

                  <button
                    type="button"
                    className="settings-v2-secondary-button"
                    disabled={
                      importing
                    }
                    onClick={() =>
                      fileInputRef
                        .current
                        ?.click()
                    }
                  >

                    <Upload
                      size={16}
                    />

                    Import backup

                  </button>

                  <input
                    ref={
                      fileInputRef
                    }
                    type="file"
                    accept=".json,application/json"
                    onChange={
                      handleBackupFile
                    }
                    className="settings-v2-hidden-input"
                  />

                </div>

              </div>

            </section>
          )}

          {/* ===============================================
              SYSTEM
          ================================================ */}

          {activeSection ===
            "system" && (
            <section className="settings-v2-section-stack">

              <div className="settings-v2-panel">

                <div className="settings-v2-panel-header">

                  <div>

                    <h3>
                      StudyOS API
                    </h3>

                    <p>
                      Connection
                      information for
                      your backend.
                    </p>

                  </div>

                  <Server
                    size={21}
                  />

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      Backend status
                    </strong>

                    <span>
                      Health check plus
                      all core StudyOS
                      endpoints.
                    </span>

                  </div>

                  <div className="settings-v2-row-actions">

                    <span
                      className={`settings-v2-status-badge settings-v2-backend-${backendStatus}`}
                    >

                      <span className="settings-v2-status-dot" />

                      {backendStatus ===
                        "checking" &&
                        "Checking"}

                      {backendStatus ===
                        "online" &&
                        "Online"}

                      {backendStatus ===
                        "offline" &&
                        "Offline"}

                    </span>

                    <button
                      type="button"
                      className="settings-v2-secondary-button"
                      disabled={
                        checkingStatus
                      }
                      onClick={() =>
                        refreshSystemStatus(
                          true
                        )
                      }
                    >

                      <RefreshCw
                        size={16}
                        className={
                          checkingStatus
                            ? "settings-v2-spin"
                            : ""
                        }
                      />

                      {checkingStatus
                        ? "Checking..."
                        : "Refresh"}

                    </button>

                  </div>

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      API address
                    </strong>

                    <span className="settings-v2-mono">
                      {API_URL}
                    </span>

                  </div>

                </div>

                <div className="settings-v2-row">

                  <div className="settings-v2-row-copy">

                    <strong>
                      Diagnostics
                    </strong>

                    <span>
                      Copy current API,
                      browser, theme and
                      data information.
                    </span>

                  </div>

                  <button
                    type="button"
                    className="settings-v2-secondary-button"
                    onClick={
                      copyDiagnostics
                    }
                  >

                    <Copy
                      size={16}
                    />

                    Copy diagnostics

                  </button>

                </div>

              </div>

            </section>
          )}

          {/* ===============================================
              DANGER
          ================================================ */}

          {activeSection ===
            "danger" && (
            <section className="settings-v2-section-stack">

              <div className="settings-v2-danger-panel">

                <div className="settings-v2-danger-copy">

                  <div className="settings-v2-danger-icon">

                    <RotateCcw
                      size={20}
                    />

                  </div>

                  <div>

                    <h3>
                      Reset local preferences
                    </h3>

                    <p>
                      Clears display name,
                      theme and StudyOS
                      preferences from
                      this browser. Study
                      data remains
                      untouched.
                    </p>

                  </div>

                </div>

                <button
                  type="button"
                  className="settings-v2-danger-outline"
                  onClick={() =>
                    setShowResetModal(
                      true
                    )
                  }
                >
                  Reset preferences
                </button>

              </div>

              <div className="settings-v2-danger-panel settings-v2-danger-panel-critical">

                <div className="settings-v2-danger-copy">

                  <div className="settings-v2-danger-icon">

                    <Trash2
                      size={20}
                    />

                  </div>

                  <div>

                    <h3>
                      Delete all StudyOS data
                    </h3>

                    <p>
                      Permanently deletes
                      every task, subject,
                      note, calendar event
                      and Focus session.
                      This cannot be
                      undone.
                    </p>

                  </div>

                </div>

                <button
                  type="button"
                  className="settings-v2-danger-solid"
                  onClick={() => {
                    setDeleteText("");

                    setShowDeleteAllModal(
                      true
                    );
                  }}
                >

                  <Trash2
                    size={16}
                  />

                  Delete everything

                </button>

              </div>

            </section>
          )}

        </section>
        )}

      </div>

      {/* ===================================================
          IMPORT MODAL
      =================================================== */}

      {showImportModal && (
        <div
          className="delete-modal-overlay"
          onClick={() =>
            !importing &&
            setShowImportModal(
              false
            )
          }
        >

          <DialogSurface onDismiss={() => { if (!importing) setShowImportModal(false); }} initialFocus=".settings-v2-secondary-button"
            className="settings-v2-modal" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="settings-import-heading"
            onClick={(
              event
            ) =>
              event.stopPropagation()
            }
          >

            <div className="settings-v2-modal-icon settings-v2-modal-icon-neutral">

              <Upload
                size={22}
              />

            </div>

            <h2 id="settings-import-heading">
              Import StudyOS backup?
            </h2>

            <p>
              Imported items are added
              to current data. Existing
              items are not automatically
              removed, so importing
              twice can create
              duplicates.
            </p>

            <div className="settings-v2-modal-actions">

              <button
                type="button"
                className="settings-v2-secondary-button"
                disabled={
                  importing
                }
                onClick={() =>
                  setShowImportModal(
                    false
                  )
                }
              >
                Cancel
              </button>

              <button
                type="button"
                className="settings-v2-primary-button"
                disabled={
                  importing
                }
                onClick={
                  importBackup
                }
              >

                <Upload
                  size={16}
                />

                {importing
                  ? "Importing..."
                  : "Import backup"}

              </button>

            </div>

          </DialogSurface>

        </div>
      )}

      {/* ===================================================
          RESET MODAL
      =================================================== */}

      {showResetModal && (
        <div
          className="delete-modal-overlay"
          onClick={() =>
            setShowResetModal(
              false
            )
          }
        >

          <DialogSurface onDismiss={() => setShowResetModal(false)} initialFocus=".settings-v2-secondary-button"
            className="settings-v2-modal" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="settings-reset-heading"
            onClick={(
              event
            ) =>
              event.stopPropagation()
            }
          >

            <div className="settings-v2-modal-icon settings-v2-modal-icon-warning">

              <RotateCcw
                size={22}
              />

            </div>

            <h2 id="settings-reset-heading">
              Reset preferences?
            </h2>

            <p>
              Your display name, theme
              and local StudyOS
              preferences return to
              defaults. Study data stays
              safe.
            </p>

            <div className="settings-v2-modal-actions">

              <button
                type="button"
                className="settings-v2-secondary-button"
                onClick={() =>
                  setShowResetModal(
                    false
                  )
                }
              >
                Cancel
              </button>

              <button
                type="button"
                className="settings-v2-danger-outline"
                onClick={
                  resetPreferences
                }
              >
                Reset preferences
              </button>

            </div>

          </DialogSurface>

        </div>
      )}

      {/* ===================================================
          DELETE ALL MODAL
      =================================================== */}

      {showDeleteAllModal && (
        <div
          className="delete-modal-overlay"
          onClick={() =>
            !deletingAll &&
            setShowDeleteAllModal(
              false
            )
          }
        >

          <DialogSurface onDismiss={() => { if (!deletingAll) setShowDeleteAllModal(false); }} initialFocus=".settings-v2-secondary-button"
            className="settings-v2-modal settings-v2-modal-danger" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="settings-delete-heading"
            onClick={(
              event
            ) =>
              event.stopPropagation()
            }
          >

            <div className="settings-v2-modal-icon settings-v2-modal-icon-danger">

              <ShieldAlert
                size={22}
              />

            </div>

            <h2 id="settings-delete-heading">
              Delete all StudyOS data?
            </h2>

            <p>
              This permanently deletes
              every task, subject, note, flashcard deck,
              calendar event and Focus
              session currently stored
              by StudyOS.
            </p>

            <label className="settings-v2-delete-field">

              <span>
                Type{" "}
                <strong>
                  DELETE
                </strong>{" "}
                to confirm
              </span>

              <input
                type="text"
                value={
                  deleteText
                }
                disabled={
                  deletingAll
                }
                placeholder="DELETE"
                autoComplete="off"
                onChange={(
                  event
                ) =>
                  setDeleteText(
                    event.target.value
                  )
                }
              />

            </label>

            <div className="settings-v2-modal-actions">

              <button
                type="button"
                className="settings-v2-secondary-button"
                disabled={
                  deletingAll
                }
                onClick={() =>
                  setShowDeleteAllModal(
                    false
                  )
                }
              >
                Cancel
              </button>

              <button
                type="button"
                className="settings-v2-danger-solid"
                disabled={
                  deleteText !==
                    "DELETE" ||
                  deletingAll
                }
                onClick={
                  deleteAllStudyData
                }
              >

                <Trash2
                  size={16}
                />

                {deletingAll
                  ? "Deleting..."
                  : "Delete all data"}

              </button>

            </div>

          </DialogSurface>

        </div>
      )}

    </div>
  );
}

// =========================================================
// STAT ITEM
// =========================================================

function StatItem({
  icon:
    Icon,
  label,
  value,
}) {
  return (
    <div className="settings-v2-stat-card">

      <span>

        <Icon
          size={18}
        />

        {label}

      </span>

      <strong>
        {value}
      </strong>

    </div>
  );
}

// =========================================================
// DATA ITEM
// =========================================================

function DataItem({
  icon:
    Icon,
  label,
  value,
}) {
  return (
    <div className="settings-v2-data-item">

      <Icon
        size={18}
      />

      <span>
        {label}
      </span>

      <strong>
        {value}
      </strong>

    </div>
  );
}

// =========================================================
// THEME BUTTON
// =========================================================

function ThemeButton({
  theme,
  activeTheme,
  label,
  description,
  icon:
    Icon,
  onClick,
  wallpaper = false,
}) {
  const active =
    activeTheme ===
    theme;

  return (
    <button
      type="button"
      className={`settings-v2-theme-card ${
        active
          ? "active"
          : ""
      }`}
      onClick={() =>
        onClick(
          theme
        )
      }
      aria-pressed={
        active
      }
    >

      <div
        className={`settings-v2-theme-preview settings-v2-theme-preview-${theme}${wallpaper ? " settings-v2-poster-preview" : ""}`}
        aria-hidden="true"
      >
        {wallpaper ? (
          <img src={`/themes/${theme}.webp`} alt="" loading="lazy" decoding="async" />
        ) : (
          <>
            <span />
            <span />
            <span />
          </>
        )}

      </div>

      <div className="settings-v2-theme-copy">

        <span className="settings-v2-theme-icon">

          <Icon
            size={18}
          />

        </span>

        <div>

          <strong>
            {label}
          </strong>

          <small>
            {description}
          </small>

        </div>

      </div>

      {active && (
        <CheckCircle2
          size={19}
        />
      )}

    </button>
  );
}

export default Settings;

