import { useSearchParams } from "react-router";
import { auth } from "../firebase";
import { validDocumentId, pageNumber, firstDocumentSource } from "../services/documentStudyCore.mjs";
import { useWorkspaceSearchIntent } from "../services/useWorkspaceSearchIntent";
import RecoveryBoundary from "../components/RecoveryBoundary";
import { noteDrafts, noteFields, GUEST_DRAFT_SCOPE } from "../services/noteDrafts";
import { loadModuleWithDeadline } from "../services/deadline";
import DialogSurface from "../components/DialogSurface";
import { WorkspaceSkeleton, WorkspaceEmpty } from "../components/WorkspaceStates";

import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Cards,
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
  MoreHorizontal,
} from "../components/icons";
import { offlineEnabled } from "../services/offlinePreference";
import apiRequest, { readStudyData, invalidateStudyData, runOfflineSync } from "../services/api";
import { createLocalId, localDb } from "../services/localDb";
import { useAuth } from "../context/AuthContext";
import { buildNoteLibrary, createNoteTileDateLabeler, idOf, updatedNoteLabel, words } from "../services/noteLibrary";
import StudySelect from "../components/StudySelect";
import "../styles/notes-phase2.css";
import "../styles/mobile/native-notes.css";

const NoteRecallDialog = lazy(() => loadModuleWithDeadline(() => import("../components/NoteRecallDialog")));
const DocumentStudy = lazy(() => loadModuleWithDeadline(() => import("../components/DocumentStudy")));
const RichNoteEditor = lazy(() => loadModuleWithDeadline(() => import("../components/RichNoteEditor")));

const NoteTile = memo(function NoteTile({ note, subject, active, updatedLabel, onOpen, compactLarge }) {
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
      {(!compactLarge || note.pinned) && (
        <span className="n3-tile-top">
          {!compactLarge && (
            <span className="n3-tile-icon">
              <FileText size={17} />
            </span>
          )}
          {note.pinned && (
            <Pin
              size={14}
              className="n3-tile-pin"
              aria-label="Pinned"
            />
          )}
        </span>
      )}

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
          {updatedLabel}
        </span>
      </span>
    </button>
  );
});

// Editor keystrokes should not rebuild the entire note-card grid. The callback
// is stable, but dispatches to the current committed editor state below.
const NoteLibrary = memo(function NoteLibrary({ visibleNotes, subjectsById, selectedId, onOpen }) {
  const groups = useMemo(() => {
    const pinned = { label: "Pinned", items: [] };
    const rest = { label: "All notes", items: [] };
    for (const note of visibleNotes) (note.pinned ? pinned : rest).items.push(note);
    return [pinned, rest];
  }, [visibleNotes]);
  const dateLabel = useMemo(() => createNoteTileDateLabeler(), []);
  // Keep the original render-time age semantics, sharing one clock reading.
  // oxlint-disable-next-line react/purity -- Relative labels depend on the current time.
  const now = Date.now();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="n3-masonry">

      {groups.map((group) =>
        group.items.length > 0 ? (
          <div
            className="nr-note-group"
            data-note-group={group.label}
            data-defer-layout={group.items.length > 24 ? "" : undefined}
            key={group.label}
          >

            <div className="nr-group-label">
              {group.label}
            </div>

            {group.items.map((note) => (
              <NoteTile
                key={note._id}
                note={note}
                subject={subjectsById.get(idOf(note.subjectId))}
                active={
                  selectedId === idOf(note._id)
                }
                updatedLabel={dateLabel(note, now, timeZone)}
                compactLarge={group.items.length > 24}
                onOpen={onOpen}
              />
            ))}

          </div>
        ) : null
      )}

    </div>
  );
});

// Title edits, saves and other editor state changes leave these counts intact.
const NoteCounts = memo(function NoteCounts({ content }) {
  return (
    <div className="n3-editor-count">
      <span>{words(content)} words</span>
      <span>{content.length.toLocaleString("en-IN")} characters</span>
    </div>
  );
});

export default function Notes() {
  const { isGuest, firebaseUser } = useAuth();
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
  const [librarySearchOpen, setLibrarySearchOpen] = useState(false);
  const [libraryOptionsOpen, setLibraryOptionsOpen] = useState(false);
  const [editorMenuOpen, setEditorMenuOpen] = useState(false);
  const [toolbarHost, setToolbarHost] = useState(null);
  const [historyHost, setHistoryHost] = useState(null);
  const [modeHost, setModeHost] = useState(null);
  const searchInputRef = useRef(null);
  const editorLayerRef = useRef(null);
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
  const [recallOpen, setRecallOpen] = useState(null);
  const [documentOpen,setDocumentOpen]=useState(null);
  const [searchParams,setSearchParams]=useSearchParams();
  const requestedSource=searchParams.get("source");
  const requestedPage=pageNumber(searchParams.get("page"));
  useEffect(()=>{
    if(validDocumentId(requestedSource))setDocumentOpen({scope:draftScope,sourceId:requestedSource,page:requestedPage});
  },[draftScope,requestedSource,requestedPage]);
  const closeDocument=()=>{
    setDocumentOpen(null);
    if(searchParams.has("source")){
      const next=new URLSearchParams(searchParams);next.delete("source");next.delete("page");setSearchParams(next,{replace:true});
    }
  };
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

  const selectNote = (note) => {
    setEditorMenuOpen(false);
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
        const next =
          allNotes.find(note => idOf(note._id) === (currentId || draftId)) ||
          allNotes.find(note => idOf(note._id) === draftId) ||
          allNotes[0] || null;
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

  useEffect(() => {
    if (dirty || saving || creating || deleting || loading || refreshing || !offlineEnabled(firebaseUser)) return;
    let active = true;
    const refresh = async () => {
      try {
        if (savingRef.current || noteDrafts.hasUnsaved(draftScope)) return;
        const rows = await (await import("../services/offlineWorkspace")).readOfflineList(firebaseUser,"/api/notes");
        if (!active || savingRef.current || noteDrafts.hasUnsaved(draftScope)) return;
        setNotes(rows);
        const current = selectedNoteRef.current;
        const next = rows.find(row=>idOf(row._id)===idOf(current?._id));
        // Refresh sync status without replacing a live editor or its draft.
        if (current?._offlinePending && next &&
            (current._offlineConflict !== next._offlineConflict || current._offlinePending !== next._offlinePending)) {
          selectedNoteRef.current = next;
          setSelectedNote(next);
        }
      } catch { /* Keep the current editor intact; explicit refresh is available. */ }
    };
    window.addEventListener("studyos-offline-synced", refresh);
    if (selectedNote?._offlinePending) void refresh();
    return () => { active=false; window.removeEventListener("studyos-offline-synced", refresh); };
  }, [dirty,saving,creating,deleting,loading,refreshing,draftScope,firebaseUser,selectedNote?._offlinePending]);

  const resolvePending = async (keepBoth) => {
    if (dirty || savingRef.current || !selectedNote?._offlineConflict) return;
    if (!keepBoth && !window.confirm("Discard this saved offline edit and use the cloud version?")) return;
    setRefreshing(true);
    try {
      await (await import("../services/offlineWorkspace")).resolveOfflineConflict(firebaseUser,selectedNote._id,keepBoth);
      invalidateStudyData();
      await loadNotes(true);
      void runOfflineSync(firebaseUser).catch(()=>{});
    } catch (failure) { setError(failure.message); }
    finally { setRefreshing(false); }
  };

  // A 409 is a known conflict, not an uncertain write. Read the current
  // saved version directly and keep the in-memory editor draft intact.
  // Autosave stays disabled until the user explicitly saves or discards it.
  const loadConflictingVersion = async (originalNote) => {
    const latest = isGuest ? await localDb.getOne("notes", originalNote._id)
      : offlineEnabled(firebaseUser) ? (await (await import("../services/offlineWorkspace")).readOfflineList(firebaseUser,"/api/notes")).find(note=>idOf(note._id)===idOf(originalNote._id))
      : await apiRequest(`/api/notes/${originalNote._id}`, { cache: "no-store" });
    if (isGuest && !latest) {
      setDraftRecovery({ conflict: true, missing: true });
      setError("This note was deleted in another tab. Copy your draft before discarding it.");
      return;
    }
    if (!latest || idOf(latest._id) !== idOf(originalNote._id)) {
      throw new Error("The latest note could not be verified.");
    }

    setNotes(current => current.map(note =>
      idOf(note._id) === idOf(latest._id) ? latest : note
    ));
    const recovered = selectNote(latest);
    if (recovered) setDraftRecovery({ conflict: true });
    setError(isGuest && !recovered ? "This note changed in another tab. Review the saved note and try again." : "");
  };

  const retryConflictingVersion = async () => {
    if (!selectedNote || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await loadConflictingVersion(selectedNote);
    } catch (failure) {
      setError(failure?.status === 404
        ? "This note no longer exists on the server. Copy your draft before leaving."
        : "Could not load the latest saved note. Your draft is still here. Try reloading the saved version.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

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

    if (draftRecovery?.needsRefresh) {
      setError("Reload the latest saved version before resolving this conflict.");
      return false;
    }

    if (draftRecovery?.missing) {
      setError("This note was deleted in another tab. Copy your draft before discarding it.");
      return false;
    }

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
        updated = await localDb.updateNoteIfUnchanged(originalNote, payload);
      } else if (offlineEnabled(firebaseUser)) {
        updated = await (await import("../services/offlineWorkspace")).saveOfflineNote(firebaseUser,originalNote,payload);
        invalidateStudyData();
      } else {
        updated = await apiRequest(
          `/api/notes/${selectedNote._id}`,
          {
            method: "PUT",
            body: JSON.stringify({ ...payload, expectedRevision: originalNote.__v ?? 0 }),
          }
        );
      }

      if (!updated || idOf(updated._id) !== idOf(originalNote._id)) {
        throw new Error("The note save could not be verified. Your draft is still available.");
      }
      noteDrafts.commit(draftScope, originalNote, submitted, updated);
      setDraftRecovery(null);
      setNotes((current) =>
        current.map((note) =>
          idOf(note._id) === idOf(updated._id)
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
        setSavedNotice("Saved");
      }

      window.dispatchEvent(
        new Event("studyos-notes-updated")
      );

      if (updated._offlinePending) setTimeout(()=>void runOfflineSync(firebaseUser).catch(()=>{}),0);
      return unchanged;
    } catch (failure) {
      if (failure?.status === 409 || (isGuest && failure?.status === 404)) {
        try {
          await loadConflictingVersion(originalNote);
        } catch (loadFailure) {
          // Never offer discard/overwrite against a stale baseline when we
          // couldn't retrieve the version that caused the conflict.
          setDraftRecovery({ conflict: true, needsRefresh: true });
          setError(loadFailure?.status === 404
            ? "This note no longer exists on the server. Copy your draft before leaving."
            : "Could not load the latest saved note. Your draft is still here. Try reloading the saved version.");
        }
        return false;
      }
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

    setEditorMenuOpen(false);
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

  // Updating the ref after each commit keeps the save-before-switch guard current
  // without making the memoized note library depend on the draft text.
  const openNoteRef = useRef(null);
  useLayoutEffect(() => { openNoteRef.current = openNote; });
  const openNoteFromLibrary = useCallback(note => openNoteRef.current?.(note), []);
  useWorkspaceSearchIntent({ guest: isGuest, user: firebaseUser, kind: "note", rows: notes,
    ready: !loading && !refreshing && !saving && !creating && !deleting && !confirmDelete,
    select: note => { setSearch(""); setSubjectFilter("all"); void openNoteFromLibrary(note); } });


  const closeEditor = async () => {
    if (savingRef.current || deleting || refreshing) return;

    if (dirty) {
      const saved = await saveNote({
        silent: true,
      });

      if (!saved) return;
    }

    setEditorMenuOpen(false);
    setEditorOpen(false);
  };

  const finishEditor = async () => {
    if (savingRef.current || deleting || refreshing) return;
    if (dirty && !(await saveNote())) return;
    setEditorMenuOpen(false);
    setEditorOpen(false);
  };

  const openDocument = async (intent) => {
    if(creating||savingRef.current||deleting||loading||refreshing)return;
    if(dirty&&!(await saveNote({silent:true})))return;
    setDocumentOpen({scope:draftScope,sourceId:intent?.sourceId||"",page:intent?.page||1});
  };
  const saveReadingNote = async (fields) => {
    if(documentOpen?.scope!==draftScope || (isGuest ? Boolean(auth.currentUser) : auth.currentUser!==firebaseUser))
      throw Error("Your account changed. Open the PDF again.");
    if(dirty&&!(await saveNote({silent:true})))throw Error("Save or discard your current note draft first.");
    if(isGuest ? Boolean(auth.currentUser) : auth.currentUser!==firebaseUser)throw Error("Your account changed. Open the PDF again.");
    const payload={...fields,subjectId:null,pinned:false};
    let newNote;
    if(isGuest){
      const now=new Date().toISOString();
      newNote={_id:createLocalId(),...payload,subjectName:"",createdAt:now,updatedAt:now};
      await localDb.put("notes",newNote);
    }else newNote=await apiRequest("/api/notes",{method:"POST",body:JSON.stringify(payload)});
    if(!newNote?._id)throw Object.assign(Error("The save could not be verified. Copy your note and check the library before trying again."),{uncertain:true});
    if(isGuest ? Boolean(auth.currentUser) : auth.currentUser!==firebaseUser)return;
    setNotes(current=>[newNote,...current.filter(note=>idOf(note._id)!==idOf(newNote._id))]);
    setSearch("");setSubjectFilter("all");
    selectNote(newNote);setEditorOpen(window.matchMedia("(max-width: 900px)").matches);
    closeDocument();
    window.dispatchEvent(new Event("studyos-notes-updated"));
  };

  const createNote = async () => {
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
        title: "Untitled Note",
        content: "",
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
      } else if (offlineEnabled(firebaseUser)) {
        newNote = await (await import("../services/offlineWorkspace")).saveOfflineNote(firebaseUser,null,payload);
        invalidateStudyData();
        setTimeout(()=>void runOfflineSync(firebaseUser).catch(()=>{}),0);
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

    if (!isGuest && (!navigator.onLine || selectedNote._offlinePending)) {
      setError("Sync or resolve the offline note before deleting it.");
      setConfirmDelete(false);
      return;
    }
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

  const noteLibrary = useMemo(() => buildNoteLibrary(notes, subjectsById), [notes, subjectsById]);
  const visibleNotes = useMemo(
    () => noteLibrary.filterAndSort({ search, subjectFilter, sortBy }),
    [noteLibrary, search, subjectFilter, sortBy]
  );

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

  const pinnedCount = useMemo(() => notes.filter(note => note.pinned).length, [notes]);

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
    if (mobileLayout && librarySearchOpen) searchInputRef.current?.focus();
  }, [mobileLayout, librarySearchOpen]);

  useLayoutEffect(() => {
    if (!editorOpen || !mobileLayout || !editorLayerRef.current) return;
    const layer = editorLayerRef.current;
    const viewport = window.visualViewport;
    const update = () => {
      // Let CSS follow ordinary layout resizes immediately; use visual
      // viewport dimensions only for occlusion/panning within that layout.
      layer.style.setProperty("--n3-viewport-height", viewport && viewport.height < window.innerHeight - 1 ? `${viewport.height}px` : "100dvh");
      layer.style.setProperty("--n3-viewport-top", `${viewport?.offsetTop ?? 0}px`);
      layer.style.setProperty("--n3-viewport-left", `${viewport?.offsetLeft ?? 0}px`);
      layer.style.setProperty("--n3-viewport-width", viewport && viewport.width < window.innerWidth - 1 ? `${viewport.width}px` : "100%");
      layer.style.setProperty("--n3-dock-inset", viewport && window.innerHeight - viewport.height > 100 ? "0px" : "env(safe-area-inset-bottom, 0px)");
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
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

  const pristineLibrary = !loading && !refreshing && notes.length === 0 && !selectedNote && !error;
  const libraryBusy = creating || saving || loading || refreshing || deleting;
  const filtersActive = subjectFilter !== "all" || sortBy !== "updated";
  const editorSubjectPicker = (
    <StudySelect
      className="n3-editor-select"
      value={subjectId}
      onChange={value => changeField("subjectId", String(value))}
      options={editorSubjectOptions}
      ariaLabel="Choose note subject"
    />
  );
  const noteTimestamp = selectedNote?.updatedAt || selectedNote?.createdAt;
  const formattedTimestamp = mobileLayout && noteTimestamp && Number.isFinite(Date.parse(noteTimestamp))
    ? new Date(noteTimestamp).toLocaleString("en-IN", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "Just now";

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

        {!mobileLayout && <div className="n3-header-actions">
          <button type="button" className="n3-new n3-pdf-trigger" onClick={()=>void openDocument()} disabled={creating||saving||loading||refreshing||deleting}><BookOpen size={17}/><span>Read PDF</span></button>
        {!pristineLibrary && <button
          className="n3-new"
          type="button"
          onClick={createNote}
          disabled={creating || saving || loading || refreshing || deleting}
        >
          <Plus size={19} />

          <span>
            {creating ? "Creating…" : "New note"}
          </span>
        </button>}
        </div>}
      </header>

      {mobileLayout && (
        <div className="n3-mobile-library-actions" role="group" aria-label="Notes actions">
          <button type="button" aria-label="Read PDF" onClick={() => void openDocument()} disabled={libraryBusy}>
            <BookOpen size={23} />
          </button>
          <button type="button" aria-label={librarySearchOpen || search ? "Close note search" : "Open note search"} aria-expanded={librarySearchOpen || Boolean(search)}
            aria-controls="n3-find-notes"
            onClick={() => {
              if (librarySearchOpen || search) { setLibrarySearchOpen(false); setSearch(""); }
              else setLibrarySearchOpen(true);
            }}>
            {librarySearchOpen || search ? <X size={23} /> : <Search size={23} />}
          </button>
          <button type="button" className={filtersActive ? "is-filtered" : ""} aria-label="Note filters and options"
            aria-expanded={libraryOptionsOpen} aria-controls="n3-find-notes"
            onClick={() => setLibraryOptionsOpen(open => !open)}>
            <MoreHorizontal size={26} />
          </button>
        </div>
      )}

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
        }${pristineLibrary ? " is-pristine" : ""}`}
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
        id="n3-find-notes"
        className={`n3-controls${mobileLayout ? ` n3-mobile-controls${librarySearchOpen || search ? " is-search-open" : ""}${libraryOptionsOpen ? " is-options-open" : ""}` : ""}`}
        aria-label="Find notes"
      >
        <label className="n3-search">
          <Search size={18} />

          <input
            type="search"
            ref={searchInputRef}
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
        {mobileLayout && libraryOptionsOpen && (
          <div className="n3-mobile-option-actions">
            <button type="button" onClick={() => void loadNotes(true)} disabled={libraryBusy || dirty}><RefreshCw size={19} /> Refresh</button>
          </div>
        )}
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
              action={pristineLibrary && !mobileLayout && (
                <button className="n3-new n3-empty-action" type="button" aria-label="New note" disabled={creating || saving || deleting} onClick={createNote}>
                  <Plus size={17} /> {creating ? "Creating…" : "Create your first note"}
                </button>
              )}
            />
          ) : (
            <NoteLibrary
              visibleNotes={visibleNotes}
              subjectsById={subjectsById}
              selectedId={idOf(selectedNote?._id)}
              onOpen={openNoteFromLibrary}
            />
          )}
        </section>

        {mobileLayout && (
          <button className="n3-mobile-fab" type="button" aria-label="New note" onClick={createNote} disabled={libraryBusy}>
            {creating ? <RefreshCw size={26} className="n3-spin" /> : <Plus size={29} />}
          </button>
        )}

        {!selectedNote && !pristineLibrary && (
          <div className="nr-no-document">
            <BookOpen size={30} />
            <h2>No note selected</h2>
            <p>Create a note to start writing.</p>
          </div>
        )}

        {selectedNote && (editorOpen || !mobileLayout) && (
          <div
            ref={editorLayerRef}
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
                      {selectedNote._offlineConflict ? "Needs sync review" : selectedNote._offlinePending ? "Saved on this device" : savedNotice || "Saved"}
                    </>
                  )}
                </span>

                {mobileLayout && (
                  <>
                    <div className="n3-mobile-history" ref={setHistoryHost} />
                    <button type="button" className="n3-mobile-icon" aria-label="More note actions"
                      aria-expanded={editorMenuOpen} aria-controls="n3-editor-options"
                      onClick={() => setEditorMenuOpen(open => !open)}>
                      <MoreHorizontal size={24} />
                    </button>
                    <button type="button" className="n3-mobile-icon n3-mobile-done" aria-label="Done, save and close note"
                      onClick={finishEditor} disabled={saving || deleting || refreshing || draftRecovery?.needsRefresh || draftRecovery?.missing}>
                      <Check size={25} />
                    </button>
                  </>
                )}
                <div id="n3-editor-options" className={`n3-editor-tools${mobileLayout ? ` n3-mobile-editor-tools${editorMenuOpen ? " is-open" : ""}` : ""}`}>
                  {mobileLayout && (
                    <div className="n3-mobile-subject">
                      <span>Subject</span>
                      {editorSubjectPicker}
                    </div>
                  )}
                  <button className="n3-recall-trigger" type="button" onClick={() => setRecallOpen({ scope: draftScope, title, content, uid: firebaseUser?.uid })} aria-label="Create flashcards from note" title="Create flashcards from note" disabled={!content.trim()}>
                    <Cards size={19} /><span>Recall</span>
                  </button>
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
                    {mobileLayout && <span>{selectedNote.pinned ? "Unpin note" : "Pin note"}</span>}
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
                    {mobileLayout && <span>Delete note</span>}
                  </button>
                  {mobileLayout && <button type="button" onClick={() => saveNote()} disabled={!dirty || saving || draftRecovery?.needsRefresh || draftRecovery?.missing}>
                    <Save size={19} /><span>Save note</span>
                  </button>}
                </div>
              </div>

              <div className="n3-editor-scroll" onPointerDown={() => { if (mobileLayout && editorMenuOpen) setEditorMenuOpen(false); }}>
                <input
                  className="n3-title-input"
                  ref={titleInputRef}
                  type="text"
                  maxLength={160}
                  value={title}
                  placeholder={mobileLayout ? "Title" : "Untitled note"}
                  onChange={event => changeField("title", event.target.value)}
                  aria-label="Note title"
                />

                <div className="n3-note-meta">
                  {mobileLayout ? (
                    <>
                      <span>{formattedTimestamp}</span>
                      <span className="n3-mobile-character-count">{content.length.toLocaleString("en-IN")} characters</span>
                    </>
                  ) : (
                    <>
                      {editorSubjectPicker}
                      <span>
                        <Clock3 size={14} />
                        {updatedNoteLabel(noteTimestamp)}
                      </span>
                    </>
                  )}
                </div>

                {firstDocumentSource(content)&&<button className="n3-source-link" type="button" onClick={()=>void openDocument(firstDocumentSource(content))}><BookOpen size={15}/> Open PDF source</button>}
                <div className="n3-editor-paper">

                  {selectedNote._offlineConflict && (
                    <div className="n3-recovered-draft" role="status">
                      <span>The cloud note changed while you were away. Your offline copy is safe.</span>
                      <button type="button" disabled={dirty || saving || refreshing} onClick={()=>resolvePending(true)}>Keep both</button>
                      <button type="button" disabled={dirty || saving || refreshing} onClick={()=>resolvePending(false)}>Use cloud version</button>
                    </div>
                  )}
                  {draftRecovery && (
                    <div className="n3-recovered-draft" role="status">
                      <span>{draftRecovery.missing
                        ? "This note was deleted in another tab. Copy your unsaved text or discard the draft."
                        : draftRecovery.needsRefresh
                        ? "This note changed on another device or tab. Reload the saved version to resolve the conflict."
                        : draftRecovery.conflict
                          ? "This note changed since you last edited it. Saving will replace the latest saved version with your draft."
                          : "Your unsaved draft was recovered. Save when you’re ready."}</span>
                      {draftRecovery.needsRefresh
                        ? <button type="button" onClick={retryConflictingVersion} disabled={saving}>Reload saved version</button>
                        : <button type="button" onClick={() => setConfirmDiscard(true)} disabled={saving}>Discard draft</button>}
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
                      onOpenSource={intent=>void openDocument(intent)}
                      mobile={mobileLayout}
                      toolbarHost={toolbarHost}
                      historyHost={historyHost}
                      modeHost={modeHost}
                    />
                  </Suspense>
                  </RecoveryBoundary>

                </div>

                {!mobileLayout && <NoteCounts content={content} />}
              </div>

              {mobileLayout && (
                <div className="n3-mobile-editor-dock">
                  {(error && dirty || draftRecovery || selectedNote._offlinePending || selectedNote._offlineConflict) && (
                    <div className="n3-mobile-save-hint" role="status">
                      {error && dirty ? error : draftRecovery ? "Recovered draft: review or save from note actions." : selectedNote._offlineConflict ? "Sync conflict: review the note." : "Saved on this device · syncs when connected"}
                    </div>
                  )}
                  <div className="n3-mobile-dock-row">
                    <div className="n3-mobile-format-host" ref={setToolbarHost} />
                    <button type="button" className="n3-mobile-icon" aria-label="Read PDF from note editor" onClick={() => void openDocument()} disabled={libraryBusy}>
                      <BookOpen size={22} />
                    </button>
                    <div className="n3-mobile-mode-host" ref={setModeHost} />
                  </div>
                </div>
              )}
              {!mobileLayout && <div className="n3-editor-footer">
                <span
                  className={`n3-footer-hint${error && dirty ? " is-error" : ""}`}
                >
                  {error && dirty
                    ? error
                    : draftRecovery ? "Save or discard recovered draft" : selectedNote?._offlinePending ? "Saved locally · syncs when connected" : "Autosave enabled"}
                </span>

                <button
                  type="button"
                  className="n3-save"
                  onClick={() => saveNote()}
                  disabled={!dirty || saving || draftRecovery?.needsRefresh || draftRecovery?.missing}
                >
                  <Save size={17} />

                  {saving
                    ? "Saving…"
                    : "Save note"}
                </button>
              </div>}
            </DialogSurface>
          </div>
        )}
      </div>

      {documentOpen && documentOpen.scope===draftScope && (
        <RecoveryBoundary fallback={()=> <div className="n3-confirm-overlay"><DialogSurface className="n3-confirm" aria-label="PDF reader unavailable" onDismiss={closeDocument}><p>Couldn't load the PDF reader. Your original file hasn't been changed.</p><button type="button" onClick={closeDocument}>Close</button></DialogSurface></div>}>
          <Suspense fallback={<div className="n3-confirm-overlay"><DialogSurface className="n3-confirm" aria-label="Loading PDF reader" onDismiss={closeDocument}><WorkspaceSkeleton count={2} label="PDF reader"/><button type="button" onClick={closeDocument}>Cancel</button></DialogSurface></div>}>
            <DocumentStudy key={`${isGuest?"guest":firebaseUser?.uid}:${documentOpen.sourceId}`} owner={isGuest?"guest":"account:"+firebaseUser?.uid} initialSource={documentOpen.sourceId} initialPage={documentOpen.page} onDismiss={closeDocument} onSave={saveReadingNote}/>
          </Suspense>
        </RecoveryBoundary>
      )}
      {recallOpen && recallOpen.scope === draftScope && selectedNote && (
        <RecoveryBoundary fallback={() => <div className="n3-confirm-overlay"><DialogSurface className="n3-confirm" aria-label="Recall unavailable" onDismiss={() => setRecallOpen(null)}><p>Couldn't load the recall builder.</p><div><button type="button" onClick={() => setRecallOpen(null)}>Close</button></div></DialogSurface></div>}>
          <Suspense fallback={<div className="n3-confirm-overlay"><DialogSurface className="n3-confirm" aria-label="Loading recall builder" onDismiss={() => setRecallOpen(null)}><WorkspaceSkeleton count={2} label="Recall builder" /><div><button type="button" onClick={() => setRecallOpen(null)}>Cancel</button></div></DialogSurface></div>}>
            <NoteRecallDialog key={`${isGuest ? "guest" : firebaseUser?.uid}:${selectedNote._id}`} title={recallOpen.title} content={recallOpen.content} guest={isGuest} uid={recallOpen.uid} onClose={() => setRecallOpen(null)} />
          </Suspense>
        </RecoveryBoundary>
      )}
      {confirmDiscard && selectedNote && (
        <div className="n3-confirm-overlay" role="presentation">
          <DialogSurface as="section" className="n3-confirm" role="alertdialog"
            aria-labelledby="n3-discard-heading" aria-describedby="n3-discard-description"
            onDismiss={() => setConfirmDiscard(false)}>
            <h2 id="n3-discard-heading">Discard unsaved draft?</h2>
            <p id="n3-discard-description">{draftRecovery?.missing
              ? "This note was deleted in another tab. Unsaved changes in this draft will be lost."
              : "Your saved note will be restored. Unsaved changes in this draft will be lost."}</p>
            <div>
              <button type="button" onClick={() => setConfirmDiscard(false)}>Cancel</button>
              <button className="is-danger" type="button" onClick={() => {
                noteDrafts.remove(draftScope, selectedNote._id);
                if (draftRecovery?.missing) {
                  const remaining = notes.filter(note => idOf(note._id) !== idOf(selectedNote._id));
                  setNotes(remaining);
                  selectNote(remaining[0] || null);
                  setEditorOpen(false);
                } else selectNote(selectedNote);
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
