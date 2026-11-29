import { Capacitor } from "@capacitor/core";
import { auth } from "../firebase";
import { callDevice, hasNativeDevice } from "./nativeDevice";
import { focusScope, acknowledgeNativePersonal } from "./nativeFocus";
const localPersonalKey=()=>auth.currentUser?.uid&&"studyos_personal_focus:"+auth.currentUser.uid;
export function personalSessions(){if(Capacitor.getPlatform()!=="android"||!localPersonalKey())return [];try{return JSON.parse(localStorage.getItem(localPersonalKey())||"[]");}catch{return [];}}
function savePersonal(rows){const key=localPersonalKey();if(!key)throw Error("Sign-in changed.");localStorage.setItem(key,JSON.stringify(rows));}
import apiRequest, { readStudyData } from "./api";

import {
  createLocalId,
  localDb,
} from "./localDb";

// =========================================================
// SORT
// =========================================================

const sortSessions = (
  sessions
) => {
  return [
    ...sessions,
  ].sort(
    (a, b) =>
      new Date(
        b.startedAt ||
          b.endedAt ||
          b.createdAt ||
          0
      ) -
      new Date(
        a.startedAt ||
          a.endedAt ||
          a.createdAt ||
          0
      )
  );
};

// =========================================================
// GET ALL STUDY SESSIONS
// =========================================================

export const getStudySessions =
  async (isGuest, { cache = false, fresh = false } = {}) => {
    if(hasNativeDevice()){
      const user=auth.currentUser,scope=focusScope(isGuest,user?.uid);
      try{
        const {rows}=await callDevice("pomodoroHistory",{scope});
        if(auth.currentUser!==user)throw Error("Sign-in changed.");
        const normalized=(rows||[]).map(row=>({...row,startedAt:new Date(row.startedAt).toISOString(),endedAt:new Date(row.endedAt).toISOString()}));
        if(isGuest){for(const row of normalized){if(!await localDb.getOne("studySessions",row._id))await localDb.put("studySessions",row);}}
        else if(normalized.length){const existing=personalSessions(),fresh=normalized.filter(x=>!existing.some(y=>y._id===x._id));if(fresh.length)savePersonal([...fresh,...existing]);}
        if(normalized.length)await callDevice("acknowledgePomodoro",{scope,ids:normalized.map(r=>r._id)});
      }catch{}
    }
    if (isGuest) {
      const sessions =
        await localDb.getAll(
          "studySessions"
        );

      return sortSessions(
        sessions
      );
    }

    const sessions = await ((cache||hasNativeDevice())
      ? readStudyData("/api/study-sessions", { fresh })
      : apiRequest("/api/study-sessions")).catch(error=>{if(Capacitor.getPlatform()==="android"&&navigator.onLine===false)return [];throw error;});

    return sortSessions([...(Array.isArray(sessions)?sessions:[]),...personalSessions()]);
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
        if (existing) {if(sessionData.runId?.startsWith("personal-"))await acknowledgeNativePersonal("guest",sessionData.runId);return existing;}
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

      if(sessionData.runId?.startsWith("personal-"))await acknowledgeNativePersonal("guest",sessionData.runId);
      return newSession;
    }

    // =====================================
    // ACCOUNT
    // =====================================

    if(Capacitor.getPlatform()==="android" && sessionData.runId?.startsWith("personal-")){const row={...sessionData,_id:sessionData.runId,verified:false,personal:true,createdAt:new Date().toISOString()};savePersonal([row,...personalSessions().filter(x=>x._id!==row._id)]);await acknowledgeNativePersonal(focusScope(false,auth.currentUser?.uid),sessionData.runId);return row;}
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

    if(id.startsWith("personal-")&&Capacitor.getPlatform()==="android"){savePersonal(personalSessions().filter(x=>x._id!==id));return {message:"Study session deleted"};}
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
      await deleteStudySession(false,session._id);
    }

    return {
      message:
        "Study sessions cleared",
    };
  };