import * as React from "react";
import { formatUtcDateTime } from "./shared";
import type { WebConversationMessage } from "./workspace-shell-model";

export const MESSAGE_GROUP_WINDOW_MS = 5 * 60 * 1000;

export interface ClientTimeContext {
  readonly timeZone: string;
  readonly isLocal: boolean;
  readonly nowIso: string | null;
}

export const DEFAULT_CLIENT_TIME_CONTEXT: ClientTimeContext = {
  timeZone: "UTC",
  isLocal: false,
  nowIso: null,
};

export interface FormattedMessageTimestamp {
  readonly label: string;
  readonly tooltip: string;
}

export type MessageFeedRow =
  | {
      readonly kind: "day_divider";
      readonly dayKey: string;
      readonly label: string;
    }
  | {
      readonly kind: "message";
      readonly message: WebConversationMessage;
      readonly grouped: boolean;
    };

function resolveBrowserTimeZone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof resolved === "string" && resolved.trim() !== "") {
      new Intl.DateTimeFormat("en-GB", { timeZone: resolved }).format(
        new Date(0),
      );
      return resolved;
    }
  } catch {
    return "UTC";
  }
  return "UTC";
}

export function useClientTimeContext(): ClientTimeContext {
  const [context, setContext] = React.useState<ClientTimeContext>(
    DEFAULT_CLIENT_TIME_CONTEXT,
  );

  React.useEffect(() => {
    setContext({
      timeZone: resolveBrowserTimeZone(),
      isLocal: true,
      nowIso: new Date().toISOString(),
    });
  }, []);

  return context;
}

export function useClientTimeZone(): string {
  return useClientTimeContext().timeZone;
}

export function getCalendarDayKey(
  isoString: string,
  timeZone: string,
): string | null {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone,
    }).formatToParts(date);
    let year = "";
    let month = "";
    let day = "";
    for (const part of parts) {
      if (part.type === "year") year = part.value;
      else if (part.type === "month") month = part.value;
      else if (part.type === "day") day = part.value;
    }
    if (year === "" || month === "" || day === "") return null;
    return `${year}-${month}-${day}`;
  } catch {
    return null;
  }
}

function previousCalendarDayKey(dayKey: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const prev = new Date(Date.UTC(year, month - 1, day - 1));
  if (Number.isNaN(prev.getTime())) return null;
  const y = String(prev.getUTCFullYear()).padStart(4, "0");
  const m = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const d = String(prev.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDayDividerLabel(
  isoString: string,
  context: ClientTimeContext,
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const dayKey = getCalendarDayKey(isoString, context.timeZone);
  if (dayKey !== null && context.nowIso !== null) {
    const todayKey = getCalendarDayKey(context.nowIso, context.timeZone);
    if (todayKey !== null) {
      if (dayKey === todayKey) return "Today";
      if (dayKey === previousCalendarDayKey(todayKey)) return "Yesterday";
    }
  }
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: context.timeZone,
    }).format(date);
  } catch {
    return formatUtcDateTime(isoString);
  }
}

export function formatMessageTimestamp(
  isoString: string,
  context: ClientTimeContext,
): FormattedMessageTimestamp {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return { label: isoString, tooltip: isoString };
  }
  const tooltip = `${formatUtcDateTime(isoString)} UTC`;
  try {
    const timeText = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: context.timeZone,
      hour12: false,
    }).format(date);
    return {
      label: context.isLocal ? timeText : `${timeText} UTC`,
      tooltip,
    };
  } catch {
    return { label: tooltip, tooltip };
  }
}

function hasRedactedBlock(message: WebConversationMessage): boolean {
  return (
    message.status === "redacted" ||
    message.blocks.some((block) => block.type === "redacted")
  );
}

export function canGroupFeedMessages(
  previous: WebConversationMessage,
  current: WebConversationMessage,
  timeZone: string,
): boolean {
  if (previous.status !== "live" || current.status !== "live") return false;
  if (hasRedactedBlock(previous) || hasRedactedBlock(current)) return false;
  if (previous.broadcastToChannel || current.broadcastToChannel) return false;
  if (previous.replyCount > 0) return false;
  if (previous.threadRootMessageId !== current.threadRootMessageId) {
    return false;
  }
  if (previous.senderParticipantId !== current.senderParticipantId) {
    return false;
  }
  if ((previous.senderKind ?? "human") !== (current.senderKind ?? "human")) {
    return false;
  }
  if (
    (previous.senderPrimaryProvider ?? null) !==
    (current.senderPrimaryProvider ?? null)
  ) {
    return false;
  }
  if ((previous.senderHarness ?? null) !== (current.senderHarness ?? null)) {
    return false;
  }

  const previousMs = Date.parse(previous.postedAt);
  const currentMs = Date.parse(current.postedAt);
  if (!Number.isFinite(previousMs) || !Number.isFinite(currentMs)) {
    return false;
  }
  const delta = currentMs - previousMs;
  if (delta < 0 || delta > MESSAGE_GROUP_WINDOW_MS) return false;

  const previousDay = getCalendarDayKey(previous.postedAt, timeZone);
  const currentDay = getCalendarDayKey(current.postedAt, timeZone);
  if (previousDay === null || currentDay === null) return false;
  return previousDay === currentDay;
}

export function buildMessageFeedRows(
  messages: readonly WebConversationMessage[],
  context: ClientTimeContext,
  options?: { readonly includeDayDividers?: boolean | undefined },
): readonly MessageFeedRow[] {
  const includeDayDividers = options?.includeDayDividers ?? true;
  const rows: MessageFeedRow[] = [];
  let lastDayKey: string | null = null;
  let previousMessage: WebConversationMessage | null = null;

  for (const message of messages) {
    const dayKey = getCalendarDayKey(message.postedAt, context.timeZone);
    if (includeDayDividers && dayKey !== null && dayKey !== lastDayKey) {
      rows.push({
        kind: "day_divider",
        dayKey,
        label: formatDayDividerLabel(message.postedAt, context),
      });
      lastDayKey = dayKey;
    }
    const grouped =
      previousMessage !== null &&
      canGroupFeedMessages(previousMessage, message, context.timeZone);
    rows.push({
      kind: "message",
      message,
      grouped,
    });
    previousMessage = message;
  }

  return rows;
}
