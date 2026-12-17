const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const Module = require("node:module");
const mongoose = require("mongoose");
const express = require("express");

const StudySession = require("../models/StudySession");
const FocusRun = require("../models/FocusRun");
const Subject = require("../models/Subject");
const LeaderboardProfile = require("../models/LeaderboardProfile");
const { findMissingLeaderboardUserIds } = require("../utils/leaderboardAccountVerification");

const { calculateLeaderboardScore } = require("../utils/leaderboardScore");

test("ranking day buckets preserve UTC boundaries, legacy date fallback and capped task encounter order", () => {
  const referenceDate = new Date("2026-12-06T12:00:00.000Z");
  const sessions = [
    { startedAt: "2026-11-29T23:59:59.999Z", durationSeconds: 10800 },
    { startedAt: new Date("2026-11-30T00:00:00.000Z"), durationSeconds: 10800 },
    { endedAt: "2026-11-30T20:00:00-03:00", durationSeconds: 10800 },
    { createdAt: Date.parse("2026-11-30T23:59:59Z"), durationSeconds: 600 },
    { startedAt: "2026-12-01T00:00:00Z", durationSeconds: 3600 },
    { startedAt: referenceDate, durationSeconds: 60 },
    { startedAt: "2026-12-06T12:00:00.001Z", durationSeconds: 10800 },
    { startedAt: "invalid", durationSeconds: 10800 },
  ];
  const day = "2026-11-30T12:00:00Z";
  const tasks = [
    // Four high-priority tasks award 88 XP, the fifth low-priority
    // task partially awards 12, and the sixth must not increment count.
    ...Array.from({ length: 4 }, () => ({ completed: true, completedAt: day, scoredPriority: "high", priority: "low" })),
    ...Array.from({ length: 2 }, () => ({ completed: true, completedAt: day, priority: "low" })),
    { completed: true, completedAt: day, firstCompletedAt: "2026-11-29T23:59:59Z", priority: "high" },
    { completed: true, completedAt: "2026-12-01T00:00:00Z", priority: "high" },
    { completed: true, completedAt: "2026-12-06T12:00:00.001Z", priority: "high" },
    { completed: false, completedAt: day, priority: "high" },
  ];
  assert.deepEqual(calculateLeaderboardScore({ sessions, tasks, referenceDate }), {
    score: 526, focusXp: 421, taskXp: 105, focusMinutes: 421,
    completedTasks: 6, periodDays: 7,
    periodStart: new Date("2026-11-30T00:00:00Z"),
  });
});

const verifiedUsers = ids => ({ users: ids.map(({ uid }) => ({ uid })), notFound: [] });

test("leaderboard account lookups overlap in bounded batches and verify every UID", async () => {
  const uids = Array.from({ length: 701 }, (_, i) => `user-${i}`);
  const requests = [];
  const lookup = ids => new Promise(resolve => requests.push({ ids, resolve }));
  const result = findMissingLeaderboardUserIds(uids, lookup);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const finish = index => {
    const { ids, resolve } = requests[index];
    resolve({ users: ids.slice(1), notFound: ids.slice(0, 1) });
  };
  assert.deepEqual(requests.map(r => r.ids.length), [100, 100, 100]);
  finish(2); finish(0);
  await flush();
  assert.equal(requests.length, 3, "Do not exceed the concurrency cap");
  finish(1);
  await flush();
  assert.equal(requests.length, 6);
  finish(4); finish(3); finish(5);
  await flush();
  assert.deepEqual(requests.map(r => r.ids.length), [100, 100, 100, 100, 100, 100, 100, 1]);
  finish(7); finish(6);
  assert.deepEqual(requests.flatMap(r => r.ids.map(({ uid }) => uid)), uids);
  assert.deepEqual(await result, new Set(["user-0", "user-100", "user-200", "user-300", "user-400", "user-500", "user-600", "user-700"]));
  assert.deepEqual(await findMissingLeaderboardUserIds([], () => assert.fail("empty input must not call Firebase")), new Set());
});

test("account verification rejects errors, missing, duplicate and unexpected identifiers", async () => {
  for (const response of [
    { users: [{ uid: "a" }], notFound: [] },
    { users: [{ uid: "a" }], notFound: [{ uid: "a" }] },
    { users: [{ uid: "a" }], notFound: [{ uid: "foreign" }] },
  ]) {
    await assert.rejects(findMissingLeaderboardUserIds(["a", "b"], async () => response), /Incomplete Firebase leaderboard lookup/);
  }
  const uids = Array.from({ length: 401 }, (_, i) => `user-${i}`);
  let calls = 0;
  await assert.rejects(findMissingLeaderboardUserIds(uids, async ids => {
    calls++;
    if (ids[0].uid === "user-100") throw new Error("Firebase unavailable");
    return { users: ids.slice(1), notFound: ids.slice(0, 1) };
  }), /Firebase unavailable/);
  assert.equal(calls, 3, "Do not launch subsequent waves after a failed lookup");
});

test("Focus ranking requires per-user server-timed, one-use sessions and rejects forged durations", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing leaderboard test outside isolated CI MongoDB");
  }

  const uri = "mongodb://127.0.0.1:27017/studyos_leaderboard_security_ci";
  const owner = "leaderboard-ci-user-a";
  const other = "leaderboard-ci-user-b";
  const retryOwner = "leaderboard-ci-save-retry";
  const auth = (req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, "");
    if (![owner, other, retryOwner].includes(token)) {
      return res.status(401).json({ message: "Authentication required" });
    }
    req.user = { uid: token, name: token };
    next();
  };
  let lookupUsers = verifiedUsers;
  const fakeAdmin = {
    async getUsers(ids) {
      return lookupUsers(ids);
    },
  };

  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (
      ["studySessionRoutes.js", "leaderboardRoutes.js"].some((name) =>
        parent?.filename?.endsWith(name))
    ) {
      if (request === "../middleware/firebaseAuth") return auth;
      if (request === "../config/firebaseAdmin") return fakeAdmin;
    }
    return load.call(this, request, parent, isMain);
  };

  let studyRoutes;
  let leaderboardRoutes;
  try {
    studyRoutes = require("../routes/studySessionRoutes");
    leaderboardRoutes = require("../routes/leaderboardRoutes");
  } finally {
    Module._load = load;
  }

  const app = express();
  const milestones = [];
  app.set("io", { studyRoomPresence: {
    recordSavedSession: (uid, seconds) => milestones.push({ uid, seconds }),
    refreshProgress: () => {},
  } });
  app.use(express.json());
  app.use("/api/study-sessions", studyRoutes);
  app.use("/api/leaderboard", leaderboardRoutes);
  const server = http.createServer(app);
  let opened = false;

  try {
    await mongoose.connect(uri);
    opened = true;
    await LeaderboardProfile.create({
      userId: owner,
      displayName: "CI Focus User",
      isPublic: true,
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;

    async function call(uid, route, method = "GET", body) {
      const response = await fetch(base + route, {
        method,
        headers: {
          Authorization: "Bearer " + uid,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json() };
    }

    const now = Date.now();
    const start = new Date(now - 70 * 1000).toISOString();
    const end = new Date(now).toISOString();
    const payload = {
      subjectName: "CI Focus",
      plannedMinutes: 2,
      durationSeconds: 60,
      startedAt: start,
      endedAt: end,
    };
    const path = "/api/study-sessions";
    assert.equal((await call("unauthenticated", path + "/start", "POST")).status, 401);

    // Old or imported sessions remain personal history but cannot earn new
    // leaderboard credit after the legacy cutoff.
    const personal = await call(owner, path, "POST", { ...payload, verified: true });
    assert.equal(personal.status, 201);
    assert.equal(personal.body.verified, false);
    assert.equal(milestones.length, 0);
    assert.equal((await call(owner, "/api/leaderboard")).body.leaderboard[0].focusMinutes, 0);

    const initial = await call(owner, path + "/start", "POST");
    assert.equal(initial.status, 201);
    assert.ok(initial.body.runId);

    const crossUser = await call(other, path, "POST", {
      ...payload, runId: initial.body.runId, userId: other,
    });
    assert.equal(crossUser.status, 409);

    assert.equal((await call(owner, path, "POST", {
      ...payload, durationSeconds: 999999, runId: initial.body.runId,
    })).status, 400);
    assert.equal((await call(owner, path, "POST", {
      ...payload,
      startedAt: new Date(Date.now() + 3600 * 1000).toISOString(),
      endedAt: new Date(Date.now() + 3600 * 1000 + 60000).toISOString(),
      runId: initial.body.runId,
    })).status, 400);

    // A fresh run cannot claim an hour instantly.
    assert.equal((await call(owner, path, "POST", {
      ...payload, runId: initial.body.runId,
    })).status, 400);

    // Advance only the isolated MongoDB run's server start (not real time).
    const agedAt = new Date(Date.now() - 70 * 1000);
    await FocusRun.updateOne({ _id: initial.body.runId }, { $set: { startedAt: agedAt } });

    // Deleting a subject in another tab must not prevent verified Finish.
    const deletedSubject = await Subject.create({ userId: owner, name: payload.subjectName });
    await deletedSubject.deleteOne();
    const originalSubjectFindOne = Subject.findOne;
    Subject.findOne = () => { throw new Error("Synthetic subject lookup failure"); };
    try {
      const failed = await call(owner, path, "POST", {
        ...payload, subjectId: String(deletedSubject._id), runId: initial.body.runId,
      });
      assert.equal(failed.status, 500);
    } finally { Subject.findOne = originalSubjectFindOne; }
    assert.equal((await FocusRun.findById(initial.body.runId)).claimId, null);
    assert.equal(await StudySession.countDocuments({ userId: owner, verified: true }), 0);
    const success = await call(owner, path, "POST", {
      ...payload, subjectId: String(deletedSubject._id), runId: initial.body.runId, userId: other,
    });
    assert.equal(success.status, 201, JSON.stringify(success.body));
    assert.equal(success.body.verified, true);
    assert.equal(success.body.userId, owner); // body cannot impersonate another UID
    assert.equal(success.body.durationSeconds, 60);
    assert.equal(success.body.subjectId, null);
    assert.equal(success.body.subjectName, payload.subjectName);
    assert.deepEqual(milestones, [{ uid: owner, seconds: 60 }]);

    const rank = await call(owner, "/api/leaderboard");
    assert.equal(rank.status, 200, JSON.stringify(rank.body));
    assert.equal(rank.body.leaderboard.length, 1);
    assert.equal(rank.body.leaderboard[0].focusMinutes, 1);
    assert.equal(rank.body.leaderboard[0].score, 1);
    console.info("PASS verified Focus subject lookup recovery and deleted subject history");

    const replay = await call(owner, path, "POST", {
      ...payload, runId: initial.body.runId,
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.body._id, success.body._id);
    assert.equal(await StudySession.countDocuments({ userId: owner, verified: true }), 1);
    assert.equal(milestones.length, 1);

    // A revoked run stays recoverable as personal history only, once.
    const abandoned = await call(other, path + "/start", "POST");
    const replacement = await call(other, path + "/start", "POST");
    assert.equal(replacement.status, 201);
    assert.equal((await call(other, path, "POST", {
      ...payload, runId: abandoned.body.runId,
    })).status, 409);
    assert.equal((await call(owner, path, "POST", {
      ...payload, runId: abandoned.body.runId, recoverPersonal: true,
    })).status, 409);
    const recovered = await call(other, path, "POST", {
      ...payload, runId: abandoned.body.runId, recoverPersonal: true,
    });
    assert.equal(recovered.status, 201);
    assert.equal(recovered.body.verified, false);
    const recoveredAgain = await call(other, path, "POST", {
      ...payload, runId: abandoned.body.runId, recoverPersonal: true,
    });
    assert.equal(recoveredAgain.status, 200);
    assert.equal(recoveredAgain.body._id, recovered.body._id);
    assert.equal(await StudySession.countDocuments({ userId: other }), 1);
    assert.equal(milestones.length, 1);

    // Another run whose wall clock overlaps the first cannot earn a second credit.
    const second = await call(owner, path + "/start", "POST");
    await FocusRun.updateOne({ _id: second.body.runId },
      { $set: { startedAt: new Date(Date.now() - 70 * 1000) } });
    assert.equal((await call(owner, path, "POST", {
      ...payload, runId: second.body.runId,
    })).status, 409);
    assert.equal((await call(owner, "/api/leaderboard")).body.leaderboard[0].focusMinutes, 1);

    // Reject dates that claim elapsed time which did not exist.
    const impossible = await call(other, path, "POST", {
      ...payload,
      startedAt: new Date(Date.now() - 1000).toISOString(),
      endedAt: new Date().toISOString(),
    });
    assert.equal(impossible.status, 400);

    // Long sessions are valid; a repeated Finish returns the same receipt.
    const longStart = new Date(Date.now() - 5 * 60 * 60 * 1000);
    await FocusRun.updateOne({ _id: replacement.body.runId }, { $set: { startedAt: longStart } });
    const longPayload = {
      subjectName: "Five hour Focus", plannedMinutes: 300, durationSeconds: 18000,
      startedAt: longStart.toISOString(), endedAt: new Date().toISOString(),
      runId: replacement.body.runId,
    };
    const longSaved = await call(other, path, "POST", longPayload);
    assert.equal(longSaved.status, 201);
    assert.equal(longSaved.body.verified, true);
    assert.equal(longSaved.body.durationSeconds, 18000);
    const longReplay = await call(other, path, "POST", longPayload);
    assert.equal(longReplay.status, 200);
    assert.equal(longReplay.body._id, longSaved.body._id);
    assert.equal(await StudySession.countDocuments({ userId: other, verified: true }), 1);

    const { loadDeskProgress } = require("../utils/studyDesk");
    assert.equal(await loadDeskProgress(owner), 0);
    // Only persisted verified sessions >=20 minutes, scoped to the account.
    const row = { subjectName: "Desk test", plannedMinutes: 20, durationSeconds: 1200, startedAt: new Date(Date.now() - 1200000), endedAt: new Date() };
    await StudySession.insertMany([
      { ...row, userId: owner, verified: false },
      { ...row, userId: other, verified: true },
      ...Array.from({ length: 11 }, () => ({ ...row, userId: "desk-fixture", verified: true })),
      { ...row, userId: owner, verified: true },
    ]);
    assert.equal(await loadDeskProgress(owner), 1);
    assert.equal(await loadDeskProgress("desk-fixture"), 10);
    assert.equal(await loadDeskProgress(other), 2);

    // A failure in a later wave must not publish partial ranks or delete an
    // account confirmed missing in an earlier wave. Successful requests still
    // prune only public, confirmed-missing profiles.
    const extraProfiles = Array.from({ length: 304 }, (_, i) => ({ userId: `public-fixture-${i}`, displayName: `Public ${i}`, isPublic: true }));
    await LeaderboardProfile.insertMany([...extraProfiles, { userId: "private-fixture", displayName: "Private", isPublic: false }]);
    let calls = 0;
    let orphan;
    lookupUsers = async ids => {
      calls++;
      if (calls === 4) throw new Error("Fixture Firebase lookup failure");
      if (calls === 1) orphan = ids.find(({ uid }) => uid !== owner).uid;
      const result = verifiedUsers(ids);
      result.notFound = result.users.filter(({ uid }) => uid === orphan);
      result.users = result.users.filter(({ uid }) => uid !== orphan);
      return result;
    };
    const failedRanking = await call(owner, "/api/leaderboard");
    assert.equal(failedRanking.status, 500);
    assert.equal(failedRanking.body.leaderboard, undefined);
    assert.equal(calls, 4);
    assert.equal(await LeaderboardProfile.countDocuments({ userId: orphan }), 1);
    const checked = [];
    lookupUsers = async ids => {
      checked.push(...ids.map(({ uid }) => uid));
      return { users: ids.filter(({ uid }) => uid !== orphan), notFound: ids.filter(({ uid }) => uid === orphan) };
    };
    const updatedRanking = await call(owner, "/api/leaderboard");
    assert.equal(updatedRanking.status, 200);
    assert.equal(updatedRanking.body.leaderboard.length, 304);
    assert.equal(checked.length, 305);
    assert.equal(new Set(checked).size, 305);
    assert.ok(!checked.includes("private-fixture"));
    assert.equal(await LeaderboardProfile.countDocuments({ userId: orphan }), 0);
    assert.equal(await LeaderboardProfile.countDocuments({ userId: "private-fixture" }), 1);

    // A transient failure must not strand an otherwise valid Focus run.
    // Exercise the actual MongoDB claim and HTTP route, faulting only the
    // indicated database response (including writes which already committed).
    async function agedRun() {
      const result = await call(retryOwner, path + "/start", "POST");
      assert.equal(result.status, 201);
      await FocusRun.updateOne({ _id: result.body.runId }, {
        $set: { startedAt: new Date(Date.now() - 70_000) },
      });
      return result.body.runId;
    }
    const retryRun = await agedRun();
    const finish = () => call(retryOwner, path, "POST", { ...payload, runId: retryRun });
    const expectReleased = async () => {
      const run = await FocusRun.findById(retryRun);
      assert.equal(run.claimId, null, "failed verification must release the exact claim");
      assert.equal(run.consumedAt, null);
      assert.equal(await StudySession.countDocuments({ userId: retryOwner }), 0);
    };

    const originalClaim = FocusRun.findOneAndUpdate;
    FocusRun.findOneAndUpdate = async function(filter, ...args) {
      const result = await originalClaim.call(this, filter, ...args);
      assert.ok(result.claimId, "the claim really reached MongoDB");
      throw new Error("Synthetic lost claim response");
    };
    try {
      assert.equal((await finish()).status, 500);
      await expectReleased();
    } finally { FocusRun.findOneAndUpdate = originalClaim; }

    const originalExists = StudySession.exists;
    let continueOverlap, overlapStarted;
    const overlapGate = new Promise(resolve => { continueOverlap = resolve; });
    const enteredOverlap = new Promise(resolve => { overlapStarted = resolve; });
    StudySession.exists = async function(filter, ...args) {
      if (filter.userId !== retryOwner) return originalExists.call(this, filter, ...args);
      overlapStarted();
      await overlapGate;
      throw new Error("Synthetic overlap lookup failure");
    };
    let pendingFinish, timeout;
    try {
      pendingFinish = finish();
      await Promise.race([enteredOverlap, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Focus claim never reached overlap query")), 3000);
      })]);
      const claimed = (await FocusRun.findById(retryRun)).claimId;
      assert.ok(claimed);
      assert.equal((await finish()).status, 409, "another tab cannot obtain or release the live claim");
      assert.equal((await FocusRun.findById(retryRun)).claimId, claimed);
      continueOverlap();
      assert.equal((await pendingFinish).status, 500);
      await expectReleased();
    } finally {
      clearTimeout(timeout);
      continueOverlap();
      if (pendingFinish) await pendingFinish.catch(() => {});
      StudySession.exists = originalExists;
    }

    const originalCreate = StudySession.create;
    StudySession.create = async () => { throw new Error("Synthetic session insert failure"); };
    try {
      assert.equal((await finish()).status, 500);
      await expectReleased();
    } finally { StudySession.create = originalCreate; }

    // The session is durable even if finalizing the one-use claim fails.
    // Return the persisted receipt and retain the claim to prevent reuse.
    const originalUpdate = FocusRun.updateOne;
    let finalizeFailures = 0;
    FocusRun.updateOne = async function(filter, update, ...args) {
      if (String(filter._id) === retryRun && update.$set?.consumedAt) {
        finalizeFailures++;
        throw new Error("Synthetic claim finalization failure");
      }
      return originalUpdate.call(this, filter, update, ...args);
    };
    let savedReceipt;
    try {
      const saved = await finish();
      assert.equal(saved.status, 201, JSON.stringify(saved.body));
      assert.equal(saved.body.verified, true);
      assert.equal(finalizeFailures, 1);
      assert.ok((await FocusRun.findById(retryRun)).claimId);
      savedReceipt = saved.body;
      const replay = await finish();
      assert.equal(replay.status, 200);
      assert.equal(replay.body._id, savedReceipt._id);
      assert.equal(await StudySession.countDocuments({ userId: retryOwner }), 1);
    } finally { FocusRun.updateOne = originalUpdate; }
    await StudySession.deleteOne({ _id: savedReceipt._id, userId: retryOwner });
    assert.equal((await finish()).status, 409, "deleting the receipt must not reopen a previously saved run");

    // A committed insert with a lost response must be reconciled, not
    // treated as a failed save or unlocked for another credit.
    const lostRun = await agedRun();
    StudySession.create = async function(...args) {
      await originalCreate.apply(this, args);
      throw new Error("Synthetic lost successful insert response");
    };
    try {
      const saved = await call(retryOwner, path, "POST", { ...payload, runId: lostRun });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.equal(saved.body.verified, true);
      const consumed = await FocusRun.findById(lostRun);
      assert.ok(consumed.consumedAt);
      assert.equal(consumed.claimId, null);
      const replay = await call(retryOwner, path, "POST", { ...payload, runId: lostRun });
      assert.equal(replay.status, 200);
      assert.equal(replay.body._id, saved.body._id);
      assert.equal(await StudySession.countDocuments({ userId: retryOwner, verified: true }), 1);
    } finally { StudySession.create = originalCreate; }
    console.log("PASS Focus claim recovery, concurrent retry isolation and durable receipt reconciliation");
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (opened) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
});

test("scope ranking eligibility to verified activity and first completion", async () => {
  const { leaderboardActivityFilters } = require("../utils/leaderboardActivityFilters");
  const from = new Date("2026-12-10T00:00:00Z"), to = new Date("2026-12-17T00:00:00Z");
  const filter = leaderboardActivityFilters(["uid"], from, to);
  assert.deepEqual(filter.sessions.userId, { $in: ["uid"] });
  assert.deepEqual(filter.sessions.startedAt, { $gte: from, $lte: to });
  assert.equal(filter.sessions.$or[0].verified, true); assert.ok(filter.sessions.$or[1].createdAt.$lt < from);
  assert.deepEqual(filter.tasks.$or, [{ firstCompletedAt: { $gte: from, $lte: to } }, { firstCompletedAt: null, completedAt: { $gte: from, $lte: to } }]);
  assert.equal(filter.tasks.completed, true);
});
