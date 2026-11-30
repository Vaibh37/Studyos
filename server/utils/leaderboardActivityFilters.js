// Historical Focus sessions from before verified runs were introduced
// remain eligible only while they naturally age out of the 7-day window.
// All newer sessions must have server-verified Focus evidence.
const LEGACY_FOCUS_CUTOFF = new Date("2026-11-23T06:00:00.000Z");

// Shared with query-plan tests so the benchmark exercises the same predicates
// as the public leaderboard, including legacy eligibility and completion replay.
function leaderboardActivityFilters(userIds, startDate, now) {
  const window = { $gte: startDate, $lte: now };
  return {
    sessions: {
      userId: { $in: userIds },
      startedAt: window,
      $or: [
        { verified: true },
        { createdAt: { $lt: LEGACY_FOCUS_CUTOFF } },
      ],
    },
    tasks: {
      userId: { $in: userIds },
      completed: true,
      $or: [
        { firstCompletedAt: window },
        { firstCompletedAt: null, completedAt: window },
      ],
    },
  };
}

module.exports = { leaderboardActivityFilters };
