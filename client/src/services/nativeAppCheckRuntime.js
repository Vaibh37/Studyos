import { withDeadline } from "./deadline.js";

// Coalesce simultaneous bridge calls, but leave token lifetime and refresh
// entirely under the native Firebase SDK's control.
export function createNativeAppCheckRuntime(sdk, timeoutMs = 15_000) {
  let initialization;
  let tokenFlight;
  function initialize() {
    if (!initialization) {
      initialization = withDeadline(() => sdk.initialize({
        debugToken: false, isTokenAutoRefreshEnabled: true,
      }), { timeoutMs }).catch(error => { initialization = undefined; throw error; });
    }
    return initialization;
  }
  function getToken() {
    if (!tokenFlight) {
      const flight = withDeadline(async () => {
        await initialize();
        const { token } = await sdk.getToken({ forceRefresh: false });
        if (!token) throw new Error("Could not verify this Android app.");
        return token;
      }, { timeoutMs }).finally(() => { if (tokenFlight === flight) tokenFlight = undefined; });
      tokenFlight = flight;
    }
    return tokenFlight;
  }
  return { initialize, getToken };
}
