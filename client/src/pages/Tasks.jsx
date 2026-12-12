import { useWorkspaceSearchIntent } from "../services/useWorkspaceSearchIntent";
import { WorkspaceSkeleton, WorkspaceEmpty } from "../components/WorkspaceStates";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  AlertTriangle,
  ListTodo,
  Search,
} from "../components/icons";

import AddTask from "../components/AddTask";
import TaskItem from "../components/TaskItem";
import StudySelect from "../components/StudySelect";
import { getTaskDateContext, sameTaskDateContext, watchTaskDateContext } from "../services/taskDateContext";

import apiRequest, { readStudyData } from "../services/api";

import {
  createLocalId,
  localDb,
} from "../services/localDb";

import {
  useAuth,
} from "../context/AuthContext";

import {
  buildTaskLibrary,
  buildTaskSubjectData,
  filterTaskLibrary,
  getTaskStats,
  groupTasksByDeadline,
  TASK_RENDER_BATCH,
  visibleTaskRows,
  getTaskSubjectId as getSubjectId,
  normalizeTaskPriority as normalizePriority,
} from "../services/taskLibrary";

import "../styles/mobile/mobile-tasks.css";
import "../styles/tasks-v2.css";


// =========================================================
// HELPERS
// =========================================================

const PRIORITY_FILTER_OPTIONS = [
  {
    value: "all",
    label: "All priorities",
  },
  {
    value: "high",
    label: "High priority",
  },
  {
    value: "medium",
    label: "Medium priority",
  },
  {
    value: "low",
    label: "Low priority",
  },
];


const normalizeTaskPayload = (
  value
) => {
  if (
    typeof value ===
    "string"
  ) {
    return {
      title:
        value.trim(),

      subjectId:
        "",

      priority:
        "medium",

      dueDate:
        "",

      dueTime:
        "",
    };
  }

  return {
    title:
      String(
        value?.title ||
          ""
      ).trim(),

    subjectId:
      getSubjectId(
        value?.subjectId
      ),

    priority:
      normalizePriority(
        value?.priority
      ),

    dueDate:
      value?.dueDate ||
      "",

    dueTime:
      value?.dueTime ||
      "",
  };
};


// =========================================================
// TASKS
// =========================================================

function Tasks() {
  const {
    isGuest, firebaseUser,
  } = useAuth();


  const [
    tasks,
    setTasks,
  ] = useState([]);
  const toggleLocks = useRef(new Set());
  const [pendingToggles, setPendingToggles] = useState(() => new Set());
  const [groupLimits, setGroupLimits] = useState({});
  const [retainedTaskIds, setRetainedTaskIds] = useState(() => new Set());
  const revealTarget = useRef(null);
  // Keep acted-on rows mounted for this page visit, including drafts and
  // optimistic updates that move a task outside its group's visible prefix.
  const retainTask = useCallback(id => {
    const key = String(id);
    setRetainedTaskIds(current => current.has(key) ? current : new Set(current).add(key));
  }, []);


  const [
    subjects,
    setSubjects,
  ] = useState([]);


  const [
    loading,
    setLoading,
  ] = useState(true);


  const [
    error,
    setError,
  ] = useState("");


  const [
    activeView,
    setActiveView,
  ] = useState(
    "all"
  );


  const [
    searchQuery,
    setSearchQuery,
  ] = useState("");


  const [
    priorityFilter,
    setPriorityFilter,
  ] = useState(
    "all"
  );


  const [
    subjectFilter,
    setSubjectFilter,
  ] = useState(
    "all"
  );


  // =======================================================
  // FETCH
  // =======================================================

  useWorkspaceSearchIntent({ guest: isGuest, user: firebaseUser, kind: "task", rows: tasks, ready: !loading,
    select: task => { retainTask(task._id); setSearchQuery(task.title); setPriorityFilter("all"); setSubjectFilter("all"); setActiveView("all"); } });

  const fetchPageData =
    async (fresh = false) => {
      try {
        setLoading(true);

        setError("");

        let taskData = [];
        let subjectData = [];

        if (
          isGuest
        ) {
          [
            taskData,
            subjectData,
          ] =
            await Promise.all([
              localDb.getAll(
                "tasks"
              ),

              localDb.getAll(
                "subjects"
              ),
            ]);
        } else {
          [
            taskData,
            subjectData,
          ] =
            await Promise.all([
              readStudyData("/api/tasks", { fresh }),

              readStudyData("/api/subjects", { fresh }),
            ]);
        }

        const normalizedTasks =
          Array.isArray(
            taskData
          )
            ? taskData.map(
                (
                  task
                ) => ({
                  ...task,

                  priority:
                    normalizePriority(
                      task.priority
                    ),

                  subjectId:
                    getSubjectId(
                      task.subjectId
                    ) ||
                    null,

                  subjectName:
                    task.subjectName ||
                    "",

                  dueDate:
                    task.dueDate ||
                    null,

                  dueTime:
                    task.dueTime ||
                    "",
                })
              )
            : [];

        setTasks(
          normalizedTasks
        );

        setSubjects(
          Array.isArray(
            subjectData
          )
            ? subjectData
            : []
        );
      } catch (
        fetchError
      ) {
        console.error(
          "Failed to load tasks:",
          fetchError
        );

        setError(
          fetchError?.message ||
            "Could not load your tasks."
        );
      } finally {
        setLoading(false);
      }
    };


  useEffect(() => {
    fetchPageData();
  }, [
    isGuest,
  ]);


  // =======================================================
  // SUBJECT
  // =======================================================

  const getSubjectById =
    (
      subjectId
    ) => {
      const id =
        getSubjectId(
          subjectId
        );

      if (!id) {
        return null;
      }

      return (
        subjects.find(
          (
            subject
          ) =>
            String(
              subject._id
            ) ===
            id
        ) ||
        null
      );
    };


  // =======================================================
  // ADD
  // =======================================================

  const addTask =
    async (
      input
    ) => {
      const payload =
        normalizeTaskPayload(
          input
        );

      if (
        !payload.title
      ) {
        return null;
      }

      try {
        setError("");

        let newTask;

        if (
          isGuest
        ) {
          const timestamp =
            new Date()
              .toISOString();

          const subject =
            getSubjectById(
              payload.subjectId
            );

          newTask = {
            _id:
              createLocalId(),

            title:
              payload.title,

            subjectId:
              subject?._id ||
              null,

            subjectName:
              subject?.name ||
              "",

            priority:
              payload.priority,

            dueDate:
              payload.dueDate
                ? new Date(
                    payload.dueDate
                  ).toISOString()
                : null,

            dueTime:
              payload.dueDate
                ? payload.dueTime
                : "",

            completed:
              false,

            completedAt:
              null,

            createdAt:
              timestamp,

            updatedAt:
              timestamp,
          };

          await localDb.put(
            "tasks",
            newTask
          );
        } else {
          newTask =
            await apiRequest(
              "/api/tasks",
              {
                method:
                  "POST",

                body:
                  JSON.stringify({
                    title:
                      payload.title,

                    subjectId:
                      payload.subjectId ||
                      null,

                    priority:
                      payload.priority,

                    dueDate:
                      payload.dueDate ||
                      null,

                    dueTime:
                      payload.dueTime ||
                      "",
                  }),
              }
            );
        }

        retainTask(newTask._id);
        setTasks(
          (
            current
          ) => [
            newTask,
            ...current,
          ]
        );

        window.dispatchEvent(
          new Event(
            "studyos-tasks-updated"
          )
        );

        return newTask;
      } catch (
        addError
      ) {
        console.error(
          "Failed to add task:",
          addError
        );

        setError(
          addError?.message ||
            "Could not create task."
        );

        throw addError;
      }
    };


  // =======================================================
  // TOGGLE
  // =======================================================

  const toggleTask = async id => {
    const key = String(id);
    if (toggleLocks.current.has(key)) return;
    const task = tasks.find(item => String(item._id) === key);
    if (!task) return;
    retainTask(key);
    toggleLocks.current.add(key);
    setPendingToggles(prev => new Set(prev).add(key));
    setError("");

    const nextCompleted = !task.completed;
    const optimistic = {
      ...task,
      completed: nextCompleted,
      completedAt: nextCompleted ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString(),
    };
    const replaceTask = value => setTasks(current => current.map(
      item => String(item._id) === key ? value : item
    ));
    replaceTask(optimistic);

    try {
      const updatedTask = isGuest
        ? await localDb.updateTask(id, { completed: nextCompleted })
        : await apiRequest(`/api/tasks/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ completed: nextCompleted }),
          });
      if (!updatedTask || String(updatedTask._id) !== key) throw new Error("Could not verify the task update.");
      replaceTask(updatedTask);
      window.dispatchEvent(new Event("studyos-tasks-updated"));
    } catch (error) {
      if (isGuest && error?.status === 404) {
        setTasks(current => current.filter(item => String(item._id) !== key));
      } else {
        replaceTask(task);
      }
      setError(error?.message || "Could not update task. The previous state was restored.");
    } finally {
      toggleLocks.current.delete(key);
      setPendingToggles(prev => { const next = new Set(prev); next.delete(key); return next; });
    }
  };


  // =======================================================
  // UPDATE
  // =======================================================

  const updateTask =
    async (
      id,
      updates
    ) => {
      try {
        setError("");

        let updatedTask;

        if (
          isGuest
        ) {
          const nextUpdates = { ...updates };
          if (updates.title !== undefined) {
            const cleanTitle = String(updates.title).trim();
            if (!cleanTitle) throw new Error("Task title cannot be empty");
            nextUpdates.title = cleanTitle;
          }
          if (updates.priority !== undefined) {
            nextUpdates.priority = normalizePriority(updates.priority);
          }
          if (updates.dueDate !== undefined) {
            nextUpdates.dueDate = updates.dueDate
              ? new Date(updates.dueDate).toISOString()
              : null;
          }
          updatedTask = await localDb.updateTask(id, nextUpdates);
        } else {
          updatedTask =
            await apiRequest(
              `/api/tasks/${id}`,
              {
                method:
                  "PATCH",

                body:
                  JSON.stringify(
                    updates
                  ),
              }
            );
        }

        retainTask(updatedTask._id);
        setTasks(
          (
            current
          ) =>
            current.map(
              (
                task
              ) =>
                String(
                  task._id
                ) ===
                String(
                  updatedTask._id
                )
                  ? updatedTask
                  : task
            )
        );

        window.dispatchEvent(
          new Event(
            "studyos-tasks-updated"
          )
        );

        return updatedTask;
      } catch (
        updateError
      ) {
        console.error(
          "Failed to update task:",
          updateError
        );

        setError(
          updateError?.message ||
            "Could not update task."
        );

        throw updateError;
      }
    };


  // =======================================================
  // DELETE
  // =======================================================

  const deleteTask =
    async (
      id
    ) => {
      try {
        setError("");

        if (
          isGuest
        ) {
          await localDb.remove(
            "tasks",
            id
          );
        } else {
          await apiRequest(
            `/api/tasks/${id}`,
            {
              method:
                "DELETE",
            }
          );
        }

        setTasks(
          (
            current
          ) =>
            current.filter(
              (
                task
              ) =>
                String(
                  task._id
                ) !==
                String(id)
            )
        );

        window.dispatchEvent(
          new Event(
            "studyos-tasks-updated"
          )
        );
      } catch (
        deleteError
      ) {
        console.error(
          "Failed to delete task:",
          deleteError
        );

        setError(
          deleteError?.message ||
            "Could not delete task."
        );

        throw deleteError;
      }
    };


  // Rows keep stable action props, while each invocation uses the latest
  // committed page handlers (including current tasks, subjects and account).
  const rowActionsRef = useRef(null);
  useLayoutEffect(() => {
    rowActionsRef.current = { toggleTask, updateTask, deleteTask };
  });
  const rowActions = useMemo(() => ({
    onToggle: (...args) => rowActionsRef.current.toggleTask(...args),
    onUpdate: (...args) => rowActionsRef.current.updateTask(...args),
    onDelete: (...args) => rowActionsRef.current.deleteTask(...args),
  }), []);

  // =======================================================
  // STATS
  // =======================================================

  // Keep date-dependent labels reactive even when every row is memoized.
  // Sample on each page render, and wake once at midnight or on resume.
  const { todayKey, locale, timeZone } = getTaskDateContext();
  const dateContext = useMemo(() => ({ todayKey, locale, timeZone }), [todayKey, locale, timeZone]);
  const [, setDateSample] = useState(getTaskDateContext);
  useEffect(() => watchTaskDateContext(next => {
    setDateSample(previous => sameTaskDateContext(previous, next) ? previous : next);
  }), []);


  const taskLibrary = useMemo(() => buildTaskLibrary(tasks), [tasks]);
  const stats = useMemo(() => getTaskStats(taskLibrary, todayKey), [taskLibrary, todayKey]);


  // =======================================================
  // OPTIONS
  // =======================================================

  const { subjectsById, subjectOptions } = useMemo(
    () => buildTaskSubjectData(subjects),
    [subjects]
  );

  const subjectFilterOptions =
    useMemo(
      () => [
        {
          value:
            "all",

          label:
            "All subjects",
        },

        ...subjects.map(
          (
            subject
          ) => ({
            value:
              subject._id,

            label:
              subject.name,

            description:
              subject.code ||
              "Subject",

            color:
              subject.color ||
              "#737373",
          })
        ),
      ],
      [
        subjects,
      ]
    );


  // =======================================================
  // FILTERING
  // =======================================================

  const filteredTasks = useMemo(
    () => filterTaskLibrary(taskLibrary, { searchQuery, priorityFilter, subjectFilter, activeView, todayKey }),
    [taskLibrary, searchQuery, priorityFilter, subjectFilter, activeView, todayKey]
  );


  const deadlineGroups = useMemo(() => groupTasksByDeadline(filteredTasks, todayKey), [filteredTasks, todayKey]);
  const renderGroups = useMemo(() => deadlineGroups.map(group => ({
    ...group, shown: visibleTaskRows(group.tasks, groupLimits[group.id], retainedTaskIds),
  })), [deadlineGroups, groupLimits, retainedTaskIds]);

  function revealGroup(group, all = false) {
    const previous = groupLimits[group.id] ?? TASK_RENDER_BATCH;
    const limit = all ? Infinity : previous + TASK_RENDER_BATCH;
    const first = group.tasks.find((task, index) =>
      index >= previous && index < limit && !retainedTaskIds.has(String(task._id)));
    revealTarget.current = first?._id ?? null;
    setGroupLimits(current => ({ ...current, [group.id]: limit }));
  }
  useLayoutEffect(() => {
    if (revealTarget.current === null) return;
    const target = document.getElementById("studyos-task-row-" + revealTarget.current);
    revealTarget.current = null;
    target?.querySelector("button:not(:disabled)")?.focus();
  }, [groupLimits]);

  const clearFilters =
    () => {
      setSearchQuery("");

      setPriorityFilter(
        "all"
      );

      setSubjectFilter(
        "all"
      );

      setActiveView(
        "all"
      );
    };


  const filtersActive =
    Boolean(
      searchQuery.trim()
    ) ||
    priorityFilter !==
      "all" ||
    subjectFilter !==
      "all" ||
    activeView !==
      "all";


  // =======================================================
  // UI
  // =======================================================

  return (
    <div className="v2t-page v2t-clean v2t-dense">

      <header className="v2t-header td-page-header">
        <div>
          <h1>Tasks</h1>
          <p className="td-summary">
            {loading ? "Getting your tasks ready…" : <>
              <strong>{stats.pending}</strong> remaining
              {stats.overdue > 0 && <span className="td-summary-overdue"> · <strong>{stats.overdue}</strong> overdue</span>}
              <span> · {stats.completed} completed</span>
            </>}
          </p>
        </div>
      </header>

      <section className="v2t-workspace" aria-label="Task list">
        {/* ADD */}

        <AddTask
          onAdd={
            addTask
          }
          subjects={
            subjects
          }
        />


        {/* TABS */}

        <div className="td-toolbar"><div className="v2t-tabs">

          <button
            type="button"
            aria-pressed={activeView === "all"}
            className={
              activeView ===
              "all"
                ? "is-active"
                : ""
            }
            onClick={() =>
              setActiveView(
                "all"
              )
            }
          >
            All
          </button>

          <button
            type="button"
            aria-pressed={activeView === "today"}
            className={
              activeView ===
              "today"
                ? "is-active"
                : ""
            }
            onClick={() =>
              setActiveView(
                "today"
              )
            }
          >
            Today

            {stats.dueToday >
              0 && (
              <span>
                {stats.dueToday}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-pressed={activeView === "upcoming"}
            className={
              activeView ===
              "upcoming"
                ? "is-active"
                : ""
            }
            onClick={() =>
              setActiveView(
                "upcoming"
              )
            }
          >
            Upcoming
          </button>

          <button
            type="button"
            aria-pressed={activeView === "completed"}
            className={
              activeView ===
              "completed"
                ? "is-active"
                : ""
            }
            onClick={() =>
              setActiveView(
                "completed"
              )
            }
          >
            Completed
          </button>

        </div>


        {/* FILTERS */}

        <div className="v2t-filters">

          <label className="v2t-search">

            <Search
              size={16}
            />

            <input
              type="search"
              value={
                searchQuery
              }
              onChange={(
                event
              ) =>
                setSearchQuery(
                  event.target.value
                )
              }
              placeholder="Search tasks..." aria-label="Search tasks"
            />

          </label>

          <StudySelect
            value={
              priorityFilter
            }
            onChange={
              setPriorityFilter
            }
            options={
              PRIORITY_FILTER_OPTIONS
            }
            placeholder="All priorities"
            className="v2t-select"
            ariaLabel="Filter by priority"
          />

          <StudySelect
            value={
              subjectFilter
            }
            onChange={
              setSubjectFilter
            }
            options={
              subjectFilterOptions
            }
            placeholder="All subjects"
            className="v2t-select"
            ariaLabel="Filter by subject"
          />

          {filtersActive && (
            <button
              type="button"
              className="v2t-clear"
              onClick={
                clearFilters
              }
            >
              Clear
            </button>
          )}

        </div>


        </div>{/* ERROR */}

        {error && (
          <div
            className="v2t-error" role="alert"
          >
            <AlertTriangle
              size={15}
            />

            <span>{error}</span>
            <button type="button" className="v2t-clear" disabled={loading || pendingToggles.size > 0} onClick={() => fetchPageData(true)}>Retry</button>
          </div>
        )}


        {/* LIST */}

        <div className="v2t-list">

          {loading ? (
            <WorkspaceSkeleton kind="tasks" count={5} />
          ) : filteredTasks.length === 0 ? (
            <WorkspaceEmpty
              icon={<ListTodo size={24} />}
              title={tasks.length === 0 ? "No tasks yet" : "Nothing matches this view"}
              description={tasks.length === 0 ? "Create your first task and start planning your study work." : "Try another filter or clear the current search."}
              action={tasks.length > 0 && filtersActive && (
                <button type="button" className="v2t-clear" onClick={clearFilters}>Clear filters</button>
              )}
            />
          ) : (

            renderGroups.flatMap(group => [
              <h2 className={"td-group-title td-group-" + group.id} key={"section:" + group.id}>
                <span>{group.label}</span><span className="td-group-count">{group.tasks.length}</span>
              </h2>,
              ...group.shown.map(task => (
                <TaskItem
                  key={"task:" + task._id}
                  task={task}
                  subjectsById={subjectsById}
                  subjectOptions={subjectOptions}
                  dateContext={dateContext}
                  focusOwner={isGuest ? "guest" : firebaseUser?.uid ? `account:${firebaseUser.uid}` : null}
                  togglePending={pendingToggles.has(String(task._id))}
                  onRetain={retainTask}
                  {...rowActions}
                />
              )),
              ...(group.shown.length < group.tasks.length ? [
                <div className="td-group-more" key={"more:" + group.id}
                  data-task-remaining={group.tasks.length - group.shown.length}>
                  <span>Showing {group.shown.length} of {group.tasks.length}</span>
                  <button type="button" className="v2t-clear" aria-label={"Show more " + group.label + " tasks"}
                    onClick={() => revealGroup(group)}>Show more</button>
                  {group.tasks.length - group.shown.length > TASK_RENDER_BATCH &&
                    <button type="button" className="v2t-clear" aria-label={"Show all " + group.label + " tasks"}
                      onClick={() => revealGroup(group, true)}>Show all</button>}
                </div>
              ] : []),
            ])

          )}

        </div>

      </section>

    </div>
  );
}


export default Tasks;
