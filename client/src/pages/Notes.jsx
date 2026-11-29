import { useLocation, useNavigate } from "react-router";
import { callDevice, hasNativeDevice } from "../services/nativeDevice";
import { focusScope } from "../services/nativeFocus";
import RecoveryBoundary from "../components/RecoveryBoundary";
import { noteDrafts, noteFields, GUEST_DRAFT_SCOPE } from "../services/noteDrafts";
import { loadModuleWithDeadline } from "../services/deadline";
import DialogSurface from "../components/DialogSurface";
import { WorkspaceSkeleton, WorkspaceEmpty } from "../components/WorkspaceStates";

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Clock3,
  FileText,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Save,
  Trash2,
  X,
  AlertCircle,
  StickyNote,
} from "../components/icons";
import apiRequest, { readStudyData, resolveNativeSyncedId } from "../services/api";
import { createLocalId, localDb } from "../services/localDb";
import { useAuth } from "../context/AuthContext";
import StudySelect from "../components/StudySelect";
import "../styles/notes-phase2.css";

const RichNoteEditor = lazy(() => loadModuleWithDeadline(() => import("../components/RichNoteEditor")));

const idOf = (value) =>
  value && typeof value === "object"
    ? String(value._id || value.id || "")
    : String(value || "");

const words = (text) =>
  String(text || "").trim().split(/\s+/).filter(Boolean).length;

const dated = (value) => new Date(value || 0).getTime() || 0;

const timestamp = (note) =>
  dated(note.updatedAt || note.createdAt);

function updatedAgo(value) {
  const time = dated(value);
  if (!time) return "Recently";

  const elapsed = Math.max(0, Date.now() - time);

  if (elapsed < 60_000) return "Just now";
  if (elapsed < 3_600_000)
    return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000)
    return `${Math.floor(elapsed / 3_600_000)}h ago`;
  if (elapsed < 604_800_000)
    return `${Math.floor(elapsed / 86_400_000)}d ago`;

  return new Date(time).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

function NoteTile({ note, subject, active, onOpen }) {
  const text = String(note.content || "").trim();
  const preview = text ? text.slice(0, 600) : "Start writing your ideas…";

  return (
    <button
      type="button"
      className={`n3-tile${active ? " is-active" : ""}`}
      style={{
        "--n3-accent": subject?.color || "#858585",
      }}
      aria-current={active ? "true" : undefined}
      onClick={() => onOpen(note)}
    >
      <span className="n3-tile-top">
        <span className="n3-tile-icon">
          <FileText size={17} />
        </span>

        {note.pinned && (
          <Pin
            size={14}
            className="n3-tile-pin"
            aria-label="Pinned"
          />
        )}
      </span>

      <strong className="n3-tile-title">
        {note.title || "Untitled Note"}
      </strong>

      <span className="n3-tile-preview">
        {preview}
      </span>

      <span className="n3-tile-bottom">
        <span className="n3-subject-tag">
          <i />
          {subject?.name ||
            note.subjectName ||
            "Personal"}
        </span>

        <span>
          {updatedAgo(
            note.updatedAt || note.createdAt
          )}
        </span>
      </span>
    </button>
  );
}

export default function Notes() {
  const { isGuest, firebaseUser } = useAuth();
  const location=useLocation(),navigate=useNavigate();
  const quick=new URLSearchParams(location.search).has("quick");
  const sharedText=location.state?.sharedText;
  const draftScope = isGuest ? GUEST_DRAFT_SCOPE : firebaseUser;

  const [notes, setNotes] = useState([]);
  const [subjects, setSubjects] = useState([]);

  const [selectedNote, setSelectedNote] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [mobileLayout, setMobileLayout] = useState(() => window.matchMedia("(max-width: 900px)").matches);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [subjectId, setSubjectId] = useState("");

  const [search, setSearch] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [sortBy, setSortBy] = useState("updated");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [draftRecovery, setDraftRecovery] = useState(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const fieldsRef = useRef(noteFields(null));

  const selectedNoteRef = useRef(null);
  const savingRef = useRef(false);
  const editVersion = useRef(0);
  const titleInputRef = useRef(null);
  const focusNewTitle = useRef(false);

  const changeField = (field, value) => {
    const next = { ...fieldsRef.current, [field]: value };
    fieldsRef.current = next;
    noteDrafts.remember(draftScope, selectedNoteRef.current, next, { pendingSave: savingRef.current });
    editVersion.current += 1;
    setSavedNotice("");
    setError("");
    if (field === "title") setTitle(value);
    else if (field === "content") setContent(value);
    else setSubjectId(value);
  };

  const subjectsById = useMemo(
    () =>
      new Map(
        subjects.map((subject) => [
          String(subject._id),
          subject,
        ])
      ),
    [subjects]
  );

  const subjectFor = (note) =>
    subjectsById.get(idOf(note?.subjectId));

  const selectNote = (note) => {
    selectedNoteRef.current = note;
    setSelectedNote(note);

    const recovered = note ? noteDrafts.recover(draftScope, note) : null;
    const fields = recovered?.fields || noteFields(note);
    fieldsRef.current = fields;
    setTitle(fields.title);
    setContent(fields.content);
    setSubjectId(fields.subjectId);
    setDraftRecovery(recovered ? { conflict: recovered.conflict } : null);
    setSavedNotice("");
    return Boolean(recovered);
  };

  const loadNotes = useCallback(
    async (manual = false) => {
      if (manual) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setError("");

      try {
        const [noteData, subjectData] =
          await Promise.all([
            isGuest
              ? localDb.getAll("notes")
              : readStudyData("/api/notes", { fresh: manual }),

            isGuest
              ? localDb.getAll("subjects")
              : readStudyData("/api/subjects", { fresh: manual }),
          ]);

        const allNotes = Array.isArray(noteData)
          ? noteData
          : [];

        setNotes(allNotes);

        setSubjects(
          Array.isArray(subjectData)
            ? subjectData
            : []
        );

        const currentId = idOf(
          selectedNoteRef.current?._id
        );

        const draftId = noteDrafts.latestId(draftScope);
        const resolvedId=resolveNativeSyncedId(currentId || draftId);
        const next =
          allNotes.find(note => idOf(note._id) === resolvedId) ||
          allNotes.find(note => idOf(note._id) === resolveNativeSyncedId(draftId)) ||
          allNotes[0] || null;
        // A new offline note gets its real server ID at sync. Preserve any
        // edits made while the upload was in flight before replacing the ID.
        if(currentId && next && currentId!==resolvedId && idOf(next._id)===resolvedId){
          const draft=noteDrafts.recover(draftScope,selectedNoteRef.current);
          if(draft){noteDrafts.remember(draftScope,next,draft.fields);noteDrafts.remove(draftScope,currentId);}
        }
        const recovered = selectNote(next);
        if (recovered && window.matchMedia("(max-width: 900px)").matches) setEditorOpen(true);
      } catch (failure) {
        console.error("Loading notes failed", failure);

        setError(
          failure?.message || "Could not load notes."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isGuest, draftScope]
  );

  useEffect(() => {
    loadNotes();
    let refreshTimer;
    const refreshSynced=()=>{
      clearTimeout(refreshTimer);
      if(savingRef.current){refreshTimer=setTimeout(refreshSynced,350);return;}
      void loadNotes(true);
    };
    window.addEventListener("studyos-offline-sync-complete",refreshSynced);
    return ()=>{clearTimeout(refreshTimer);window.removeEventListener("studyos-offline-sync-complete",refreshSynced);};
  }, [loadNotes]);

  useEffect(() => {
    const refreshSubjects = async () => {
      try {
        const data = isGuest
          ? await localDb.getAll("subjects")
          : await readStudyData("/api/subjects", { fresh: true });

        setSubjects(
          Array.isArray(data) ? data : []
        );
      } catch (failure) {
        console.error(
          "Refreshing subjects failed",
          failure
        );
      }
    };

    window.addEventListener(
      "studyos-subjects-updated",
      refreshSubjects
    );

    return () => {
      window.removeEventListener(
        "studyos-subjects-updated",
        refreshSubjects
      );
    };
  }, [isGuest]);

  const dirty =
    Boolean(selectedNote) &&
    (title !== (selectedNote.title || "") ||
      content !== (selectedNote.content || "") ||
      subjectId !== idOf(selectedNote.subjectId));

  const saveNote = async ({
    pinned,
    silent = false,
  } = {}) => {
    if (
      !selectedNote ||
      savingRef.current ||
      refreshing ||
      creating ||
      deleting
    ) return false;

    if (draftRecovery && silent) {
      setError("Review the recovered draft and save it, or discard the draft to use the saved note.");
      return false;
    }

    if (content.length > 200000) {
      setError("Note exceeds the 200,000 character limit.");
      return false;
    }

    const savedVersion = editVersion.current;
    const submitted = { title, content, subjectId };
    const originalNote = selectedNote;

    savingRef.current = true;
    setSaving(true);
    setError("");

    try {
      const payload = {
        title: title.trim() || "Untitled Note",
        content,
        subjectId: subjectId || null,
        pinned:
          pinned === undefined
            ? Boolean(selectedNote.pinned)
            : Boolean(pinned),
      };

      let updated;

      if (isGuest) {
        updated = {
          ...selectedNote,
          ...payload,
          subjectName:
            subjectsById.get(subjectId)?.name || "",
          updatedAt: new Date().toISOString(),
        };

        await localDb.put("notes", updated);
      } else {
        updated = await apiRequest(
          `/api/notes/${selectedNote._id}`,
          {
            method: "PUT",
            body: JSON.stringify(payload),
          }
        );
      }

      if (!updated || idOf(updated._id) !== resolveNativeSyncedId(idOf(originalNote._id))) {
        throw new Error("The note save could not be verified. Your draft is still available.");
      }
      noteDrafts.commit(draftScope, originalNote, submitted, updated);
      setDraftRecovery(null);
      setNotes((current) =>
        current.map((note) =>
          (idOf(note._id) === idOf(updated._id) || idOf(note._id) === idOf(originalNote._id))
            ? updated
            : note
        )
      );

      selectedNoteRef.current = updated;
      setSelectedNote(updated);

      const unchanged =
        editVersion.current === savedVersion;

      if (unchanged) {
        fieldsRef.current = noteFields(updated);
        setTitle(updated.title || "");
        setContent(updated.content || "");
        setSubjectId(idOf(updated.subjectId));
      }

      if (!silent) {
        setSavedNotice(updated._offlinePending ? "Saved on device · pending sync" : "Saved");
      }

      window.dispatchEvent(
        new Event("studyos-notes-updated")
      );

      return unchanged;
    } catch (failure) {
      console.error("Saving note failed", failure);
      // Keep failed/uncertain writes visible for explicit recovery.
      setDraftRecovery({ conflict: false });

      setError(
        failure?.message ||
          "Could not save the note."
      );

      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openNote = async (note) => {
    if (
      savingRef.current ||
      creating ||
      deleting ||
      loading ||
      refreshing ||
      confirmDelete
    ) return;

    if (idOf(selectedNote?._id) === idOf(note._id)) {
      setEditorOpen(
        window.matchMedia("(max-width: 900px)").matches
      );
      return;
    }

    if (
      selectedNote &&
      idOf(selectedNote._id) !== idOf(note._id) &&
      dirty
    ) {
      const saved = await saveNote({
        silent: true,
      });

      if (!saved) return;
    }

    selectNote(note);

    setEditorOpen(
      window.matchMedia("(max-width: 900px)").matches
    );
  };

  const closeEditor = async () => {
    if (savingRef.current || deleting || refreshing) return;

    if (dirty) {
      const saved = await saveNote({
        silent: true,
      });

      if (!saved) return;
    }

    setEditorOpen(false);
  };

  const createNote = async (shared="") => {
    if (creating || savingRef.current || deleting || loading || refreshing) return;

    if (dirty) {
      const saved = await saveNote({
        silent: true,
      });

      if (!saved) return;
    }

    setCreating(true);
    setError("");

    try {
      const initialSubject =
        subjectFilter !== "all" &&
        subjectFilter !== "none"
          ? subjectFilter
          : "";

      const payload = {
        title: typeof shared==="string"&&shared?"Shared note":"Untitled Note",
        content: typeof shared==="string"?shared:"",
        subjectId: initialSubject || null,
        pinned: false,
      };

      let newNote;

      if (isGuest) {
        const now = new Date().toISOString();

        newNote = {
          _id: createLocalId(),
          ...payload,
          subjectName:
            subjectsById.get(initialSubject)?.name ||
            "",
          createdAt: now,
          updatedAt: now,
        };

        await localDb.put("notes", newNote);
      } else {
        newNote = await apiRequest("/api/notes", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }

      setNotes((current) => [
        newNote,
        ...current,
      ]);

      setSearch("");

      if (subjectFilter === "none") {
        setSubjectFilter("all");
      }

      focusNewTitle.current = true;
      selectNote(newNote);

      setEditorOpen(
        window.matchMedia("(max-width: 900px)").matches
      );

      window.dispatchEvent(
        new Event("studyos-notes-updated")
      );
    } catch (failure) {
      console.error("Creating note failed", failure);

      setError(
        failure?.message ||
          "Could not create a note."
      );
    } finally {
      setCreating(false);
    }
  };

  const shortcutHandled=useRef(false);
  useEffect(()=>{if(!loading&&!refreshing&&quick&&!shortcutHandled.current){shortcutHandled.current=true;navigate("/app/notes",{replace:true});void createNote();}if(!quick)shortcutHandled.current=false;},[quick,loading,refreshing]);
  const togglePin = async () => {
    if (!selectedNote || pinning || savingRef.current || refreshing || deleting) return;

    setPinning(true);

    try {
      const next = !selectedNote.pinned;

      const saved = await saveNote({
        pinned: next,
        silent: true,
      });

      if (saved) {
        setSavedNotice(
          next ? "Pinned" : "Unpinned"
        );
      }
    } finally {
      setPinning(false);
    }
  };

  const deleteNote = async () => {
    if (!selectedNote || deleting || savingRef.current || refreshing) return;

    setDeleting(true);
    setError("");

    try {
      const target = selectedNote._id;

      if (isGuest) {
        await localDb.remove("notes", target);
      } else {
        await apiRequest(
          `/api/notes/${target}`,
          { method: "DELETE" }
        );
      }

      noteDrafts.remove(draftScope, target);
      const remaining = notes.filter(
        (note) =>
          idOf(note._id) !== idOf(target)
      );

      setNotes(remaining);
      selectNote(remaining[0] || null);

      setEditorOpen(false);
      setConfirmDelete(false);

      window.dispatchEvent(
        new Event("studyos-notes-updated")
      );
    } catch (failure) {
      console.error("Deleting note failed", failure);

      setError(
        failure?.message ||
          "Could not delete the note."
      );
    } finally {
      setDeleting(false);
    }
  };

  const visibleNotes = useMemo(() => {
    const query = search.trim().toLowerCase();

    return notes
      .filter((note) => {
        const sid = idOf(note.subjectId);

        if (subjectFilter === "none" && sid)
          return false;

        if (
          subjectFilter !== "all" &&
          subjectFilter !== "none" &&
          sid !== subjectFilter
        ) {
          return false;
        }

        if (!query) return true;

        return [
          note.title,
          note.content,
          subjectsById.get(sid)?.name,
          note.subjectName,
        ].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(query)
        );
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) {
          return Number(b.pinned) - Number(a.pinned);
        }

        if (sortBy === "title") {
          return String(a.title || "").localeCompare(
            String(b.title || "")
          );
        }

        if (sortBy === "created") {
          return (
            dated(b.createdAt) -
            dated(a.createdAt)
          );
        }

        if (sortBy === "words") {
          return (
            words(b.content) -
            words(a.content)
          );
        }

        return timestamp(b) - timestamp(a);
      });
  }, [
    notes,
    search,
    sortBy,
    subjectFilter,
    subjectsById,
  ]);

  const subjectOptions = useMemo(
    () => [
      { value: "all", label: "All subjects" },
      { value: "none", label: "Unassigned" },

      ...subjects.map((subject) => ({
        value: String(subject._id),
        label: subject.name,
        description: subject.code || undefined,
        color: subject.color || "#858585",
      })),
    ],
    [subjects]
  );

  const editorSubjectOptions = useMemo(
    () => [
      { value: "", label: "Unassigned" },
      ...subjectOptions.slice(2),
    ],
    [subjectOptions]
  );

  const sortOptions = [
    { value: "updated", label: "Last edited" },
    { value: "created", label: "Newest" },
    { value: "title", label: "Title A–Z" },
    { value: "words", label: "Most words" },
  ];

  const pinnedCount = notes.filter(
    (note) => note.pinned
  ).length;

  useEffect(() => {
    if (!editorOpen || !mobileLayout) return;

    const previous =
      document.body.style.overflow;

    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previous;
    };
  }, [editorOpen, mobileLayout]);

  useEffect(() => {
    const onKey = (event) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "s"
      ) {
        if (!selectedNote || !dirty) return;

        event.preventDefault();

        if (!saving) saveNote();
      }
    };

    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
    };
  });

  useEffect(() => {
    if (
      !dirty ||
      saving ||
      creating ||
      deleting ||
      pinning ||
      refreshing ||
      loading ||
      confirmDelete ||
      confirmDiscard ||
      draftRecovery ||
      error
    ) return;

    const timer = window.setTimeout(() => {
      saveNote({ silent: true });
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [
    dirty,
    title,
    content,
    subjectId,
    selectedNote,
    subjectsById,
    isGuest,
    saving,
    creating,
    deleting,
    pinning,
    refreshing,
    loading,
    confirmDelete,
    draftRecovery,
    confirmDiscard,
    error,
  ]);

  useEffect(() => {
    if (!focusNewTitle.current || creating) return;

    focusNewTitle.current = false;

    const frame = requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });

    return () => cancelAnimationFrame(frame);
  }, [selectedNote, creating, editorOpen]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");

    const onResize = () => {
      setMobileLayout(query.matches);
      if (!query.matches) setEditorOpen(false);
    };

    query.addEventListener("change", onResize);

    return () =>
      query.removeEventListener("change", onResize);
  }, []);

  return (
    <div className="n3-page n3-clean">
      <header className="n3-header">
        <div>
          <span className="n3-eyebrow">
            YOUR WORKSPACE
          </span>

          <h1>Notes</h1>

          <p>
            A home for everything worth remembering.
          </p>
        </div>

        <button
          className="n3-new"
          type="button"
          onClick={createNote}
          disabled={creating || saving || loading || refreshing || deleting}
        >
          <Plus size={19} />

          <span>
            {creating ? "Creating…" : "New note"}
          </span>
        </button>
      </header>

      {error && (
        <div className="n3-error" role="alert">
          <AlertCircle size={17} />

          <span>{error}</span>

          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError("")}
          >
            <X size={17} />
          </button>
        </div>
      )}

      <div
        className={`n3-workspace${
          selectedNote ? "" : " is-empty"
        }`}
      >
        <section
          className="n3-library"
          aria-label="Your notes"
        >
      <div
        className="n3-summary"
        aria-label="Note library summary"
      >
        <span>
          <StickyNote size={15} />
          <strong>{loading ? "—" : notes.length}</strong> notes
        </span>

        <span>
          <Pin size={15} />
          <strong>{loading ? "—" : pinnedCount}</strong> pinned
        </span>

        <button
          type="button"
          onClick={() => loadNotes(true)}
          disabled={loading || refreshing || saving || dirty || creating || deleting}
          title="Refresh notes"
        >
          <RefreshCw
            size={16}
            className={
              refreshing ? "n3-spin" : ""
            }
          />

          Refresh
        </button>
      </div>

      <section
        className="n3-controls"
        aria-label="Find notes"
      >
        <label className="n3-search">
          <Search size={18} />

          <input
            type="search"
            value={search}
            onChange={(event) =>
              setSearch(event.target.value)
            }
            placeholder="Search your notes"
            aria-label="Search notes"
          />

          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch("")}
            >
              <X size={16} />
            </button>
          )}
        </label>

        <StudySelect
          className="n3-select"
          value={subjectFilter}
          onChange={setSubjectFilter}
          options={subjectOptions}
          ariaLabel="Filter by subject"
        />

        <StudySelect
          className="n3-select"
          value={sortBy}
          onChange={setSortBy}
          options={sortOptions}
          ariaLabel="Sort notes"
        />
      </section>


          <div className="n3-library-heading">
            <h2>Your notes</h2>

            <span>
              {loading ? "—" : visibleNotes.length}
            </span>
          </div>

          {loading ? (
            <WorkspaceSkeleton kind="notes" />
          ) : visibleNotes.length === 0 ? (
            <WorkspaceEmpty
              icon={<BookOpen size={24} />}
              title={notes.length ? "No matching notes" : "Your ideas start here"}
              description={notes.length ? "Try another keyword or subject." : "Write something down and find it here anytime."}
              action={!notes.length && (
                <button className="n3-empty-action" type="button" disabled={creating} onClick={createNote}>
                  <Plus size={17} /> Create your first note
                </button>
              )}
            />
          ) : (
            <div className="n3-masonry">

              {[
                {
                  label: "Pinned",
                  items: visibleNotes.filter((note) => note.pinned),
                },
                {
                  label: "All notes",
                  items: visibleNotes.filter((note) => !note.pinned),
                },
              ].map((group) =>
                group.items.length > 0 ? (
                  <div
                    className="nr-note-group"
                    key={group.label}
                  >

                    <div className="nr-group-label">
                      {group.label}
                    </div>

                    {group.items.map((note) => (
                      <NoteTile
                        key={note._id}
                        note={note}
                        subject={subjectFor(note)}
                        active={
                          idOf(selectedNote?._id) === idOf(note._id)
                        }
                        onOpen={openNote}
                      />
                    ))}

                  </div>
                ) : null
              )}

            </div>
          )}
        </section>

        {sharedText&&<div className="n3-recovered-draft" role="status"><span>Shared text received. Create a new note with this text?</span><button type="button" disabled={loading||creating} onClick={()=>{navigate("/app/notes",{replace:true,state:null});void createNote(String(sharedText));}}>Create note</button><button type="button" onClick={()=>navigate("/app/notes",{replace:true,state:null})}>Discard</button></div>}
        {!selectedNote && (
          <div className="nr-no-document">
            <BookOpen size={30} />
            <h2>No note selected</h2>
            <p>Create a note to start writing.</p>
          </div>
        )}

        {selectedNote && (editorOpen || !mobileLayout) && (
          <div
            className={`n3-editor-layer${
              editorOpen ? " is-open" : ""
            }`}
          >
            <div
              className="n3-editor-backdrop" data-dialog-backdrop
              onClick={closeEditor}
              aria-hidden="true"
            />

            <DialogSurface onDismiss={closeEditor} as="section" initialFocus=".n3-back" active={editorOpen && mobileLayout}
              className="n3-editor"
              aria-label="Note editor"
            >
              <div
                className="n3-sheet-handle"
                aria-hidden="true"
              />

              <div className="n3-editor-bar">
                <button
                  type="button"
                  className="n3-back"
                  onClick={closeEditor}
                  aria-label="Back to notes"
                >
                  <ArrowLeft size={20} />
                </button>

                <span
                  className={`n3-save-status${dirty && error ? " is-error" : saving || dirty ? " is-pending" : " is-saved"}`}
                  role="status"
                >
                  {saving ? (
                    <>
                      <RefreshCw size={14} className="n3-spin" />
                      Saving...
                    </>
                  ) : dirty ? (
                    error ? "Save failed" : "Unsaved changes"
                  ) : (
                    <>
                      <Check size={15} />
                      {savedNotice || "Saved"}
                    </>
                  )}
                </span>

                <div className="n3-editor-tools">
                  <button
                    type="button"
                    onClick={togglePin}
                    disabled={pinning || saving}
                    aria-label={
                      selectedNote.pinned
                        ? "Unpin note"
                        : "Pin note"
                    }
                    title={
                      selectedNote.pinned
                        ? "Unpin"
                        : "Pin"
                    }
                  >
                    {selectedNote.pinned ? (
                      <PinOff size={19} />
                    ) : (
                      <Pin size={19} />
                    )}
                  </button>

                  <button
                    type="button"
                    className="n3-delete-trigger"
                    onClick={() =>
                      setConfirmDelete(true)
                    }
                    disabled={deleting || saving}
                    aria-label="Delete note"
                    title="Delete"
                  >
                    <Trash2 size={19} />
                  </button>
                </div>
              </div>

              <div className="n3-editor-scroll">
                <input
                  className="n3-title-input"
                  ref={titleInputRef}
                  type="text"
                  maxLength={160}
                  value={title}
                  placeholder="Untitled note"
                  onChange={event => changeField("title", event.target.value)}
                  aria-label="Note title"
                />

                <div className="n3-note-meta">
                  <StudySelect
                    className="n3-editor-select"
                    value={subjectId}
                    onChange={value => changeField("subjectId", String(value))}
                    options={editorSubjectOptions}
                    ariaLabel="Choose note subject"
                  />

                  <span>
                    <Clock3 size={14} />

                    {updatedAgo(
                      selectedNote.updatedAt ||
                        selectedNote.createdAt
                    )}
                  </span>
                </div>

                {hasNativeDevice()&&<NativeNoteAttachments key={idOf(selectedNote._id)} scope={focusScope(isGuest,firebaseUser?.uid)} note={idOf(selectedNote._id)}/>}
                <div className="n3-editor-paper">

                  {draftRecovery && (
                    <div className="n3-recovered-draft" role="status">
                      <span>{draftRecovery.conflict
                        ? "This note changed since you last edited it. Saving will keep your recovered version."
                        : "Your unsaved draft was recovered. Save when you’re ready."}</span>
                      <button type="button" onClick={() => setConfirmDiscard(true)} disabled={saving}>Discard draft</button>
                    </div>
                  )}
                  <RecoveryBoundary key={idOf(selectedNote._id)} fallback={() => (
                    <div className="n3-editor-recovery">
                      <p role="status">The visual editor couldn’t load. You can still edit and save this note in Markdown.</p>
                      <textarea className="nr-markdown-source" aria-label="Markdown source" value={content}
                        onChange={event => changeField("content", event.target.value)} />
                    </div>
                  )}>
                  <Suspense fallback={<WorkspaceSkeleton count={3} label="note editor" />}>
                    <RichNoteEditor
                      key={idOf(selectedNote._id)}
                      value={content}
                      onChange={value => changeField("content", value)}
                    />
                  </Suspense>
                  </RecoveryBoundary>

                </div>

                <div className="n3-editor-count">
                  <span>
                    {words(content)} words
                  </span>

                  <span>
                    {content.length.toLocaleString(
                      "en-IN"
                    )} characters
                  </span>
                </div>
              </div>

              <div className="n3-editor-footer">
                <span
                  className={`n3-footer-hint${error && dirty ? " is-error" : ""}`}
                >
                  {error && dirty
                    ? error
                    : draftRecovery ? "Save or discard recovered draft" : "Autosave enabled"}
                </span>

                <button
                  type="button"
                  className="n3-save"
                  onClick={() => saveNote()}
                  disabled={!dirty || saving}
                >
                  <Save size={17} />

                  {saving
                    ? "Saving…"
                    : "Save note"}
                </button>
              </div>
            </DialogSurface>
          </div>
        )}
      </div>

      {confirmDiscard && selectedNote && (
        <div className="n3-confirm-overlay" role="presentation">
          <DialogSurface as="section" className="n3-confirm" role="alertdialog"
            aria-labelledby="n3-discard-heading" aria-describedby="n3-discard-description"
            onDismiss={() => setConfirmDiscard(false)}>
            <h2 id="n3-discard-heading">Discard unsaved draft?</h2>
            <p id="n3-discard-description">Your saved note will be restored. Unsaved changes in this draft will be lost.</p>
            <div>
              <button type="button" onClick={() => setConfirmDiscard(false)}>Cancel</button>
              <button className="is-danger" type="button" onClick={() => {
                noteDrafts.remove(draftScope, selectedNote._id);
                selectNote(selectedNote);
                setError("");
                setConfirmDiscard(false);
              }}>Discard draft</button>
            </div>
          </DialogSurface>
        </div>
      )}
      {confirmDelete && selectedNote && (
        <div
          className="n3-confirm-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (
              event.target ===
                event.currentTarget &&
              !deleting
            ) {
              setConfirmDelete(false);
            }
          }}
        >
          <DialogSurface onDismiss={() => { if (!deleting) setConfirmDelete(false); }} as="section"
            className="n3-confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="n3-confirm-heading"
            aria-describedby="n3-confirm-desc"
          >
            <span className="n3-confirm-icon">
              <Trash2 size={22} />
            </span>

            <h2 id="n3-confirm-heading">
              Delete this note?
            </h2>

            <p id="n3-confirm-desc">
              “
              {selectedNote.title ||
                "Untitled Note"}
              ” will be permanently deleted.
            </p>

            <div>
              <button
                type="button"
                onClick={() =>
                  setConfirmDelete(false)
                }
                disabled={deleting}
              >
                Cancel
              </button>

              <button
                className="is-danger"
                type="button"
                onClick={deleteNote}
                disabled={deleting}
              >
                {deleting
                  ? "Deleting…"
                  : "Delete note"}
              </button>
            </div>
          </DialogSurface>
        </div>
      )}
    </div>
  );
}

function NativeNoteAttachments({scope,note}){
 const [rows,setRows]=useState([]),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 useEffect(()=>{let live=true;callDevice("listAttachments",{scope,note}).then(r=>{if(live)setRows(r.rows||[]);}).catch(()=>{});return()=>{live=false;};},[scope,note]);
 async function act(method,id){setBusy(true);setMessage("");try{const r=await callDevice(method,{scope,note,id});if(r?.rows)setRows(r.rows);}catch(e){setMessage(e.message);}finally{setBusy(false);}}
 return <details className="android-ambient-focus"><summary>PDF & image attachments · {rows.length}</summary><div className="android-ambient-controls"><p>Files up to 10 MB are private to this device; they do not sync to the cloud.</p><button type="button" className="settings-v2-secondary-button" disabled={busy||note.startsWith("offline-")} onClick={()=>act("importAttachment")}>Import PDF or image</button>{rows.map(r=><div key={r.id} className="android-device-actions"><button type="button" className="settings-v2-secondary-button" disabled={busy} onClick={()=>act("openAttachment",r.id)}>{r.name}</button><button type="button" className="settings-v2-secondary-button" disabled={busy} onClick={()=>{if(window.confirm("Remove this local attachment?"))act("removeAttachment",r.id);}}>Remove</button></div>)}{message&&<p role="status">{message}</p>}</div></details>;
}
