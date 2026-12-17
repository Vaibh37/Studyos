import assert from "node:assert/strict";
import { test } from "node:test";
import { requestGroupReaction } from "../src/services/groupReactionRequest.js";

const payload = { groupId: "group", messageId: "message", emoji: "x" };
function fixture(connected, reply) {
  const calls = [];
  const socket = { connected, timeout(ms) {
    calls.push(["timeout", ms]);
    return { emitWithAck(event, data) { calls.push([event, data]); return reply(); } };
  }};
  return { socket, calls };
}

test("a disconnected reaction toggle is not buffered", async () => {
  const { socket, calls } = fixture(false, () => assert.fail("must not send"));
  assert.equal((await requestGroupReaction(socket, payload)).ok, false);
  assert.deepEqual(calls, []);
});

test("an acknowledged reaction preserves its response and uses a bounded single send", async () => {
  const response = { ok: true, update: { messageId: "message", reactions: [] } };
  const { socket, calls } = fixture(true, async () => response);
  assert.strictEqual(await requestGroupReaction(socket, payload), response);
  assert.deepEqual(calls, [["timeout", 8000], ["group:message:reaction-toggle", payload]]);
});

test("lost acknowledgements report uncertainty without retrying a non-idempotent toggle", async () => {
  const { socket, calls } = fixture(true, async () => { throw new Error("operation has timed out"); });
  const result = await requestGroupReaction(socket, payload);
  assert.equal(result.ok, false);
  assert.match(result.message, /not confirmed/);
  assert.deepEqual(calls, [["timeout", 8000], ["group:message:reaction-toggle", payload]]);
});

test("server denials and empty acknowledgements remain failures", async () => {
  const denial = { ok: false, message: "Not a member" };
  assert.strictEqual(await requestGroupReaction(fixture(true, async () => denial).socket, payload), denial);
  assert.equal((await requestGroupReaction(fixture(true, async () => undefined).socket, payload)).ok, false);
});

test("synchronous socket timeout failure reports uncertainty without retry", async () => {
  const { requestGroupReaction } = await import("../src/services/groupReactionRequest.js");
  let calls=0;
  const result=await requestGroupReaction({connected:true, timeout(){calls++;throw Error("socket closing");}}, {});
  assert.equal(result.ok,false);
  assert.match(result.message,/not confirmed/);
  assert.equal(calls,1);
});

test("handle absent reaction socket as disconnected", async () => {
  const { requestGroupReaction } = await import("../src/services/groupReactionRequest.js");
  const result = await requestGroupReaction(null, { messageId: "m" });
  assert.equal(result.ok, false);
  assert.match(result.message, /Not connected/);
});

test("never emit an acknowledgement request when connection is already absent", async () => {
  const {requestGroupReaction}=await import("../src/services/groupReactionRequest.js");let calls=0;
  const result=await requestGroupReaction({connected:false,timeout(){calls++;throw Error("unexpected")}}, {messageId:"x"});
  assert.equal(result.ok,false);assert.equal(calls,0);
});
