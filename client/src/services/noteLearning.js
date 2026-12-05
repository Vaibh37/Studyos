import { auth } from "../firebase";
import apiRequest from "./api";
import { localDb } from "./localDb";
import { cleanLearning } from "./noteLearningCore.mjs";

function assertOwner(guest, user) {
  if (guest ? Boolean(auth.currentUser) : !user || auth.currentUser !== user) throw Error("Your sign-in changed. Reopen the study session.");
}

export async function saveLearningReview({ guest, user, noteId, payload }) {
  assertOwner(guest, user);
  const result = guest ? await localDb.reviewNoteConcept(noteId, payload) :
    await apiRequest("/api/notes/" + encodeURIComponent(noteId) + "/learning/review", {
      method: "POST", body: JSON.stringify(payload),
    });
  assertOwner(guest, user);
  const learning = cleanLearning(result?.learning);
  const state = learning.concepts.find(item => item.id === payload.conceptId);
  if (String(result?._id) !== noteId || learning.revision <= payload.revision ||
      state?.lastAttemptId !== payload.attemptId || state.lastGrade !== payload.grade) {
    throw Error("Couldn't verify that your review was saved. Retry the same review.");
  }
  return learning;
}
