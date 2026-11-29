import { useEffect, useState } from "react";
import { AlertCircle } from "./icons";
import { hasNativeDevice } from "../services/nativeDevice";
import { useNativeSyncStatus } from "./AndroidDeviceSettings";

export default function NetworkNotice() {
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const sync=useNativeSyncStatus();
  const native=hasNativeDevice();
  if (!offline && (!native || (!sync.pending && !sync.blocked.length && !sync.syncing))) return null;
  const message = native
    ? sync.blocked.length ? "Some offline changes need review in Settings → Android."
      : sync.syncing ? "Syncing your offline changes…"
      : offline ? "Offline · cached study data and task, note and calendar edits stay on this device."
      : sync.pending + " pending changes · waiting to sync."
    : "You’re offline. Reconnect to load or save cloud study data.";
  return <div className="ws-network-notice" role="status"><AlertCircle size={18} aria-hidden="true" /><span>{message}</span></div>;
}
