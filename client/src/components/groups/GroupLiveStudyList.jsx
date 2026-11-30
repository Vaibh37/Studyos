import { memo, useEffect, useMemo, useState } from "react";
import { formatGroupElapsed, getInitial, watchGroupLiveClock } from "../../services/groupPresentation";

export const CommunityAvatar = memo(function CommunityAvatar({ src, name }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span className="v2g-member-avatar" aria-hidden="true">{getInitial(name)}</span>;
  }
  return <img src={src} alt="" className="v2g-member-picture" onError={() => setFailed(true)} />;
});

const LiveStudyMember = memo(function LiveStudyMember({ name, picture, subjectName, elapsed }) {
  return (
    <div className="v2g-live-user">
      <CommunityAvatar key={picture || "fallback"} src={picture} name={name} />
      <div className="v2g-live-copy">
        <div>
          <strong>{name}</strong>
          <span className="v2g-live-dot" />
        </div>
        <span>{subjectName}</span>
      </div>
      <strong className="v2g-live-time">{elapsed}</strong>
    </div>
  );
});

// Keep elapsed-time state below Groups: the directory, invite/actions,
// membership list and leaderboard have no reason to render on clock ticks.
// Rows whose minute-only text didn't change can also keep their prior render.
const GroupLiveStudyList = memo(function GroupLiveStudyList({ liveUsers, currentUserId }) {
  const starts = useMemo(() => liveUsers.map(user => new Date(user.startedAt).getTime()), [liveUsers]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => watchGroupLiveClock(starts, setNow), [starts]);
  return (
    <div className="v2g-live-list">
      {liveUsers.map((user, index) => (
        <LiveStudyMember key={user._id || user.userId}
          name={String(user.userId) === String(currentUserId) ? "You" : user.displayName || "Student"}
          picture={user.picture}
          subjectName={user.subjectName || "General Study"}
          elapsed={formatGroupElapsed(starts[index], now)} />
      ))}
    </div>
  );
});

export default GroupLiveStudyList;
