import test from "node:test";
import assert from "node:assert/strict";
import { NATIVE_PERMISSION_SETUP_KEY, completeNativePermissionSetup, shouldOfferNativePermissionSetup,
  allNativePermissionsGranted, runNativePermissionSetup } from "../src/services/nativePermissionSetup.js";

test("setup is seen once for the whole installed app even after skipping", () => {
  const data = new Map();
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  assert.equal(shouldOfferNativePermissionSetup(storage), true);
  completeNativePermissionSetup(storage);
  assert.equal(data.get(NATIVE_PERMISSION_SETUP_KEY), "done");
  assert.equal(shouldOfferNativePermissionSetup(storage), false);
});
test("fully granted permissions do not need a setup screen", () => {
  assert.equal(allNativePermissionsGranted({ notificationsAllowed: true, exactAllowed: true }), true);
  assert.equal(allNativePermissionsGranted({ notificationsAllowed: true, exactAllowed: false }), false);
  assert.equal(allNativePermissionsGranted(null), false);
});
test("permission requests are sequential; wait for Android notification result before alarms settings", async () => {
  const calls = [];
  let resolveNotification;
  const running = runNativePermissionSetup({ notificationsAllowed: false, exactAllowed: false },
    { notifications: true, exact: true }, {
      notifications: () => { calls.push("notifications"); return new Promise(resolve => { resolveNotification = resolve; }); },
      exact: async () => { calls.push("exact"); return { notificationsAllowed: true, exactAllowed: true }; },
    });
  assert.deepEqual(calls, ["notifications"]);
  resolveNotification({ notificationsAllowed: true, exactAllowed: false });
  assert.deepEqual(await running, { notificationsAllowed: true, exactAllowed: true });
  assert.deepEqual(calls, ["notifications", "exact"]);
});
test("already granted and unselected permissions are not requested", async () => {
  const initial = { notificationsAllowed: true, exactAllowed: false };
  let calls = 0;
  const result = await runNativePermissionSetup(initial, { notifications: true, exact: false },
    { notifications: async () => { calls++; }, exact: async () => { calls++; } });
  assert.equal(calls, 0);
  assert.equal(result, initial);
});
test("declining or a settings failure never blocks workspace setup", async () => {
  const result = await runNativePermissionSetup({ notificationsAllowed: false, exactAllowed: false },
    { notifications: true, exact: true }, {
      notifications: async () => { throw new Error("permission failed"); },
      exact: async () => ({ notificationsAllowed: false, exactAllowed: false }),
    });
  assert.deepEqual(result, { notificationsAllowed: false, exactAllowed: false });
});
