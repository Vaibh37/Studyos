import { useWorkspaceSearchIntent } from "../services/useWorkspaceSearchIntent";
import DialogSurface from "../components/DialogSurface";
import { WorkspaceSkeleton, WorkspaceEmpty, SkeletonBlock, WorkspaceDisclosure } from "../components/WorkspaceStates";
import {
  lazy, Suspense,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  AlertTriangle,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Hash,
  ListChecks,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Timer,
  Trash2,
  X,
} from "../components/icons";

import apiRequest, { readStudyData, readNoteSummaries } from "../services/api";

import {
  createLocalId,
  localDb,
} from "../services/localDb";

import {
  getStudySessions,
} from "../services/studySessionData";

import {
  useAuth,
} from "../context/AuthContext";

import StudySelect from "../components/StudySelect";
import { buildSubjectMetrics } from "../services/subjectMetrics";
import { buildSubjectList } from "../services/subjectList";

import "../styles/mobile/mobile-subjects.css";
import "../styles/subjects-v2.css";
import "../components/ExamPlanner.css";
import { groupExamPlans } from "../services/examPlan.mjs";

const ExamPlanner = lazy(() => import("../components/ExamPlanner"));


// =========================================================
// COLORS
// =========================================================

const SUBJECT_COLORS = [
  "#2563eb",
  "#0f766e",
  "#15803d",
  "#a16207",
  "#c2410c",
  "#b91c1c",
  "#7c3aed",
  "#475569",
];


const SUBJECT_SORT_OPTIONS = [
  {
    value: "activity",
    label: "Recent activity",
  },
  {
    value: "name",
    label: "Name",
  },
  {
    value: "focus",
    label: "Most studied",
  },
  {
    value: "tasks",
    label: "Most pending tasks",
  },
];


// =========================================================
// HELPERS
// =========================================================

const safeDate = (
  value
) => {
  if (!value) {
    return null;
  }

  const date =
    new Date(value);

  return Number.isNaN(
    date.getTime()
  )
    ? null
    : date;
};


const formatStudyTime = (
  seconds
) => {
  const safe =
    Math.max(
      0,
      Number(seconds) || 0
    );

  const minutes =
    Math.floor(
      safe / 60
    );

  const hours =
    Math.floor(
      minutes / 60
    );

  const remainingMinutes =
    minutes % 60;

  if (hours > 0) {
    return `${hours}h ${remainingMinutes}m`;
  }

  if (minutes > 0) {
    return `${minutes}m`;
  }

  if (safe > 0) {
    return `${Math.floor(
      safe
    )}s`;
  }

  return "0m";
};


const formatRelativeDate = (
  value,
  today
) => {
  const date =
    safeDate(value);

  if (!date) {
    return "Never";
  }

  const target =
    new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate()
    );

  const difference =
    Math.round(
      (
        today -
        target
      ) /
        (
          1000 *
          60 *
          60 *
          24
        )
    );

  if (
    difference === 0
  ) {
    return "Today";
  }

  if (
    difference === 1
  ) {
    return "Yesterday";
  }

  if (
    difference > 1 &&
    difference < 7
  ) {
    return `${difference} days ago`;
  }

  return date.toLocaleDateString(
    "en-IN",
    {
      day: "numeric",
      month: "short",
    }
  );
};


// =========================================================
// SUBJECTS
// =========================================================

function Subjects() {
  const {
    isGuest, firebaseUser,
  } = useAuth();

  const [
    subjects,
    setSubjects,
  ] = useState([]);

  const [
    tasks,
    setTasks,
  ] = useState([]);

  const [
    sessions,
    setSessions,
  ] = useState([]);

  const [
    notes,
    setNotes,
  ] = useState([]);

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    refreshing,
    setRefreshing,
  ] = useState(false);

  const [
    error,
    setError,
  ] = useState("");

  const [
    search,
    setSearch,
  ] = useState("");

  const [
    sortBy,
    setSortBy,
  ] = useState(
    "activity"
  );

  const [
    showForm,
    setShowForm,
  ] = useState(false);

  const [
    editingSubject,
    setEditingSubject,
  ] = useState(null);

  const [
    name,
    setName,
  ] = useState("");

  const [
    code,
    setCode,
  ] = useState("");

  const [
    description,
    setDescription,
  ] = useState("");

  const [
    color,
    setColor,
  ] = useState(
    "#2563eb"
  );

  const [
    saving,
    setSaving,
  ] = useState(false);

  const [
    formError,
    setFormError,
  ] = useState("");

  const [
    deleteTarget,
    setDeleteTarget,
  ] = useState(null);

  const [
    deleting,
    setDeleting,
  ] = useState(false);


  // =======================================================
  // LOAD
  // =======================================================

  const loadSubjectsHub =
    async (
      manual = false
    ) => {
      try {
        if (manual) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }

        setError("");

        const subjectsPromise =
          isGuest
            ? localDb.getAll(
                "subjects"
              )
            : readStudyData("/api/subjects", { fresh: manual });

        const tasksPromise =
          isGuest
            ? localDb.getAll(
                "tasks"
              )
            : readStudyData("/api/tasks", { fresh: manual });

        const notesPromise =
          isGuest
            ? localDb.getAll(
                "notes"
              )
            : readNoteSummaries({ fresh: manual });

        const [
          subjectData,
          taskData,
          sessionData,
          noteData,
        ] =
          await Promise.all([
            subjectsPromise,
            tasksPromise,
            getStudySessions(isGuest, { cache: true, fresh: manual }),
            notesPromise,
          ]);

        setSubjects(
          Array.isArray(
            subjectData
          )
            ? subjectData
            : []
        );

        setTasks(
          Array.isArray(
            taskData
          )
            ? taskData
            : []
        );

        setSessions(
          Array.isArray(
            sessionData
          )
            ? sessionData
            : []
        );

        setNotes(
          Array.isArray(
            noteData
          )
            ? noteData
            : []
        );
      } catch (
        loadError
      ) {
        console.error(
          "Failed to load subjects:",
          loadError
        );

        setError(
          loadError?.message ||
            "Could not load subject data."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    };


  useEffect(() => {
    loadSubjectsHub();
  }, [
    isGuest,
  ]);


  useEffect(() => {
    const refresh =
      () =>
        loadSubjectsHub();

    const events = [
      "studyos-tasks-updated",
      "studyos-sessions-updated",
      "studyos-notes-updated",
    ];

    events.forEach(
      (
        eventName
      ) =>
        window.addEventListener(
          eventName,
          refresh
        )
    );

    return () => {
      events.forEach(
        (
          eventName
        ) =>
          window.removeEventListener(
            eventName,
            refresh
          )
      );
    };
  }, [
    isGuest,
  ]);


  // =======================================================
  // FORM
  // =======================================================

  const resetForm =
    () => {
      if (saving) {
        return;
      }

      setName("");
      setCode("");
      setDescription("");
      setColor(
        "#2563eb"
      );

      setEditingSubject(null);
      setFormError("");
      setShowForm(false);
    };


  const openAddForm =
    () => {
      setEditingSubject(null);

      setName("");
      setCode("");
      setDescription("");
      setColor(
        "#2563eb"
      );

      setFormError("");
      setShowForm(true);
    };


  const openEditForm = useCallback(
    (
      subject
    ) => {
      setEditingSubject(
        subject
      );

      setName(
        subject.name ||
          ""
      );

      setCode(
        subject.code ||
          ""
      );

      setDescription(
        subject.description ||
          ""
      );

      setColor(
        subject.color ||
          "#2563eb"
      );

      setFormError("");
      setShowForm(true);

      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    }, []);


  const saveSubject =
    async (
      event
    ) => {
      event.preventDefault();

      const trimmedName =
        name.trim();

      const trimmedCode =
        code.trim();

      const trimmedDescription =
        description.trim();

      if (
        !trimmedName
      ) {
        setFormError(
          "Subject name is required."
        );

        return;
      }

      if (
        trimmedName.length >
        80
      ) {
        setFormError(
          "Subject name is too long."
        );

        return;
      }

      try {
        setSaving(true);
        setFormError("");

        const subjectData = {
          name:
            trimmedName,

          code:
            trimmedCode,

          description:
            trimmedDescription,

          color,
        };

        let savedSubject;

        if (
          isGuest
        ) {
          if (editingSubject) {
            savedSubject = await localDb.updateSubjectIfUnchanged(
              editingSubject,
              subjectData
            );
          } else {
            const now = new Date().toISOString();
            savedSubject = {
              _id: createLocalId(),
              ...subjectData,
              createdAt: now,
              updatedAt: now,
            };
            await localDb.put("subjects", savedSubject);
          }
        } else {
          savedSubject =
            await apiRequest(
              editingSubject
                ? `/api/subjects/${editingSubject._id}`
                : "/api/subjects",
              {
                method:
                  editingSubject
                    ? "PUT"
                    : "POST",

                body:
                  JSON.stringify(
                    subjectData
                  ),
              }
            );
        }

        if (
          editingSubject
        ) {
          setSubjects(
            (
              current
            ) =>
              current.map(
                (
                  subject
                ) =>
                  String(
                    subject._id
                  ) ===
                  String(
                    savedSubject._id
                  )
                    ? savedSubject
                    : subject
              )
          );
        } else {
          setSubjects(
            (
              current
            ) => [
              savedSubject,
              ...current,
            ]
          );
        }

        window.dispatchEvent(
          new Event(
            "studyos-subjects-updated"
          )
        );

        resetForm();
      } catch (
        saveError
      ) {
        console.error(
          "Failed to save subject:",
          saveError
        );

        setFormError(
          saveError?.message ||
            "Could not save subject."
        );
      } finally {
        setSaving(false);
      }
    };


  // =======================================================
  // DELETE
  // =======================================================

  const closeDeleteConfirmation =
    () => {
      if (!deleting) {
        setDeleteTarget(null);
      }
    };


  const confirmDeleteSubject =
    async () => {
      if (
        !deleteTarget
      ) {
        return;
      }

      try {
        setDeleting(true);
        setError("");

        if (
          isGuest
        ) {
          await localDb.remove(
            "subjects",
            deleteTarget._id
          );
        } else {
          await apiRequest(
            `/api/subjects/${deleteTarget._id}`,
            {
              method:
                "DELETE",
            }
          );
        }

        setSubjects(
          (
            current
          ) =>
            current.filter(
              (
                subject
              ) =>
                String(
                  subject._id
                ) !==
                String(
                  deleteTarget._id
                )
            )
        );

        window.dispatchEvent(
          new Event(
            "studyos-subjects-updated"
          )
        );

        setDeleteTarget(null);
      } catch (
        deleteError
      ) {
        console.error(
          "Failed to delete subject:",
          deleteError
        );

        setError(
          deleteError?.message ||
            "Could not delete subject."
        );
      } finally {
        setDeleting(false);
      }
    };


  // =======================================================
  // METRICS
  // =======================================================

  const subjectMetrics = useMemo(
    () => buildSubjectMetrics(subjects, tasks, sessions, notes),
    [subjects, tasks, sessions, notes]
  );


  const overallStats =
    useMemo(() => {
      let pendingTasks = 0;
      let completedTasks = 0;
      let totalFocusSeconds = 0;
      let weekFocusSeconds = 0;

      subjectMetrics.forEach(
        (
          metrics
        ) => {
          pendingTasks +=
            metrics.pendingTasks;

          completedTasks +=
            metrics.completedTasks;

          totalFocusSeconds +=
            metrics.totalFocusSeconds;

          weekFocusSeconds +=
            metrics.weekFocusSeconds;
        }
      );

      return {
        pendingTasks,
        completedTasks,
        totalFocusSeconds,
        weekFocusSeconds,
      };
    }, [
      subjectMetrics,
    ]);


  // =======================================================
  // FILTER / SORT
  // =======================================================

  const subjectList = useMemo(
    () => buildSubjectList(subjects, subjectMetrics, sortBy),
    [subjects, subjectMetrics, sortBy]
  );
  useWorkspaceSearchIntent({ guest: isGuest, user: firebaseUser, kind: "subject", rows: subjects, ready: !loading && !refreshing,
    select: subject => setSearch(subject.name) });

  const visibleSubjects = useMemo(() => subjectList.filter(search), [subjectList, search]);

  // =======================================================
  // UI
  // =======================================================

  const [expandedSubjectId, setExpandedSubjectId] = useState(null);
  const [showExamPlan, setShowExamPlan] = useState(false);
  const examPlans = useMemo(() => groupExamPlans(tasks), [tasks]);
  const toggleSubject = useCallback(id => {
    setExpandedSubjectId(current => current === id ? null : id);
  }, []);
  // Invalidate relative dates if a later parent render falls on a new day.
  const today = new Date().setHours(0, 0, 0, 0);


  useEffect(() => {
    if (showForm) {
      document
        .querySelector(".v2s-clean .v2s-form-card")
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [showForm, editingSubject]);

  return (
    <div className="v2s-page v2s-clean">

      <header className="v2s-header">

        <div className="v2s-header-copy">

          <span className="v2s-eyebrow">
            Study library
          </span>

          <h1>
            Subjects
          </h1>

          <p>
            Manage your study areas and track their progress.
          </p>

        </div>

        <button
          type="button"
          className="v2s-primary-button"
          onClick={
            openAddForm
          }
        >
          <Plus size={17} />
          Add subject
        </button>

      </header>

      <section className="ep-entry" aria-label="Exam planning">
        <div className="ep-entry-copy">
          <span className="ep-entry-icon"><CalendarDays size={22}/></span>
          <div><h2>Exam plan</h2><p>{examPlans.length ? `${examPlans.length} saved ${examPlans.length === 1 ? "plan" : "plans"} · See progress or reschedule missed work.` : "Turn your syllabus into a daily study and revision schedule."}</p></div>
        </div>
        <button type="button" className="ep-primary" disabled={loading || Boolean(error)} onClick={() => setShowExamPlan(true)}>{examPlans.length ? "View plans" : "Plan exam"}</button>
      </section>
      {showExamPlan && <Suspense fallback={<p role="status">Opening exam planner…</p>}>
        <ExamPlanner key={isGuest ? "guest" : firebaseUser?.uid} tasks={tasks} subjects={subjects} isGuest={isGuest} owner={isGuest ? "guest" : firebaseUser?.uid ? `account:${firebaseUser.uid}` : null} onClose={() => setShowExamPlan(false)}/>
      </Suspense>}

      {error && (
        <div className="v2s-error" role="alert">

          <AlertTriangle
            size={17}
          />

          <span>
            {error}
          </span>

          <button
            type="button"
            onClick={() =>
              setError("")
            }
            aria-label="Dismiss error"
          >
            <X size={16} />
          </button>

        </div>
      )}


      <section className="v2s-stats">

        <SubjectStat
          loading={loading}
          icon={
            <BookOpen size={19} />
          }
          label="Subjects"
          value={
            subjects.length
          }
          description="Active study areas"
        />

        <SubjectStat
          loading={loading}
          icon={
            <Timer size={19} />
          }
          label="Focus this week"
          value={
            formatStudyTime(
              overallStats.weekFocusSeconds
            )
          }
          description="Across all subjects"
        />

        <SubjectStat
          loading={loading}
          icon={
            <ListChecks size={19} />
          }
          label="Pending tasks"
          value={
            overallStats.pendingTasks
          }
          description="Linked to subjects"
        />

        <SubjectStat
          loading={loading}
          icon={
            <CheckCircle2 size={19} />
          }
          label="Completed"
          value={
            overallStats.completedTasks
          }
          description="Finished subject tasks"
        />

      </section>


      {showForm && (
        <section className="v2s-form-card">

          <div className="v2s-form-header">

            <div>

              <span className="v2s-eyebrow">
                {editingSubject
                  ? "Edit subject"
                  : "New subject"}
              </span>

              <h2>
                {editingSubject
                  ? "Update subject"
                  : "Create a subject"}
              </h2>

              <p>
                Give it a clear name and optional
                code, description and color.
              </p>

            </div>

            <button
              type="button"
              className="v2s-icon-button"
              onClick={
                resetForm
              }
              disabled={
                saving
              }
              aria-label="Close subject form"
            >
              <X size={18} />
            </button>

          </div>


          <form
            className="v2s-form"
            onSubmit={
              saveSubject
            }
          >

            <div className="v2s-form-grid">

              <label className="v2s-field">

                <span>
                  Subject name
                </span>

                <div className="v2s-input">

                  <BookOpen
                    size={16}
                  />

                  <input
                    type="text"
                    maxLength={80}
                    placeholder="e.g. Mathematics"
                    value={
                      name
                    }
                    onChange={(
                      event
                    ) => {
                      setName(
                        event.target.value
                      );

                      setFormError("");
                    }}
                    disabled={
                      saving
                    }
                    autoFocus
                  />

                </div>

              </label>


              <label className="v2s-field">

                <span>
                  Subject code
                </span>

                <div className="v2s-input">

                  <Hash
                    size={16}
                  />

                  <input
                    type="text"
                    maxLength={30}
                    placeholder="e.g. MATH101"
                    value={
                      code
                    }
                    onChange={(
                      event
                    ) =>
                      setCode(
                        event.target.value
                      )
                    }
                    disabled={
                      saving
                    }
                  />

                </div>

              </label>

            </div>


            <label className="v2s-field">

              <span>
                Description
              </span>

              <textarea
                maxLength={300}
                placeholder="What are you studying in this subject?"
                value={
                  description
                }
                onChange={(
                  event
                ) =>
                  setDescription(
                    event.target.value
                  )
                }
                disabled={
                  saving
                }
              />

              <small>
                {description.length}/300
              </small>

            </label>


            <div className="v2s-color-field">

              <span>
                Subject color
              </span>

              <div className="v2s-colors">

                {SUBJECT_COLORS.map(
                  (
                    option
                  ) => (
                    <button
                      key={
                        option
                      }
                      type="button"
                      className={
                        color ===
                        option
                          ? "is-active"
                          : ""
                      }
                      style={{
                        "--v2s-color":
                          option,
                      }}
                      onClick={() =>
                        setColor(
                          option
                        )
                      }
                      disabled={
                        saving
                      }
                      aria-label={`Use color ${option}`}
                      aria-pressed={
                        color ===
                        option
                      }
                    >
                      {color ===
                        option && (
                        <CheckCircle2
                          size={15}
                        />
                      )}
                    </button>
                  )
                )}

              </div>

            </div>


            {formError && (
              <div className="v2s-form-error">

                <AlertTriangle
                  size={15}
                />

                {formError}

              </div>
            )}


            <div className="v2s-form-actions">

              <button
                type="button"
                className="v2s-secondary-button"
                onClick={
                  resetForm
                }
                disabled={
                  saving
                }
              >
                Cancel
              </button>

              <button
                type="submit"
                className="v2s-primary-button"
                disabled={
                  saving ||
                  !name.trim()
                }
              >

                {editingSubject
                  ? (
                    <Pencil
                      size={16}
                    />
                  )
                  : (
                    <Plus
                      size={16}
                    />
                  )}

                {saving
                  ? "Saving..."
                  : editingSubject
                    ? "Save changes"
                    : "Create subject"}

              </button>

            </div>

          </form>

        </section>
      )}


      <section className="v2s-toolbar">

        <label className="v2s-search">

          <Search
            size={17}
          />

          <input
            type="text"
            value={
              search
            }
            placeholder="Search subjects..." aria-label="Search subjects"
            onChange={(
              event
            ) =>
              setSearch(
                event.target.value
              )
            }
          />

          {search && (
            <button
              type="button"
              onClick={() =>
                setSearch("")
              }
              aria-label="Clear search"
            >
              <X size={15} />
            </button>
          )}

        </label>


        <StudySelect
          value={
            sortBy
          }
          onChange={
            setSortBy
          }
          options={
            SUBJECT_SORT_OPTIONS
          }
          placeholder="Recent activity"
          className="v2s-sort-select"
          ariaLabel="Sort subjects"
        />


        <button
          type="button"
          className="v2s-refresh" aria-label="Refresh subjects" title="Refresh subjects"
          onClick={() =>
            loadSubjectsHub(
              true
            )
          }
          disabled={
            refreshing
          }
        >

          <RefreshCw
            size={16}
            className={
              refreshing
                ? "v2s-spin"
                : ""
            }
          />

          {refreshing
            ? "Refreshing"
            : "Refresh"}

        </button>

      </section>


      {loading ? (
        <WorkspaceSkeleton kind="subjects" count={5} />
      ) : subjects.length ===
        0 ? (
        <EmptyState
          icon={
            <BookOpen size={30} />
          }
          title="No subjects yet"
          description="Create a subject to start linking tasks, notes and focus sessions."
          action={
            <button
              type="button"
              className="v2s-primary-button"
              onClick={
                openAddForm
              }
            >
              <Plus size={16} />
              Create first subject
            </button>
          }
        />
      ) : visibleSubjects.length ===
        0 ? (
        <EmptyState
          icon={
            <Search size={28} />
          }
          title="No matching subjects"
          description="Try another search term."
        />
      ) : (
        <SubjectList
          subjects={visibleSubjects}
          subjectMetrics={subjectMetrics}
          expandedSubjectId={expandedSubjectId}
          today={today}
          onToggle={toggleSubject}
          onEdit={openEditForm}
          onDelete={setDeleteTarget}
        />
      )}


      {deleteTarget && (
        <div
          className="v2s-delete-overlay"
          onMouseDown={(
            event
          ) => {
            if (
              event.target ===
                event.currentTarget &&
              !deleting
            ) {
              closeDeleteConfirmation();
            }
          }}
        >

          <DialogSurface onDismiss={() => { if (!deleting) closeDeleteConfirmation(); }} initialFocus=".v2s-secondary-button" aria-labelledby="v2s-delete-title"
            className="v2s-delete-modal"
            role="dialog"
            aria-modal="true"
          >

            <div className="v2s-delete-icon">
              <Trash2 size={21} />
            </div>

            <div className="v2s-delete-copy">

              <h2 id="v2s-delete-title">
                Delete subject?
              </h2>

              <p>
                Remove{" "}
                <strong>
                  {deleteTarget.name}
                </strong>{" "}
                from StudyOS?
              </p>

              <span>
                This action cannot be undone.
              </span>

            </div>

            <div className="v2s-delete-actions">

              <button
                type="button"
                className="v2s-secondary-button"
                onClick={
                  closeDeleteConfirmation
                }
                disabled={
                  deleting
                }
              >
                Cancel
              </button>

              <button
                type="button"
                className="v2s-danger-button"
                onClick={
                  confirmDeleteSubject
                }
                disabled={
                  deleting
                }
              >

                <Trash2 size={16} />

                {deleting
                  ? "Deleting..."
                  : "Delete subject"}

              </button>

            </div>

          </DialogSurface>

        </div>
      )}

    </div>
  );
}


const EMPTY_SUBJECT_METRICS = {
  taskCount: 0,
  completedTasks: 0,
  pendingTasks: 0,
  completionRate: 0,
  sessionCount: 0,
  noteCount: 0,
  totalFocusSeconds: 0,
  weekFocusSeconds: 0,
  lastStudiedAt: null,
};

// Form state never reaches the list or its rows. Stable data/callback props
// also let unchanged rows survive search refinements and disclosure toggles.
const SubjectList = memo(function SubjectList({
  subjects, subjectMetrics, expandedSubjectId, today, onToggle, onEdit, onDelete,
}) {
  return (
    <section className="sl-list" aria-label="Subjects">
      <div className="sl-list-heading" aria-hidden="true">
        <span>Subject</span>
        <span>Total focus</span>
        <span>This week</span>
        <span>Tasks</span>
        <span>Actions</span>
      </div>
      {subjects.map(subject => {
        const id = String(subject._id);
        return <SubjectRow key={id} subject={subject}
          metrics={subjectMetrics.get(id) || EMPTY_SUBJECT_METRICS}
          expanded={expandedSubjectId === id} today={today}
          onToggle={onToggle} onEdit={onEdit} onDelete={onDelete} />;
      })}
    </section>
  );
});

const SubjectRow = memo(function SubjectRow({
  subject, metrics, expanded, today, onToggle, onEdit, onDelete,
}) {
  const id = String(subject._id);
  const detailId = `subject-details-${id}`;
  return (
    <article
      className={`sl-item${expanded ? " is-expanded" : ""}`}
      style={{
        "--sl-color": subject.color || "#475569",
      }}
    >

      <div className="sl-row">

        <button
          type="button"
          className="sl-name-button"
          aria-expanded={expanded}
          aria-controls={detailId}
          onClick={() => onToggle(id)}
        >

          <ChevronRight
            size={15}
            className="sl-chevron"
            aria-hidden="true"
          />

          <span className="sl-subject-icon">
            <BookOpen
              size={17}
              aria-hidden="true"
            />
          </span>

          <span className="sl-name-copy">

            <strong>
              {subject.name}
            </strong>

            {subject.code && (
              <small>
                {subject.code}
              </small>
            )}

          </span>

        </button>


        <div className="sl-metric sl-total">

          <span className="sl-mobile-label">
            Total focus
          </span>

          <strong>
            {formatStudyTime(
              metrics.totalFocusSeconds
            )}
          </strong>

        </div>


        <div className="sl-metric sl-week">

          <span className="sl-mobile-label">
            This week
          </span>

          <strong>
            {formatStudyTime(
              metrics.weekFocusSeconds
            )}
          </strong>

        </div>


        <div className="sl-completion">

          <div className="sl-completion-copy">

            <span>
              {metrics.taskCount
                ? `${metrics.completedTasks}/${metrics.taskCount} tasks`
                : "No tasks"}
            </span>

            {metrics.taskCount > 0 && (
              <strong>
                {metrics.completionRate}%
              </strong>
            )}

          </div>

          {metrics.taskCount > 0 && (
            <div
              className="sl-track"
              role="progressbar"
              aria-label={`Task completion for ${subject.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={metrics.completionRate}
            >

              <div
                style={{
                  width: `${metrics.completionRate}%`,
                }}
              />

            </div>
          )}

        </div>


        <div className="sl-actions">

          <button
            type="button"
            title="Edit subject"
            aria-label={`Edit ${subject.name}`}
            onClick={() => onEdit(subject)}
          >
            <Pencil size={15} />
          </button>

          <button
            type="button"
            className="is-danger"
            title="Delete subject"
            aria-label={`Delete ${subject.name}`}
            onClick={() => onDelete(subject)}
          >
            <Trash2 size={15} />
          </button>

        </div>

      </div>


      <WorkspaceDisclosure id={detailId} open={expanded}>
        <div className="sl-details">

        <p>
          {subject.description ||
            "No description added yet."}
        </p>

        <dl className="sl-detail-stats">

          <div>
            <dt>Pending</dt>
            <dd>{metrics.pendingTasks}</dd>
          </div>

          <div>
            <dt>Completed</dt>
            <dd>{metrics.completedTasks}</dd>
          </div>

          <div>
            <dt>Sessions</dt>
            <dd>{metrics.sessionCount}</dd>
          </div>

          <div>
            <dt>Notes</dt>
            <dd>{metrics.noteCount}</dd>
          </div>

          <div>
            <dt>Last studied</dt>
            <dd>
              {formatRelativeDate(
                metrics.lastStudiedAt, today
              )}
            </dd>
          </div>

        </dl>

        </div>
      </WorkspaceDisclosure>

    </article>
  );
});

// =========================================================
// STAT
// =========================================================

function SubjectStat({
  loading,
  icon,
  label,
  value,
  description,
}) {
  return (
    <article className="v2s-stat">

      <div className="v2s-stat-heading">

        <span className="v2s-stat-icon">
          {icon}
        </span>

        <span>
          {label}
        </span>

      </div>

      <strong>
        {loading ? <SkeletonBlock width={42} height={22} /> : value}
      </strong>

      <small>
        {loading ? <SkeletonBlock width={85} height={10} /> : description}
      </small>

    </article>
  );
}


// =========================================================
// EMPTY
// =========================================================

function EmptyState({ icon, title, description, action }) {
  return <WorkspaceEmpty icon={icon} title={title} description={description} action={action} />;
}


export default Subjects;
