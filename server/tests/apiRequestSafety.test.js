const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const {
  checkJsonShape,
  validateApiRequest,
  validateParsedJson,
  safeApiErrorHandler,
} = require("../middleware/apiRequestSafety");

// Real HTTP tests without Firebase users or production databases.
test("API request limits reject malformed, oversized and dangerous payloads cleanly", async () => {
  const app = express();
  app.use("/api", validateApiRequest);
  app.use(express.json({ limit: "100kb", strict: true }));
  app.use("/api", validateParsedJson);
  app.get("/api/health", (req, res) => res.json({ status: "ok" }));
  app.post("/api/echo", (req, res) => res.json({ ok: true, data: req.body }));
  app.post("/api/failure", () => {
    throw new Error("SECRET INTERNAL STACK should never be returned");
  });
  app.use("/api", safeApiErrorHandler);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;

  const call = async (path, { method = "POST", body, contentType = "application/json" } = {}) => {
    const response = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { "Content-Type": contentType },
      body,
    });
    return {
      status: response.status,
      data: await response.json(),
    };
  };

  try {
    assert.equal((await call("/api/health", { method: "GET" })).status, 200);
    assert.equal((await call("/api/echo", {
      body: JSON.stringify({ title: "note", content: "hello" }),
    })).status, 200);
    assert.equal((await call("/api/echo", {
      body: JSON.stringify({ content: "x".repeat(90 * 1024) }),
    })).status, 200);

    const oversized = await call("/api/echo", {
      body: JSON.stringify({ content: "x".repeat(105 * 1024) }),
    });
    assert.equal(oversized.status, 413);
    assert.equal(oversized.data.message, "Request body is too large");

    const invalid = await call("/api/echo", { body: "{invalid" });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.data.message, "Invalid JSON request body");

    assert.equal((await call("/api/echo", { body: "[]" })).status, 400);
    assert.equal((await call("/api/echo", {
      body: JSON.stringify({ note: { rows: [{ constructor: { bad: true } }] } }),
    })).status, 400);
    assert.equal((await call("/api/echo", {
      body: '{"note":{"__proto__":{"admin":true}}}',
    })).status, 400);
    assert.equal((await call("/api/echo", {
      body: '{"note":{"prototype":{"admin":true}}}',
    })).status, 400);
    for (const body of [
      '{"id":{"$ne":null}}', '{"nested":[{"$where":"test"}]}',
      '{"user.role":"admin"}', JSON.stringify({items:Array(5001).fill(1)}),
    ]) assert.equal((await call("/api/echo", {body})).status, 400);
    for (const query of ['%24where=test', 'q%5B%24ne%5D=test', 'user.role=admin', 'constructor=test', 'q=a?b&%24where=test', 'q=a&q=b']) {
      assert.equal((await call("/api/health?" + query, {method:"GET"})).status, 400);
    }
    assert.equal((await call("/api/health?q=%24cost%2Einfo", {method:"GET"})).status,200);
    let nested = { safe: true };
    for (let n = 0; n < 40; n++) nested = { item: nested };
    assert.equal((await call("/api/echo", {
      body: JSON.stringify(nested),
    })).status, 400);

    assert.equal((await call("/api/echo", {
      body: "plain data", contentType: "text/plain",
    })).status, 415);
    assert.equal((await call("/api/echo", {
      body: "<note>wrong format</note>", contentType: "application/xml",
    })).status, 415);
    const manyParams = "k=1&".repeat(49) + "last=ok";
    assert.equal((await call("/api/health?" + manyParams, {
      method: "GET",
    })).status, 400);
    assert.equal((await call("/api/health?q=" + "x".repeat(8192), {
      method: "GET",
    })).status, 414);

    const internal = await call("/api/failure", { body: "{}" });
    assert.equal(internal.status, 500);
    assert.equal(internal.data.message, "Internal server error");
    assert.ok(!JSON.stringify(internal.data).includes("SECRET INTERNAL STACK"));
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
});

// Exercise actual route handlers without the outer API firewall: equality
// predicates and type checks remain safe even in a separately mounted router.
test("request-derived MongoDB selectors remain literal and owner-scoped", async t => {
  const Module = require("node:module");
  const { rateLimit } = require("express-rate-limit");
  const mongoose = require("mongoose");
  const Task = require("../models/Task");
  const Event = require("../models/Event");
  const Subject = require("../models/Subject");
  const StudySession = require("../models/StudySession");
  const FlashcardDeck = require("../models/FlashcardDeck");
  const uid = "query-safety-fixture";
  const id = "507f1f77bcf86cd799439011";
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "../middleware/firebaseAuth" &&
        /(?:task|event|studySession|flashcard)Routes\.js$/.test(parent?.filename || "")) {
      return (req, res, next) => { req.user = { uid }; next(); };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  const app = express();
  app.use(rateLimit({ windowMs: 60_000, limit: 240 }));
  app.use(express.json());
  try {
    app.use("/tasks", require("../routes/taskRoutes"));
    app.use("/events", require("../routes/eventRoutes"));
    app.use("/sessions", require("../routes/studySessionRoutes"));
    app.use("/flashcards", require("../routes/flashcardRoutes"));
  } finally { Module._load = originalLoad; }
  const taskFilters = [];
  const originalTaskFind = Task.find;
  t.mock.method(Task, "find", filter => {
    taskFilters.push(originalTaskFind.call(Task, filter).cast());
    return { sort: async () => [] };
  });
  const eventFilters = [];
  const originalEventUpdate = Event.findOneAndUpdate;
  t.mock.method(Event, "findOneAndUpdate", (filter, update, options) => {
    eventFilters.push(originalEventUpdate.call(Event, filter, update, options).cast());
    return Promise.resolve({ _id: id, title: update.$set.title });
  });
  const subjectFilters = [];
  const originalSubjectFind = Subject.findOne;
  t.mock.method(Subject, "findOne", filter => {
    subjectFilters.push(originalSubjectFind.call(Subject, filter).cast());
    return { select: () => ({ lean: async () => null }) };
  });
  t.mock.method(StudySession, "create", async values => values);
  const deckFilters = [];
  const originalDeckFind = FlashcardDeck.findOne;
  t.mock.method(FlashcardDeck, "findOne", filter => {
    deckFilters.push(originalDeckFind.call(FlashcardDeck, filter).cast());
    return { lean: async () => ({ deckId: "deck-one", name: "Existing", cards: [], revision: 0 }) };
  });

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const call = async (path, method = "GET", payload) => {
    const reply = await fetch("http://127.0.0.1:" + server.address().port + path, {
      method, headers: payload === undefined ? {} : { "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return { status: reply.status, body: await reply.json() };
  };
  try {
    assert.equal((await call("/tasks?subjectId=" + id + "&priority=medium&search=" + encodeURIComponent(".*"))).status, 200);
    assert.deepEqual(taskFilters[0], {
      userId: uid, subjectId: { $eq: new mongoose.Types.ObjectId(id) },
      priority: { $eq: "medium" }, title: { $regex: /\.\*/i },
    });
    assert.equal(taskFilters[0].title.$regex.test("ordinary title"), false);
    assert.equal(taskFilters[0].title.$regex.test("literal .* title"), true);
    assert.equal((await call("/tasks?subjectId=" + id + "&subjectId=" + id)).status, 400);
    assert.equal((await call("/tasks?subjectId=" + encodeURIComponent('{"$ne":null}'))).status, 400);
    assert.equal(taskFilters.length, 1);

    assert.equal((await call("/events/" + id, "PUT", { title: "Valid", expectedRevision: 2 })).status, 200);
    assert.deepEqual(eventFilters[0], { _id: { $eq: new mongoose.Types.ObjectId(id) }, userId: uid, __v: { $eq: 2 } });
    assert.equal((await call("/events/" + id, "PUT", { title: "Invalid", expectedRevision: { $ne: 2 } })).status, 400);
    assert.equal(eventFilters.length, 1);

    const end = Date.now();
    const session = { plannedMinutes: 3, durationSeconds: 60,
      startedAt: new Date(end - 60_000).toISOString(), endedAt: new Date(end).toISOString() };
    assert.equal((await call("/sessions", "POST", { ...session, subjectId: id })).status, 201);
    assert.deepEqual(subjectFilters[0], { _id: { $eq: new mongoose.Types.ObjectId(id) }, userId: uid });
    assert.equal((await call("/sessions", "POST", { ...session, subjectId: { $ne: null } })).status, 400);
    assert.equal(subjectFilters.length, 1);

    assert.equal((await call("/flashcards", "POST", { _id: "deck-one", name: "Deck", userId: "other" })).status, 200);
    assert.deepEqual(deckFilters[0], { userId: uid, deckId: { $eq: "deck-one" } });
    assert.equal((await call("/flashcards", "POST", { _id: { $ne: "" }, name: "Invalid" })).status, 400);
    assert.equal(deckFilters.length, 1);
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
});


test("JSON shape worklist preserves the exact node budget for wide payloads", () => {
  assert.equal(checkJsonShape({ items: Array(4998).fill(0) }), null);
  assert.equal(checkJsonShape({ items: Array(4999).fill(0) }), "JSON request body is too complex");
  assert.equal(checkJsonShape({ a: Array(2500).fill(0), b: Array(2500).fill(0) }), "JSON request body is too complex");
});

test("literal search preserves metacharacters, NULs and length boundaries", () => {
  const { parseLiteralSearch, MAX_SEARCH_LENGTH } = require("../utils/literalSearch");
  for (const value of [undefined, "", " \t "]) {
    assert.deepEqual(parseLiteralSearch(value), { pattern: null });
  }
  for (const value of [null, 42, {}, ["a"]]) {
    assert.equal(parseLiteralSearch(value).error, "Search must be text");
  }
  assert.ok(parseLiteralSearch("a".repeat(MAX_SEARCH_LENGTH)).pattern);
  assert.ok(parseLiteralSearch("a".repeat(MAX_SEARCH_LENGTH + 1)).error);
  for (const term of [".*+?^$()|[]{}\\", "a\0b", "a\\x00b"]) {
    const { pattern } = parseLiteralSearch(" " + term + " ");
    assert.ok(pattern.test("prefix " + term.toUpperCase() + " suffix"));
    assert.equal(pattern.test("ordinary text"), false);
    assert.equal(pattern.source.includes("\0"), false);
  }
  assert.equal(parseLiteralSearch("a\0b").pattern.test("a\\x00b"), false);
  assert.equal(parseLiteralSearch("a\\x00b").pattern.test("a\0b"), false);
});

test("reject non-string search input without calling custom coercion", async () => {
  const { parseLiteralSearch } = require("../utils/literalSearch");
  const query = { toString() { throw Error("must not coerce"); } };
  assert.deepEqual(parseLiteralSearch(query), { error: "Search must be text" }); assert.deepEqual(parseLiteralSearch("   "), { pattern: null });
});
