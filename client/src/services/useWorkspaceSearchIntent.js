import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { resolveSearchIntent, workspaceScope } from "./workspaceSearch.mjs";

// Consume once per navigation, after the owned library has loaded. In
// particular, a stale history entry cannot select a different account's item.
export function useWorkspaceSearchIntent({ guest, user, kind, rows, ready, select }) {
  const location = useLocation();
  const consumed = useRef(null);
  useEffect(() => {
    if (!ready || !Array.isArray(rows) || consumed.current === location.key) return;
    const row = resolveSearchIntent(location.state, workspaceScope(guest, user), kind, rows);
    consumed.current = location.key;
    if (row) select(row);
  }, [location.key, location.state, guest, user, kind, rows, ready, select]);
}
