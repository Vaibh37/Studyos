const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const Module = require("node:module");
const express = require("express");

const { socialDB } = require("../config/socialDb");
const Group = require("../models/social/Group");
const GroupMember = require("../models/social/GroupMember");
const GroupMessage = require("../models/social/GroupMessage");
const GroupAttachmentUpload = require("../models/social/GroupAttachmentUpload");
const { attachmentMetadataBatches } = require("../utils/attachmentMetadataBatches");
const { revokeMemberGroupAccess } = require("../utils/groupRoomAccess");

test("attachment metadata requests overlap in bounded waves, retaining input order and stopping after rejection", async () => {
  const files = Array.from({ length: 10 }, (_, i) => ({ storageKey: `file-${i}` }));
  const requests = [];
  const load = key => new Promise((resolve, reject) => requests.push({ key, resolve, reject }));
  const iterator = attachmentMetadataBatches(files, load);
  const first = iterator.next();
  assert.deepEqual(requests.map(r => r.key), ["file-0", "file-1", "file-2"]);
  requests[2].resolve("third");
  requests[1].resolve("second");
  requests[0].resolve("first");
  assert.deepEqual((await first).value, { requested: files[0], result: { status: "fulfilled", value: "first" } });
  assert.equal((await iterator.next()).value.result.value, "second");
  assert.equal((await iterator.next()).value.result.value, "third");
  assert.equal(requests.length, 3);
  const next = iterator.next();
  assert.deepEqual(requests.map(r => r.key), files.slice(0, 6).map(f => f.storageKey));
  const failure = new Error("storage unavailable");
  requests[4].reject(new Error("later input"));
  requests[5].resolve("sixth");
  requests[3].reject(failure);
  assert.deepEqual((await next).value, { requested: files[3], result: { status: "rejected", reason: failure } });
  await iterator.return();
  assert.equal(requests.length, 6, "no subsequent waves after the caller stops");
  const empty = attachmentMetadataBatches([], () => assert.fail("empty list must not request metadata"));
  assert.equal((await empty.next()).done, true);
});

// Must only run with GitHub Actions' isolated local MongoDB service.
// Never use any real Cloudflare R2 credentials or customer records here.
test("group attachments enforce original uploader, single-use finalization and private downloads", async () => {
  if (process.env.STUDYOS_TEST_MONGO_URI !== "mongodb://127.0.0.1:27017/studyos_security_ci") {
    throw new Error("Refusing attachment test outside isolated CI MongoDB");
  }

  const databaseUri = "mongodb://127.0.0.1:27017/studyos_attachment_auth_ci";
  const owner = "ci-attachment-owner";
  const member = "ci-attachment-member";
  const outsider = "ci-attachment-outsider";
  const stored = new Map();
  const headKeys = [];
  let activeHeads = 0, peakHeads = 0;
  const pauses = new Map();
  function pause(stage) {
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    pauses.set(stage, { entered, release });
    return {
      reached: async request => Promise.race([entered.promise, request.then(result => {
        throw Error(`Request returned ${result.status} before ${stage} was reached`);
      })]),
      release: () => release.resolve(),
    };
  }
  async function waitAt(stage) {
    const gate = pauses.get(stage);
    if (!gate) return;
    pauses.delete(stage);
    gate.entered.resolve();
    await gate.release.promise;
  }
  const fakeR2 = {
    sanitizeFileName: (name) => String(name).trim(),
    createGroupStorageKey: (groupId, name) =>
      ["groups", String(groupId), crypto.randomUUID(), name].join("/"),
    createUploadUrl: async () => {
      await waitAt("upload");
      return { uploadUrl: "https://r2-test.invalid/signed-put", expiresIn: 300 };
    },
    getStoredObjectMetadata: async (key) => {
      headKeys.push(key);
      peakHeads = Math.max(peakHeads, ++activeHeads);
      try {
        await waitAt("metadata");
        await new Promise(resolve => setTimeout(resolve, 10));
        if (!stored.has(key)) {
          const error = new Error("Object not found");
          error.name = "NoSuchKey";
          throw error;
        }
        if (stored.get(key) instanceof Error) throw stored.get(key);
        return stored.get(key);
      } finally {
        activeHeads--;
      }
    },
    createDownloadUrl: async ({ storageKey }) => {
      await waitAt("download");
      return { downloadUrl: "https://r2-test.invalid/signed-get/" + encodeURIComponent(storageKey), expiresIn: 600 };
    },
  };

  const fakeAuth = (req, res, next) => {
    const uid = req.headers.authorization?.replace(/^Bearer /, "");
    if (![owner, member, outsider].includes(uid)) {
      return res.status(401).json({ message: "Authentication required" });
    }
    req.user = { uid, name: uid };
    next();
  };

  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent?.filename?.endsWith("groupAttachmentRoutes.js")) {
      if (request === "../middleware/firebaseAuth") return fakeAuth;
      if (request === "../services/r2Storage") return fakeR2;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  let router;
  try {
    router = require("../routes/groupAttachmentRoutes");
  } finally {
    Module._load = originalLoad;
  }

  const app = express();
  app.use(express.json());
  const broadcasts = [];
  const fakeIo = { to: room => ({ emit: (event, value) => broadcasts.push({ room, event, value }) }),
    in: () => ({ socketsLeave() {} }) };
  app.set("io", fakeIo);
  app.use("/api/groups", router);
  const server = http.createServer(app);

  let opened = false;
  try {
    await socialDB.openUri(databaseUri);
    opened = true;
    const group = await Group.create({
      name: "Private upload access fixture",
      description: "Test only",
      ownerId: owner,
      inviteCode: "E98A4321",
      visibility: "private",
      memberCount: 2,
    });
    const groupId = String(group._id);
    await GroupMember.create([
      { groupId, userId: owner, role: "owner" },
      { groupId, userId: member, role: "member" },
    ]);

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;

    async function call(uid, route, method = "GET", body) {
      const response = await fetch(base + "/api/groups/" + groupId + route, {
        method,
        headers: {
          Authorization: "Bearer " + uid,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json() };
    }
    async function issue(uid, name = "report.pdf") {
      return call(uid, "/attachments/upload-url", "POST", {
        fileName: name,
        mimeType: "application/pdf",
        size: 112,
      });
    }

    assert.equal((await issue(outsider)).status, 403);
    const issued = await issue(owner);
    assert.equal(issued.status, 200);
    const attachment = issued.body.attachment;
    assert.ok(attachment.storageKey.startsWith("groups/" + groupId + "/"));
    assert.equal((await GroupAttachmentUpload.countDocuments({
      storageKey: attachment.storageKey, userId: owner,
    })), 1);

    stored.set(attachment.storageKey, { size: 112, mimeType: "application/pdf" });

    // Membership alone is not sufficient to claim somebody else's R2 upload.
    const stolen = await call(member, "/attachments/finalize", "POST", {
      attachments: [attachment],
      message: "Attempted impersonation",
    });
    assert.equal(stolen.status, 403);
    assert.equal(headKeys.length, 0, "unauthorized requests must not access storage");
    assert.equal(await GroupMessage.countDocuments({ groupId }), 0);

    // Even the original uploader cannot change signed file metadata.
    assert.equal((await call(owner, "/attachments/finalize", "POST", {
      attachments: [{ ...attachment, fileName: "forged.pdf" }],
    })).status, 403);

    // New verification blocks missing uploads, even if a URL was issued.
    const unuploaded = await issue(owner, "empty.pdf");
    assert.equal(unuploaded.status, 200);
    assert.equal((await call(owner, "/attachments/finalize", "POST", {
      attachments: [unuploaded.body.attachment],
    })).status, 400);

    // Happy path is unchanged for the intended uploading user.
    const success = await call(owner, "/attachments/finalize", "POST", {
      attachments: [attachment],
      message: "Owner's uploaded report",
    });
    assert.equal(success.status, 201, JSON.stringify(success.body));
    const messageId = String(success.body.message._id);
    assert.equal(success.body.message.userId, owner);
    assert.equal(success.body.message.attachments[0].uploadedBy, owner);
    assert.equal(await GroupMessage.countDocuments({ groupId }), 1);

    // An issued upload is single-use; it cannot be attached a second time.
    const reused = await call(owner, "/attachments/finalize", "POST", {
      attachments: [attachment],
    });
    assert.ok([403, 409].includes(reused.status));
    assert.equal(await GroupMessage.countDocuments({ groupId }), 1);

    const key = encodeURIComponent(attachment.storageKey);
    const download = `/messages/${messageId}/attachments/download-url?storageKey=${key}`;
    assert.equal((await call(outsider, download)).status, 403);
    assert.equal((await call(member, download)).status, 200);

    // "Delete for me" must also prevent new presigned download links.
    await GroupMessage.updateOne({ _id: messageId }, { $addToSet: { deletedFor: member } });
    assert.equal((await call(member, download)).status, 404);
    assert.equal((await call(owner, download)).status, 200);

    // A forged storage key must never produce a signed download URL.
    const wrongKey = encodeURIComponent("groups/" + groupId + "/other-file");
    assert.equal((await call(owner,
      `/messages/${messageId}/attachments/download-url?storageKey=${wrongKey}`
    )).status, 404);

    // Multiple files retain input order, and no grant is claimed or message
    // published until every R2 HEAD result passes validation.
    const multiple = [];
    for (let i = 0; i < 5; i++) {
      const issued = await issue(owner, `batch-${i}.pdf`);
      assert.equal(issued.status, 200);
      multiple.push(issued.body.attachment);
    }
    const keys = multiple.map(file => file.storageKey);
    for (const k of keys.slice(1)) stored.set(k, { size: 112, mimeType: "application/pdf" });
    stored.set(keys[1], { size: 111, mimeType: "application/pdf" });
    const resetHeads = () => { headKeys.length = 0; peakHeads = 0; };
    const verifyUnclaimed = async () => {
      assert.equal(await GroupAttachmentUpload.countDocuments({ storageKey: { $in: keys }, consumedAt: null, claimId: null }), 5);
      assert.equal(await GroupMessage.countDocuments({ groupId }), 1);
    };
    resetHeads();
    const firstBad = await call(owner, "/attachments/finalize", "POST", { attachments: multiple });
    assert.equal(firstBad.status, 400);
    assert.equal(firstBad.body.message, "batch-0.pdf was not found in storage");
    assert.deepEqual(headKeys, keys.slice(0, 3));
    assert.equal(peakHeads, 3);
    await verifyUnclaimed();

    for (const k of keys) stored.set(k, { size: 112, mimeType: "application/pdf" });
    stored.set(keys[4], new Error("Fixture storage outage"));
    resetHeads();
    const laterBad = await call(owner, "/attachments/finalize", "POST", { attachments: multiple });
    assert.equal(laterBad.status, 500);
    assert.deepEqual(headKeys, keys);
    assert.equal(peakHeads, 3);
    await verifyUnclaimed();

    stored.set(keys[4], { size: 112, mimeType: "application/pdf" });
    resetHeads();
    const multiSuccess = await call(owner, "/attachments/finalize", "POST", { attachments: multiple });
    assert.equal(multiSuccess.status, 201, JSON.stringify(multiSuccess.body));
    assert.deepEqual(headKeys, keys);
    assert.equal(peakHeads, 3);
    assert.deepEqual(multiSuccess.body.message.attachments.map(file => file.storageKey), keys);
    assert.equal(await GroupMessage.countDocuments({ groupId }), 2);
    assert.equal(await GroupAttachmentUpload.countDocuments({ storageKey: { $in: keys }, consumedAt: { $ne: null }, claimId: null }), 5);
    resetHeads();
    const multiReuse = await call(owner, "/attachments/finalize", "POST", { attachments: multiple });
    assert.ok([403, 409].includes(multiReuse.status));
    assert.equal(headKeys.length, 0);

    async function removeMember({ notify = true, rejoin = true } = {}) {
      await GroupMember.deleteOne({ groupId, userId: member });
      if (notify) revokeMemberGroupAccess(fakeIo, groupId, member);
      if (rejoin) await GroupMember.create({ groupId, userId: member, role: "member" });
    }
    async function pausedRequest(stage, request, change) {
      const gate = pause(stage);
      const pending = request();
      try {
        await gate.reached(pending);
        await change();
      } finally {
        gate.release();
      }
      return pending;
    }

    // Membership can be revoked and re-created while the storage signer runs.
    // New operations may authorize again; the older request must not succeed.
    const grantsBefore = await GroupAttachmentUpload.countDocuments({ groupId, userId: member });
    const staleUpload = await pausedRequest("upload", () => issue(member, "revoked-upload.pdf"), removeMember);
    assert.equal(staleUpload.status, 403);
    assert.equal(staleUpload.body.uploadUrl, undefined);
    assert.equal(await GroupAttachmentUpload.countDocuments({ groupId, userId: member }), grantsBefore);

    const issuedForMember = await issue(member, "revoked-finalize.pdf");
    assert.equal(issuedForMember.status, 200);
    const memberFile = issuedForMember.body.attachment;
    stored.set(memberFile.storageKey, { size: memberFile.size, mimeType: memberFile.mimeType });
    const messagesBefore = await GroupMessage.countDocuments({ groupId });
    const broadcastsBefore = broadcasts.length;
    const staleFinalize = await pausedRequest("metadata",
      () => call(member, "/attachments/finalize", "POST", { attachments: [memberFile] }),
      removeMember);
    assert.equal(staleFinalize.status, 403);
    assert.equal(await GroupMessage.countDocuments({ groupId }), messagesBefore);
    assert.equal(broadcasts.length, broadcastsBefore);
    assert.equal(await GroupAttachmentUpload.countDocuments({
      storageKey: memberFile.storageKey, claimId: null, consumedAt: null,
    }), 1);

    // Cover a revocation observed only through MongoDB: the membership ID
    // changes even though a different server's revocation signal wasn't seen.
    const dbOnlyFinalize = await pausedRequest("metadata",
      () => call(member, "/attachments/finalize", "POST", { attachments: [memberFile] }),
      () => removeMember({ notify: false }));
    assert.equal(dbOnlyFinalize.status, 403);
    assert.equal(await GroupMessage.countDocuments({ groupId }), messagesBefore);
    assert.equal(await GroupAttachmentUpload.countDocuments({
      storageKey: memberFile.storageKey, claimId: null, consumedAt: null,
    }), 1, "a stale finalize must release its claimed grant");

    // Revoke after the claim has actually committed, before the message write.
    const originalUpdateMany = GroupAttachmentUpload.updateMany;
    GroupAttachmentUpload.updateMany = async function(filter, update, ...args) {
      const result = await originalUpdateMany.call(this, filter, update, ...args);
      if (typeof update?.$set?.claimId === "string") await waitAt("claim");
      return result;
    };
    try {
      const duringClaim = await pausedRequest("claim",
        () => call(member, "/attachments/finalize", "POST", { attachments: [memberFile] }),
        removeMember);
      assert.equal(duringClaim.status, 403);
      assert.equal(await GroupMessage.countDocuments({ groupId }), messagesBefore);
      assert.equal(await GroupAttachmentUpload.countDocuments({
        storageKey: memberFile.storageKey, claimId: null, consumedAt: null,
      }), 1);
    } finally {
      GroupAttachmentUpload.updateMany = originalUpdateMany;
    }
    assert.equal(broadcasts.length, broadcastsBefore);

    const multiId = String(multiSuccess.body.message._id);
    const privateDownload = `/messages/${multiId}/attachments/download-url?storageKey=${encodeURIComponent(keys[0])}`;
    const staleDownload = await pausedRequest("download", () => call(member, privateDownload), removeMember);
    assert.equal(staleDownload.status, 403);
    assert.equal(staleDownload.body.downloadUrl, undefined);
    assert.equal((await call(member, privateDownload)).status, 200, "fresh request can use a new membership");

    const hiddenDownload = await pausedRequest("download", () => call(member, privateDownload),
      () => GroupMessage.updateOne({ _id: multiId }, { $addToSet: { deletedFor: member } }));
    assert.equal(hiddenDownload.status, 404);
    assert.equal(hiddenDownload.body.downloadUrl, undefined);
    const unsentDownload = await pausedRequest("download", () => call(owner, privateDownload),
      () => GroupMessage.updateOne({ _id: multiId }, { $set: { isUnsent: true } }));
    assert.equal(unsentDownload.status, 404);
    assert.equal(unsentDownload.body.downloadUrl, undefined);
    console.log("PASS in-flight attachment revocation, claim release, delete-for-me and unsend signing checks");
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    if (opened) {
      await socialDB.dropDatabase();
      await socialDB.close();
    }
  }
});

test("attachment metadata batches retain synchronous failures and finish a partial wave", async () => {
  const files = Array.from({ length: 5 }, (_, i) => ({ storageKey: String(i) }));
  const calls = [];
  const failure = new Error("metadata lookup failed synchronously");
  const results = [];
  for await (const entry of attachmentMetadataBatches(files, key => {
    calls.push(key);
    if (key === "1") throw failure;
    return key;
  })) results.push(entry);

  assert.deepEqual(calls, ["0", "1", "2", "3", "4"]);
  assert.deepEqual(results.map(entry => entry.requested), files);
  assert.deepEqual(results.map(entry => entry.result), [
    { status: "fulfilled", value: "0" },
    { status: "rejected", reason: failure },
    { status: "fulfilled", value: "2" },
    { status: "fulfilled", value: "3" },
    { status: "fulfilled", value: "4" },
  ]);
});

test("avoid metadata I/O for an unconsumed attachment iterator", async () => {
  const { attachmentMetadataBatches } = require("../utils/attachmentMetadataBatches");
  let calls = 0;
  const iterator = attachmentMetadataBatches([{ storageKey: "key" }], () => { calls++; });
  assert.equal((await iterator.return()).done, true); assert.equal(calls, 0);
  const empty = attachmentMetadataBatches([], () => { calls++; });
  assert.equal((await empty.next()).done, true); assert.equal(calls, 0);
});
