const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 120_000;
const MAX_FORMATTERS = 64;
const formatters = new Map();

function getFormatter(timeZone) {
  // Cache only explicitly supplied zones. The process default zone can
  // change; invalid or non-string requests must retain Intl's behavior.
  const cacheable = typeof timeZone === "string";
  if (cacheable && formatters.has(timeZone)) {
    const hit = formatters.get(timeZone);
    formatters.delete(timeZone);
    formatters.set(timeZone, hit);
    return hit;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  if (cacheable) {
    if (formatters.size >= MAX_FORMATTERS) formatters.delete(formatters.keys().next().value);
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

// Use the pinned account time zone and the same Gregorian date key used by
// the streak write. Reuse the formatter while finding the next local day;
// adding 24h would be wrong on DST transitions and skipped calendar days.
function createVisitStreakDay(timeZone, checkedAt = Date.now()) {
  const formatter = getFormatter(timeZone);
  const parts = formatter.formatToParts(checkedAt);
  const get = type => parts.find(part => part.type === type)?.value;
  const today = `${get("year")}-${get("month")}-${get("day")}`;
  // The localized representation uses exactly the same date fields. During
  // the search only equality matters; don't allocate and scan date-part
  // arrays or reconstruct the persisted key at every midpoint.
  const format = formatter.format;
  const localDate = format(checkedAt);
  function nextCheckInDelay(responseAt = Date.now()) {
    // Find the first instant of a new local date (23-, 24-, 25-hour days,
    // half-hour transitions and skipped dates all use the actual boundary).
    let low = checkedAt, high = checkedAt + 2 * DAY_MS;
    if (format(high) === localDate) return RETRY_MS;
    while (high - low > 1) {
      const mid = low + Math.floor((high - low) / 2);
      if (format(mid) === localDate) low = mid;
      else high = mid;
    }
    // A concurrent database operation may finish after midnight. The next
    // request should then be eligible immediately, not wait an extra day.
    return Math.max(0, high - responseAt);
  }
  return { today, nextCheckInDelay };
}

module.exports = { createVisitStreakDay };
