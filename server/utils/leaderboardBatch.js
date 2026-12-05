const { execFile } = require("node:child_process");
const { isAbsolute } = require("node:path");
const { calculateLeaderboardScore, normalizeLeaderboardActivity } = require("./leaderboardScore");

const MAX_USERS = 10000;
const MAX_RECORDS = 100000;
const MAX_INPUT = 4 * 1024 * 1024;
const MAX_OUTPUT = 1024 * 1024;
const MIN_RECORDS = 10000;
const FAILURE_COOLDOWN_MS = 60000;

function nodeScores(profiles, sessionsByUser, tasksByUser, referenceDate) {
  return profiles.map(({ userId }) => {
    const { score, focusMinutes, completedTasks } = calculateLeaderboardScore({
      sessions: sessionsByUser.get(userId) || [],
      tasks: tasksByUser.get(userId) || [],
      referenceDate,
    });
    return { score, focusMinutes, completedTasks };
  });
}

function runWorker(binary, payload) {
  return new Promise((resolve, reject) => {
    const child = execFile(binary, [], {
      encoding: "utf8",
      timeout: 1500,
      killSignal: "SIGKILL",
      maxBuffer: MAX_OUTPUT,
      windowsHide: true,
      // Do not inherit MongoDB, Firebase or storage credentials.
      env: { GOMAXPROCS: "2", GOMEMLIMIT: "48MiB" },
    }, (error, stdout) => {
      if (error) return reject(new Error("leaderboard worker failed"));
      try { resolve(JSON.parse(stdout)); }
      catch { reject(new Error("leaderboard worker returned invalid JSON")); }
    });
    child.stdin.on("error", () => {}); // execFile reports early exit/timeout.
    child.stdin.end(payload);
  });
}

function validScore(value) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3) return false;
  const { score, focusMinutes, completedTasks } = value;
  return [score, focusMinutes, completedTasks].every(Number.isSafeInteger)
    && focusMinutes >= 0 && focusMinutes <= 7 * 360
    && score >= focusMinutes && score <= focusMinutes + Math.floor(focusMinutes / 4)
    && completedTasks >= 0 && completedTasks <= 7 * 7;
}

function createLeaderboardScorer({
  binary = process.env.STUDYOS_GO_LEADERBOARD_BINARY,
  minRecords = MIN_RECORDS,
  run = runWorker,
  clock = Date.now,
  // Fixed-cardinality log; never report payload, executable path or stderr.
  reportFailure = () => console.warn(JSON.stringify({ event: "studyos_go_leaderboard_fallback" })),
} = {}) {
  let busy = false;
  let retryAfter = 0;
  return async (profiles, sessionsByUser, tasksByUser, referenceDate) => {
    const fallback = () => nodeScores(profiles, sessionsByUser, tasksByUser, referenceDate);
    if (!binary || !isAbsolute(binary) || busy || clock() < retryAfter || profiles.length > MAX_USERS) return fallback();
    let records = 0;
    for (const { userId } of profiles) {
      records += (sessionsByUser.get(userId)?.length || 0) + (tasksByUser.get(userId)?.length || 0);
      if (records > MAX_RECORDS) return fallback();
    }
    if (records < minRecords) return fallback();
    busy = true;
    try {
      const users = profiles.map(({ userId }) => normalizeLeaderboardActivity(
        sessionsByUser.get(userId) || [], tasksByUser.get(userId) || [], referenceDate,
      ));
      const payload = JSON.stringify({ version: 1, users });
      if (Buffer.byteLength(payload) > MAX_INPUT) return fallback();
      const result = await run(binary, payload);
      if (result?.version !== 1 || !Array.isArray(result.scores)
        || result.scores.length !== profiles.length || !result.scores.every(validScore)) {
        throw new Error("invalid leaderboard worker response");
      }
      return result.scores;
    } catch {
      retryAfter = clock() + FAILURE_COOLDOWN_MS;
      reportFailure();
      return fallback();
    } finally {
      busy = false;
    }
  };
}

module.exports = { createLeaderboardScorer, nodeScores, runWorker };
