// Device-scoped, not account-scoped: opting out never causes another setup
// popup when switching accounts or opening a focus session.
export const NATIVE_PERMISSION_SETUP_KEY = "studyos_android_permission_setup_v1";
let seenInMemory = false;
export function shouldOfferNativePermissionSetup(storage) {
  if (seenInMemory) return false;
  try { return storage.getItem(NATIVE_PERMISSION_SETUP_KEY) !== "done"; }
  catch { return true; }
}
export function completeNativePermissionSetup(storage) {
  seenInMemory = true;
  try { storage.setItem(NATIVE_PERMISSION_SETUP_KEY, "done"); } catch {}
}
export const allNativePermissionsGranted = state => state?.notificationsAllowed === true && state?.exactAllowed === true;

// Android owns the actual system dialogs. Wait for the first activity/result
// before opening another, and never request a permission already granted.
export async function runNativePermissionSetup(initial, selected, actions) {
  let state = initial;
  if (selected.notifications && state?.notificationsAllowed !== true) {
    try { state = await actions.notifications() || state; } catch {}
  }
  if (selected.exact && state?.exactAllowed !== true) {
    try { state = await actions.exact() || state; } catch {}
  }
  return state;
}
