const BATCH_SIZE = 100; // Firebase Admin getUsers accepts up to 100 identifiers.
const BATCH_CONCURRENCY = 3;

async function verifyBatch(userIds, getUsers) {
  const result = await getUsers(userIds.map(uid => ({ uid })));
  const remaining = new Set(userIds);
  const missing = [];

  // Require each requested UID exactly once, not just the expected count.
  // Never interpret an incomplete or unexpected response as a deletion.
  for (const user of result.users) {
    if (!remaining.delete(user.uid)) throw new Error("Incomplete Firebase leaderboard lookup");
  }
  for (const user of result.notFound) {
    if (!remaining.delete(user.uid)) throw new Error("Incomplete Firebase leaderboard lookup");
    missing.push(user.uid);
  }
  if (remaining.size) throw new Error("Incomplete Firebase leaderboard lookup");
  return missing;
}

async function findMissingLeaderboardUserIds(userIds, getUsers) {
  const missing = new Set();
  const waveSize = BATCH_SIZE * BATCH_CONCURRENCY;
  for (let offset = 0; offset < userIds.length; offset += waveSize) {
    const lookups = [];
    for (let i = offset; i < Math.min(offset + waveSize, userIds.length); i += BATCH_SIZE) {
      lookups.push(verifyBatch(userIds.slice(i, i + BATCH_SIZE), getUsers));
    }
    // Bounded waves overlap network waits without launching an unbounded
    // burst. Any failure rejects the entire result before callers can prune.
    for (const batch of await Promise.all(lookups)) {
      for (const uid of batch) missing.add(uid);
    }
  }
  return missing;
}

module.exports = { findMissingLeaderboardUserIds };
