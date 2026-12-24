import * as React from "react";
import type { Outbox, OutboxEntry } from "./outbox";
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

export type LinedFeedRow = MessageFeedRow | { readonly kind: "new_line" };

export type PlacedFeedRow =
  LinedFeedRow | { readonly kind: "unsent"; readonly entry: OutboxEntry };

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

const MAX_MIDNIGHT_TIMER_MS = 60 * 60 * 1000;
const MIDNIGHT_BUFFER_MS = 250;

export function msUntilNextLocalMidnight(
  nowMs: number,
  timeZone: string,
): number {
  if (!Number.isFinite(nowMs)) return MAX_MIDNIGHT_TIMER_MS;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZone,
    }).formatToParts(new Date(nowMs));
    let hour = 0;
    let minute = 0;
    let second = 0;
    for (const part of parts) {
      if (part.type === "hour") hour = Number(part.value);
      else if (part.type === "minute") minute = Number(part.value);
      else if (part.type === "second") second = Number(part.value);
    }
    if (
      !Number.isFinite(hour) ||
      !Number.isFinite(minute) ||
      !Number.isFinite(second)
    ) {
      return MAX_MIDNIGHT_TIMER_MS;
    }
    const normalizedHour = hour === 24 ? 0 : hour;
    const msIntoSecond = ((nowMs % 1000) + 1000) % 1000;
    const elapsedTodayMs =
      ((normalizedHour * 60 + minute) * 60 + second) * 1000 + msIntoSecond;
    const remainingMs = 24 * 60 * 60 * 1000 - elapsedTodayMs;
    const targetMs = Math.max(1000, remainingMs + MIDNIGHT_BUFFER_MS);
    return Math.min(MAX_MIDNIGHT_TIMER_MS, targetMs);
  } catch {
    return MAX_MIDNIGHT_TIMER_MS;
  }
}

export function reconcileClientTimeContext(
  previous: ClientTimeContext,
  nowMs: number,
  timeZone: string,
): ClientTimeContext {
  const nextIso = new Date(nowMs).toISOString();
  if (
    previous.isLocal &&
    previous.timeZone === timeZone &&
    previous.nowIso !== null &&
    getCalendarDayKey(previous.nowIso, previous.timeZone) ===
      getCalendarDayKey(nextIso, timeZone)
  ) {
    return previous;
  }
  return {
    timeZone,
    isLocal: true,
    nowIso: nextIso,
  };
}

export function useClientTimeContext(
  refreshKey?: string | number | null,
): ClientTimeContext {
  const [context, setContext] = React.useState<ClientTimeContext>(
    DEFAULT_CLIENT_TIME_CONTEXT,
  );

  const syncNow = React.useCallback(() => {
    const tz = resolveBrowserTimeZone();
    const nowMs = Date.now();
    setContext((prev) => reconcileClientTimeContext(prev, nowMs, tz));
  }, []);

  React.useEffect(() => {
    syncNow();
  }, [syncNow, refreshKey]);

  React.useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const scheduleNext = (): void => {
      const tz = resolveBrowserTimeZone();
      const delayMs = msUntilNextLocalMidnight(Date.now(), tz);
      timerId = setTimeout(() => {
        syncNow();
        scheduleNext();
      }, delayMs);
    };
    scheduleNext();

    const handleVisibility = (): void => {
      if (
        typeof document === "undefined" ||
        document.visibilityState !== "hidden"
      ) {
        syncNow();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("focus", syncNow);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      if (timerId !== null) clearTimeout(timerId);
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", syncNow);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, [syncNow]);

  return context;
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
): readonly MessageFeedRow[] {
  const rows: MessageFeedRow[] = [];
  let lastDayKey: string | null = null;
  let previousMessage: WebConversationMessage | null = null;

  for (const message of messages) {
    const dayKey = getCalendarDayKey(message.postedAt, context.timeZone);
    if (dayKey !== null && dayKey !== lastDayKey) {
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

export function placeNewLine(
  rows: readonly MessageFeedRow[],
  newLineSequence: string | null,
): readonly LinedFeedRow[] {
  if (newLineSequence === null) return rows;
  const index = rows.findIndex(
    (row) =>
      row.kind === "message" &&
      BigInt(row.message.sequence) >= BigInt(newLineSequence),
  );
  const first = rows[index];
  if (first === undefined || first.kind !== "message") return rows;
  return [
    ...rows.slice(0, index),
    { kind: "new_line" },
    { ...first, grouped: false },
    ...rows.slice(index + 1),
  ];
}

export function placeUnsent(
  rows: readonly LinedFeedRow[],
  outbox: Outbox,
): readonly PlacedFeedRow[] {
  const shown = new Set(
    rows.map((row) => (row.kind === "message" ? row.message.id : null)),
  );
  const placed: PlacedFeedRow[] = [...rows];
  for (const entry of outbox) {
    if (entry.status.kind === "sent" && shown.has(entry.status.messageId)) {
      continue;
    }
    const after = BigInt(entry.afterSequence);
    const lastBefore = placed.findLastIndex(
      (row) =>
        row.kind === "unsent" ||
        (row.kind === "message" && BigInt(row.message.sequence) <= after),
    );
    placed.splice(lastBefore + 1, 0, { kind: "unsent", entry });
  }
  return placed;
}

export function orderBySequence(
  messages: readonly WebConversationMessage[],
): readonly WebConversationMessage[] {
  return messages.toSorted((left, right) => {
    const distance = BigInt(left.sequence) - BigInt(right.sequence);
    return distance < 0n ? -1 : distance > 0n ? 1 : 0;
  });
}
