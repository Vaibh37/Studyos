const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const cors = require("../config/corsOptions");
const { createAppCheckGuards } = require("../middleware/appCheckGuard");
const origin = "https://localhost";
const appId = "1:123456:android:abcdef";
const webId = "1:123456:web:abcdef";
test("Android HTTPS localhost only admitted with explicit Firebase Android app registration", async () => {
  const previous = process.env.STUDYOS_ANDROID_APP_ID;
  const allowed = value => new Promise(resolve => cors.origin(value, (err, yes) => resolve(!err && yes)));
  try {
    delete process.env.STUDYOS_ANDROID_APP_ID;
    assert.equal(await allowed(origin),false);
    process.env.STUDYOS_ANDROID_APP_ID = webId;
    assert.equal(await allowed(origin),false);
    process.env.STUDYOS_ANDROID_APP_ID = appId;
    assert.equal(await allowed(origin),true);
    for (const bad of ["http://localhost","https://localhost:444","https://localhost.evil.example","https://127.0.0.1"]) assert.equal(await allowed(bad),false);
  } finally {
    if (previous === undefined) delete process.env.STUDYOS_ANDROID_APP_ID; else process.env.STUDYOS_ANDROID_APP_ID = previous;
  }
});
test("Android HTTP and socket require the enrolled app ID in every rollout mode", async () => {
  const previous = process.env.STUDYOS_ANDROID_APP_ID;
  let mode = "off";
  const guards = createAppCheckGuards({ mode:()=>mode, verify:async token => ({appId:token}), write:()=>{} });
  const http = (token, from=origin, path="/notes") => new Promise(resolve => {
    const req={method:"GET",path,get:header=>header==="Origin"?from:token};
    const res=new EventEmitter(); res.status=code=>({json:()=>resolve(code)});
    guards.http(req,res,()=>resolve(200));
  });
  const socket = (token, from=origin) => new Promise(resolve => guards.socket({handshake:{headers:{origin:from}, auth:{appCheckToken:token}},data:{}},error=>resolve(error?.message||"ok")));
  try {
    delete process.env.STUDYOS_ANDROID_APP_ID;
    assert.equal(await http(appId),403);
    process.env.STUDYOS_ANDROID_APP_ID=appId;
    for (mode of ["off","audit","enforce"]) {
      assert.equal(await http(),403);
      assert.equal(await http(webId),403);
      assert.equal(await http(appId),200);
      assert.equal(await socket(), "App verification required");
      assert.equal(await socket(webId), "App verification required");
      assert.equal(await socket(appId), "ok");
      assert.equal(await http(undefined,origin,"/health"),200);
      assert.equal(await http(undefined,"https://studyos37.space"),mode==="enforce"?403:200);
    }
  } finally {
    if (previous === undefined) delete process.env.STUDYOS_ANDROID_APP_ID; else process.env.STUDYOS_ANDROID_APP_ID=previous;
  }
});
