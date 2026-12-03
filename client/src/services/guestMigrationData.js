import { localDb } from "./localDb";

// =========================================================
// GUEST STORES
// =========================================================

const GUEST_STORES = [
  "tasks",
  "subjects",
  "notes",
  "events",
  "studySessions",
  "flashcardDecks",
];

// =========================================================
// READ COMPLETE GUEST SNAPSHOT
// =========================================================

export const getGuestDataSnapshot = () => localDb.getStudyDataSnapshot();

// =========================================================
// COUNT GUEST DATA
// =========================================================

export const getGuestDataCount = async () => {
  // Eligibility checks only need the number of records, never their contents.
  // Count source stores (not derived summaries) in one readonly transaction.
  const counts = await localDb.getCounts(GUEST_STORES);
  return GUEST_STORES.reduce((total, store) => total + counts[store], 0);
};

// =========================================================
// HAS GUEST DATA
// =========================================================

export const hasGuestData =
  async () => {
    return (
      await getGuestDataCount()
    ) > 0;
  };

// =========================================================
// CLEAR GUEST DATA
// =========================================================

export const clearGuestData = () => localDb.clearStudyData();
