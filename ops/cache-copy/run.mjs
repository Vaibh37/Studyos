import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, devices } from "../ci-tools/node_modules/playwright/index.mjs";
import { copyParsedJson } from "../../client/src/services/copyParsedJson.js";
import { runCopyBenchmark } from "./benchmark.mjs";

assert.equal(process.env.STUDYOS_CACHE_COPY, "isolated-local-only");
assert.equal(process.argv.length, 2);
assert.equal(process.versions.node.split(".")[0],"24");
const profile=process.env.STUDYOS_PROFILE_DEVICE || "desktop";
assert(["desktop","mobile"].includes(profile));
const emit=(engine,report,version)=> {
  assert.equal(report.length,9);
  for (const row of report) {
    assert.equal(row.samples.baseline.length,7);
    assert.equal(row.samples.candidate.length,7);
    console.log("STUDYOS_CACHE_COPY "+JSON.stringify({engine,profile,version,...row}));
  }
};
if(profile==="desktop")emit("node",runCopyBenchmark(copyParsedJson),process.version);
const browser=await chromium.launch({headless:true});
try {
  const context=await browser.newContext(profile==="mobile"?devices["Pixel 7"]:{ viewport:{ width:1280,height:800 } });
  await context.route("**/*",route=>route.abort());
  const page=await context.newPage();
  if(profile==="mobile"){
    const cdp=await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate",{rate:4});
  }
  const sources=["../../client/src/services/copyParsedJson.js","./benchmark.mjs"]
    .map(path=>readFileSync(new URL(path,import.meta.url),"utf8").replace(/^export function /gm,"function "));
  // Execute the checked-out function and fixture code in an empty browser
  // document, with no remote requests, rather than a mock JavaScript engine.
  await page.addScriptTag({content:sources.join("\n")});
  const report=await page.evaluate(()=>runCopyBenchmark(copyParsedJson));
  emit("chromium",report,browser.version());
  await context.close();
} finally { await browser.close(); }
