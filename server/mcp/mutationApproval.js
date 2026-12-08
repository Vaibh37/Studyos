"use strict";
const { createHash, randomUUID } = require("node:crypto");
const { toolDefinitions } = require("./accountTools");
const writes = new Set(toolDefinitions.filter(t => !t.annotations.readOnlyHint).map(t => t.name));
const lifetime = 5 * 60 * 1000;

// Store the operation exactly as validated by the account runner, without
// credentials. Sort object keys; array ordering remains significant.
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  }
  throw Error("Unsupported approval payload");
}
function operation({ principal, tool, args }) {
  if (!principal || !writes.has(tool)) throw Error("Unknown write");
  const { uid, grantId, issuer, audience, clientId, subject, authorizedAt } = principal;
  if (![uid, grantId, issuer, audience, clientId, subject].every(v => typeof v === "string" && v.length > 0) ||
      !Number.isSafeInteger(authorizedAt)) throw Error("Verified account link required");
  const payload = canonical({uid, grantId, issuer, audience, clientId, subject, authorizedAt, tool, args});
  if (Buffer.byteLength(payload) > 64 * 1024) throw Error("Approval payload too large");
  return {uid, grantId, tool, args: JSON.parse(canonical(args)), digest: createHash("sha256").update(payload).digest("hex")};
}

// A private Mongo collection, not an exposed MCP tool. A unique digest index
// makes concurrent requests converge; expired rows may be replaced atomically.
// A TTL index removes short-lived operation contents. Ensure indexes exist
// and integrate account deletion before mounting this candidate.
function createMongoApprovalStore(collection) {
  if (!collection || typeof collection.findOneAndUpdate !== "function") throw Error("Approval collection required");
  return {
    async ensureIndexes() {
      await collection.createIndex({digest:1}, {unique:true});
      await collection.createIndex({expiresAt:1}, {expireAfterSeconds:0});
      await collection.createIndex({uid:1,status:1});
    },
    async request(row, now) {
      try {
        await collection.updateOne({digest:row.digest, expiresAt:{$lte:now}}, {$set:row}, {upsert:true});
      } catch (e) { if (e?.code !== 11000) throw e; }
    },
    async pending(uid, now) {
      return collection.find({uid,status:"pending",expiresAt:{$gt:now}}).project({_id:0,id:1,digest:1,tool:1,args:1,expiresAt:1}).sort({expiresAt:1}).limit(20).toArray();
    },
    async approve(uid,id,digest,now) {
      const r = await collection.updateOne({uid,id,digest,status:"pending",expiresAt:{$gt:now}}, {$set:{status:"approved",approvedAt:now}});
      return r.modifiedCount === 1;
    },
    async consume(uid,digest,now) {
      const r = await collection.updateOne({uid,digest,status:"approved",expiresAt:{$gt:now}}, {$set:{status:"consumed",consumedAt:now},$unset:{args:""}});
      return r.modifiedCount === 1;
    }
  };
}

// The browser-facing functions must ONLY be called by a separately mounted
// Firebase Auth + App Check protected route. verifyBrowserUser must derive
// identity from that trusted request, not its submitted UID or JSON body.
// No function here is exposed to the MCP client other than confirmMutation.
function createMutationApprovalGate({store, verifyBrowserUser, clock=Date.now}) {
  if (!store || !["request","pending","approve","consume"].every(k=>typeof store[k] === "function") ||
      typeof verifyBrowserUser !== "function") throw Error("Trusted approval configuration required");
  async function browserUid(request) {
    const uid = await verifyBrowserUser(request);
    if (typeof uid !== "string" || !uid || uid.length > 128) throw Error("StudyOS login required");
    return uid;
  }
  function time() {
    const value=clock();
    if (!Number.isSafeInteger(value)) throw Error("Invalid clock");
    return new Date(value);
  }
  return Object.freeze({
    async confirmMutation(context) {
      const row=operation(context), now=time();
      if (await store.consume(row.uid,row.digest,now) === true) return true;
      await store.request({...row,id:randomUUID(),status:"pending",expiresAt:new Date(now.getTime()+lifetime)},now);
      return false;
    },
    async listPending(request) {
      return store.pending(await browserUid(request),time());
    },
    async approve(request,{id,digest}={}) {
      const uid=await browserUid(request);
      if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id) ||
          typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) return false;
      return await store.approve(uid,id,digest,time()) === true;
    }
  });
}
module.exports = { createMutationApprovalGate, createMongoApprovalStore };
