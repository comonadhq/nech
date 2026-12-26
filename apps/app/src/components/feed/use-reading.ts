"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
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
import {
  createPositionSaver,
  type SaveOutcome,
} from "../../lib/position-saver";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { tabPerson } from "../../lib/tab-person";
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

async function savePosition(
  scope: {
    readonly workspaceId: string;
    readonly workspaceSlug: string;
    readonly conversationId: string;
  },
  lastReadSequence: string,
): Promise<SaveOutcome> {
  try {
    const response = await fetchWorkspaceApi(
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
  loadedCount,
  refresh,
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
  readonly loadedCount: number;
  readonly refresh: () => void;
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
  const hasOpenedRef = React.useRef(false);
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

  const [wasFeedShown, setWasFeedShown] = React.useState(isFeedShown);
  const [lastReturn, setLastReturn] = React.useState<{
    readonly atCount: number;
    readonly outdatedLine: { readonly messageId: string | null } | null;
  } | null>(null);
  if (wasFeedShown !== isFeedShown) {
    setWasFeedShown(isFeedShown);
    if (isFeedShown) {
      const messageId = newLine?.messageId ?? null;
      const isOutdated = !unseen.some((item) => item.messageId === messageId);
      setLastReturn({
        atCount: loadedCount,
        outdatedLine: isOutdated ? { messageId } : null,
      });
    }
  }
  const isCatchingUp = lastReturn !== null && loadedCount <= lastReturn.atCount;
  const refreshRef = React.useRef(refresh);
  refreshRef.current = refresh;
  React.useEffect(() => {
    if (lastReturn !== null) refreshRef.current();
  }, [lastReturn]);

  const wasCatchingUpRef = React.useRef(false);
  React.useEffect(() => {
    const line = newLineRef.current;
    const isReturning = isCatchingUp || wasCatchingUpRef.current;
    wasCatchingUpRef.current = isCatchingUp;
    const outdatedLine = lastReturn?.outdatedLine ?? null;
    const hasOutdatedLine =
      outdatedLine !== null &&
      outdatedLine.messageId === (line?.messageId ?? null);
    const isAway =
      document.visibilityState === "hidden" ||
      !isFeedShown ||
      (isReturning && hasOutdatedLine);
    const reader = isAway
      ? "away"
      : view.isAtEnd && hasOpenedRef.current && !isReturning
        ? "follows"
        : "reads";
    const isFirstFresh = isFresh && !hasOpenedRef.current;
    if (isFresh) hasOpenedRef.current = true;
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
  }, [
    isCatchingUp,
    isFeedShown,
    isFresh,
    lastReadSequence,
    lastReturn,
    seen,
    unseen,
    view.isAtEnd,
  ]);

  const reportSeen = React.useCallback((messageIds: readonly string[]) => {
    setSeen((known) => new Set([...known, ...messageIds]));
  }, []);
  const unreadRef = React.useRef(unread);
  unreadRef.current = unread;

  const sendPosition = async (sequence: bigint): Promise<SaveOutcome> => {
    if (conversationId === null) return { kind: "saved" };
    if (tabPerson.isLeaving())
      return { kind: "failed", reason: "You signed out.", isPermanent: true };
    const outcome = await savePosition(
      { workspaceId, workspaceSlug, conversationId },
      sequence.toString(),
    );
    if (outcome.kind === "signed-out") signedOutRef.current();
    if (outcome.kind !== "saved") return outcome;
    setMarkError(null);
    reportSeen(
      unreadRef.current.messages
        .filter((message) => BigInt(message.sequence) <= sequence)
        .map((message) => message.messageId),
    );
    if (!isLiveRef.current)
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceId],
      });
    return outcome;
  };
  const sendPositionRef = React.useRef(sendPosition);
  sendPositionRef.current = sendPosition;
  const [saver] = React.useState(() =>
    createPositionSaver({
      confirmed: BigInt(lastReadSequence),
      send: (sequence) => sendPositionRef.current(sequence),
      saveDelayMs: SAVE_DELAY_MS,
      retryDelayMs: RETRY_DELAY_MS,
    }),
  );
  React.useEffect(() => {
    saver.want(wanted === null ? null : BigInt(wanted));
  }, [saver, wanted]);
  React.useEffect(() => {
    const handleVisibility = (): void => {
      if (document.visibilityState === "hidden") saver.saveNow();
    };
    saver.open();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      saver.close();
    };
  }, [saver]);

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
      void saver.save(BigInt(snapshotSequence)).then((outcome) => {
        setIsMarking(false);
        if (outcome.kind === "failed") setMarkError(outcome.reason);
      });
    },
  };
}
