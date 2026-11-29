// Only routes visited in the current authentication session are eligible for
// Android Back. Browser/WebView history may contain sign-in or external URLs.
const pathOf = ({ pathname, search = "", hash = "" }) => pathname + search + hash;
export const isWorkspacePath = pathname => /^\/app(?:\/|$)/.test(pathname);

export function recordNativeRoute(stack, location, action, session) {
  const entry = { key: location.key, path: pathOf(location), session };
  if (!stack.length || stack.at(-1).session !== session) return [entry];
  if (stack.at(-1).key === entry.key) return stack;
  if (action === "POP") {
    const index = stack.findIndex(item => item.key === entry.key);
    return index < 0 ? [entry] : stack.slice(0, index + 1);
  }
  if (action === "REPLACE") return [...stack.slice(0, -1), entry];
  return [...stack, entry];
}

export function nativeBackTarget(stack, location, signedIn) {
  const current = pathOf(location);
  const home = signedIn ? "/app/dashboard" : "/get-started";
  if (stack.at(-1)?.key === location.key && stack.length > 1) {
    // Never return to the public sign-in screen after authentication, or to a
    // protected route after signing out. Skip duplicate current-page entries.
    for (let delta = 1; delta < stack.length; delta++) {
      const previous = stack.at(-1 - delta).path;
      if (signedIn ? !isWorkspacePath(previous) : isWorkspacePath(previous)) break;
      if (previous !== current) return { delta: -delta };
    }
  }
  if (current !== home && current !== "/" && !(signedIn && current === "/app")) return { to: home };
  return null;
}
