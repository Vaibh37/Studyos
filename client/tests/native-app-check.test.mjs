import test from "node:test";
import assert from "node:assert/strict";
import { createNativeAppCheckRuntime } from "../src/services/nativeAppCheckRuntime.js";

test("native App Check shares overlapping requests without caching tokens in JS", async () => {
  let init = 0, fetches = 0;
  const runtime = createNativeAppCheckRuntime({
    async initialize(options) { init++; assert.deepEqual(options, {debugToken:false, isTokenAutoRefreshEnabled:true}); },
    async getToken(options) { assert.equal(options.forceRefresh, false); return { token: "token-" + ++fetches }; }
  });
  assert.deepEqual(await Promise.all([runtime.getToken(), runtime.getToken(), runtime.getToken()]), ["token-1","token-1","token-1"]);
  assert.equal(init, 1);
  assert.equal(await runtime.getToken(), "token-2");
  assert.equal(fetches, 2);
});
test("native App Check can recover from initialization failure, missing token and deadline", async () => {
  let init = 0, fetches = 0;
  const runtime = createNativeAppCheckRuntime({
    async initialize() { if (++init === 1) throw Error("offline"); },
    async getToken() {
      if (++fetches === 1) return {};
      if (fetches === 2) return new Promise(() => {});
      return {token:"valid"};
    }
  }, 30);
  await assert.rejects(runtime.getToken(), /offline/);
  await assert.rejects(runtime.getToken(), /Could not verify/);
  await assert.rejects(runtime.getToken(), /timed out/);
  assert.equal(await runtime.getToken(), "valid");
});
