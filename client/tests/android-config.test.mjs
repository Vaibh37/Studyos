import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Android packages local assets over a secure origin, not a hosted website", () => {
  const config = JSON.parse(read("../capacitor.config.json"));
  assert.equal(config.appName, "StudyOS");
  assert.equal(config.webDir, "dist");
  assert.equal(config.server.hostname, "localhost");
  assert.equal(config.server.androidScheme, "https");
  assert.equal(config.server.cleartext, false);
  assert.equal(config.android.allowMixedContent, false);
  assert.equal(config.server.url, undefined);
  assert.equal(config.server.allowNavigation, undefined);
  assert.deepEqual(config.includePlugins, []);
});

test("Android build scripts are separate from website build and native versions match", () => {
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.dependencies["@capacitor/android"], pkg.dependencies["@capacitor/core"]);
  assert.equal(pkg.devDependencies["@capacitor/cli"], pkg.dependencies["@capacitor/core"]);
  assert.match(pkg.scripts["android:build"], /--mode android/);
  assert.doesNotMatch(pkg.scripts.build, /--mode android/);
  assert.match(pkg.scripts["android:sync"], /npm run android:build && node scripts\/sync-android\.mjs/);
});

test("Android manifest explicitly disables plaintext connections and automatic backups", () => {
  const manifest = read("../android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:windowSoftInputMode="adjustResize"/);
});

test("Cloud build rejects missing or wrong Firebase registration and non-HTTPS API", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { androidCloudConfig } = await import("../scripts/android-cloud-config.mjs");
  const root = mkdtempSync(join(tmpdir(), "studyos-android-config-"));
  const id = "1:123456:android:abcd";
  const env = {VITE_ANDROID_CLOUD_AUTH_ENABLED:"true",VITE_API_URL:"https://api.example.invalid",
    VITE_ANDROID_FIREBASE_PROJECT_ID:"fixture-project",VITE_ANDROID_FIREBASE_APP_ID:id};
  try {
    assert.deepEqual(androidCloudConfig(root,{}),{enabled:false});
    assert.throws(()=>androidCloudConfig(root,env),/google-services/);
    assert.throws(()=>androidCloudConfig(root,{...env,VITE_API_URL:"http://api.example.invalid"}),/HTTPS/);
    mkdirSync(join(root,"android/app"),{recursive:true});
    const f=join(root,"android/app/google-services.json");
    const data={project_info:{project_id:"fixture-project"},client:[{client_info:{mobilesdk_app_id:id,
      android_client_info:{package_name:"space.studyos37.app"}},api_key:[{current_key:"fixture"}],
      oauth_client:[{client_type:3,client_id:"fixture"}]}]};
    writeFileSync(f,JSON.stringify(data));
    assert.deepEqual(androidCloudConfig(root,env),{enabled:true,appId:id});
    assert.throws(()=>androidCloudConfig(root,{...env,VITE_ANDROID_FIREBASE_APP_ID:"1:123456:android:ffff"}),/registration/);
    assert.throws(()=>androidCloudConfig(root,{...env,VITE_ANDROID_FIREBASE_PROJECT_ID:"other-project"}),/registration/);
    data.client[0].client_info.android_client_info.package_name="example.wrong";
    writeFileSync(f,JSON.stringify(data));
    assert.throws(()=>androidCloudConfig(root,env),/registration/);
  } finally {rmSync(root,{recursive:true,force:true});}
});
