import { memo, useState } from "react";
import { Ellipsis, Undo2 } from "../icons";
import ChatAttachmentCard from "./ChatAttachmentCard";
import {
  formatDayLabel,
  formatMessageTime,
  getInitial,
  getReactionGroups,
  getReplyPreviewText,
  isSameMessageDay,
  shouldShowSender,
} from "../../services/chatMessagePresentation";

function ChatMemberAvatar({ src, name }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span className="chats-message-avatar fallback" aria-hidden="true">
        {getInitial(name)}
      </span>
    );
  }
  return <img className="chats-message-avatar" src={src} alt="" onError={() => setFailed(true)} />;
}

// Props are message-specific and the action handlers are stable across
// composer updates. Edits, receipts, menus and grouping changes still render
// the affected rows; typing does not rebuild the entire message history.
const ChatMessageRow = memo(function ChatMessageRow({
  chatMessage,
  previous,
  currentUserId,
  selectedGroupId,
  todayStart,
  formatters,
  actioning,
  menuOpen,
  seenLabel,
  onJumpToReply,
  onReactionToggle,
  onOpenMenu,
}) {
  const showDay = !previous || !isSameMessageDay(chatMessage.createdAt, previous.createdAt);
  const showSender = shouldShowSender(chatMessage, previous);
  const isYou = String(chatMessage.userId) === String(currentUserId);
  const senderName = isYou ? "You" : chatMessage.displayName || "Student";
  const messageId = String(chatMessage._id);
  const replySenderName = String(chatMessage.replyTo?.userId || "") === String(currentUserId || "")
    ? "You"
    : chatMessage.replyTo?.displayName || "Student";
  const replyPreview = getReplyPreviewText(chatMessage.replyTo);
  const reactionGroups = getReactionGroups(chatMessage.reactions, currentUserId);

  return (
    <div className="chats-message-block" data-message-id={messageId}>
      {showDay && (
        <div className="chats-day-divider">
          <span>{formatDayLabel(chatMessage.createdAt, todayStart, formatters)}</span>
        </div>
      )}
      <div className={`chats-message-row ${isYou ? "is-you" : ""} ${showSender ? "is-group-start" : "is-group-continuation"} ${chatMessage.isUnsent ? "is-unsent" : ""}`}>
        <div className="chats-message-avatar-slot">
          {showSender && (
            <ChatMemberAvatar key={chatMessage.picture || "fallback"} src={chatMessage.picture} name={senderName} />
          )}
        </div>
        <div className="chats-message-content">
          {showSender && (
            <div className="chats-message-meta">
              <strong>{senderName}</strong>
              <span>{formatMessageTime(chatMessage.createdAt, formatters)}</span>
            </div>
          )}
          {chatMessage.isUnsent ? (
            <div className="chats-message-bubble chats-unsent-message">
              <Undo2 size={13} />
              <span>This message was unsent</span>
            </div>
          ) : (
            <>
              {chatMessage.replyTo && (
                <div className="chats-message-reply-quote" role="button" tabIndex={0}
                  title="Jump to original message"
                  onClick={() => onJumpToReply(chatMessage.replyTo?.messageId)}
                  onKeyDown={event => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onJumpToReply(chatMessage.replyTo?.messageId);
                    }
                  }}>
                  <strong>{replySenderName}</strong>
                  <span>{replyPreview}</span>
                </div>
              )}
              {chatMessage.message && <div className="chats-message-bubble">{chatMessage.message}</div>}
              {Array.isArray(chatMessage.attachments) && chatMessage.attachments.length > 0 && (
                <div className="chats-message-attachments">
                  {chatMessage.attachments.map((attachment, attachmentIndex) => (
                    <ChatAttachmentCard
                      key={attachment.storageKey || `${messageId}-${attachmentIndex}`}
                      groupId={String(chatMessage.groupId || selectedGroupId)}
                      messageId={messageId}
                      attachment={attachment}
                    />
                  ))}
                </div>
              )}
            </>
          )}
          {!chatMessage.isUnsent && reactionGroups.length > 0 && (
            <div className="chats-message-reactions">
              {reactionGroups.map(reaction => (
                <button key={reaction.emoji} type="button"
                  className={`chats-reaction-pill ${reaction.reactedByMe ? "is-mine" : ""}`}
                  onClick={() => onReactionToggle(messageId, reaction.emoji)}
                  title={reaction.names.length > 0 ? reaction.names.join(", ") : "React"}
                  aria-label={`${reaction.emoji} reaction, ${reaction.count}`}>
                  <span className="chats-reaction-emoji">{reaction.emoji}</span>
                  <span className="chats-reaction-count">{reaction.count}</span>
                </button>
              ))}
            </div>
          )}
          {isYou && seenLabel && <div className="chats-read-receipt">{seenLabel}</div>}
        </div>
        {!chatMessage.isUnsent && (
          <button type="button" className={`chats-message-more ${menuOpen ? "is-open" : ""}`}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => onOpenMenu(event, chatMessage, isYou)}
            aria-label="Message options" aria-expanded={menuOpen} disabled={actioning}>
            <Ellipsis size={16} />
          </button>
        )}
      </div>
    </div>
  );
});

export default ChatMessageRow;
