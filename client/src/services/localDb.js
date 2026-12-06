import { buildGuestDeckSummary, readGuestDeckSummary } from "./guestDeckSummary.js";
import { summarizeDeck } from "./flashcardCore.mjs";

const DB_NAME =
  "studyos_guest_db";

const DB_VERSION =
  3;

const DECK_STORE = "flashcardDecks";
const DECK_SUMMARIES = "flashcardDeckSummaries";

const STORE_NAMES = [
  "tasks",
  "subjects",
  "notes",
  "events",
  "studySessions",
  "flashcardDecks",
];

let dbPromise =
  null;

// =========================================================
// OPEN DATABASE
// =========================================================

const openDb = () => {
  if (dbPromise) return dbPromise;
  const flight = new Promise((resolve, reject) => {
    let request, settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error || new Error("Could not open guest storage."));
    };
    const timer = setTimeout(() => fail(new Error("Guest storage took too long to open. Close other StudyOS tabs and retry.")), 15_000);
    try { request = indexedDB.open(DB_NAME, DB_VERSION); }
    catch (error) { fail(error); return; }

    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORE_NAMES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "_id" });
      }
      // Do not read existing decks during a workspace database upgrade.
      // Summaries for version-2 decks are populated lazily in the library.
      if (!db.objectStoreNames.contains(DECK_SUMMARIES)) db.createObjectStore(DECK_SUMMARIES, { keyPath: "_id" });
    };
    request.onblocked = () => fail(new Error("Guest storage is blocked by another tab. Close other StudyOS tabs and retry."));
    request.onerror = () => fail(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (settled) { db.close(); return; }
      settled = true;
      clearTimeout(timer);
      db.onversionchange = () => {
        if (dbPromise === flight) dbPromise = null;
        db.close();
      };
      db.onclose = () => { if (dbPromise === flight) dbPromise = null; };
      resolve(db);
    };
  });
  dbPromise = flight;
  // A failed open must not poison every future request in this tab.
  flight.catch(() => { if (dbPromise === flight) dbPromise = null; });
  return flight;
};

// =========================================================
// CREATE LOCAL ID
// =========================================================

export const createLocalId =
  () => {
    if (
      typeof crypto !==
        "undefined" &&
      crypto.randomUUID
    ) {
      return crypto.randomUUID();
    }

    return `guest-${Date.now()}-${Math.random()
      .toString(16)
      .slice(2)}`;
  };

// =========================================================
// SUBJECT ID HELPER
// =========================================================

const getSubjectId =
  (
    value
  ) => {
    if (
      !value
    ) {
      return "";
    }

    if (
      typeof value ===
      "object"
    ) {
      return String(
        value._id ||
          value.id ||
          ""
      );
    }

    return String(
      value
    );
  };

// =========================================================
// GET ALL
// =========================================================

const getAll =
  async (
    storeName
  ) => {
    const db =
      await openDb();

    return new Promise(
      (
        resolve,
        reject
      ) => {
        const transaction =
          db.transaction(
            storeName,
            "readonly"
          );

        const store =
          transaction.objectStore(
            storeName
          );

        const request =
          store.getAll();

        request.onsuccess =
          () => {
            resolve(
              request.result ||
                []
            );
          };

        request.onerror =
          () => {
            reject(
              request.error
            );
          };
      }
    );
  };

// Count records without cloning their bodies into JavaScript. A single
// readonly transaction observes one consistent snapshot of these stores.
async function getCounts(storeNames) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, "readonly");
    const counts = {};
    transaction.oncomplete = () => resolve(counts);
    transaction.onabort = () => reject(transaction.error || new Error("Guest count read was cancelled."));
    transaction.onerror = () => reject(transaction.error || new Error("Could not count guest data."));
    for (const name of storeNames) {
      const request = transaction.objectStore(name).count();
      request.onsuccess = () => { counts[name] = request.result; };
    }
  });
}

// Migration needs the full records from one consistent workspace snapshot.
async function getStudyDataSnapshot() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAMES, "readonly");
    const snapshot = {};
    tx.oncomplete = () => resolve(snapshot);
    tx.onabort = () => reject(tx.error || new Error("Guest snapshot read was cancelled."));
    tx.onerror = () => reject(tx.error || new Error("Could not read guest data."));
    for (const name of STORE_NAMES) {
      const request = tx.objectStore(name).getAll();
      request.onsuccess = () => { snapshot[name] = request.result; };
    }
  });
}

// Compare the actual structured records, not counts, timestamps or serialized
// property order. Unknown object types are conservatively treated as changed.
function sameSnapshotValue(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
  } else if (Object.getPrototypeOf(left) !== Object.prototype ||
             Object.getPrototypeOf(right) !== Object.prototype) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && sameSnapshotValue(left[key], right[key]));
}

// Comparison and deletion must share a write transaction. A second tab's
// committed edit can neither slip between the check and clear nor cause a
// partial deletion of linked records. Derived summaries are not source data.
async function clearStudyDataIfUnchanged(snapshot, checkAccount = () => {}) {
  const db = await openDb();
  const stores = [...STORE_NAMES, DECK_SUMMARIES];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    let remaining = STORE_NAMES.length;
    let unchanged = true, cleared = false, failure;
    tx.oncomplete = () => resolve(cleared);
    tx.onabort = () => reject(failure || tx.error || new Error("Guest migration cleanup was cancelled."));
    tx.onerror = () => reject(failure || tx.error || new Error("Could not clear guest data."));
    for (const name of STORE_NAMES) {
      const request = tx.objectStore(name).getAll();
      request.onsuccess = () => {
        try {
          unchanged = unchanged && sameSnapshotValue(request.result, snapshot?.[name]);
          if (--remaining !== 0 || !unchanged) return;
          // The write transaction may have waited behind another tab's writes.
          // Revalidate the approved account immediately before queuing clears.
          checkAccount();
          for (const store of stores) tx.objectStore(store).clear();
          cleared = true;
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }
  });
}

// A derived record and its source always share a transaction. This also keeps
// direct localDb.put/delete/clear callers (including migration) consistent.
function writeDeckSummary(store, deck) {
  const summary = buildGuestDeckSummary(deck);
  if (summary) store.put(summary);
  else store.delete(deck._id);
  return summary;
}

// Read the compact library instead of cloning every card body. The key list
// preserves the original IndexedDB primary-key order and detects unindexed
// version-2 records. Backfill missing summaries in the same transaction as
// the source read, so an edit in a second tab cannot leave a stale summary.
async function getFlashcardDeckSummaries() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([DECK_STORE, DECK_SUMMARIES], "readwrite");
    const decks = tx.objectStore(DECK_STORE);
    const summaries = tx.objectStore(DECK_SUMMARIES);
    let result, failure, collected = false;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Deck library read was cancelled."));
    tx.onerror = () => reject(failure || tx.error);
    const keysRequest = decks.getAllKeys();
    const summariesRequest = summaries.getAll();
    function collect() {
      if (collected || keysRequest.readyState !== "done" || summariesRequest.readyState !== "done") return;
      collected = true;
      try {
        const byId = new Map(summariesRequest.result.map(record => [record._id, record]));
        const keys = keysRequest.result;
        result = new Array(keys.length);
        const now = Date.now();
        for (let i = 0; i < keys.length; i++) {
          const cached = byId.get(keys[i]);
          if (cached) {
            result[i] = readGuestDeckSummary(cached, now);
          } else {
            const request = decks.get(keys[i]);
            request.onsuccess = () => {
              try {
                const deck = request.result;
                const record = writeDeckSummary(summaries, deck);
                result[i] = record ? readGuestDeckSummary(record, now) : summarizeDeck(deck, now);
              } catch (error) { failure = error; tx.abort(); }
            };
          }
        }
      } catch (error) { failure = error; tx.abort(); }
    }
    keysRequest.onsuccess = collect;
    summariesRequest.onsuccess = collect;
  });
}

// =========================================================
// GET ONE
// =========================================================

const getOne =
  async (
    storeName,
    id
  ) => {
    const db =
      await openDb();

    return new Promise(
      (
        resolve,
        reject
      ) => {
        const transaction =
          db.transaction(
            storeName,
            "readonly"
          );

        const store =
          transaction.objectStore(
            storeName
          );

        const request =
          store.get(
            id
          );

        request.onsuccess =
          () => {
            resolve(
              request.result ||
                null
            );
          };

        request.onerror =
          () => {
            reject(
              request.error
            );
          };
      }
    );
  };

// =========================================================
// PUT NORMAL RECORD
// =========================================================

const commitRecord = (db, storeName, operation, result) =>
  new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName === DECK_STORE ? [DECK_STORE, DECK_SUMMARIES] : storeName, "readwrite");
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error || new Error("Guest storage transaction was cancelled. Try again."));
    transaction.onerror = () => reject(transaction.error || new Error("Could not save guest data."));
    try { operation(transaction.objectStore(storeName), transaction); }
    catch (error) {
      try { transaction.abort(); } catch { /* already ended */ }
      reject(error);
    }
  });

const putNormalRecord = (db, storeName, value) =>
  commitRecord(db, storeName, (store, tx) => {
    store.put(value);
    if (storeName === DECK_STORE) writeDeckSummary(tx.objectStore(DECK_SUMMARIES), value);
  }, value);

// Tabs can restore the same Focus run. Serialize the lookup and insert so
// the first committed completion wins and every retry receives that record.
async function saveStudySessionOnce(value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("studySessions", "readwrite");
    const store = tx.objectStore("studySessions");
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Guest storage transaction was cancelled. Try again."));
    tx.onerror = () => reject(failure || tx.error || new Error("Could not save guest data."));
    try {
      const get = store.get(value._id);
      get.onsuccess = () => {
        try {
          result = get.result || value;
          if (!get.result) store.add(value);
        } catch (error) { failure = error; tx.abort(); }
      };
    } catch (error) {
      failure = error;
      tx.abort();
    }
  });
}

// Existing tasks must be patched against the committed row, not a possibly
// stale UI snapshot. A concurrent delete must never turn into an upsert.
async function updateTask(id, changes) {
  const db = await openDb();
  const changeSubject = changes.subjectId !== undefined;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(changeSubject ? ["tasks", "subjects"] : "tasks", "readwrite");
    const store = tx.objectStore("tasks");
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Guest storage transaction was cancelled. Try again."));
    tx.onerror = () => reject(failure || tx.error || new Error("Could not update guest task."));
    const abort = error => { failure = error; tx.abort(); };
    try {
      const get = store.get(id);
      get.onsuccess = () => {
        try {
          const current = get.result;
          if (!current) {
            abort(Object.assign(new Error("This task no longer exists."), { status: 404 }));
            return;
          }
          const save = subject => {
            try {
              const now = new Date().toISOString();
              result = { ...current, ...changes, _id: current._id, updatedAt: now };
              if (changeSubject) {
                result.subjectId = subject?._id || null;
                result.subjectName = subject?.name || "";
              }
              if ((changes.dueDate !== undefined || changes.dueTime !== undefined) && !result.dueDate) {
                result.dueTime = "";
              }
              if (changes.completed !== undefined) {
                result.completedAt = changes.completed ? current.completedAt || now : null;
              }
              store.put(result);
            } catch (error) { abort(error); }
          };
          const subjectId = changeSubject ? getSubjectId(changes.subjectId) : "";
          if (subjectId) {
            const subject = tx.objectStore("subjects").get(subjectId);
            subject.onsuccess = () => save(subject.result);
          } else save(null);
        } catch (error) { abort(error); }
      };
    } catch (error) { abort(error); }
  });
}

// Calendar form fields may have changed while another tab kept the editor
// open. Use the original form baseline and never upsert a deleted event.
async function updateCalendarEventIfUnchanged(original, changes) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("events", "readwrite");
    const store = tx.objectStore("events");
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Guest storage transaction was cancelled. Try again."));
    tx.onerror = () => reject(failure || tx.error || new Error("Could not update guest event."));
    const abort = error => { failure = error; tx.abort(); };
    try {
      const request = store.get(original._id);
      request.onsuccess = () => {
        try {
          const current = request.result;
          if (!current) {
            abort(Object.assign(new Error("This event no longer exists."), { status: 404 }));
            return;
          }
          if (current.title !== original.title || String(current.date) !== String(original.date) ||
              current.type !== original.type) {
            abort(Object.assign(new Error("This event changed in another tab or device."), { status: 409 }));
            return;
          }
          result = { ...current, ...changes, _id: current._id, updatedAt: new Date().toISOString() };
          store.put(result);
        } catch (error) { abort(error); }
      };
    } catch (error) { abort(error); }
  });
}

// Compare the actual persisted editor fields instead of relying on timestamps
// or version metadata that older guest notes/tabs may not have. The check,
// subject lookup and write must share one transaction.
async function updateNoteIfUnchanged(original, changes) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["notes", "subjects"], "readwrite");
    const store = tx.objectStore("notes");
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Guest storage transaction was cancelled. Try again."));
    tx.onerror = () => reject(failure || tx.error || new Error("Could not update guest note."));
    const abort = error => { failure = error; tx.abort(); };
    try {
      const read = store.get(original._id);
      read.onsuccess = () => {
        try {
          const current = read.result;
          if (!current) {
            abort(Object.assign(new Error("This note no longer exists."), { status: 404 }));
            return;
          }
          if ((current.title || "") !== (original.title || "") ||
              (current.content || "") !== (original.content || "") ||
              getSubjectId(current.subjectId) !== getSubjectId(original.subjectId) ||
              Boolean(current.pinned) !== Boolean(original.pinned)) {
            abort(Object.assign(new Error("This note changed in another tab."), { status: 409 }));
            return;
          }
          const save = subject => {
            try {
              result = { ...current, ...changes, _id: current._id,
                subjectId: subject?._id || null, subjectName: subject?.name || "",
                updatedAt: new Date().toISOString() };
              store.put(result);
            } catch (error) { abort(error); }
          };
          const subjectId = getSubjectId(changes.subjectId);
          if (subjectId) {
            const subject = tx.objectStore("subjects").get(subjectId);
            subject.onsuccess = () => save(subject.result);
          } else save(null);
        } catch (error) { abort(error); }
      };
    } catch (error) { abort(error); }
  });
}

// =========================================================
// UPDATE SUBJECT + PROPAGATE NAME
//
// All of this happens in ONE IndexedDB transaction.
//
// If:
// Mathematics -> Advanced Mathematics
//
// then all linked:
//
// Tasks
// Notes
// Study Sessions
//
// receive the new cached subjectName.
//
// updatedAt is intentionally NOT changed on those linked
// records. Renaming a Subject should not make a Note appear
// as if its content was edited just now.
// =========================================================

const putSubject = async (db, value, original) => {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["subjects", "tasks", "notes", "studySessions"], "readwrite");
    const subjectStore = tx.objectStore("subjects");
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Guest storage transaction was cancelled. Try again."));
    tx.onerror = () => reject(failure || tx.error || new Error("Failed to save subject."));
    const abort = error => { failure = error; tx.abort(); };

    // A stale form must not upsert a deleted subject or propagate an obsolete
    // name. Check the opened snapshot inside the same transaction as all
    // linked writes, including for legacy subjects without timestamps.
    const request = subjectStore.get(value._id);
    request.onsuccess = () => {
      try {
        const current = request.result;
        if (original) {
          if (!current) {
            abort(Object.assign(new Error("This subject was deleted in another tab. Close the form and refresh subjects."), { status: 404 }));
            return;
          }
          if (["name", "code", "description", "color", "createdAt", "updatedAt"].some(
            field => current[field] !== original[field]
          )) {
            abort(Object.assign(new Error("This subject changed in another tab. Close the form, refresh subjects and reopen it to review the latest changes."), { status: 409 }));
            return;
          }
          const now = new Date().toISOString();
          result = { ...current, ...value, _id: current._id, createdAt: current.createdAt || now, updatedAt: now };
        } else {
          // Imports and new subjects retain the existing unconditional put.
          result = value;
        }
        subjectStore.put(result);
        if (!current || (current.name || "") === (result.name || "")) return;

        // A subject rename does not edit the content or timestamps of its
        // linked records. IndexedDB commits all four stores together.
        const targetId = String(result._id);
        for (const storeName of ["tasks", "notes", "studySessions"]) {
          const cursorRequest = tx.objectStore(storeName).openCursor();
          cursorRequest.onsuccess = () => {
            try {
              const cursor = cursorRequest.result;
              if (!cursor) return;
              const record = cursor.value;
              if (getSubjectId(record?.subjectId) === targetId) {
                cursor.update({ ...record, subjectName: result.name || "" });
              }
              cursor.continue();
            } catch (error) { abort(error); }
          };
        }
      } catch (error) { abort(error); }
    };
  });
};

async function updateSubjectIfUnchanged(original, changes) {
  const db = await openDb();
  return putSubject(db, { ...changes, _id: original._id }, original);
}

// =========================================================
// PUT
// =========================================================

const put =
  async (
    storeName,
    value
  ) => {
    const db =
      await openDb();

    if (
      storeName ===
      "subjects"
    ) {
      return putSubject(
        db,
        value
      );
    }

    return putNormalRecord(
      db,
      storeName,
      value
    );
  };

// =========================================================
// DELETE NORMAL RECORD
// =========================================================

const removeNormalRecord = (db, storeName, id) =>
  commitRecord(db, storeName, (store, tx) => {
    store.delete(id);
    if (storeName === DECK_STORE) tx.objectStore(DECK_SUMMARIES).delete(id);
  }, true);

// =========================================================
// DELETE SUBJECT + UNLINK REFERENCES
//
// ONE IndexedDB transaction:
//
// Tasks
//   subjectId   -> null
//   subjectName -> ""
//
// Notes
//   subjectId   -> null
//   subjectName -> ""
//
// Study Sessions
//   subjectId   -> null
//   subjectName stays unchanged
// =========================================================

const removeSubject =
  async (
    db,
    id
  ) => {
    return new Promise(
      (
        resolve,
        reject
      ) => {
        const transaction =
          db.transaction(
            [
              "subjects",
              "tasks",
              "notes",
              "studySessions",
            ],
            "readwrite"
          );

        const targetId =
          String(
            id
          );

        let settled =
          false;

        // ===================================================
        // COMPLETE
        // ===================================================

        transaction.oncomplete =
          () => {
            if (
              settled
            ) {
              return;
            }

            settled =
              true;

            resolve(
              true
            );
          };

        // ===================================================
        // ERROR
        // ===================================================

        const fail =
          (
            error
          ) => {
            if (
              settled
            ) {
              return;
            }

            settled =
              true;

            reject(
              error ||
                transaction.error ||
                new Error(
                  "Failed to delete subject"
                )
            );
          };

        transaction.onerror =
          () => {
            fail(
              transaction.error
            );
          };

        transaction.onabort =
          () => {
            fail(
              transaction.error
            );
          };

        // ===================================================
        // DELETE SUBJECT
        // ===================================================

        transaction
          .objectStore(
            "subjects"
          )
          .delete(
            id
          );

        // ===================================================
        // UNLINK HELPER
        // ===================================================

        const unlinkStore =
          (
            storeName,
            {
              clearSubjectName =
                false,
            } = {}
          ) => {
            const store =
              transaction.objectStore(
                storeName
              );

            const cursorRequest =
              store.openCursor();

            cursorRequest.onerror =
              () => {
                try {
                  transaction.abort();
                } catch {
                  // Already aborting.
                }
              };

            cursorRequest.onsuccess =
              () => {
                const cursor =
                  cursorRequest.result;

                if (
                  !cursor
                ) {
                  return;
                }

                const record =
                  cursor.value;

                if (
                  getSubjectId(
                    record?.subjectId
                  ) ===
                  targetId
                ) {
                  const updatedRecord = {
                    ...record,

                    subjectId:
                      null,
                  };

                  if (
                    clearSubjectName
                  ) {
                    updatedRecord.subjectName =
                      "";
                  }

                  cursor.update(
                    updatedRecord
                  );
                }

                cursor.continue();
              };
          };

        // ===================================================
        // TASKS
        // ===================================================

        unlinkStore(
          "tasks",
          {
            clearSubjectName:
              true,
          }
        );

        // ===================================================
        // NOTES
        // ===================================================

        unlinkStore(
          "notes",
          {
            clearSubjectName:
              true,
          }
        );

        // ===================================================
        // STUDY SESSIONS
        // ===================================================

        unlinkStore(
          "studySessions",
          {
            clearSubjectName:
              false,
          }
        );
      }
    );
  };

// =========================================================
// DELETE
// =========================================================

const remove =
  async (
    storeName,
    id
  ) => {
    const db =
      await openDb();

    if (
      storeName ===
      "subjects"
    ) {
      return removeSubject(
        db,
        id
      );
    }

    return removeNormalRecord(
      db,
      storeName,
      id
    );
  };

// =========================================================
// CLEAR
// =========================================================

const clear = async storeName =>
  commitRecord(await openDb(), storeName, (store, tx) => {
    store.clear();
    if (storeName === DECK_STORE) tx.objectStore(DECK_SUMMARIES).clear();
  }, true);

// Workspace-wide clearing must commit or roll back as a unit. Separate
// clear() calls could leave only some collections deleted after a storage
// failure. Include the derived deck summaries in the same transaction.
async function clearStudyData() {
  const db = await openDb();
  const stores = [...STORE_NAMES, DECK_SUMMARIES];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    tx.oncomplete = () => resolve(true);
    tx.onabort = () => reject(tx.error || new Error("Guest storage transaction was cancelled. Try again."));
    tx.onerror = () => reject(tx.error || new Error("Could not clear guest data."));
    try {
      for (const name of stores) tx.objectStore(name).clear();
    } catch (error) {
      try { tx.abort(); } catch { /* already ended */ }
      reject(error);
    }
  });
}

// The confirmation describes a specific revision, not whatever deck happens
// to have this ID when the user clicks Delete. Reusable starter IDs also need
// their original creation timestamp checked.
async function deleteFlashcardDeckIfUnchanged(original) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([DECK_STORE, DECK_SUMMARIES], "readwrite");
    const store = tx.objectStore(DECK_STORE);
    let failure;
    tx.oncomplete = () => resolve({ deleted: true });
    tx.onabort = () => reject(failure || tx.error || new Error("Deck deletion was cancelled."));
    tx.onerror = () => reject(failure || tx.error || new Error("Could not delete deck."));
    const get = store.get(original._id);
    get.onsuccess = () => {
      try {
        const current = get.result;
        if (!current) throw Object.assign(new Error("Deck no longer exists. Return to All decks."), { status: 404 });
        if (current.revision !== original.revision || current.createdAt !== original.createdAt) {
          throw Object.assign(new Error("This deck changed on another device. Refresh and try again."), { status: 409 });
        }
        store.delete(original._id);
        tx.objectStore(DECK_SUMMARIES).delete(original._id);
      } catch (error) { failure = error; tx.abort(); }
    };
  });
}

// Guest flashcard revisions are checked and committed in one transaction.
async function mutateFlashcardDeck(id, transform) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([DECK_STORE, DECK_SUMMARIES], "readwrite");
    const store = tx.objectStore(DECK_STORE);
    const summaries = tx.objectStore(DECK_SUMMARIES);
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error("Deck save was cancelled."));
    tx.onerror = () => reject(failure || tx.error);
    const get = store.get(id);
    get.onsuccess = () => {
      const current = get.result || null;
      const save = count => {
        try {
          result = transform(current, count);
          store.put(result);
          writeDeckSummary(summaries, result);
        } catch (error) { failure = error; tx.abort(); }
      };
      // Only creating a missing deck needs the transactional capacity check.
      if (current) save(undefined);
      else {
        const count = store.count();
        count.onsuccess = () => save(count.result);
      }
    };
  });
}

// A plan is committed in one IndexedDB transaction, including its subject
// check. Existing deterministic keys make a retry non-destructive.
async function createExamPlanTasks(items, subjectId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["tasks", "subjects"], "readwrite");
    const store = tx.objectStore("tasks");
    let failure;
    const fail = message => { failure = new Error(message); tx.abort(); };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure || tx.error || new Error("Plan save cancelled."));
    const insert = subject => {
      const now = new Date().toISOString();
      for (const item of items) {
        const id = "exam-" + item.examPlan.planId + "-" + item.examPlan.item;
        const get = store.get(id);
        get.onsuccess = () => {
          const current = get.result;
          if (current) {
            if (Object.keys(item.examPlan).some(k => current.examPlan?.[k] !== item.examPlan[k]))
              fail("This plan ID already contains different work.");
            return;
          }
          store.add({ ...item, _id: id, subjectId: subject?._id || null, subjectName: subject?.name || "",
            completed: false, completedAt: null, dueTime: "", priority: "medium", createdAt: now, updatedAt: now });
        };
      }
    };
    if (!subjectId) insert(null);
    else {
      const get = tx.objectStore("subjects").get(subjectId);
      get.onsuccess = () => get.result ? insert(get.result) : fail("Subject no longer exists.");
    }
  });
}

async function recoverExamPlanTasks(planId, changes) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("tasks", "readwrite");
    const store = tx.objectStore("tasks");
    let failure;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure || tx.error || new Error("Plan recovery cancelled."));
    for (const change of changes) {
      const get = store.get(change.id);
      get.onsuccess = () => {
        const row = get.result;
        // Two guest tabs can commit in the same millisecond, or have a skewed
        // clock. Compare the original deadline itself before changing it.
        if (!row || row.completed || row.examPlan?.planId !== planId || row.updatedAt !== change.updatedAt ||
            !Object.hasOwn(change, "expectedDueDate") ||
            String(row.dueDate ?? "") !== String(change.expectedDueDate ?? "") ||
            change.dueDate >= row.examPlan.examDate) {
          failure = new Error("This plan changed. Refresh before rescheduling.");
          tx.abort();
          return;
        }
        store.put({ ...row, dueDate: change.dueDate, updatedAt: new Date().toISOString() });
      };
    }
  });
}

// =========================================================
// EXPORT
// =========================================================

export const localDb = {
  getAll,
  createExamPlanTasks,
  recoverExamPlanTasks,
  getCounts,
  getStudyDataSnapshot,
  clearStudyDataIfUnchanged,
  getOne,
  put,
  remove,
  clear,
  clearStudyData,
  saveStudySessionOnce,
  updateTask,
  updateCalendarEventIfUnchanged,
  updateNoteIfUnchanged,
  updateSubjectIfUnchanged,
  mutateFlashcardDeck,
  deleteFlashcardDeckIfUnchanged,
  getFlashcardDeckSummaries,
};

export default localDb;
