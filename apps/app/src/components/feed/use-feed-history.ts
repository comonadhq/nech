"use client";

import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import {
  createFeedHistoryController,
  emptyFeedHistory,
  mergePaginatedItems,
  needsFeedHistorySync,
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
}: {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly refreshTick: number | undefined;
}): FeedHistory {
  const conversation = activeConversationIdOf(view) ?? "";
  const headCursorRef = React.useRef<string | null>(view.nextBeforeSequence);
  headCursorRef.current = view.nextBeforeSequence;
  const refreshTickRef = React.useRef<number>(refreshTick ?? 0);
  refreshTickRef.current = refreshTick ?? 0;
  const lastRefreshRef = React.useRef<{
    headCursor: string | null;
    refreshTick: number;
  }>({
    headCursor: view.nextBeforeSequence,
    refreshTick: refreshTick ?? 0,
  });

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
  const lastAutoAnchorSyncRef = React.useRef<{
    head: string | null;
    anchor: string | null;
    pages: number;
  } | null>(null);
  React.useEffect(() => {
    if (mountedConversationRef.current !== conversation) {
      mountedConversationRef.current = conversation;
      controller.reset(conversation);
      lastAutoAnchorSyncRef.current = null;
      lastRefreshRef.current = {
        headCursor: headCursorRef.current,
        refreshTick: refreshTickRef.current,
      };
    }
    return () => controller.cancel();
  }, [controller, conversation]);

  const [head, setHead] = React.useState(view.messages);
  const [leftHead, setLeftHead] = React.useState<
    readonly WebConversationMessage[]
  >([]);
  if (head !== view.messages) {
    const kept = new Set(view.messages.map((message) => message.id));
    setHead(view.messages);
    setLeftHead(
      mergePaginatedItems(
        leftHead,
        head.filter((message) => !kept.has(message.id)),
        (item) => item.id,
      ),
    );
  }
  const { history, loading, error } = feedState;
  const older = history.conversationId === conversation ? history.items : [];
  const hasLeftHeadLoaded = leftHead.every((message) =>
    older.some((item) => item.id === message.id),
  );
  if (leftHead.length > 0 && hasLeftHeadLoaded) setLeftHead([]);
  const oldestLeftId = leftHead[0]?.id;

  React.useEffect(() => {
    if (oldestLeftId === undefined) return;
    void controller.sync(conversation, headCursorRef.current, oldestLeftId);
  }, [controller, conversation, oldestLeftId]);

  React.useEffect(() => {
    const nextTick = refreshTick ?? 0;
    const prev = lastRefreshRef.current;
    lastRefreshRef.current = {
      headCursor: view.nextBeforeSequence,
      refreshTick: nextTick,
    };
    const refreshChanged =
      prev.headCursor !== view.nextBeforeSequence ||
      prev.refreshTick !== nextTick;
    const anchorDrifted = needsFeedHistorySync(
      feedState.history,
      conversation,
      view.nextBeforeSequence,
    );
    if (!refreshChanged && !anchorDrifted) {
      return;
    }
    if (!refreshChanged && anchorDrifted) {
      const attempt = lastAutoAnchorSyncRef.current;
      if (
        attempt !== null &&
        attempt.head === view.nextBeforeSequence &&
        attempt.anchor === feedState.history.anchorHeadCursor &&
        attempt.pages === feedState.history.pagesLoaded
      ) {
        return;
      }
      lastAutoAnchorSyncRef.current = {
        head: view.nextBeforeSequence,
        anchor: feedState.history.anchorHeadCursor,
        pages: feedState.history.pagesLoaded,
      };
    } else {
      lastAutoAnchorSyncRef.current = null;
    }
    void controller.sync(conversation, view.nextBeforeSequence);
  }, [
    controller,
    conversation,
    view.nextBeforeSequence,
    refreshTick,
    feedState.history,
  ]);

  const refreshLoadedHistory = React.useCallback(async () => {
    await controller.sync(conversation, headCursorRef.current);
  }, [controller, conversation]);

  useWorkspaceEvent(["shell"], () => {
    void refreshLoadedHistory();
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
    void controller.loadOlder(conversation, headCursorRef.current);
  }, [controller, conversation]);

  return {
    messages: orderedMessages,
    hasOlder: cursor !== null,
    pagesLoaded: history.pagesLoaded,
    loading,
    error,
    loadOlder,
    refresh: refreshLoadedHistory,
  };
}
