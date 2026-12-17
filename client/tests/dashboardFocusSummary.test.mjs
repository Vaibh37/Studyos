import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { dashboardDateKey } from "../src/services/dashboardPreview.js";
import { getDashboardFocusSummary } from "../src/services/dashboardWeek.js";

const key = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");

// Independent reference: prior page filter/reduce and the prior week helper.
function previous(sessions, referenceDate) {
  const today = dashboardDateKey(referenceDate);
  const focusedSeconds = sessions.filter(session => dashboardDateKey(session.startedAt || session.endedAt || session.createdAt) === today)
    .reduce((sum, session) => sum + (Number(session.durationSeconds) || 0), 0);
  const monday = new Date(referenceDate);
  monday.setHours(12, 0, 0, 0);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const days = Array.from({length:7}, (_, i) => {
    const date = new Date(monday);
    date.setDate(date.getDate() + i);
    return { key:key(date), label:date.toLocaleDateString("en-IN",{weekday:"long"}),
      shortLabel:date.toLocaleDateString("en-IN",{weekday:"short"}).slice(0,1), seconds:0 };
  });
  const byKey = new Map(days.map(day => [day.key, day]));
  for (const session of sessions) {
    const date = new Date(session.startedAt || session.endedAt || session.createdAt);
    if (!Number.isFinite(date.getTime())) continue;
    const day = byKey.get(key(date)), seconds = Number(session.durationSeconds);
    if (day && Number.isFinite(seconds) && seconds > 0) day.seconds += seconds;
  }
  return {focusedSeconds, week:{days, axisHours:Math.max(2,Math.ceil(Math.max(...days.map(day=>day.seconds))/7200)*2)}};
}

test("combined Dashboard focus summary preserves legacy dates, durations, boundaries and order", () => {
  const originalZone = process.env.TZ;
  try {
    for (const zone of ["UTC", "Asia/Kolkata", "America/New_York", "America/Santiago", "Pacific/Apia"]) {
      process.env.TZ = zone;
      for (const referenceDate of [new Date(2026,10,30,12),new Date(2026,2,8,12),new Date(2026,10,1,12),new Date(2027,0,1,12),new Date(2026,8,6,12),new Date(2011,11,29,12)]) {
        const today = key(referenceDate), midnight = new Date(referenceDate);
        midnight.setHours(0,0,0,0);
        const next = new Date(midnight); next.setDate(next.getDate()+1); next.setHours(0,0,0,0);
        const records = [
          { startedAt:today, durationSeconds:60 }, // date-only literal vs parsed UTC
          { startedAt:midnight.toISOString(), durationSeconds:42 },
          { startedAt:new Date(midnight.getTime()-1), durationSeconds:120 },
          { endedAt:new Date(next.getTime()-1), durationSeconds:"90" },
          { startedAt:next, durationSeconds:7 },
          { startedAt:"invalid", endedAt:midnight, durationSeconds:300 },
          { startedAt:"", endedAt:0, createdAt:midnight, durationSeconds:-60 },
          { startedAt:null, createdAt:null, durationSeconds:100 },
          { startedAt:0, durationSeconds:"bad" },
          { startedAt:today, durationSeconds:undefined },
          { startedAt:today, durationSeconds:0 },
          { startedAt:referenceDate, durationSeconds:1.25 },
          { startedAt:new Date(2024,0,1,12), durationSeconds:3600 },
        ];
        assert.deepEqual(getDashboardFocusSummary(records, referenceDate), previous(records, referenceDate), zone);
        const legacy = [...records,{ startedAt:today, durationSeconds:Infinity },{ startedAt:referenceDate, durationSeconds:-Infinity }];
        assert.deepEqual(getDashboardFocusSummary(legacy, referenceDate), previous(legacy, referenceDate), zone);
        assert.deepEqual(getDashboardFocusSummary([], referenceDate), previous([], referenceDate));
      }
    }
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
});

test("large historical library reads each source date once and only inspects relevant durations", t => {
  let dates=0,durations=0;
  const ref=new Date(2026,10,30,12);
  const rows=Array.from({length:30000},(_,i)=>{
    const value=i<30?new Date(2026,10,30,12).toISOString():new Date(2022+(i%3),i%12,(i%27)+1,12).toISOString();
    return {
      get startedAt(){dates++;return value;},
      get durationSeconds(){durations++;return 60+(i%100);}
    };
  });
  const beforeStart=performance.now(), expected=previous(rows,ref), beforeMs=performance.now()-beforeStart;
  assert.equal(dates,60000);
  assert.equal(durations,30030);
  dates=durations=0;
  const afterStart=performance.now(), actual=getDashboardFocusSummary(rows,ref), afterMs=performance.now()-afterStart;
  assert.deepEqual(actual,expected);
  assert.equal(dates,30000);
  assert.equal(durations,30);
  t.diagnostic(`30,000 sessions: date reads 60,000 → 30,000; duration reads 30,030 → 30; local elapsed ${beforeMs.toFixed(2)} → ${afterMs.toFixed(2)} ms (informational)`);
});

test("exclude sessions from outside the displayed local week", async () => {
  const now = new Date(2026, 11, 17, 12);
  const sessions = [{ startedAt: new Date(2026,11,7,12).toISOString(), durationSeconds: 3600 }, { startedAt: now.toISOString(), durationSeconds: 120 }];
  const result = getDashboardFocusSummary(sessions, now);
  assert.equal(result.focusedSeconds, 120);
  assert.equal(result.week.days.reduce((sum, day) => sum + day.seconds, 0), 120);
});
