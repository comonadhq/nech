"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import {
  EMPTY_UNREAD,
  groupUnreadThreads,
  isBehindListEnd,
  isInFeed,
  resolveNewLine,
  resolveReadPosition,
  resolveUnreadNotice,
  unseenIn,
  type UnreadMessage,
  type UnreadMessages,
  type UnreadNotice,
  type UnreadThread,
} from "../../lib/read-position";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { parseMarkConversationReadResponse } from "../../lib/workspace-shell-model";
import type { MessageView } from "./use-message-scroll";

const SAVE_DELAY_MS = 500;
const RETRY_DELAY_MS = 10_000;

export interface Reading {
  readonly newLine: UnreadMessage | null;
  readonly unseen: readonly UnreadMessage[];
  readonly unreadThreads: ReadonlyMap<string, UnreadThread>;
  readonly notice: UnreadNotice;
  readonly view: MessageView;
  readonly seek: { readonly target: UnreadMessage | null } | null;
  readonly isMarking: boolean;
  readonly markError: string | null;
  readonly isUnseen: (messageId: string, sequence: string) => boolean;
  readonly reportSeen: (messageIds: readonly string[]) => void;
  readonly reportView: (view: MessageView) => void;
  readonly goToUnread: () => void;
  readonly markAllRead: () => void;
}

type SaveOutcome =
  | { readonly kind: "saved" }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly isPermanent: boolean;
    }
  | { readonly kind: "signed-out" };

async function savePosition(
  scope: {
    readonly workspaceId: string;
    readonly workspaceSlug: string;
    readonly conversationId: string;
  },
  lastReadSequence: string,
): Promise<SaveOutcome> {
  try {
    const response = await fetch(
      `/api/workspaces/${encodeURIComponent(scope.workspaceSlug)}/conversations/read`,
      {
        method: "POST",
        keepalive: true,
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          [EXPECTED_WORKSPACE_ID_HEADER]: scope.workspaceId,
        },
        body: JSON.stringify({
          conversationId: scope.conversationId,
          lastReadSequence,
        }),
      },
    );
    if (response.status === 401) return { kind: "signed-out" };
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      return {
        kind: "failed",
        reason: readApiError(payload, "Unable to mark as read."),
        isPermanent:
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429,
      };
    }
    return parseMarkConversationReadResponse(payload) === undefined
      ? {
          kind: "failed",
          reason: "Received an invalid mark-read confirmation.",
          isPermanent: false,
        }
      : { kind: "saved" };
  } catch {
    return {
      kind: "failed",
      reason: "Network error while marking conversation read.",
      isPermanent: false,
    };
  }
}

export function useReading({
  workspaceId,
  workspaceSlug,
  conversationId,
  lastReadSequence,
  snapshotSequence,
  unread = EMPTY_UNREAD,
  isFresh,
  isFeedShown,
  isLive,
  onSignedOut,
}: {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly conversationId: string | null;
  readonly lastReadSequence: string;
  readonly snapshotSequence: string;
  readonly unread?: UnreadMessages | undefined;
  readonly isFresh: boolean;
  readonly isFeedShown: boolean;
  readonly isLive: boolean;
  readonly onSignedOut: () => void;
}): Reading {
  const queryClient = useQueryClient();
  const [seen, setSeen] = React.useState<ReadonlySet<string>>(new Set());
  const [view, setView] = React.useState<MessageView>({
    isAtEnd: false,
    firstVisibleSequence: null,
  });
  const unseen = React.useMemo(() => unseenIn(unread, seen), [unread, seen]);
  const [newLine, setNewLine] = React.useState(() =>
    resolveNewLine({ current: null, unseen, reader: "opens" }),
  );
  const [seek, setSeek] = React.useState<Reading["seek"]>(null);
  const newLineRef = React.useRef(newLine);
  newLineRef.current = newLine;
  const [isMarking, setIsMarking] = React.useState(false);
  const [markError, setMarkError] = React.useState<string | null>(null);
  const savedRef = React.useRef(BigInt(lastReadSequence));
  const hasOpenedRef = React.useRef(false);
  const isClosedRef = React.useRef(false);
  const isLiveRef = React.useRef(isLive);
  isLiveRef.current = isLive;
  const signedOutRef = React.useRef(onSignedOut);
  signedOutRef.current = onSignedOut;

  const position = React.useMemo(
    () =>
      resolveReadPosition({ lastReadSequence, snapshotSequence, unread, seen }),
    [lastReadSequence, snapshotSequence, unread, seen],
  );
  const wanted = position.kind === "advance" ? position.sequence : null;

  React.useEffect(() => {
    const isAway = document.visibilityState === "hidden" || !isFeedShown;
    const reader = isAway
      ? "away"
      : view.isAtEnd && hasOpenedRef.current
        ? "follows"
        : "reads";
    const isFirstFresh = isFresh && !hasOpenedRef.current;
    if (isFresh) hasOpenedRef.current = true;
    const line = newLineRef.current;
    const wasReadBefore =
      isFirstFresh &&
      line !== null &&
      !seen.has(line.messageId) &&
      BigInt(line.sequence) <= BigInt(lastReadSequence);
    if (wasReadBefore) setSeek({ target: unseen.find(isInFeed) ?? null });
    setNewLine((current) =>
      resolveNewLine({
        current: wasReadBefore ? null : current,
        unseen,
        reader,
      }),
    );
  }, [isFeedShown, isFresh, lastReadSequence, seen, unseen, view.isAtEnd]);

  const reportSeen = React.useCallback((messageIds: readonly string[]) => {
    setSeen((known) => new Set([...known, ...messageIds]));
  }, []);
  const unreadRef = React.useRef(unread);
  unreadRef.current = unread;

  const save = React.useCallback(
    async (sequence: string): Promise<SaveOutcome> => {
      if (conversationId === null) return { kind: "saved" };
      const before = savedRef.current;
      savedRef.current = BigInt(sequence);
      const outcome = await savePosition(
        { workspaceId, workspaceSlug, conversationId },
        sequence,
      );
      switch (outcome.kind) {
        case "saved":
          setMarkError(null);
          reportSeen(
            unreadRef.current.messages
              .filter((message) => BigInt(message.sequence) <= BigInt(sequence))
              .map((message) => message.messageId),
          );
          if (!isLiveRef.current)
            await queryClient.invalidateQueries({
              queryKey: ["workspace-shell", workspaceId],
            });
          break;
        case "failed":
          if (savedRef.current === BigInt(sequence)) savedRef.current = before;
          break;
        case "signed-out":
          signedOutRef.current();
          break;
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
      return outcome;
    },
    [conversationId, queryClient, reportSeen, workspaceId, workspaceSlug],
  );

  const wantedRef = React.useRef(wanted);
  wantedRef.current = wanted;
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveSoon = React.useCallback(
    (delay: number): void => {
      if (timerRef.current !== null || isClosedRef.current) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const latest = wantedRef.current;
        if (latest === null || BigInt(latest) <= savedRef.current) return;
        void save(latest).then((outcome) => {
          if (outcome.kind === "failed" && !outcome.isPermanent)
            saveSoon(RETRY_DELAY_MS);
        });
      }, delay);
    },
    [save],
  );
  React.useEffect(() => {
    if (wanted !== null && BigInt(wanted) > savedRef.current)
      saveSoon(SAVE_DELAY_MS);
  }, [wanted, saveSoon]);

  React.useEffect(() => {
    const saveNow = (): void => {
      const latest = wantedRef.current;
      if (latest !== null && BigInt(latest) > savedRef.current)
        void save(latest);
    };
    const handleVisibility = (): void => {
      if (document.visibilityState === "hidden") saveNow();
    };
    isClosedRef.current = false;
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      isClosedRef.current = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
      saveNow();
    };
  }, [save]);

  const reportView = React.useCallback((next: MessageView) => {
    setView((known) =>
      known.isAtEnd === next.isAtEnd &&
      known.firstVisibleSequence === next.firstVisibleSequence
        ? known
        : next,
    );
  }, []);
  const unseenIds = React.useMemo(
    () => new Set(unseen.map((message) => message.messageId)),
    [unseen],
  );
  const notice = React.useMemo(
    () => resolveUnreadNotice(unseen, view.firstVisibleSequence),
    [unseen, view.firstVisibleSequence],
  );

  return {
    newLine,
    unseen,
    unreadThreads: React.useMemo(() => groupUnreadThreads(unseen), [unseen]),
    notice,
    view,
    seek,
    isMarking,
    markError,
    isUnseen: React.useCallback(
      (id: string, sequence: string) =>
        unseenIds.has(id) ||
        (!seen.has(id) && isBehindListEnd(unread, sequence)),
      [seen, unread, unseenIds],
    ),
    reportSeen,
    reportView,
    goToUnread: () => {
      const target =
        notice.kind === "above"
          ? unseen.find((message) => message.messageId === notice.messageId)
          : undefined;
      if (target !== undefined) setSeek({ target });
    },
    markAllRead: () => {
      if (isMarking) return;
      setIsMarking(true);
      setMarkError(null);
      void save(snapshotSequence).then((outcome) => {
        setIsMarking(false);
        if (outcome.kind === "failed") setMarkError(outcome.reason);
      });
    },
  };
}
