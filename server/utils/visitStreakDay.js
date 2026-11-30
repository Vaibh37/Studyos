const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 120_000;

// Use the pinned account time zone and the same Gregorian date key used by
// the streak write. Reuse the formatter while finding the next local day;
// adding 24h would be wrong on DST transitions and skipped calendar days.
function createVisitStreakDay(timeZone, checkedAt = Date.now()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  function dateKeyAt(time) {
    const parts = formatter.formatToParts(time);
    const get = type => parts.find(part => part.type === type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  }
  const today = dateKeyAt(checkedAt);
  function nextCheckInDelay(responseAt = Date.now()) {
    // Find the first instant of a new local date (23-, 24-, 25-hour days,
    // half-hour transitions and skipped dates all use the actual boundary).
    let low = checkedAt, high = checkedAt + 2 * DAY_MS;
    if (dateKeyAt(high) === today) return RETRY_MS;
    while (high - low > 1) {
      const mid = low + Math.floor((high - low) / 2);
      if (dateKeyAt(mid) === today) low = mid;
      else high = mid;
    }
    // A concurrent database operation may finish after midnight. The next
    // request should then be eligible immediately, not wait an extra day.
    return Math.max(0, high - responseAt);
  }
  return { today, nextCheckInDelay };
}

module.exports = { createVisitStreakDay };
