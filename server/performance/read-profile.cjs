"use strict";

// Measurement only. No application imports that connect to hosted services,
// no target URL argument, and no access to production or user records.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { isDeepStrictEqual } = require("node:util");
const { cpus, arch } = require("node:os");
const mongoose = require("mongoose");
const Task = require("../models/Task");
const Subject = require("../models/Subject");
const StudySession = require("../models/StudySession");
const Event = require("../models/Event");
const Note = require("../models/Note");

assert.equal(process.env.STUDYOS_READ_PROFILE, "isolated-local-only",
  "Explicit disposable MongoDB opt-in required");
assert.equal(process.versions.node.split(".")[0], "24", "Use repository Node 24");
assert.equal(process.argv.length, 2, "No target arguments accepted");

const dbName = "studyos_read_profile_" + randomUUID().replaceAll("-", "");
const uri = "mongodb://127.0.0.1:27017/" + dbName;
const models = [Task, Subject, StudySession, Event, Note];
const fixtures = [
  { name: "small", tasks: 12, subjects: 2, sessions: 0, events: 2, notes: 4 },
  { name: "medium", tasks: 1000, subjects: 12, sessions: 1000, events: 250, notes: 250 },
  { name: "large", tasks: 10000, subjects: 50, sessions: 10000, events: 2000, notes: 1000 },
];
const trials = 7;
const fixedTime = Date.parse("2026-11-30T12:00:00Z");
const date = n => new Date(fixedTime - n * 60000);
const legacy = i => i % 20 === 0;
const emit = row => console.log("STUDYOS_DB_PROFILE " + JSON.stringify(row));
const round = n => Math.round(n * 1000) / 1000;
const median = values => [...values].sort((a,b) => a-b)[Math.floor(values.length / 2)];

async function seed(fixture) {
  const userId = "synthetic-" + fixture.name;
  const subjects = Array.from({ length: fixture.subjects }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(), userId, name: "Synthetic subject " + i,
    ...(!legacy(i) && { code: "", description: "", color: "#6366f1" }),
    createdAt: date(i), updatedAt: date(i), __v: 0,
  }));
  const linked = i => ({
    subjectId: i % 5 === 0 ? null : subjects[i % subjects.length]._id,
    subjectName: i % 5 === 0 ? "" : subjects[i % subjects.length].name,
  });
  const timestamp = i => ({ createdAt: date(i), updatedAt: date(i), __v: 0 });
  async function insert(model, length, make) {
    for (let start = 0; start < length; start += 250) {
      const docs = Array.from({ length: Math.min(250, length - start) }, (_, i) => make(i + start));
      await model.collection.insertMany(docs);
    }
  }
  await Subject.collection.insertMany(subjects);
  await insert(Task, fixture.tasks, i => ({
    userId, title: "Synthetic task " + i, ...linked(i), ...timestamp(i),
    ...(legacy(i) ? {} : {
      completed: i % 3 === 0, dueDate: i % 5 === 0 ? null : date(i),
      dueTime: "", priority: "medium", completedAt: i % 3 === 0 ? date(i) : null,
      firstCompletedAt: i % 3 === 0 ? date(i) : null, scoredPriority: i % 3 === 0 ? "medium" : null,
    }),
  }));
  await insert(StudySession, fixture.sessions, i => ({
    userId, ...linked(i), ...timestamp(i), startedAt: date(i+25), endedAt: date(i),
    plannedMinutes: 25, durationSeconds: 1500, ...(!legacy(i) && { verified: i % 2 === 0 }),
  }));
  await insert(Event, fixture.events, i => ({
    userId, title: "Synthetic event " + i, date: date(i), ...timestamp(i),
    ...(!legacy(i) && { type: "study" }),
  }));
  const body = "Synthetic notes for a repeatable private-data fixture. ".repeat(85);
  await insert(Note, fixture.notes, i => ({
    userId, title: "Synthetic note " + i, content: body + i, ...timestamp(i),
    ...(legacy(i) ? {} : { ...linked(i), pinned: i % 7 === 0 }),
  }));
  return userId;
}

// Match the read shapes in dashboardRoutes and noteRoutes at this revision.
// Include Settings' projected task scan; the other four counts use server-side
// countDocuments and don't hydrate a result array. No index hints.
const noteSummary = "_id subjectId subjectName pinned createdAt updatedAt";
const shapes = [
  { name: "tasks-list", model: Task, count: "tasks", sort: { completed: 1, dueDate: 1, createdAt: -1 } },
  { name: "sessions-list", model: StudySession, count: "sessions", sort: { endedAt: -1 } },
  { name: "events-list", model: Event, count: "events", sort: { date: 1 } },
  { name: "subjects-list", model: Subject, count: "subjects", sort: { createdAt: -1 } },
  { name: "notes-summary", model: Note, count: "notes", sort: { pinned: -1, updatedAt: -1 }, select: noteSummary },
  { name: "notes-full", model: Note, count: "notes", sort: { pinned: -1, updatedAt: -1 } },
  { name: "settings-task-count-input", model: Task, count: "tasks", select: { _id: 0, dueDate: 1, completed: 1 } },
];
function query(shape, userId, lean = false) {
  let q = shape.model.find({ userId });
  if (shape.sort) q = q.sort(shape.sort);
  if (shape.select) q = q.select(shape.select);
  return lean ? q.lean() : q;
}
function planStages(plan) {
  const stages = new Set(), indexes = new Set();
  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (typeof value.stage === "string") stages.add(value.stage);
    if (typeof value.indexName === "string") indexes.add(value.indexName);
    for (const child of Object.values(value)) visit(child);
  }
  visit(plan);
  return { stages: [...stages].sort(), indexes: [...indexes].sort() };
}
function payload(shape, rows) {
  if (shape.name !== "settings-task-count-input") return rows;
  let pendingDeadlines = 0;
  for (const task of rows) {
    if (!task.completed && task.dueDate instanceof Date && Number.isFinite(task.dueDate.getTime())) pendingDeadlines++;
  }
  return { tasks: rows.length, pendingDeadlines };
}
let active = null;
function onCommand(event) {
  if (active && ["find","getMore"].includes(event.commandName)) {
    active.commands++;
    active.driverMs += event.duration;
  }
}
async function read(shape, userId, expected, lean) {
  assert.equal(active, null);
  const counter = { commands: 0, driverMs: 0 };
  active = counter;
  const start = performance.now();
  let rows;
  try { rows = await query(shape, userId, lean); }
  finally { active = null; }
  const queryMs = performance.now() - start;
  const output = JSON.stringify(payload(shape, rows));
  const serializationMs = performance.now() - start - queryMs;
  assert.equal(rows.length, expected);
  if (!shape.select) assert(rows.every(row => row.userId === userId), "Wrong synthetic owner");
  return { output, stats: {
    queryMs: round(queryMs), serializationMs: round(serializationMs),
    totalMs: round(queryMs + serializationMs), jsonBytes: Buffer.byteLength(output),
    driverMs: round(counter.driverMs), commands: counter.commands,
  } };
}
async function measure(shape, fixture, userId) {
  const expected = fixture[shape.count];
  // Current schema/indexes only. Explain actual unhinted query and publish
  // stage names, not full plans, filter values or document contents.
  const explain = await query(shape, userId).explain("executionStats");
  assert.equal(explain.executionStats.nReturned, expected);
  const plans = {
    ...planStages(explain.queryPlanner.winningPlan),
    docsExamined: explain.executionStats.totalDocsExamined,
    keysExamined: explain.executionStats.totalKeysExamined,
    returned: explain.executionStats.nReturned,
    mongoExecutionMs: explain.executionStats.executionTimeMillis,
  };
  // Warm both variants, excluded. Lean is a diagnostic lower-overhead
  // comparison ONLY; legacy casting/defaults can change the response.
  const baseline = await read(shape, userId, expected, false);
  const diagnostic = await read(shape, userId, expected, true);
  const baselineData = JSON.parse(baseline.output);
  const diagnosticData = JSON.parse(diagnostic.output);
  const same = isDeepStrictEqual(baselineData, diagnosticData);
  // For list results, compare by ID rather than unspecified order of ties.
  // All projected list queries retain _id; the counts result is an object.
  let mismatchedRows = null;
  if (Array.isArray(baselineData)) {
    const byId = new Map(diagnosticData.map(row => [row._id, row]));
    mismatchedRows = baselineData.filter(row => !isDeepStrictEqual(row, byId.get(row._id))).length;
  }
  const results = { hydrated: [], leanDiagnostic: [] };
  for (let i = 0; i < trials; i++) {
    for (const lean of i % 2 ? [true,false] : [false,true]) {
      const result = await read(shape, userId, expected, lean);
      results[lean ? "leanDiagnostic" : "hydrated"].push(result.stats);
    }
  }
  const metrics = Object.fromEntries(Object.entries(results).map(([mode,samples]) => [
    mode, { samples, medians: Object.fromEntries(Object.keys(samples[0]).map(key =>
      [key, median(samples.map(row => row[key]))])) },
  ]));
  emit({ event: "query", size: fixture.name, shape: shape.name, expected, plans,
    responseParity: same, mismatchedRows, ...metrics });
}

async function main() {
  let opened = false;
  let client;
  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false, monitorCommands: true,
      serverSelectionTimeoutMS: 10000 });
    opened = true;
    assert.equal(mongoose.connection.name, dbName);
    for (const model of models) {
      await model.createCollection();
      await model.createIndexes();
    }
    const users = [];
    for (const fixture of fixtures) users.push(await seed(fixture));
    // All three owners coexist: owner-index use is observable even for a
    // small account amid the larger histories.
    client = mongoose.connection.getClient();
    client.on("commandSucceeded", onCommand);
    const info = await mongoose.connection.db.admin().serverInfo();
    emit({ event:"metadata", schema:1, node:process.version, mongoose:mongoose.version,
      mongo:info.version, architecture:arch(), logicalCpus:cpus().length,
      commit:process.env.GITHUB_SHA || null, trials, fixtures });
    for (const [i, fixture] of fixtures.entries()) {
      for (const shape of shapes) await measure(shape, fixture, users[i]);
    }
    emit({ event:"complete", expected:fixtures.length * shapes.length });
  } finally {
    client?.off("commandSucceeded", onCommand);
    if (opened) {
      try {
        assert.equal(mongoose.connection.name, dbName);
        assert.match(dbName, /^studyos_read_profile_[a-f0-9]{32}$/);
        await mongoose.connection.dropDatabase();
      } finally { await mongoose.disconnect(); }
    }
  }
}
main().catch(error => {
  // Do not emit query payloads or a full connection error string.
  console.error("Isolated read profiling failed:", error?.name || "Error");
  process.exitCode = 1;
});
