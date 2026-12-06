import { auth } from "../firebase";
import { restoreDecks } from "./flashcards";
import apiRequest from "./api";

import {
  localDb,
} from "./localDb";

import {
  createCalendarEvent,
} from "./calendarData";

import {
  createStudySession,
} from "./studySessionData";

import { getGuestDataSnapshot, getGuestDataCount, hasGuestData, clearGuestData } from "./guestMigrationData.js";
export { getGuestDataSnapshot, getGuestDataCount, hasGuestData, clearGuestData };

// =========================================================
// MIGRATE GUEST DATA TO CURRENT SIGNED-IN ACCOUNT
// =========================================================

// The IndexedDB workspace is shared by same-origin tabs, so the exclusive
// transfer lock must be origin-scoped, not scoped to an account UID. Holding
// it through uploads AND conditional cleanup prevents duplicate cloud copies.
let migrationActive = false;
const alreadyMoving = () => new Error("Guest data is already being moved in another window or tab. Wait for that transfer to finish before trying again.");

export async function migrateGuestDataToAccount(options = {}) {
  if (migrationActive) throw alreadyMoving();
  migrationActive = true;
  try {
    const locks = globalThis.navigator?.locks;
    if (locks?.request) {
      return await locks.request("studyos-guest-migration", { mode: "exclusive", ifAvailable: true }, lock => {
        if (!lock) throw alreadyMoving();
        return migrateGuestData(options);
      });
    }
    // Older browsers without Web Locks still reject same-tab double submits.
    return await migrateGuestData(options);
  } finally {
    migrationActive = false;
  }
}

const migrateGuestData =
  async ({
    user,
    clearAfterSuccess = true,
  } = {}) => {
    // Bind the entire multi-request transfer to the Firebase User that
    // approved it, not whichever user is signed in when the next request starts.
    // The API client also checks this identity while each request is in flight.
    const checkAccount = () => {
      if (!user || auth.currentUser !== user) {
        throw new Error("Your sign-in changed. Migration stopped; your guest data has not been cleared.");
      }
    };
    const upload = async (operation, ...args) => {
      checkAccount();
      const result = await operation(...args);
      checkAccount();
      return result;
    };
    checkAccount();
    const guestData =
      await getGuestDataSnapshot();
    checkAccount();

    const totalItems =
      guestData.tasks.length +
      guestData.subjects.length +
      guestData.notes.length +
      guestData.events.length +
      guestData.studySessions.length + guestData.flashcardDecks.length;

    if (totalItems === 0) {
      return {
        migrated: false,
        totalItems: 0,

        counts: {
          tasks: 0,
          subjects: 0,
          notes: 0,
          events: 0,
          studySessions: 0,
          flashcardDecks: 0,
        },
      };
    }

    const subjectIdMap =
      new Map();

    const migratedCounts = {
      tasks: 0,
      subjects: 0,
      notes: 0,
      events: 0,
      studySessions: 0,
      flashcardDecks: 0,
    };

    // =====================================================
    // SUBJECTS FIRST
    // =====================================================

    for (
      const subject
      of guestData.subjects
    ) {
      const createdSubject =
        await upload(apiRequest,
          "/api/subjects",
          {
            method:
              "POST",

            body:
              JSON.stringify({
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
              }),
          }
        );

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

      migratedCounts.subjects +=
        1;
    }

    // =====================================================
    // NOTES
    //
    // Notes V2 can be linked to Subjects and pinned.
    // Subjects were migrated first, so remap the guest
    // subject ID to the newly-created account Subject ID.
    // =====================================================

    for (
      const note
      of guestData.notes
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

      await upload(apiRequest,
        "/api/notes",
        {
          method:
            "POST",

          body:
            JSON.stringify({
              title:
                note.title ||
                "Untitled Note",

              content:
                note.content ||
                "",

              subjectId:
                mappedSubjectId,

              pinned:
                Boolean(
                  note.pinned
                ),
            }),
        }
      );

      migratedCounts.notes +=
        1;
    }

    // =====================================================
    // EVENTS
    // =====================================================

    for (
      const calendarEvent
      of guestData.events
    ) {
      await upload(createCalendarEvent,
        false,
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

      migratedCounts.events +=
        1;
    }

    // =====================================================
    // TASKS
    //
    // Tasks V2 stores more than a title. Preserve the guest
    // subject link, priority and deadline fields while
    // remapping the old local Subject ID to the new account
    // Subject ID created above.
    // =====================================================

    for (
      const task
      of guestData.tasks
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

      const safePriority =
        [
          "low",
          "medium",
          "high",
        ].includes(
          task.priority
        )
          ? task.priority
          : "medium";

      const safeDueDate =
        task.dueDate ||
        null;

      const safeDueTime =
        safeDueDate &&
        typeof task.dueTime ===
          "string"
          ? task.dueTime
          : "";

      const createdTask =
        await upload(apiRequest,
          "/api/tasks",
          {
            method:
              "POST",

            body:
              JSON.stringify({
                title:
                  task.title ||
                  "Untitled Task",

                subjectId:
                  mappedSubjectId,

                priority:
                  safePriority,

                dueDate:
                  safeDueDate,

                dueTime:
                  safeDueTime,
                ...(task.examPlan ? { examPlan: task.examPlan } : {}),
              }),
          }
        );

      if (task.completed) {
        await upload(apiRequest,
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

      migratedCounts.tasks +=
        1;
    }

    // =====================================================
    // STUDY SESSIONS
    // =====================================================

    for (
      const session
      of guestData.studySessions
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

      await upload(createStudySession,
        false,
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
        }
      );

      migratedCounts.studySessions +=
        1;
    }

    // =====================================================
    // CLEAR GUEST DATA ONLY AFTER FULL SUCCESS
    // =====================================================

    if (guestData.flashcardDecks.length) {
      await upload(restoreDecks, false, guestData.flashcardDecks, { migration: true });
      migratedCounts.flashcardDecks = guestData.flashcardDecks.length;
    }

    checkAccount();
    const guestDataRetained = clearAfterSuccess &&
      !(await localDb.clearStudyDataIfUnchanged(guestData, checkAccount));

    // =====================================================
    // SYNC OPEN STUDYOS PAGES
    // =====================================================

    [
      "studyos-tasks-updated",
      "studyos-subjects-updated",
      "studyos-notes-updated",
      "studyos-events-updated",
      "studyos-sessions-updated",
    ].forEach(
      (eventName) => {
        window.dispatchEvent(
          new Event(
            eventName
          )
        );
      }
    );

    return {
      migrated: true,
      guestDataRetained,
      totalItems,
      counts:
        migratedCounts,
    };
  };

export default {
  getGuestDataSnapshot,
  getGuestDataCount,
  hasGuestData,
  clearGuestData,
  migrateGuestDataToAccount,
};