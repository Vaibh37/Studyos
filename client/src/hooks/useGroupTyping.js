import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { connectSocket } from "../socket";
import { createGroupTypingSession } from "../services/groupTypingSession";

function buildTypingLabel(users) {
  const names = users.map(user => String(user?.displayName || "Member").trim()).filter(Boolean);
  if (!names.length) return "";
  if (names.length === 1) return `${names[0]} is typing`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
  const others = names.length - 2;
  return `${names[0]}, ${names[1]} and ${others} ${others === 1 ? "other" : "others"} are typing`;
}

export default function useGroupTyping({ selectedGroupId, currentUserId, isGuest = false }) {
  const sessionRef = useRef(null);
  const [state, setState] = useState(() => ({ uid: null, groups: new Map() }));
  useEffect(() => {
    if (isGuest || !currentUserId) return;
    const reset = () => setState({ uid: currentUserId, groups: new Map() });
    reset();
    const session = createGroupTypingSession({
      connect: connectSocket,
      onDisconnect: reset,
      onError: error => console.error("Typing socket failed:", error),
      onUpdate: payload => {
        if (!payload?.groupId || !payload?.userId) return;
        const groupId = String(payload.groupId), userId = String(payload.userId);
        if (userId === String(currentUserId)) return;
        setState(old => {
          if (old.uid !== currentUserId) return old;
          const previous = old.groups.get(groupId);
          if (!payload.isTyping && !previous?.has(userId)) return old;
          const group = new Map(previous);
          if (payload.isTyping) {
            group.set(userId, { groupId, userId, displayName: payload.displayName || "Member", picture: payload.picture || null });
          } else group.delete(userId);
          const groups = new Map(old.groups);
          if (group.size) groups.set(groupId, group);
          else groups.delete(groupId);
          return { uid: currentUserId, groups };
        });
      },
    });
    sessionRef.current = session;
    session.connect();
    const hide = () => { if (document.visibilityState !== "visible") session.stop(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      session.dispose();
      sessionRef.current = null;
    };
  }, [currentUserId, isGuest]);

  useEffect(() => { sessionRef.current?.select(selectedGroupId); }, [selectedGroupId]);
  const stopTyping = useCallback(groupId => sessionRef.current?.stop(groupId), []);
  const handleTypingChange = useCallback(value => {
    if (!String(value || "").trim()) sessionRef.current?.stop();
    else sessionRef.current?.start(selectedGroupId);
  }, [selectedGroupId]);

  const typingUsers = useMemo(() => !isGuest && state.uid === currentUserId
    ? Array.from(state.groups.get(String(selectedGroupId || ""))?.values() || []) : [],
  [state, selectedGroupId, currentUserId, isGuest]);
  const typingLabel = useMemo(() => buildTypingLabel(typingUsers), [typingUsers]);
  return { typingUsers, typingLabel, isSomeoneTyping: typingUsers.length > 0, handleTypingChange, stopTyping };
}
