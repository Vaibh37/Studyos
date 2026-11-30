// =========================================================
// STUDYOS GAMIFICATION ENGINE V1
// =========================================================
//
// XP is derived from real StudyOS activity.
//
// We deliberately do NOT permanently increment an XP number
// every time something happens yet.
//
// Why?
// - prevents XP/data desync
// - existing activity gets credited automatically
// - deleting invalid activity also removes its XP
// - leaderboard can later use the same scoring rules
//
// =========================================================


// =========================================================
// CONFIG
// =========================================================

export const GAMIFICATION_CONFIG = {
  // 1 XP for every full Focus minute.
  XP_PER_FOCUS_MINUTE: 1,

  // Prevent one giant / accidental session from farming
  // unlimited XP.
  MAX_FOCUS_XP_PER_SESSION: 180,

  // Task completion XP.
  TASK_COMPLETION_XP: 15,

  // Extra reward depending on task priority.
  TASK_PRIORITY_BONUS: {
    low: 0,
    medium: 3,
    high: 7,
  },

  // Streak reward added to the summary.
  //
  // This is intentionally modest so actual studying
  // remains more important than just opening the app.
  STREAK_XP_PER_DAY: 5,

  // Cap streak-based XP.
  MAX_STREAK_BONUS_DAYS: 7,
};


// =========================================================
// LEVEL TITLES
// =========================================================

const LEVEL_TITLES = [
  {
    minLevel: 1,
    title: "Starter",
  },

  {
    minLevel: 3,
    title: "Learner",
  },

  {
    minLevel: 5,
    title: "Focused",
  },

  {
    minLevel: 8,
    title: "Consistent",
  },

  {
    minLevel: 12,
    title: "Scholar",
  },

  {
    minLevel: 16,
    title: "Strategist",
  },

  {
    minLevel: 21,
    title: "Master",
  },

  {
    minLevel: 30,
    title: "Elite",
  },
];


// =========================================================
// BASIC HELPERS
// =========================================================

const safeNumber = (
  value
) => {
  const number =
    Number(
      value
    );

  if (
    !Number.isFinite(
      number
    )
  ) {
    return 0;
  }

  return number;
};


const normalizePriority = (
  value
) => {
  const priority =
    String(
      value ||
        "medium"
    ).toLowerCase();

  if (
    priority === "high" ||
    priority === "low"
  ) {
    return priority;
  }

  return "medium";
};


// =========================================================
// DATE HELPERS
// =========================================================

export const getGamificationDateKey =
  (
    value = new Date()
  ) => {
    const date =
      new Date(
        value
      );

    if (
      Number.isNaN(
        date.getTime()
      )
    ) {
      return "";
    }

    const year =
      date.getFullYear();

    const month =
      String(
        date.getMonth() + 1
      ).padStart(
        2,
        "0"
      );

    const day =
      String(
        date.getDate()
      ).padStart(
        2,
        "0"
      );

    return `${year}-${month}-${day}`;
  };


const startOfDay = (
  value = new Date()
) => {
  const date =
    new Date(
      value
    );

  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
};


const subtractDays = (
  value,
  days
) => {
  const date =
    startOfDay(
      value
    );

  date.setDate(
    date.getDate() -
      days
  );

  return date;
};


// =========================================================
// SESSION DATE
// =========================================================

const getSessionDate = (
  session
) => {
  const value =
    session?.startedAt ||
    session?.endedAt ||
    session?.createdAt;

  if (!value) {
    return null;
  }

  const date =
    new Date(
      value
    );

  if (
    Number.isNaN(
      date.getTime()
    )
  ) {
    return null;
  }

  return date;
};


// =========================================================
// TASK COMPLETION DATE
// =========================================================

const getTaskCompletionDate =
  (
    task
  ) => {
    const value =
      task?.completedAt;

    if (!value) {
      return null;
    }

    const date =
      new Date(
        value
      );

    if (
      Number.isNaN(
        date.getTime()
      )
    ) {
      return null;
    }

    return date;
  };


// =========================================================
// FOCUS SESSION XP
// =========================================================

const getFocusXpForDuration = (durationSeconds) => {
  const fullMinutes = Math.floor(durationSeconds / 60);
  return Math.min(
    fullMinutes * GAMIFICATION_CONFIG.XP_PER_FOCUS_MINUTE,
    GAMIFICATION_CONFIG.MAX_FOCUS_XP_PER_SESSION
  );
};

export const getSessionXp = (session) =>
  getFocusXpForDuration(Math.max(0, safeNumber(session?.durationSeconds)));


// =========================================================
// TASK XP
// =========================================================

const getCompletedTaskXp = (task) => {
  const priority = normalizePriority(task.priority);
  const priorityBonus = GAMIFICATION_CONFIG.TASK_PRIORITY_BONUS[priority] || 0;
  return GAMIFICATION_CONFIG.TASK_COMPLETION_XP + priorityBonus;
};

export const getTaskXp = (task) => task?.completed ? getCompletedTaskXp(task) : 0;


// =========================================================
// STUDY STREAKS
// =========================================================

const addActiveDate = (activeDates, date, durationSeconds) => {
  // Sessions shorter than one minute do not protect a streak.
  if (durationSeconds < 60 || !date) return;
  const key = getGamificationDateKey(date);
  if (key) activeDates.add(key);
};

const collectActiveDates = (sessions) => {
  const activeDates = new Set();
  sessions.forEach(session => {
    const durationSeconds = safeNumber(session?.durationSeconds);
    if (durationSeconds >= 60) {
      addActiveDate(activeDates, getSessionDate(session), durationSeconds);
    }
  });
  return activeDates;
};

const streakFromDates = (activeDates, referenceDate) => {
  if (!activeDates.size) return 0;
  let cursor = startOfDay(referenceDate);

  // Today has a grace period: start from yesterday if no qualifying session.
  if (!activeDates.has(getGamificationDateKey(cursor))) {
    cursor = subtractDays(cursor, 1);
  }

  let streak = 0;
  while (activeDates.has(getGamificationDateKey(cursor))) {
    streak++;
    cursor = subtractDays(cursor, 1);
  }
  return streak;
};

const longestStreakFromDates = (activeDates) => {
  const keys = [...activeDates].sort();
  if (!keys.length) return 0;

  let longest = 1;
  let current = 1;
  let previous = new Date(`${keys[0]}T00:00:00`);
  for (let index = 1; index < keys.length; index++) {
    const date = new Date(`${keys[index]}T00:00:00`);
    // Round across local daylight-saving transitions, as before.
    const difference = Math.round((date - previous) / (1000 * 60 * 60 * 24));
    if (difference === 1) {
      current++;
      longest = Math.max(longest, current);
    } else {
      current = 1;
    }
    previous = date;
  }
  return longest;
};

export const calculateStudyStreak = (sessions = [], referenceDate = new Date()) =>
  streakFromDates(collectActiveDates(sessions), referenceDate);

export const calculateLongestStreak = (sessions = []) =>
  longestStreakFromDates(collectActiveDates(sessions));


// =========================================================
// XP REQUIRED TO REACH LEVEL
// =========================================================
//
// Level growth becomes gradually harder:
//
// Level 1 = 0 XP
// Level 2 ≈ 100 XP
// Later levels require progressively more effort.
//
// =========================================================

export const getTotalXpForLevel =
  (
    level
  ) => {
    const safeLevel =
      Math.max(
        1,
        Math.floor(
          safeNumber(
            level
          )
        )
      );

    if (
      safeLevel <=
      1
    ) {
      return 0;
    }

    return Math.floor(
      100 *
        Math.pow(
          safeLevel -
            1,
          1.45
        )
    );
  };


// =========================================================
// LEVEL FROM XP
// =========================================================

export const calculateLevel =
  (
    xp
  ) => {
    const safeXp =
      Math.max(
        0,
        Math.floor(
          safeNumber(
            xp
          )
        )
      );

    let level =
      1;

    // Safety ceiling.
    //
    // Nobody is realistically reaching this from normal
    // StudyOS usage, but it prevents accidental infinite
    // loops if corrupted data somehow appears.

    while (
      level < 500 &&
      safeXp >=
        getTotalXpForLevel(
          level + 1
        )
    ) {
      level += 1;
    }

    const levelStartXp =
      getTotalXpForLevel(
        level
      );

    const nextLevelXp =
      getTotalXpForLevel(
        level + 1
      );

    const xpIntoLevel =
      Math.max(
        0,
        safeXp -
          levelStartXp
      );

    const xpRequiredForLevel =
      Math.max(
        1,
        nextLevelXp -
          levelStartXp
      );

    const progress =
      Math.min(
        100,
        Math.round(
          (
            xpIntoLevel /
            xpRequiredForLevel
          ) *
            100
        )
      );

    return {
      level,

      totalXp:
        safeXp,

      levelStartXp,

      nextLevelXp,

      xpIntoLevel,

      xpRequiredForLevel,

      xpToNextLevel:
        Math.max(
          0,
          nextLevelXp -
            safeXp
        ),

      progress,
    };
  };


// =========================================================
// LEVEL TITLE
// =========================================================

export const getLevelTitle =
  (
    level
  ) => {
    const safeLevel =
      Math.max(
        1,
        Number(
          level
        ) || 1
      );

    let title =
      LEVEL_TITLES[0]
        .title;

    LEVEL_TITLES.forEach(
      (
        item
      ) => {
        if (
          safeLevel >=
          item.minLevel
        ) {
          title =
            item.title;
        }
      }
    );

    return title;
  };


// =========================================================
// MAIN GAMIFICATION SUMMARY
// =========================================================

export const calculateGamification = ({
  sessions = [],
  tasks = [],
  referenceDate = new Date(),
} = {}) => {
  const safeSessions = Array.isArray(sessions) ? sessions : [];
  const safeTasks = Array.isArray(tasks) ? tasks : [];

  const today = startOfDay(referenceDate);
  const todayStart = startOfDay(today).getTime();
  const weekStart = startOfDay(subtractDays(today, 6)).getTime();
  const end = new Date(today).setHours(23, 59, 59, 999);

  let focusXp = 0;
  let taskXp = 0;
  let todayFocusXp = 0;
  let todayTaskXp = 0;
  let weeklyFocusXp = 0;
  let weeklyTaskXp = 0;
  let totalFocusSeconds = 0;
  let completedTasks = 0;
  const activeDates = new Set();

  // Read each duration/date once and share the qualifying day set between
  // current and longest streaks. Undated sessions still earn all-time XP.
  safeSessions.forEach(session => {
    const duration = Math.max(0, safeNumber(session?.durationSeconds));
    const xp = getFocusXpForDuration(duration);
    focusXp += xp;
    totalFocusSeconds += duration;
    const date = getSessionDate(session);
    addActiveDate(activeDates, date, duration);
    if (!date) return;
    const timestamp = date.getTime();
    if (timestamp > end) return;
    // Keep the previous inclusive local-day range comparisons.
    if (!(timestamp < weekStart)) weeklyFocusXp += xp;
    if (!(timestamp < todayStart)) todayFocusXp += xp;
  });

  // Completed tasks without a valid completion date earn all-time XP only.
  safeTasks.forEach(task => {
    if (!task.completed) return;
    completedTasks++;
    const xp = getCompletedTaskXp(task);
    taskXp += xp;
    const date = getTaskCompletionDate(task);
    if (!date) return;
    const timestamp = date.getTime();
    if (timestamp > end) return;
    if (!(timestamp < weekStart)) weeklyTaskXp += xp;
    if (!(timestamp < todayStart)) todayTaskXp += xp;
  });

  const streak = streakFromDates(activeDates, referenceDate);
  const longestStreak = longestStreakFromDates(activeDates);
  const streakBonusDays = Math.min(streak, GAMIFICATION_CONFIG.MAX_STREAK_BONUS_DAYS);
  const streakXp = streakBonusDays * GAMIFICATION_CONFIG.STREAK_XP_PER_DAY;
  const levelInfo = calculateLevel(focusXp + taskXp + streakXp);

  return {
    ...levelInfo,
    title: getLevelTitle(levelInfo.level),
    xpBreakdown: { focus: focusXp, tasks: taskXp, streak: streakXp },
    todayXp: todayFocusXp + todayTaskXp,
    todayFocusXp,
    todayTaskXp,
    weeklyXp: weeklyFocusXp + weeklyTaskXp,
    weeklyFocusXp,
    weeklyTaskXp,
    streak,
    longestStreak,
    totalFocusSeconds,
    completedTasks,
    sessionCount: safeSessions.length,
  };
};

// =========================================================
// OPTIONAL FORMATTING
// =========================================================

export const formatGamificationXp =
  (
    value
  ) => {
    const xp =
      Math.max(
        0,
        Math.floor(
          safeNumber(
            value
          )
        )
      );

    return `${xp.toLocaleString(
      "en-IN"
    )} XP`;
  };