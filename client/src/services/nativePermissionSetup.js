// Device-scoped, not account-scoped: opting out never causes another setup
// popup when switching accounts or opening a focus session.
export const NATIVE_PERMISSION_SETUP_KEY = "studyos_android_permission_setup_v5";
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

// Blocking is an optional pair of ordinary Android special-access grants.
// A declined usage grant must not trigger an unnecessary overlay prompt.
export async function runBlockerPermissionSetup(initial, selected, actions) {
  let state = initial;
  if (!selected) return state;
  if (!state?.usageAllowed) {
    try { state = await actions.usage() || state; } catch {}
  }
  if (state?.usageAllowed && !state?.overlayAllowed) {
    try { state = await actions.overlay() || state; } catch {}
  }
  return state;
}
