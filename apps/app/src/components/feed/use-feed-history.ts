"use client";

import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import {
  createFeedHistoryController,
  emptyFeedHistory,
  mergePaginatedItems,
  resolveFeedHistoryCursor,
  type FeedHistoryViewState,
} from "../../lib/list-sync";
import { parseListMessagesResponse } from "../../lib/m5-client-model";
import { orderBySequence } from "../../lib/message-feed-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import {
  activeConversationIdOf,
  type WebConversationMessage,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { useWorkspaceEvent } from "../workspace-chrome";

const HISTORY_PAGE_LIMIT = "100";

export interface FeedHistory {
  readonly messages: readonly WebConversationMessage[];
  readonly hasOlder: boolean;
  readonly pagesLoaded: number;
  readonly loading: boolean;
  readonly error: string;
  readonly loadOlder: () => void;
  readonly refresh: () => Promise<void>;
}

export function useFeedHistory({
  workspaceSlug,
  view,
  refreshTick,
  isSeeking,
  isAtEnd,
}: {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly refreshTick: number | undefined;
  readonly isSeeking: boolean;
  readonly isAtEnd: boolean;
}): FeedHistory {
  const conversation = activeConversationIdOf(view) ?? "";
  const headCursorRef = React.useRef<string | null>(view.nextBeforeSequence);
  headCursorRef.current = view.nextBeforeSequence;
  const fetchHistoryPage = React.useCallback(
    async (
      targetConversation: string,
      beforeSequence: string,
      signal: AbortSignal,
    ): Promise<
      | {
          readonly ok: true;
          readonly messages: readonly WebConversationMessage[];
          readonly nextBeforeSequence: string | null;
        }
      | { readonly ok: false; readonly error: string }
    > => {
      try {
        const response = await fetch(
          "/api/workspaces/" +
            workspaceSlug +
            "/messages?" +
            new URLSearchParams({
              conversationId: targetConversation,
              beforeSequence,
              limit: HISTORY_PAGE_LIMIT,
            }),
          {
            signal,
            headers: { [EXPECTED_WORKSPACE_ID_HEADER]: view.workspace.id },
          },
        );
        const raw = await readJsonSafe(response);
        const page = parseListMessagesResponse(raw);
        if (!response.ok || !page) {
          return {
            ok: false,
            error: readApiError(raw, "Unable to load older threads."),
          };
        }
        return {
          ok: true,
          messages: page.messages,
          nextBeforeSequence: page.nextBeforeSequence,
        };
      } catch {
        return { ok: false, error: "Unable to load older threads." };
      }
    },
    [workspaceSlug, view.workspace.id],
  );
  const fetchHistoryPageRef = React.useRef(fetchHistoryPage);
  fetchHistoryPageRef.current = fetchHistoryPage;

  const [feedState, setFeedState] = React.useState<
    FeedHistoryViewState<WebConversationMessage>
  >(() => ({
    history: emptyFeedHistory<WebConversationMessage>(conversation),
    loading: false,
    error: "",
  }));
  const [controller] = React.useState(() =>
    createFeedHistoryController<WebConversationMessage>({
      initialConversationId: conversation,
      fetchPage: (targetConversation, beforeSequence, signal) =>
        fetchHistoryPageRef.current(targetConversation, beforeSequence, signal),
      getKey: (item) => item.id,
      onChange: setFeedState,
    }),
  );

  const mountedConversationRef = React.useRef(conversation);
  const hasLoadedAtEndRef = React.useRef(false);
  React.useEffect(() => {
    if (mountedConversationRef.current !== conversation) {
      mountedConversationRef.current = conversation;
      hasLoadedAtEndRef.current = false;
      controller.reset(conversation);
    }
    return () => controller.cancel();
  }, [controller, conversation]);

  const [head, setHead] = React.useState(view.messages);
  const [leftHead, setLeftHead] = React.useState<
    readonly WebConversationMessage[]
  >([]);
  const [gapCount, setGapCount] = React.useState(0);
  if (head !== view.messages) {
    const kept = new Set(view.messages.map((message) => message.id));
    const left = head.filter((message) => !kept.has(message.id));
    setHead(view.messages);
    setLeftHead(mergePaginatedItems(leftHead, left, (item) => item.id));
    if (left.length > 0 && left.length === head.length)
      setGapCount(gapCount + 1);
  }
  const { history, loading, error } = feedState;
  const older = history.conversationId === conversation ? history.items : [];
  const hasLeftHeadLoaded = leftHead.every((message) =>
    older.some((item) => item.id === message.id),
  );
  if (leftHead.length > 0 && hasLeftHeadLoaded) setLeftHead([]);
  const oldestLeftIdRef = React.useRef<string | undefined>(undefined);
  oldestLeftIdRef.current = leftHead[0]?.id;

  const isSeekingRef = React.useRef(isSeeking);
  isSeekingRef.current = isSeeking;
  const isSyncDueRef = React.useRef(false);
  const isOlderDueRef = React.useRef(false);
  const isRunningRef = React.useRef(false);
  const [isOlderQueued, setIsOlderQueued] = React.useState(false);
  const runDue = React.useCallback(async (): Promise<void> => {
    if (isRunningRef.current) return;
    isRunningRef.current = true;
    try {
      while (
        isOlderDueRef.current ||
        (isSyncDueRef.current && !isSeekingRef.current)
      ) {
        if (isOlderDueRef.current) {
          isOlderDueRef.current = false;
          await controller.loadOlder(conversation, headCursorRef.current);
          setIsOlderQueued(false);
          continue;
        }
        isSyncDueRef.current = false;
        await controller.sync(
          conversation,
          headCursorRef.current,
          oldestLeftIdRef.current,
        );
        if (controller.getState().error !== "") {
          isSyncDueRef.current = true;
          return;
        }
      }
    } finally {
      isRunningRef.current = false;
    }
  }, [controller, conversation]);
  const syncHistory = React.useCallback(async (): Promise<void> => {
    isSyncDueRef.current = true;
    await runDue();
  }, [runDue]);

  React.useEffect(() => {
    if (!isSeeking && isSyncDueRef.current) void runDue();
  }, [isSeeking, runDue, view.messages]);

  const syncedForRef = React.useRef({ refreshTick, gapCount });
  React.useEffect(() => {
    const synced = syncedForRef.current;
    if (synced.refreshTick === refreshTick && synced.gapCount === gapCount)
      return;
    syncedForRef.current = { refreshTick, gapCount };
    void syncHistory();
  }, [refreshTick, gapCount, syncHistory]);

  const hasKeptOlder = leftHead.length > 0 || history.pagesLoaded > 0;
  React.useEffect(() => {
    if (!isAtEnd) hasLoadedAtEndRef.current = false;
    if (!isAtEnd || isSeeking || !hasKeptOlder || hasLoadedAtEndRef.current)
      return;
    isSyncDueRef.current = false;
    setLeftHead([]);
    controller.reset(conversation);
  }, [controller, conversation, hasKeptOlder, isAtEnd, isSeeking]);

  useWorkspaceEvent(["history"], () => void syncHistory(), {
    conversationId: conversation,
  });

  const cursor = resolveFeedHistoryCursor(
    history,
    conversation,
    view.nextBeforeSequence,
  );
  const orderedMessages = orderBySequence(
    mergePaginatedItems(
      mergePaginatedItems(leftHead, older, (item) => item.id),
      view.messages,
      (item) => item.id,
    ),
  );
  const loadOlder = React.useCallback((): void => {
    hasLoadedAtEndRef.current = isAtEnd;
    isOlderDueRef.current = true;
    setIsOlderQueued(true);
    void runDue();
  }, [isAtEnd, runDue]);

  return {
    messages: orderedMessages,
    hasOlder: cursor !== null,
    pagesLoaded: history.pagesLoaded,
    loading: loading || isOlderQueued,
    error,
    loadOlder,
    refresh: syncHistory,
  };
}
