export const getInitial = (value) => {
  const text = String(
    value || "S"
  ).trim();

  return (
    text
      .charAt(0)
      .toUpperCase() || "S"
  );
};


// Construct these expensive Intl formatters once per chat list, not per
// message (or per reaction/menu update). The list supplies the resolved
// browser locale/time zone so a context change creates a new set.
export function createChatDateFormatters(locale, timeZone) {
  return {
    time: new Intl.DateTimeFormat(locale, { timeZone, hour: "2-digit", minute: "2-digit" }),
    day: new Intl.DateTimeFormat(locale, { timeZone, day: "numeric", month: "short" }),
    dayWithYear: new Intl.DateTimeFormat(locale, { timeZone, day: "numeric", month: "short", year: "numeric" }),
  };
}

export const formatMessageTime = (value, formatters) => {
  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime()
    )
  ) {
    return "";
  }

  if (formatters) return formatters.time.format(date);

  return date.toLocaleTimeString(
    undefined,
    {
      hour: "2-digit",
      minute: "2-digit",
    }
  );
};


export const formatDayLabel = (value, todayStart, formatters) => {
  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime()
    )
  ) {
    return "";
  }

  const today =
    new Date(todayStart);

  const yesterday =
    new Date(todayStart);

  yesterday.setDate(
    today.getDate() - 1
  );

  const sameDay = (
    first,
    second
  ) =>
    first.getFullYear() ===
      second.getFullYear() &&
    first.getMonth() ===
      second.getMonth() &&
    first.getDate() ===
      second.getDate();

  if (
    sameDay(
      date,
      today
    )
  ) {
    return "Today";
  }

  if (
    sameDay(
      date,
      yesterday
    )
  ) {
    return "Yesterday";
  }

  if (formatters) {
    const formatter = date.getFullYear() === today.getFullYear()
      ? formatters.day : formatters.dayWithYear;
    return formatter.format(date);
  }

  return date.toLocaleDateString(
    undefined,
    {
      day: "numeric",
      month: "short",

      year:
        date.getFullYear() ===
        today.getFullYear()
          ? undefined
          : "numeric",
    }
  );
};


export const isSameMessageDay = (
  first,
  second
) => {
  if (
    !first ||
    !second
  ) {
    return false;
  }

  const firstDate =
    new Date(first);

  const secondDate =
    new Date(second);

  return (
    firstDate.getFullYear() ===
      secondDate.getFullYear() &&
    firstDate.getMonth() ===
      secondDate.getMonth() &&
    firstDate.getDate() ===
      secondDate.getDate()
  );
};


export const shouldShowSender = (
  current,
  previous
) => {
  if (!previous) {
    return true;
  }

  if (
    String(
      current.userId
    ) !==
    String(
      previous.userId
    )
  ) {
    return true;
  }

  if (
    current.isUnsent ||
    previous.isUnsent
  ) {
    return true;
  }

  const currentTime =
    new Date(
      current.createdAt
    ).getTime();

  const previousTime =
    new Date(
      previous.createdAt
    ).getTime();

  if (
    !Number.isFinite(
      currentTime
    ) ||
    !Number.isFinite(
      previousTime
    )
  ) {
    return true;
  }

  return (
    currentTime -
      previousTime >
    5 * 60 * 1000
  );
};


export const REACTION_OPTIONS = [
  "\u{1F44D}",
  "\u2764\uFE0F",
  "\u{1F602}",
  "\u{1F525}",
  "\u{1F389}",
  "\u{1F440}",
];


export const getReactionGroups =
  (
    reactions,
    currentUserId
  ) => {
    if (
      !Array.isArray(
        reactions
      ) ||
      reactions.length ===
        0
    ) {
      return [];
    }


    const grouped =
      new Map();


    reactions.forEach(
      (
        reaction
      ) => {
        const emoji =
          String(
            reaction?.emoji ||
              ""
          ).trim();


        if (!emoji) {
          return;
        }


        if (
          !grouped.has(
            emoji
          )
        ) {
          grouped.set(
            emoji,
            {
              emoji,

              count:
                0,

              reactedByMe:
                false,

              names:
                [],
            }
          );
        }


        const group =
          grouped.get(
            emoji
          );


        group.count +=
          1;


        if (
          String(
            reaction?.userId ||
              ""
          ) ===
          String(
            currentUserId ||
              ""
          )
        ) {
          group.reactedByMe =
            true;
        }


        const name =
          String(
            reaction?.displayName ||
              ""
          ).trim();


        if (
          name &&
          !group.names.includes(
            name
          )
        ) {
          group.names.push(
            name
          );
        }
      }
    );


    const optionOrder =
      new Map(
        REACTION_OPTIONS.map(
          (
            emoji,
            index
          ) => [
            emoji,
            index,
          ]
        )
      );


    return [
      ...grouped.values(),
    ].sort(
      (
        first,
        second
      ) => {
        const firstOrder =
          optionOrder.has(
            first.emoji
          )
            ? optionOrder.get(
                first.emoji
              )
            : 999;

        const secondOrder =
          optionOrder.has(
            second.emoji
          )
            ? optionOrder.get(
                second.emoji
              )
            : 999;


        return (
          firstOrder -
          secondOrder
        );
      }
    );
  };


export const getReplyPreviewText =
  (
    message
  ) => {
    const safeMessage =
      message &&
      typeof message ===
        "object"
        ? message
        : {};

    const text =
      String(
        safeMessage.message ||
          ""
      ).trim();

    if (text) {
      return text;
    }

    const attachments =
      Array.isArray(
        safeMessage.attachments
      )
        ? safeMessage.attachments
        : [];

    const attachmentCount =
      attachments.length > 0
        ? attachments.length
        : Number(
            safeMessage.attachmentCount ||
              0
          );

    const firstAttachmentName =
      String(
        attachments[0]?.fileName ||
          safeMessage.firstAttachmentName ||
          ""
      ).trim();

    if (attachmentCount > 0) {
      if (firstAttachmentName) {
        return attachmentCount > 1
          ? `${firstAttachmentName} +${attachmentCount - 1}`
          : firstAttachmentName;
      }

      return attachmentCount === 1
        ? "Attachment"
        : `${attachmentCount} attachments`;
    }

    if (
      safeMessage.messageId
    ) {
      return "Message unavailable";
    }

    return "Message";
  };

// The old ID-to-index map used the final occurrence of each ID. Walking
// backwards until the latest own message preserves that behavior even if
// duplicate IDs slip into the history. Receipts outside the loaded suffix
// remain unknown, rather than being treated as read.
export const getSeenMessageIds = (messages, latestOwnMessageId) => {
  const ids = new Set();
  if (!latestOwnMessageId) return ids;
  for (let index = messages.length - 1; index >= 0; index--) {
    const value = messages[index]?._id;
    if (!value) continue;
    const id = String(value);
    ids.add(id);
    if (id === latestOwnMessageId) return ids;
  }
  return new Set();
};

export const getSeenReaders = (receipts, seenMessageIds, currentUserId) => {
  if (!seenMessageIds.size || !receipts) return [];
  return Object.values(receipts).filter(receipt =>
    receipt?.userId &&
    receipt?.messageId &&
    String(receipt.userId) !== String(currentUserId) &&
    seenMessageIds.has(String(receipt.messageId))
  );
};
