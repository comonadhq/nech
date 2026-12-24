"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import {
  EMPTY_UNREAD,
  groupUnreadThreads,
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
  readonly seek: { readonly target: UnreadMessage } | null;
  readonly isMarking: boolean;
  readonly markError: string | null;
  readonly isUnseen: (messageId: string) => boolean;
  readonly reportSeen: (messageIds: readonly string[]) => void;
  readonly reportView: (view: MessageView) => void;
  readonly goToUnread: () => void;
  readonly markAllRead: () => void;
}

type SaveOutcome =
  | { readonly kind: "saved" }
  | { readonly kind: "failed"; readonly reason: string }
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
      };
    }
    return parseMarkConversationReadResponse(payload) === undefined
      ? {
          kind: "failed",
          reason: "Received an invalid mark-read confirmation.",
        }
      : { kind: "saved" };
  } catch {
    return {
      kind: "failed",
      reason: "Network error while marking conversation read.",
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
  onSignedOut,
}: {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly conversationId: string | null;
  readonly lastReadSequence: string;
  readonly snapshotSequence: string;
  readonly unread?: UnreadMessages | undefined;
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
  const [isMarking, setIsMarking] = React.useState(false);
  const [markError, setMarkError] = React.useState<string | null>(null);
  const [retryTick, setRetryTick] = React.useState(0);
  const savedRef = React.useRef(BigInt(lastReadSequence));
  const signedOutRef = React.useRef(onSignedOut);
  signedOutRef.current = onSignedOut;

  const position = React.useMemo(
    () =>
      resolveReadPosition({ lastReadSequence, snapshotSequence, unread, seen }),
    [lastReadSequence, snapshotSequence, unread, seen],
  );
  const wanted = position.kind === "advance" ? position.sequence : null;

  React.useEffect(() => {
    const reader =
      document.visibilityState === "hidden"
        ? "away"
        : view.isAtEnd
          ? "follows"
          : "reads";
    setNewLine((current) => resolveNewLine({ current, unseen, reader }));
  }, [unseen, view.isAtEnd]);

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
    [conversationId, queryClient, workspaceId, workspaceSlug],
  );

  React.useEffect(() => {
    if (wanted === null || BigInt(wanted) <= savedRef.current) return;
    const timer = setTimeout(() => {
      void save(wanted).then((outcome) => {
        if (outcome.kind === "failed")
          setTimeout(() => setRetryTick((tick) => tick + 1), RETRY_DELAY_MS);
      });
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [wanted, save, retryTick]);

  const wantedRef = React.useRef(wanted);
  wantedRef.current = wanted;
  React.useEffect(() => {
    const saveNow = (): void => {
      const latest = wantedRef.current;
      if (latest !== null && BigInt(latest) > savedRef.current)
        void save(latest);
    };
    const handleVisibility = (): void => {
      if (document.visibilityState === "hidden") saveNow();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      saveNow();
    };
  }, [save]);

  const reportSeen = React.useCallback((messageIds: readonly string[]) => {
    setSeen((known) => new Set([...known, ...messageIds]));
  }, []);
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
    isUnseen: React.useCallback((id: string) => unseenIds.has(id), [unseenIds]),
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
        if (outcome.kind === "saved")
          reportSeen(unread.messages.map((message) => message.messageId));
      });
    },
  };
}
