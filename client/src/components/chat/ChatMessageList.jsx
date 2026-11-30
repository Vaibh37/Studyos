import { memo } from "react";
import ChatMessageRow from "./ChatMessageRow";

// Rows already skip unchanged props; this boundary also skips building and
// reconciling the row elements when only the composer/typing/scroll state changes.
const ChatMessageList = memo(function ChatMessageList({
  listRef,
  messages,
  currentUserId,
  selectedGroupId,
  todayStart,
  actioningMessageId,
  openMenuMessageId,
  latestOwnMessageId,
  seenLabel,
  onJumpToReply,
  onReactionToggle,
  onOpenMenu,
}) {
  return (
    <div ref={listRef} className="chats-message-list">
      {messages.map((chatMessage, index) => {
        const messageId = String(chatMessage._id);
        return (
          <ChatMessageRow
            key={chatMessage._id}
            chatMessage={chatMessage}
            previous={index > 0 ? messages[index - 1] : null}
            currentUserId={currentUserId}
            selectedGroupId={selectedGroupId}
            todayStart={todayStart}
            actioning={actioningMessageId === messageId}
            menuOpen={openMenuMessageId === messageId}
            seenLabel={messageId === latestOwnMessageId ? seenLabel : ""}
            onJumpToReply={onJumpToReply}
            onReactionToggle={onReactionToggle}
            onOpenMenu={onOpenMenu}
          />
        );
      })}
    </div>
  );
});

export default ChatMessageList;
