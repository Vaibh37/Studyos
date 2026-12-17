const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const Module = require("node:module");
const mongoose = require("mongoose");
const express = require("express");
const VisitStreak = require("../models/VisitStreak");
const { createVisitStreakDay } = require("../utils/visitStreakDay");

function boundary(zone, start, expectedDay, next) {
  const checkAt = Date.parse(start), boundaryAt = Date.parse(next);
  const day = createVisitStreakDay(zone, checkAt);
  assert.equal(day.today, expectedDay, zone);
  assert.equal(day.nextCheckInDelay(checkAt), boundaryAt - checkAt, zone);
  assert.equal(createVisitStreakDay(zone, boundaryAt - 1).today, expectedDay, zone);
  assert.notEqual(createVisitStreakDay(zone, boundaryAt).today, expectedDay, zone);
  assert.equal(day.nextCheckInDelay(boundaryAt + 1000), 0, "Late DB response is immediately eligible");
}

test("server day boundary uses the pinned timezone, including DST and skipped dates", () => {
  boundary("Asia/Kolkata", "2026-11-30T10:30:00Z", "2026-11-30", "2026-11-30T18:30:00Z");
  boundary("UTC", "2026-11-30T23:59:59.999Z", "2026-11-30", "2026-12-01T00:00:00Z");
  boundary("America/New_York", "2026-03-08T05:00:00Z", "2026-03-08", "2026-03-09T04:00:00Z");
  boundary("America/New_York", "2026-11-01T04:00:00Z", "2026-11-01", "2026-11-02T05:00:00Z");
  boundary("Australia/Lord_Howe", "2026-10-03T13:30:00Z", "2026-10-04", "2026-10-04T13:00:00Z");
  boundary("Pacific/Apia", "2011-12-29T10:00:00Z", "2011-12-29", "2011-12-30T10:00:00Z");
  boundary("America/Santiago", "2026-09-05T04:00:00Z", "2026-09-05", "2026-09-06T04:00:00Z");
});

test("cached zone formatters preserve midnight results after cache churn and invalid zone requests", () => {
  const check = Date.parse("2026-11-30T10:30:00Z");
  const first = createVisitStreakDay("Asia/Kolkata", check);
  for (const zone of Intl.supportedValuesOf("timeZone").slice(0,80)) {
    const value = createVisitStreakDay(zone, check);
    assert.match(value.today, /^\d{4}-\d{2}-\d{2}$/);
    assert(value.nextCheckInDelay(check) > 0);
  }
  assert.throws(() => createVisitStreakDay("Invalid/Zone", check), RangeError);
  const after = createVisitStreakDay("Asia/Kolkata", check);
  assert.equal(after.today, first.today);
  assert.equal(after.nextCheckInDelay(check), first.nextCheckInDelay(check));
  assert.equal(first.nextCheckInDelay(check), 8 * 60 * 60 * 1000);
});

test("actual auth check-in keeps the server's timezone and concurrency/owner semantics", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") throw Error("Isolated MongoDB required");
  const alice = "ci-streak-alice", bob = "ci-streak-bob", zone = "Asia/Kolkata";
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "../middleware/firebaseAuth" && parent?.filename?.endsWith("authRoutes.js")) return (req, res, next) => {
      const uid = req.headers.authorization?.replace(/^Bearer /, "");
      if (![alice, bob].includes(uid)) return res.status(401).json({ message: "Authentication required" });
      req.user = { uid }; next();
    };
    return originalLoad.call(this, request, parent, isMain);
  };
  let router;
  try { router = require("../routes/authRoutes"); } finally { Module._load = originalLoad; }
  const app = express(); app.use(express.json()); app.use("/api/auth", router);
  const server = http.createServer(app);
  let opened = false;
  try {
    await mongoose.connect("mongodb://127.0.0.1:27017/studyos_visit_streak_schedule_ci"); opened = true;
    await VisitStreak.init();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/auth/streak/check-in`;
    const call = async (uid, body) => {
      const before = Date.now();
      const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${uid}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      return { status: response.status, result, before, after: Date.now(), caching: response.headers.get("cache-control") };
    };
    const previous = createVisitStreakDay(zone, Date.now() - 86400000).today;
    await VisitStreak.create({ userId: alice, timeZone: zone, count: 7, best: 10, totalDays: 12, lastDate: previous });
    assert.equal((await call("guest", { timeZone: zone })).status, 401);
    const responses = await Promise.all(Array.from({ length: 4 }, () => call(alice, { timeZone: "Pacific/Honolulu", userId: bob })));
    const validateHint = (response, pinnedZone) => {
      assert.equal(response.status, 200);
      assert.equal(response.caching, "no-store");
      const day = createVisitStreakDay(pinnedZone, response.before);
      assert.equal(response.result.lastDate, day.today);
      assert(response.result.checkInAfterMs >= day.nextCheckInDelay(response.after));
      assert(response.result.checkInAfterMs <= day.nextCheckInDelay(response.before));
    };
    for (const response of responses) {
      validateHint(response, zone);
      assert.equal(response.result.count, 8); assert.equal(response.result.best, 10); assert.equal(response.result.totalDays, 13);
    }
    assert.equal(responses.filter(r => r.result.updated).length, 1);
    assert.equal(await VisitStreak.countDocuments({ userId: bob }), 0);
    assert.equal((await VisitStreak.findOne({ userId: alice })).timeZone, zone);
    const b = await call(bob, { timeZone: "America/New_York" }); validateHint(b, "America/New_York");
    assert.equal(b.result.count, 1); assert.equal(b.result.updated, true);
    const again = await call(bob, { timeZone: zone }); validateHint(again, "America/New_York");
    assert.equal(again.result.updated, false); assert.equal(again.result.totalDays, 1);
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (opened) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
  }
});

test("resolve leap-day midnight in a UTC plus fourteen zone", async () => {
  const { createVisitStreakDay } = require("../utils/visitStreakDay");
  const midnight = Date.parse("2028-02-28T10:00:00Z");
  const day = createVisitStreakDay("Pacific/Kiritimati", midnight);
  assert.equal(day.today, "2028-02-29");
  assert.equal(day.nextCheckInDelay(midnight), 86400000);
  assert.equal(day.nextCheckInDelay(midnight + 86400001), 0);
});
