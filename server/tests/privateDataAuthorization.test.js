const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const Module = require("node:module");
const mongoose = require("mongoose");
const express = require("express");

const Note = require("../models/Note");
const Task = require("../models/Task");
const Event = require("../models/Event");
const Subject = require("../models/Subject");
const StudySession = require("../models/StudySession");

const { parseLiteralSearch } = require("../utils/literalSearch");

test("literal searches represent NUL without an embedded BSON regex terminator", () => {
  const value = "a\0.*\\x00b";
  const { pattern } = parseLiteralSearch(value);
  assert.equal(pattern.source.includes("\0"), false);
  assert.equal(pattern.test(value.toUpperCase()), true);
  assert.equal(pattern.test("a.*\\x00b"), false);
  assert.equal(pattern.test("a\0ANY\\x00b"), false);
  assert.equal(parseLiteralSearch("\\x00").pattern.test("\0"), false);
  assert.equal(parseLiteralSearch("\0").pattern.test("\0"), true);
});

test("private notes, tasks, subjects, events and sessions enforce owner scope with literal searches", async () => {
  // CI-only isolated MongoDB; never touch real customer records.
  if (process.env.STUDYOS_TEST_MONGO_URI !==
      "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing user data authorization test outside isolated CI MongoDB");
  }
  const uri = "mongodb://127.0.0.1:27017/studyos_private_data_authorization_ci";
  const alice = "ci-private-alice";
  const bob = "ci-private-bob";
  const fakeFirebase = (req, res, next) => {
    const uid = req.headers.authorization?.replace(/^Bearer /, "");
    if (![alice, bob].includes(uid)) {
      return res.status(401).json({ message: "Authentication required" });
    }
    req.user = { uid, name: uid };
    next();
  };

  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (
      request === "../middleware/firebaseAuth" &&
      ["noteRoutes.js", "taskRoutes.js", "subjectRoutes.js",
       "eventRoutes.js", "studySessionRoutes.js", "dashboardRoutes.js", "flashcardRoutes.js"].some(
         (name) => parent?.filename?.endsWith(name))
    ) {
      return fakeFirebase;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  let routers;
  try {
    routers = {
      dashboard: require("../routes/dashboardRoutes"),
      notes: require("../routes/noteRoutes"),
      flashcards: require("../routes/flashcardRoutes"),
      tasks: require("../routes/taskRoutes"),
      subjects: require("../routes/subjectRoutes"),
      events: require("../routes/eventRoutes"),
      sessions: require("../routes/studySessionRoutes"),
    };
  } finally {
    Module._load = originalLoad;
  }

  const app = express();
  app.use(express.json());
  app.use("/api/dashboard", routers.dashboard);
  app.use("/api/notes", routers.notes);
  app.use("/api/flashcards", routers.flashcards);
  app.use("/api/tasks", routers.tasks);
  app.use("/api/subjects", routers.subjects);
  app.use("/api/events", routers.events);
  app.use("/api/study-sessions", routers.sessions);
  const server = http.createServer(app);
  let opened = false;

  try {
    await mongoose.connect(uri, { monitorCommands: true });
    opened = true;
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    async function call(uid, path, method = "GET", payload) {
      const response = await fetch(base + path, {
        method,
        headers: {
          Authorization: "Bearer " + uid,
          ...(payload !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      return { status: response.status, body: await response.json() };
    }

    assert.equal((await call("guest", "/api/notes")).status, 401);
    assert.equal((await call("guest", "/api/tasks")).status, 401);
    assert.equal((await call("guest", "/api/events")).status, 401);

    const deckUrl = "/api/flashcards";
    const deckPayload = { _id: "private-cards", name: "Japanese", language: "ja",
      cards: [{ id: "one", front: "あ", back: "a" }], userId: bob };
    assert.equal((await call("guest", deckUrl)).status, 401);
    const deck = await call(alice, deckUrl, "POST", deckPayload);
    assert.equal(deck.status, 201, JSON.stringify(deck.body));
    assert.equal(deck.body.revision, 0);
    assert.equal((await call(alice, deckUrl)).body[0].stats.new, 1);
    assert.deepEqual((await call(bob, deckUrl)).body, []);
    const url = deckUrl + "/private-cards";
    assert.equal((await call(bob, url)).status, 404);
    assert.equal((await call(bob, url, "PATCH", { action: "rename", name: "Stolen", revision: 0 })).status, 404);
    assert.equal((await call(bob, url, "DELETE")).status, 404);
    const reviewed = await call(alice, url, "PATCH", { action: "review", cardId: "one", rating: "good", revision: 0 });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    assert.equal(reviewed.body.cards[0].reviews, 1);
    assert.equal(reviewed.body.cards[0].stage, "learning");
    assert.equal((await call(alice, url, "PATCH", { action: "review", cardId: "one", rating: "easy", revision: 0 })).status, 409);
    assert.equal((await call(alice, url, "PATCH", { action: "review", cardId: "one", rating: "easy", revision: 1 })).status, 409);
    assert.equal((await call(alice, deckUrl, "POST", deckPayload)).body.revision, 1);
    assert.equal((await call(bob, deckUrl, "POST", { ...deckPayload, name: "Bob's deck" })).status, 201);
    assert.equal((await call(alice, deckUrl, "DELETE")).status, 200);
    assert.equal((await call(bob, url)).body.name, "Bob's deck");
    assert.equal((await call(alice, url)).status, 404);

    const aliceSubject = await call(alice, "/api/subjects", "POST", {
      name: "Alice private subject", color: "#123456",
      userId: bob,
    });
    const bobSubject = await call(bob, "/api/subjects", "POST", {
      name: "Bob private subject",
    });
    assert.equal(aliceSubject.status, 201);
    assert.equal(bobSubject.status, 201);
    assert.equal(aliceSubject.body.userId, alice);

    const subjectId = aliceSubject.body._id;
    assert.equal((await call(bob, "/api/subjects/" + subjectId, "PUT", {
      name: "stolen",
    })).status, 404);
    assert.equal((await call(bob, "/api/subjects/" + subjectId, "DELETE")).status, 404);

    const aliceNote = await call(alice, "/api/notes", "POST", {
      title: "private .* note",
      content: "Alice confidential content",
      subjectId,
      userId: bob,
    });
    assert.equal(aliceNote.status, 201, JSON.stringify(aliceNote.body));
    assert.equal(aliceNote.body.userId, alice);
    const noteId = aliceNote.body._id;

    const bobNote = await call(bob, "/api/notes", "POST", {
      title: "Bob private note", content: "Only Bob",
      subjectId: bobSubject.body._id,
    });
    assert.equal(bobNote.status, 201);
    assert.equal((await call(bob, "/api/notes/" + noteId)).status, 404);
    assert.equal((await call(bob, "/api/notes/" + noteId, "PUT", {
      content: "stolen",
    })).status, 404);
    assert.equal((await call(bob, "/api/notes/" + noteId, "DELETE")).status, 404);
    assert.equal((await call(alice, "/api/notes/" + noteId)).body.content,
      "Alice confidential content");

    const aliceList = await call(alice, "/api/notes");
    const bobList = await call(bob, "/api/notes");
    assert.equal(aliceList.status, 200);
    assert.equal(aliceList.body.length, 1);
    assert.equal(bobList.body.length, 1);
    assert.equal(bobList.body[0]._id, bobNote.body._id);
    assert.equal((await call(bob,
      "/api/notes?subjectId=" + subjectId)).body.length, 0);

    // Literal metacharacters only match actual text, not arbitrary notes.
    const literalNotes = await call(alice, "/api/notes?q=" + encodeURIComponent(".*"));
    assert.equal(literalNotes.status, 200);
    assert.deepEqual(literalNotes.body.map(n => n._id), [noteId]);
    const nulNotes = await call(alice, "/api/notes?q=%00");
    assert.equal(nulNotes.status, 200);
    assert.deepEqual(nulNotes.body, []);
    assert.equal((await call(alice, "/api/notes?q=" + "x".repeat(121))).status, 400);
    assert.equal((await call(alice, "/api/notes?q=a&q=b")).status, 400);

    // A note cannot be linked to another user's subject, including on update.
    assert.equal((await call(alice, "/api/notes/" + noteId, "PUT", {
      subjectId: bobSubject.body._id,
    })).status, 404);
    assert.equal((await call(alice, "/api/notes/" + noteId)).body.subjectId,
      subjectId);
    assert.equal((await call(bob, "/api/notes", "POST", {
      title: "stolen subject", subjectId,
    })).status, 404);

    // Offline creation is deterministic, scoped to the authenticated owner,
    // and a replay never replaces the existing note.
    assert.deepEqual((await call(alice, "/api/notes/offline-capability")).body, { version: 1 });
    assert.equal((await call("unauthorized", "/api/notes/offline-capability")).status, 401);
    const offlineNonce = "01559cdb86134d2791bf4c9a73f03e88";
    const offlinePayload = { title: "Offline fixture", content: "First save", offlineNonce };
    const createdOffline = await call(alice, "/api/notes", "POST", offlinePayload);
    assert.equal(createdOffline.status, 201);
    const replayedOffline = await call(alice, "/api/notes", "POST", { ...offlinePayload, content: "Replay" });
    assert.equal(replayedOffline.status, 200);
    assert.equal(replayedOffline.body._id, createdOffline.body._id);
    assert.equal(replayedOffline.body.content, "First save");
    const otherOffline = await call(bob, "/api/notes", "POST", offlinePayload);
    assert.equal(otherOffline.status, 201);
    assert.notEqual(otherOffline.body._id, createdOffline.body._id);
    assert.equal((await call(bob, "/api/notes/" + createdOffline.body._id)).status, 404);
    assert.equal((await call(alice, "/api/notes", "POST", { ...offlinePayload, offlineNonce: "bad" })).status, 400);
    assert.equal((await call(alice, "/api/notes/" + createdOffline.body._id, "DELETE")).status, 200);
    assert.equal((await call(bob, "/api/notes/" + otherOffline.body._id, "DELETE")).status, 200);

    // Two tabs read the same revision. Exactly one can commit; a stale
    // request must not silently replace the winning note, even for pin-only
    // edits. The conflict contains no other user's data.
    const revisionSubject = await call(alice, "/api/subjects", "POST", { name: "Revision fixture" });
    assert.equal(revisionSubject.status, 201);
    const revisionNote = await call(alice, "/api/notes", "POST", {
      title: "Concurrent note", content: "Shared baseline", subjectId: revisionSubject.body._id,
    });
    assert.equal(revisionNote.status, 201);
    assert.equal(revisionNote.body.__v, 0);
    const revisionPath = "/api/notes/" + revisionNote.body._id;
    const writes = await Promise.all(["Tab A content", "Tab B content"].map(content =>
      call(alice, revisionPath, "PUT", { content, expectedRevision: 0 })
    ));
    assert.deepEqual(writes.map(result => result.status).sort(), [200, 409]);
    const winner = writes.find(result => result.status === 200).body;
    assert.equal(winner.__v, 1);
    assert.equal((await call(alice, revisionPath)).body.content, winner.content);
    assert.equal((await call(alice, revisionPath, "PUT", { pinned: true, expectedRevision: 0 })).status, 409);
    for (const expectedRevision of [-1, 1.5, "1", null, { $ne: 1 }]) {
      assert.equal((await call(alice, revisionPath, "PUT", { content: "Invalid", expectedRevision })).status, 400);
    }
    assert.equal((await call(bob, revisionPath, "PUT", { content: "Stolen", expectedRevision: 1 })).status, 404);
    const retry = await call(alice, revisionPath, "PUT", { content: "Explicit resolution", expectedRevision: winner.__v });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.__v, 2);

    const revisionTask = await Task.create({
      userId: alice, subjectId: revisionSubject.body._id, subjectName: revisionSubject.body.name, title: "Linked task",
    });
    const subjectPath = "/api/subjects/" + revisionSubject.body._id;
    assert.equal((await call(alice, subjectPath, "PUT", { name: "Renamed revision fixture" })).status, 200);
    const renamed = (await call(alice, revisionPath)).body;
    const renamedTask = await Task.findById(revisionTask._id).lean();
    assert.equal(renamedTask.__v, revisionTask.__v + 1);
    assert.equal(renamedTask.subjectName, "Renamed revision fixture");
    assert.equal(renamedTask.updatedAt.toISOString(), revisionTask.updatedAt.toISOString());
    assert.equal(renamed.subjectName, "Renamed revision fixture");
    assert.equal(renamed.__v, 3);
    assert.equal((await call(alice, revisionPath, "PUT", { content: "Stale subject", expectedRevision: 2 })).status, 409);
    assert.equal((await call(alice, subjectPath, "DELETE")).status, 200);
    const detached = (await call(alice, revisionPath)).body;
    const detachedTask = await Task.findById(revisionTask._id).lean();
    assert.equal(detachedTask.__v, revisionTask.__v + 2);
    assert.equal(detachedTask.subjectId, null);
    assert.equal(detachedTask.subjectName, "");
    assert.equal(detachedTask.updatedAt.toISOString(), revisionTask.updatedAt.toISOString());
    await Task.deleteOne({ _id: revisionTask._id });
    assert.equal(detached.subjectId, null);
    assert.equal(detached.__v, 4);
    assert.equal((await call(alice, revisionPath, "PUT", { content: "Stale subject", expectedRevision: 3 })).status, 409);
    // An older client can still save without a revision precondition.
    const legacyWrite = await call(alice, revisionPath, "PUT", { content: "Old client" });
    assert.equal(legacyWrite.status, 200);
    assert.equal(legacyWrite.body.__v, 5);
    await call(alice, revisionPath, "DELETE");

    // A rename can commit the subject and some linked rows before a
    // different collection fails. Repeating the same name must repair only
    // stale snapshots, without modifying activity timestamps or revising
    // already-correct notes (which would create spurious editor conflicts).
    const beforeName = "Partial rename fixture";
    const afterName = "Recovered subject name";
    const partialSubject = await Subject.create({ userId: alice, name: beforeName });
    const partialPath = "/api/subjects/" + partialSubject._id;
    const reference = { userId: alice, subjectId: partialSubject._id, subjectName: beforeName };
    const partialTask = await Task.create({ ...reference, title: "Partial task" });
    const partialNote = await Note.create({ ...reference, title: "Partial note", content: "Keep this draft" });
    const freshNote = await Note.create({ ...reference, subjectName: afterName, title: "Already current" });
    const foreignNote = await Note.create({ ...reference, userId: bob, title: "Unrelated owner" });
    const partialSession = await StudySession.create({
      ...reference, plannedMinutes: 1, durationSeconds: 60,
      startedAt: new Date(Date.now() - 60_000), endedAt: new Date(),
    });

    const originalNoteUpdate = Note.updateMany;
    Note.updateMany = async function(filter, ...args) {
      if (String(filter.subjectId) === String(partialSubject._id)) {
        throw new Error("Synthetic note snapshot update failure");
      }
      return originalNoteUpdate.call(this, filter, ...args);
    };
    try {
      assert.equal((await call(alice, partialPath, "PUT", { name: afterName })).status, 500);
    } finally { Note.updateMany = originalNoteUpdate; }
    assert.equal((await Subject.findById(partialSubject._id)).name, afterName);
    assert.equal((await Task.findById(partialTask._id)).subjectName, afterName);
    assert.equal((await StudySession.findById(partialSession._id)).subjectName, afterName);
    assert.equal((await Note.findById(partialNote._id)).subjectName, beforeName);

    for (let attempt = 0; attempt < 2; attempt++) {
      const repaired = await call(alice, partialPath, "PUT", { name: `  ${afterName}  ` });
      assert.equal(repaired.status, 200, JSON.stringify(repaired.body));
      assert.equal(repaired.body.name, afterName);
      const [taskRow, noteRow, sessionRow, freshRow, foreignRow] = await Promise.all([
        Task.findById(partialTask._id), Note.findById(partialNote._id),
        StudySession.findById(partialSession._id), Note.findById(freshNote._id), Note.findById(foreignNote._id),
      ]);
      for (const [row, original] of [[taskRow, partialTask], [noteRow, partialNote], [sessionRow, partialSession], [freshRow, freshNote]]) {
        assert.equal(row.subjectName, afterName);
        assert.equal(row.updatedAt.toISOString(), original.updatedAt.toISOString());
      }
      assert.equal(noteRow.content, partialNote.content);
      assert.equal(noteRow.__v, partialNote.__v + 1, "only the actual snapshot repair advances revision");
      assert.equal(taskRow.__v, partialTask.__v + 1, "retry must not advance an already-current task revision");
      assert.equal(freshRow.__v, freshNote.__v, "already-current note does not conflict on retry");
      assert.equal(foreignRow.subjectName, beforeName);
      assert.equal(foreignRow.__v, foreignNote.__v);
    }
    await Promise.all([
      Task.deleteOne({ _id: partialTask._id }),
      Note.deleteMany({ _id: { $in: [partialNote._id, freshNote._id, foreignNote._id] } }),
      StudySession.deleteOne({ _id: partialSession._id }),
      Subject.deleteOne({ _id: partialSubject._id }),
    ]);
    console.log("PASS partial subject rename recovery preserves note revisions, timestamps and owner scope");

    // Imported historical records may not have Mongoose's version field yet.
    const old = await Note.collection.insertOne({ userId: alice, title: "Legacy note", content: "Old baseline" });
    const oldPath = "/api/notes/" + old.insertedId;
    const legacyResults = await Promise.all(["First", "Second"].map(content =>
      call(alice, oldPath, "PUT", { content, expectedRevision: 0 })
    ));
    assert.deepEqual(legacyResults.map(result => result.status).sort(), [200, 409]);
    assert.equal(legacyResults.find(result => result.status === 200).body.__v, 1);
    await call(alice, oldPath, "DELETE");

    const createdTask = await call(alice, "/api/tasks", "POST", {
      title: "literal .* task", priority: "medium",
      subjectId, userId: bob,
    });
    const otherTask = await call(alice, "/api/tasks", "POST", {
      title: "plain task", priority: "low",
    });
    assert.equal(createdTask.status, 201);
    assert.equal(otherTask.status, 201);
    assert.equal(createdTask.body.userId, alice);
    const taskId = createdTask.body._id;
    assert.equal((await call(bob, "/api/tasks/" + taskId, "PATCH", {
      title: "hijacked",
    })).status, 404);
    assert.equal((await call(bob, "/api/tasks/" + taskId, "DELETE")).status, 404);
    assert.equal((await call(bob, "/api/tasks", "POST", {
      title: "not owned", subjectId,
    })).status, 404);
    const literalTasks = await call(alice, "/api/tasks?search=" + encodeURIComponent(".*"));
    assert.equal(literalTasks.status, 200);
    assert.deepEqual(literalTasks.body.map(t => t._id), [taskId]);
    const nulTasks = await call(alice, "/api/tasks?search=%00");
    assert.equal(nulTasks.status, 200);
    assert.deepEqual(nulTasks.body, []);
    assert.equal((await call(alice, "/api/tasks?search=" + "x".repeat(121))).status, 400);
    assert.equal((await call(alice, "/api/tasks?search=x&search=y")).status, 400);
    assert.equal((await call(bob, "/api/tasks")).body.length, 0);

    const aliceEvent = await call(alice, "/api/events", "POST", {
      title: "Alice private event",
      date: "2026-12-01T12:00:00.000Z",
      type: "exam", userId: bob,
    });
    assert.equal(aliceEvent.status, 201);
    assert.equal(aliceEvent.body.userId, alice);
    const eventId = aliceEvent.body._id;
    assert.equal((await call(bob, "/api/events/" + eventId, "PUT", {
      title: "stolen",
    })).status, 404);
    assert.equal((await call(bob, "/api/events/" + eventId, "DELETE")).status, 404);
    assert.equal((await call(bob, "/api/events")).body.length, 0);

    {
      // Two clients editing the same calendar revision cannot both commit.
      const eventUrl = "/api/events/" + eventId;
      assert.equal(aliceEvent.body.__v, 0);
      const attempts = await Promise.all([
        call(alice, eventUrl, "PUT", { title: "First event edit", expectedRevision: 0 }),
        call(alice, eventUrl, "PUT", { title: "Second event edit", expectedRevision: 0 }),
      ]);
      assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
      const winner = attempts.find(result => result.status === 200).body;
      assert.equal(winner.__v, 1);
      assert.equal((await Event.findById(eventId)).title, winner.title);
      assert.equal((await call(bob, eventUrl, "PUT", { title: "Stolen", expectedRevision: 1 })).status, 404);
      assert.equal((await call(alice, eventUrl, "PUT", { title: "Stale", expectedRevision: 0 })).status, 409);
      for (const invalid of [-1, 1.2, "1", null, { $ne: 1 }]) {
        assert.equal((await call(alice, eventUrl, "PUT", {
          title: "Invalid revision", expectedRevision: invalid,
        })).status, 400);
      }
      assert.equal((await Event.findById(eventId)).title, winner.title);

      // Legacy clients can still update, but must invalidate newer clients'
      // form baselines. Legacy records with no version begin at revision zero.
      const legacyUpdate = await call(alice, eventUrl, "PUT", { title: "Alice private event" });
      assert.equal(legacyUpdate.status, 200);
      assert.equal(legacyUpdate.body.__v, 2);
      assert.equal((await call(alice, eventUrl, "PUT", { title: "Stale after legacy write", expectedRevision: 1 })).status, 409);
      const legacyRow = await Event.collection.insertOne({
        userId: alice, title: "Legacy event", date: new Date("2026-12-02T00:00:00Z"), type: "exam",
      });
      const legacyUrl = "/api/events/" + legacyRow.insertedId;
      const firstVersionedSave = await call(alice, legacyUrl, "PUT", {
        title: "Legacy event updated", expectedRevision: 0,
      });
      assert.equal(firstVersionedSave.status, 200);
      assert.equal(firstVersionedSave.body.__v, 1);
      assert.equal((await call(alice, legacyUrl, "DELETE")).status, 200);
      assert.equal((await call(alice, legacyUrl, "PUT", {
        title: "Deleted event", expectedRevision: 1,
      })).status, 404);
      assert.equal(await Event.exists({ _id: legacyRow.insertedId }), null);
    }

    const now = Date.now();
    const session = await call(alice, "/api/study-sessions", "POST", {
      subjectName: "Alice study", plannedMinutes: 3,
      durationSeconds: 60,
      startedAt: new Date(now - 70_000).toISOString(),
      endedAt: new Date(now).toISOString(),
      userId: bob,
    });
    assert.equal(session.status, 201, JSON.stringify(session.body));
    assert.equal(session.body.userId, alice);
    assert.equal((await call(bob,
      "/api/study-sessions/" + session.body._id, "DELETE")).status, 404);
    assert.equal((await call(bob, "/api/study-sessions")).body.length, 0);
    assert.equal((await call(alice, "/api/study-sessions")).body.length, 1);

    // New study sessions may only link to an owned, existing subject.
    // A stale label from an old tab is replaced with the current name.
    const sessionPath = "/api/study-sessions";
    const sessionPayload = {
      plannedMinutes: 3, durationSeconds: 60,
      startedAt: new Date(now - 70_000).toISOString(),
      endedAt: new Date(now).toISOString(),
    };
    const linked = await call(alice, sessionPath, "POST", {
      ...sessionPayload, subjectId, subjectName: "Name before rename",
    });
    assert.equal(linked.status, 201);
    assert.equal(linked.body.subjectId, subjectId);
    assert.equal(linked.body.subjectName, aliceSubject.body.name);

    const removed = await Subject.create({ userId: alice, name: "Retired subject" });
    await removed.deleteOne();
    for (const unavailableId of [String(removed._id), bobSubject.body._id]) {
      const detached = await call(alice, sessionPath, "POST", {
        ...sessionPayload, subjectId: unavailableId, subjectName: "  Historical label  ",
      });
      assert.equal(detached.status, 201);
      assert.equal(detached.body.subjectId, null);
      assert.equal(detached.body.subjectName, "Historical label");
      assert.equal(detached.body.verified, false);
      const stored = await StudySession.findById(detached.body._id).lean();
      assert.equal(stored.subjectId, null);
      assert.equal(stored.subjectName, "Historical label");
      await StudySession.deleteOne({ _id: detached.body._id, userId: alice });
    }
    const general = await call(alice, sessionPath, "POST", sessionPayload);
    assert.equal(general.status, 201);
    assert.equal(general.body.subjectName, "General Study");
    assert.equal(general.body.subjectId, null);
    for (const invalidId of ["not-an-id", { $ne: null }, [subjectId]]) {
      const invalid = await call(alice, sessionPath, "POST", {
        ...sessionPayload, subjectId: invalidId,
      });
      assert.equal(invalid.status, 400);
    }
    const storedLink = await StudySession.findById(linked.body._id).lean();
    assert.equal(String(storedLink.subjectId), subjectId);
    assert.equal(storedLink.subjectName, aliceSubject.body.name);
    await StudySession.deleteMany({ userId: alice, _id: { $in: [linked.body._id, general.body._id] } });
    assert.equal(await StudySession.countDocuments({ userId: alice }), 1);
    console.info("Focus subject ownership and historical fallback verified");

    // A bundled read has exactly the original owner-scoped response shapes.
    assert.equal((await call("guest", "/api/dashboard")).status, 401);
    const aliceBundle = await call(alice, "/api/dashboard?userId=" + bob);
    assert.equal(aliceBundle.status, 200);
    assert.deepEqual(aliceBundle.body, {
      tasks: (await call(alice, "/api/tasks")).body,
      sessions: (await call(alice, "/api/study-sessions")).body,
      events: (await call(alice, "/api/events")).body,
    });
    const bobBundle = await call(bob, "/api/dashboard?userId=" + alice);
    assert.equal(bobBundle.status, 200);
    assert.deepEqual(bobBundle.body, { tasks: [], sessions: [], events: [] });
    assert.equal((await fetch(base + "/api/dashboard", {
      headers: { Authorization: "Bearer " + alice },
    })).headers.get("Cache-Control"), "no-store");

    const calendarDate = new Date("2026-12-02T12:00:00Z");
    const calendarTasks = await Task.collection.insertMany([
      { userId: alice, title: "Legacy flag missing", dueDate: calendarDate },
      { userId: alice, title: "Legacy date and flag", dueDate: calendarDate.toISOString(), completed: "false" },
      { userId: alice, title: "Legacy completed", dueDate: calendarDate, completed: "true" },
      { userId: alice, title: "Completed", dueDate: calendarDate, completed: true },
      { userId: alice, title: "Invalid date", dueDate: "invalid" },
      { userId: bob, title: "Other account", dueDate: calendarDate },
    ]);
    const calendarEvent = await Event.collection.insertOne({
      userId: alice, title: "Revised event", date: calendarDate, type: "study", __v: 3,
    });
    const calendarSession = await StudySession.collection.insertOne({
      userId: alice, endedAt: calendarDate, durationSeconds: "600",
    });
    const pick = (row, fields) => Object.fromEntries(fields.filter(key => Object.hasOwn(row, key))
      .map(key => [key, row[key]]));
    const calendarFields = {
      "/api/tasks": ["_id", "title", "dueDate", "dueTime", "subjectName", "priority", "completed"],
      "/api/events": ["_id", "title", "date", "type", "__v"],
      "/api/study-sessions": ["_id", "subjectName", "startedAt", "endedAt", "durationSeconds"],
    };
    for (const [path, fields] of Object.entries(calendarFields)) {
      const full = (await call(alice, path)).body;
      const expected = path === "/api/tasks" ? full.filter(row => row.dueDate && !row.completed) : full;
      const result = await call(alice, path + "?view=calendar&userId=" + bob);
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, expected.map(row => pick(row, fields)), path);
      assert.equal((await call("guest", path + "?view=calendar")).status, 401);
      const response = await fetch(base + path + "?view=calendar", {
        headers: { Authorization: "Bearer " + alice },
      });
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      await response.body.cancel();
    }
    await Task.deleteMany({ _id: { $in: Object.values(calendarTasks.insertedIds) } });
    await Event.deleteOne({ _id: calendarEvent.insertedId });
    await StudySession.deleteOne({ _id: calendarSession.insertedId });

    // No unauthorized mutation reached another account's records.
    assert.equal((await Note.countDocuments({ userId: alice })), 1);
    assert.equal((await Subject.findById(subjectId)).name, "Alice private subject");
    assert.equal((await Event.findById(eventId)).title, "Alice private event");
    assert.equal((await Task.findById(taskId)).title, "literal .* task");
    assert.equal((await StudySession.countDocuments({ userId: bob })), 0);

    // Analytics reads keep only the metadata used by Subjects and Progress.
    // Include old records with missing default fields and large private bodies.
    const bodyText = "Long private note content with literal .* text. ".repeat(600);
    await Note.collection.insertMany(Array.from({length: 100}, (_, i) => ({
      userId: alice, title: `Synthetic note ${i}`, content: bodyText,
      ...(i === 0 ? {} : { pinned: i % 2 === 0, subjectId: i % 3 ? new mongoose.Types.ObjectId(subjectId) : null,
        subjectName: i % 3 ? "Alice private subject" : "" }),
      createdAt: new Date(2026, 10, 1, 0, i), updatedAt: new Date(2026, 10, 2, 0, i),
    })));
    const full = await call(alice, "/api/notes");
    const summaryPath = "/api/notes?view=summary";
    const summary = await call(alice, summaryPath + "&userId=" + bob);
    const fields = new Set(["_id", "subjectId", "subjectName", "pinned", "createdAt", "updatedAt"]);
    const project = rows => rows.map(row => Object.fromEntries(Object.entries(row).filter(([field]) => fields.has(field))));
    assert.equal(summary.status, 200);
    assert.equal(summary.body.length, 101);
    assert.deepEqual(summary.body, project(full.body));
    assert(summary.body.every(row => Object.keys(row).every(field => fields.has(field))));
    assert.equal((await call("guest", summaryPath)).status, 401);
    assert.deepEqual((await call(bob, summaryPath + "&userId=" + alice)).body, project(bobList.body));
    assert.deepEqual((await call(bob, summaryPath + "&subjectId=" + subjectId)).body, []);
    const filteredQuery = "&subjectId=" + subjectId + "&pinned=true&q=" + encodeURIComponent(".*");
    const filteredFull = await call(alice, "/api/notes?" + filteredQuery.slice(1));
    assert.deepEqual((await call(alice, summaryPath + filteredQuery)).body, project(filteredFull.body));
    assert.equal((await fetch(base + summaryPath, {headers: {Authorization: "Bearer " + alice}})).headers.get("Cache-Control"), "no-store");
    const before = Buffer.byteLength(JSON.stringify(full.body));
    const after = Buffer.byteLength(JSON.stringify(summary.body));
    console.info(`Analytics notes (101 records): ${before} -> ${after} uncompressed JSON bytes`);
    assert(after < before / 100, "Metadata view must reduce fixture response size by at least 99%");
    assert.equal((await call(alice, "/api/notes/" + noteId)).body.content, "Alice confidential content");

    // Real MongoDB and HTTP parity for the fixed overview bundle.
    const overviewPath = "/api/dashboard/overview";
    assert.equal((await call("guest", overviewPath)).status, 401);
    for (const [owner, other] of [[alice, bob], [bob, alice]]) {
      const expected = Object.fromEntries(await Promise.all(
        Object.entries({tasks:"/api/tasks", subjects:"/api/subjects",
          sessions:"/api/study-sessions", notes:summaryPath}).map(async ([key,path]) => {
            const result = await call(owner,path);
            assert.equal(result.status,200);
            return [key,result.body];
          })));
      const combined = await call(owner, overviewPath + "?userId=" + other + "&collection=notes");
      assert.equal(combined.status, 200);
      assert.deepEqual(combined.body, expected);
      assert(combined.body.notes.every(row => Object.keys(row).every(field => fields.has(field))));
      assert.equal((await fetch(base + overviewPath, {headers:{Authorization:"Bearer " + owner}})).headers.get("Cache-Control"),"no-store");
    }
    console.info("Overview parity: four authenticated list requests -> one; note metadata and owner isolation preserved");

    // Settings counts must not return full notes/tasks or leak another owner.
    // Include legacy schema-cast dates and missing/null completion flags.
    await Task.collection.insertMany([
      { userId: alice, title: "pending deadline", dueDate: new Date("2026-12-02"), completed: false },
      { userId: alice, title: "completed deadline", dueDate: new Date("2026-12-02"), completed: true },
      { userId: alice, title: "legacy deadline", dueDate: "2026-12-03" },
      { userId: alice, title: "null completion", dueDate: new Date("2026-12-03"), completed: null },
      { userId: alice, title: "bad date", dueDate: "invalid", completed: false },
      { userId: alice, title: "no deadline", dueDate: null, completed: false },
      { userId: bob, title: "Bob deadline", dueDate: new Date("2026-12-04"), completed: false },
    ]);
    const countsPath = "/api/dashboard/counts";
    assert.equal((await call("guest", countsPath)).status, 401);
    for (const [owner, other] of [[alice, bob], [bob, alice]]) {
      const [tasks, subjects, notes, events, sessions] = await Promise.all(
        ["/api/tasks", "/api/subjects", "/api/notes", "/api/events", "/api/study-sessions"].map(path => call(owner, path)));
      const counts = await call(owner, countsPath + "?userId=" + other + "&collection=notes");
      assert.equal(counts.status, 200);
      assert.deepEqual(counts.body, {
        tasks: tasks.body.length, subjects: subjects.body.length, notes: notes.body.length,
        events: events.body.length + tasks.body.filter(task => Boolean(task.dueDate) && !task.completed).length,
        sessions: sessions.body.length,
      });
      if (owner === alice) {
        assert.equal(counts.body.events, 4);
        const bytesBefore = [tasks, subjects, notes, events, sessions, tasks]
          .reduce((sum, result) => sum + Buffer.byteLength(JSON.stringify(result.body)), 0);
        const bytesAfter = Buffer.byteLength(JSON.stringify(counts.body));
        console.info(`Settings count refresh (6 -> 1 HTTP GETs): ${bytesBefore} -> ${bytesAfter} uncompressed JSON bytes`);
        assert(bytesAfter < bytesBefore / 1000);
      }
    }
    assert.equal((await fetch(base + countsPath, { headers: { Authorization: "Bearer " + alice } })).headers.get("Cache-Control"), "no-store");


    // Delete only needs a single owner-scoped write acknowledgement. Compare
    // real MongoDB replies for two equally large notes (not HTTP response sizes).
    const deletedNoteContent = "x".repeat(200_000);
    const { insertedIds } = await Note.collection.insertMany([
      { userId: alice, title: "Baseline delete", content: deletedNoteContent },
      { userId: alice, title: "Optimized delete", content: deletedNoteContent },
    ]);
    const commands = [];
    const replies = [];
    const mongoClient = mongoose.connection.getClient();
    mongoClient.on("commandStarted", event => {
      if (["delete", "findAndModify"].includes(event.commandName)) {
        commands.push(event.command);
      }
    });
    mongoClient.on("commandSucceeded", event => {
      if (["delete", "findAndModify"].includes(event.commandName)) {
        replies.push({
          commandName: event.commandName,
          bytes: mongoose.mongo.BSON.calculateObjectSize(event.reply),
        });
      }
    });
    await Note.findOneAndDelete({ _id: insertedIds[0], userId: alice }).lean();
    assert.deepEqual(replies.map(reply => reply.commandName), ["findAndModify"]);
    const baselineBytes = replies.pop().bytes;
    commands.length = 0;

    const noteDeleteId = insertedIds[1].toHexString();
    const refreshes = [];
    app.set("io", { studyRoomPresence: { refreshProgress: async uid => refreshes.push(uid) } });
    for (const [path, id, model, response] of [
      ["/api/notes", noteDeleteId, Note, {
        message: "Note deleted successfully", deletedId: noteDeleteId,
      }],
      ["/api/tasks", taskId, Task, {
        message: "Task deleted successfully", taskId,
      }],
      ["/api/events", eventId, Event, { message: "Event deleted successfully" }],
      ["/api/study-sessions", session.body._id, StudySession, {
        message: "Study session deleted successfully",
      }],
    ]) {
      const url = path + "/" + id.toUpperCase();
      assert.equal((await call("guest", url, "DELETE")).status, 401);
      assert.equal((await call(alice, path + "/invalid-id", "DELETE")).status, 400);
      assert.equal(commands.length, 0, "Invalid and unauthenticated deletes must not reach MongoDB");

      assert.equal((await call(bob, url, "DELETE")).status, 404);
      assert.equal(await model.exists({ _id: id, userId: alice }) !== null, true);
      const deletion = await call(alice, url, "DELETE");
      assert.deepEqual(deletion, { status: 200, body: response });
      assert.equal(await model.exists({ _id: id }), null);
      assert.equal((await call(alice, url, "DELETE")).status, 404);
      assert.deepEqual(replies.map(reply => reply.commandName), ["delete", "delete", "delete"]);
      assert.equal(commands.length, 3);
      for (const [index, command] of commands.entries()) {
        assert.equal(command.delete, model.collection.name);
        assert.equal(command.deletes.length, 1);
        assert.equal(command.deletes[0].limit, 1);
        assert.equal(command.deletes[0].q.userId, index === 0 ? bob : alice);
        assert.equal(command.deletes[0].q._id.toHexString(), id);
      }
      if (model === Note) {
        const optimizedBytes = replies[1].bytes;
        console.info(`Private note delete MongoDB reply: ${baselineBytes} -> ${optimizedBytes} BSON bytes`);
        assert(baselineBytes >= deletedNoteContent.length);
        assert(optimizedBytes < baselineBytes / 100, "Delete acknowledgement must eliminate at least 99% of the large note reply");
      }
      commands.length = 0;
      replies.length = 0;
    }
    assert.deepEqual(refreshes, [alice], "Only successful session deletion refreshes desk progress");
    assert.equal(await Note.exists({ _id: bobNote.body._id, userId: bob }) !== null, true);

    // The MCP capability adapter uses the same real production domain handlers.
    // Exercise only this isolated database with synthetic account identities.
    const {createAccountToolRunner,scopes}=require("../mcp/accountTools");
    const {loadAccountData}=require("../mcp/accountData");
    const resource="https://mcp.example.test/mcp",issuer="https://auth.example.test";
    const tokenA="synthetic-alice-mcp-token",tokenB="synthetic-bob-mcp-token";
    const runner=createAccountToolRunner({
      issuer,resource,metadataUrl:"https://mcp.example.test/.well-known/oauth-protected-resource",
      verifyAccessToken:async token=>[tokenA,tokenB].includes(token)?{uid:token===tokenA?alice:bob,issuer,audience:resource,expiresAt:Date.now()+60_000,scopes}:null,
      verifyActiveAccount:async()=>true,confirmMutation:async()=>true, // Synthetic fixture ONLY.
      data:loadAccountData()
    });
    const mcp=(token,name,args={})=>runner(name,args,token);
    const subject=await mcp(tokenA,"create_subject",{name:"MCP synthetic subject"});
    assert.equal(subject.structuredContent.saved,true);
    const ownedSubject=String(subject.structuredContent.item._id);
    const task=await mcp(tokenA,"create_task",{title:"MCP synthetic task",subjectId:ownedSubject,dueDate:"2028-01-01"});
    assert.equal(task.structuredContent.saved,true);
    const mcpTaskId=String(task.structuredContent.item._id);
    assert.equal((await mcp(tokenB,"get_task",{id:mcpTaskId})).structuredContent.status,404);
    assert.equal((await mcp(tokenB,"update_task",{id:mcpTaskId,expectedRevision:0,title:"Denied"})).structuredContent.status,404);
    assert.equal((await mcp(tokenB,"create_task",{title:"Denied",subjectId:ownedSubject})).structuredContent.status,404);
    assert.equal((await mcp(tokenA,"update_task",{id:mcpTaskId,expectedRevision:0,title:"MCP renamed task"})).structuredContent.saved,true);
    assert.equal((await mcp(tokenA,"update_task",{id:mcpTaskId,expectedRevision:0,title:"Stale"})).structuredContent.status,409);
    const mine=(await mcp(tokenA,"get_task",{id:mcpTaskId})).structuredContent;
    assert.equal(mine.title,"MCP renamed task");assert.equal(mine.userId,undefined);
    const payload={title:"MCP fixture",content:"private ".repeat(800),operationId:"0123456789abcdef0123456789abcdef"};
    const mcpNote=await mcp(tokenA,"create_note",payload);
    assert.equal(mcpNote.structuredContent.saved,true);
    const mcpNoteId=String(mcpNote.structuredContent.item._id);
    assert.equal((await mcp(tokenA,"create_note",payload)).structuredContent.existing,true);
    assert.equal((await mcp(tokenA,"create_note",{...payload,content:"conflict"})).structuredContent.status,409);
    assert.equal((await mcp(tokenB,"get_note",{id:mcpNoteId})).structuredContent.status,404);
    const chunk=(await mcp(tokenA,"get_note",{id:mcpNoteId})).structuredContent;
    assert.equal(chunk.content.length,4000);assert.equal(chunk.nextOffset,4000);
    const notePage=(await mcp(tokenA,"list_notes",{limit:1})).structuredContent;
    assert.equal(notePage.items.length,1);assert.equal(notePage.items[0].content,undefined);
    const deckMcp=await mcp(tokenA,"create_flashcard_deck",{deckId:"mcp-fixture",name:"MCP cards",cards:[{id:"one",front:"A",back:"B"}]});
    assert.equal(deckMcp.structuredContent.saved,true);
    assert.equal((await mcp(tokenB,"list_flashcards",{deckId:"mcp-fixture"})).structuredContent.status,404);
    assert.equal((await mcp(tokenA,"review_flashcard",{deckId:"mcp-fixture",cardId:"one",revision:0,rating:"good"})).structuredContent.saved,true);
    assert.equal((await mcp(tokenA,"review_flashcard",{deckId:"mcp-fixture",cardId:"one",revision:0,rating:"easy"})).structuredContent.status,409);
    assert.equal((await mcp(tokenA,"list_flashcards",{deckId:"mcp-fixture"})).structuredContent.cards[0].reviews,1);
    const progress=(await mcp(tokenA,"get_study_progress",{from:"2026-12-01",to:"2026-12-31"})).structuredContent;
    assert.equal(typeof progress.recordedSeconds,"number");
    assert.equal((await mcp("invalid-token-fixture","get_workspace_overview")).structuredContent.status,401);

    // Real disposable Mongo indexes, exact owner-bound consent, revocation,
    // and atomic one-use approval consumption (not an in-memory test double).
    const {createAccountGrantStore}=require("../mcp/accountGrantStore");
    const {createMongoApprovalStore,createMutationApprovalGate}=require("../mcp/mutationApproval");
    let grantClock=Date.now();
    const clientId="https://chatgpt.com/oauth/client.json",externalSubject="synthetic-external-alice";
    const grantStore=createAccountGrantStore(mongoose.connection.db.collection("mcp_test_grants"),{issuer,resource,clientIds:[clientId],clock:()=>grantClock});
    await grantStore.ensureIndexes();
    const request={issuer,resource,subject:externalSubject,clientId};
    const consent={uid:alice,subject:externalSubject,clientId,scopes:["studyos:tasks:write"],expiresAt:grantClock+600000};
    assert.equal(await grantStore.lookupGrant(request),null);
    const grant=await grantStore.linkFromConsent(consent);
    assert.equal((await grantStore.lookupGrant(request)).uid,alice);
    assert.equal(await grantStore.lookupGrant({...request,resource:"https://other.example.test/mcp"}),null);
    await assert.rejects(()=>grantStore.linkFromConsent({...consent,uid:bob}),/link conflict/);
    assert.equal(await grantStore.disconnect(bob,grant.id),false);
    const approvals=createMongoApprovalStore(mongoose.connection.db.collection("mcp_test_approvals"));
    await approvals.ensureIndexes();
    const gate=createMutationApprovalGate({store:approvals,clock:()=>grantClock,verifyBrowserUser:async req=>req==="alice-session"?alice:req==="bob-session"?bob:null});
    const op={principal:{uid:alice,grantId:grant.id,issuer,audience:resource,subject:externalSubject,clientId,authorizedAt:grant.authorizedAt},tool:"create_task",args:{title:"Synthetic approval"}};
    const initial=await Promise.all(Array.from({length:6},()=>gate.confirmMutation(op)));
    assert.ok(initial.every(x=>x===false));
    assert.equal((await gate.listPending("alice-session")).length,1);
    assert.equal((await gate.listPending("bob-session")).length,0);
    const [pending]=await gate.listPending("alice-session");
    assert.equal(await gate.approve("bob-session",pending),false);
    assert.equal(await gate.approve("alice-session",pending),true);
    const races=await Promise.all(Array.from({length:6},()=>gate.confirmMutation(op)));
    assert.equal(races.filter(Boolean).length,1);
    assert.equal(await gate.confirmMutation(op),false);
    assert.equal(await grantStore.disconnect(alice,grant.id),true);
    assert.equal(await grantStore.lookupGrant(request),null);
    await assert.rejects(()=>grantStore.linkFromConsent({...consent,uid:bob}),/link conflict/);
    grantClock+=1000;
    const renewed=await grantStore.linkFromConsent(consent);
    assert.notEqual(renewed.id,grant.id);
    assert.equal(await grantStore.disconnect(alice,grant.id),false);
    grantClock=consent.expiresAt;
    assert.equal(await grantStore.lookupGrant(request),null);
    assert.equal(await grantStore.eraseUser(bob),0);
    assert.equal(await grantStore.eraseUser(alice),1);

    const pinnedCollection=mongoose.connection.db.collection("mcp_test_persistent_owner");
    const baseConfig={issuer,resource,clientIds:[clientId],clock:()=>grantClock};
    const persistentOwner={uid:alice,subject:externalSubject};
    const pinned=createAccountGrantStore(pinnedCollection,{...baseConfig,persistentOwner});
    const standard=createAccountGrantStore(pinnedCollection,baseConfig);
    await pinned.ensureIndexes();
    const originalExpiry=grantClock+60000;
    const original=await standard.linkFromConsent({...consent,expiresAt:originalExpiry});
    await standard.linkFromConsent({...consent,uid:bob,subject:"synthetic-bob",expiresAt:originalExpiry});
    await pinned.retainActiveOwnerLink();
    grantClock=originalExpiry+1;
    assert.deepEqual(await pinned.listForUser(alice),[{id:original.id,authorizedAt:original.authorizedAt,scopes:["studyos:tasks:write"],expiresAt:null}]);
    assert.deepEqual(await pinned.listForUser(bob),[]);
    assert.equal(await standard.lookupGrant(request),null);
    assert.equal((await pinned.lookupGrant(request)).id,original.id);
    assert.equal(await pinned.disconnect(alice,original.id),true);
    await pinned.retainActiveOwnerLink();
    assert.equal(await pinned.lookupGrant(request),null);



  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (opened) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
});


test("Settings task counts preserve legacy casting and compare selective hydration against the exact former read", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing task count benchmark outside isolated CI MongoDB");
  }
  const { randomUUID } = require("node:crypto");
  const { performance } = require("node:perf_hooks");
  const { readTaskCounts } = require("../utils/taskCounts");
  const dbName = "studyos_task_counts_" + randomUUID().replaceAll("-", "");
  const uri = "mongodb://127.0.0.1:27017/" + dbName;
  let opened = false;

  async function baseline(userId) {
    const tasks = await Task.find({ userId }).select({ _id: 0, dueDate: 1, completed: 1 });
    let pendingDeadlines = 0;
    for (const task of tasks) {
      if (!task.completed && task.dueDate instanceof Date && Number.isFinite(task.dueDate.getTime())) pendingDeadlines++;
    }
    return { tasks: tasks.length, pendingDeadlines };
  }

  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
    opened = true;
    assert.equal(mongoose.connection.name, dbName);
    await Task.createCollection();
    await Task.createIndexes();

    const day = new Date("2026-12-03T00:00:00Z");
    const dates = [undefined, null, day, "2026-12-03", "invalid", "", 1796256000000, 0, true, { unexpected: 1 }];
    const flags = [undefined, null, false, true, "false", "true", "no", "yes", 0, 1, 2, "invalid", { unexpected: 1 }];
    const edgeRows = [];
    for (const dueDate of dates) {
      for (const completed of flags) {
        edgeRows.push({ userId: "legacy-owner", title: "Synthetic legacy task",
          ...(dueDate !== undefined && { dueDate }),
          ...(completed !== undefined && { completed }) });
      }
    }
    await Task.collection.insertMany(edgeRows.map(row => ({ ...row })));
    const legacyRows = await Task.find({ userId: "legacy-owner" }).select({ _id: 0, dueDate: 1, completed: 1 });
    const legacyRaw = await Task.find({ userId: "legacy-owner" }).select({ _id: 0, dueDate: 1, completed: 1 }).lean();
    assert.equal(legacyRows.length, edgeRows.length);
    assert.equal(legacyRaw.length, edgeRows.length);
    assert.deepEqual(await readTaskCounts("legacy-owner"), await baseline("legacy-owner"));

    // Check each scalar combination individually so offsetting classification
    // mistakes cannot accidentally preserve only the aggregate count.
    for (const [i, row] of edgeRows.entries()) {
      await Task.collection.insertOne({ ...row, userId: "edge-" + i });
      assert.deepEqual(await readTaskCounts("edge-" + i), await baseline("edge-" + i),
        "Legacy scalar combination " + i);
    }

    assert.deepEqual(await readTaskCounts("no-such-owner"), { tasks: 0, pendingDeadlines: 0 });
    const owner = "large-history-owner";
    const records = Array.from({ length: 10000 }, (_, i) => ({
      userId: owner, title: "Synthetic task",
      dueDate: i % 100 === 0 ? "2026-12-03" : i % 5 === 0 ? null : day,
      completed: i % 100 === 0 ? "false" : i % 3 === 0,
    }));
    await Task.collection.insertMany(records);
    await Task.collection.insertOne({ userId: "other-owner", title: "Other owner's deadline", dueDate: day, completed: false });
    const expected = await baseline(owner);
    assert.equal(expected.tasks, 10000);
    assert.deepEqual(await readTaskCounts(owner), expected);
    const results = { before: [], after: [] };
    for (let i = 0; i < 7; i++) {
      const variants = i % 2 ? [["after", readTaskCounts], ["before", baseline]] : [["before", baseline], ["after", readTaskCounts]];
      for (const [label, run] of variants) {
        const start = performance.now();
        const output = await run(owner);
        const elapsed = performance.now() - start;
        assert.deepEqual(output, expected);
        results[label].push(elapsed);
      }
    }
    const median = values => [...values].sort((a,b) => a-b)[3];
    console.info("STUDYOS_TASK_COUNTS_AB " + JSON.stringify({
      rows: 10000, legacyCombinations: edgeRows.length, node: process.version,
      mongoose: mongoose.version, before: results.before, after: results.after,
      medianBeforeMs: median(results.before), medianAfterMs: median(results.after),
    }));
    // No flaky elapsed-time assertion: inspect all actual samples before merge.
    // Existing route-level owner isolation, no-store and legacy tests remain.
  } finally {
    if (opened) {
      try {
        assert.equal(mongoose.connection.name, dbName);
        assert.match(dbName, /^studyos_task_counts_[a-f0-9]{32}$/);
        await mongoose.connection.dropDatabase();
      } finally { await mongoose.disconnect(); }
    }
  }
});
