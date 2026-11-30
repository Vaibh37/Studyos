import apiRequest, { readStudyData } from "./api";
import { sortGuestStudySessions } from "./historyOrder";

import {
  createLocalId,
  localDb,
} from "./localDb";

// =========================================================
// GET ALL STUDY SESSIONS
// =========================================================

export const getStudySessions =
  async (isGuest, { cache = false, fresh = false } = {}) => {
    if (isGuest) {
      const sessions =
        await localDb.getAll(
          "studySessions"
        );

      return sortGuestStudySessions(sessions);
    }

    const sessions = await (cache
      ? readStudyData("/api/study-sessions", { fresh })
      : apiRequest("/api/study-sessions"));

    return Array.isArray(
      sessions
    )
      ? sessions
      : [];
  };

// =========================================================
// CREATE STUDY SESSION
// =========================================================

export const createStudySession =
  async (
    isGuest,
    sessionData
  ) => {
    // =====================================
    // GUEST
    // =====================================

    if (isGuest) {
      const now =
        new Date()
          .toISOString();

      const id = sessionData.runId ? `focus:${sessionData.runId}` : createLocalId();
      if (sessionData.runId) {
        const existing = await localDb.getOne("studySessions", id);
        if (existing) return existing;
      }
      const newSession = {
        _id: id,

        subjectId:
          sessionData.subjectId ||
          null,

        subjectName:
          sessionData.subjectName ||
          "General Study",

        plannedMinutes:
          Number(
            sessionData.plannedMinutes
          ) || 1,

        durationSeconds:
          Number(
            sessionData.durationSeconds
          ) || 1,

        startedAt:
          sessionData.startedAt ||
          now,

        endedAt:
          sessionData.endedAt ||
          now,

        createdAt:
          now,

        updatedAt:
          now,
      };

      await localDb.put(
        "studySessions",
        newSession
      );

      return newSession;
    }

    // =====================================
    // ACCOUNT
    // =====================================

    return apiRequest(
      "/api/study-sessions",
      {
        method: "POST",

        body:
          JSON.stringify(
            sessionData
          ),
      }
    );
  };

// =========================================================
// DELETE ONE SESSION
// =========================================================

export const deleteStudySession =
  async (
    isGuest,
    id
  ) => {
    if (isGuest) {
      await localDb.remove(
        "studySessions",
        id
      );

      return {
        message:
          "Study session deleted",
      };
    }

    return apiRequest(
      `/api/study-sessions/${id}`,
      {
        method:
          "DELETE",
      }
    );
  };

// =========================================================
// CLEAR ALL STUDY SESSIONS
// =========================================================

export const clearStudySessions =
  async (isGuest) => {
    if (isGuest) {
      await localDb.clear(
        "studySessions"
      );

      return {
        message:
          "Study sessions cleared",
      };
    }

    const sessions =
      await getStudySessions(
        false
      );

    for (
      const session
      of sessions
    ) {
      await apiRequest(
        `/api/study-sessions/${session._id}`,
        {
          method:
            "DELETE",
        }
      );
    }

    return {
      message:
        "Study sessions cleared",
    };
  };