"use client";

import { Alert, Button } from "@nech/ui";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../lib/active-workspace";
import {
  createFeedHistoryController,
  emptyFeedHistory,
  mergePaginatedItems,
  needsFeedHistorySync,
  resolveFeedHistoryCursor,
  type FeedHistoryViewState,
} from "../lib/list-sync";
import { parseListMessagesResponse } from "../lib/m5-client-model";
import {
  buildMessageFeedRows,
  useClientTimeContext,
} from "../lib/message-feed-model";
import { readApiError, readJsonSafe } from "../lib/shared";
import type {
  WebConversationMessage,
  WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { ArtefactAttachmentPicker } from "./feed/artefact-attachment-picker";
import { MessageCard } from "./feed/message-card";
import type { ActiveMemberOption } from "./message-composer";
import { useWorkspaceEvent } from "./workspace-chrome";

export { ArtefactAttachmentPicker, MessageCard };

export interface MessageFeedProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly activeLabel: string;
  readonly members: readonly ActiveMemberOption[];
  readonly activeThreadRootId?: string | null;
  readonly refreshTick?: number | undefined;
  readonly onOpenThread: (rootMessageId: string) => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onMutated: () => Promise<void>;
}

export function MessageFeed({
  workspaceSlug,
  view,
  activeLabel,
  members,
  activeThreadRootId = null,
  refreshTick,
  onOpenThread,
  onOpenRevisions,
  onMutated,
}: MessageFeedProps): React.JSX.Element {
  const conversation = view.messages[0]?.conversationId ?? "";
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
              limit: "50",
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

  const handleMutated = React.useCallback(async () => {
    await onMutated();
    if (refreshTick === undefined) {
      await refreshLoadedHistory();
    }
  }, [onMutated, refreshTick, refreshLoadedHistory]);

  useWorkspaceEvent(["shell"], () => {
    void refreshLoadedHistory();
  });

  const timeContext = useClientTimeContext();
  const { history, loading, error } = feedState;
  const older = history.conversationId === conversation ? history.items : [];
  const cursor = resolveFeedHistoryCursor(
    history,
    conversation,
    view.nextBeforeSequence,
  );
  async function loadOlder(): Promise<void> {
    await controller.loadOlder(conversation, view.nextBeforeSequence);
  }
  if (view.messages.length === 0) {
    return (
      <div className="mx-auto w-full max-w-4xl rounded-xl border border-dashed border-edge-strong bg-surface p-8 text-center">
        <h2 className="text-base font-semibold text-ink">
          Start the conversation in {activeLabel}
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Messages posted here are persisted atomically through the Nech API
          with monotonic sequence numbers.
        </p>
      </div>
    );
  }

  const orderedMessages = mergePaginatedItems(
    older,
    view.messages,
    (item) => item.id,
  );
  const feedRows = buildMessageFeedRows(orderedMessages, timeContext);

  return (
    <div className="w-full max-w-4xl">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {cursor ? (
        <div className="mb-3">
          <Button
            size="sm"
            variant="secondary"
            disabled={loading}
            onClick={() => void loadOlder()}
          >
            Load older threads
          </Button>
        </div>
      ) : null}
      <ol
        data-testid="message-feed"
        aria-label="Conversation messages"
        className="space-y-0.5"
      >
        {feedRows.map((row) => {
          switch (row.kind) {
            case "day_divider":
              return (
                <li
                  key={`day-${row.dayKey}`}
                  data-testid="feed-day-divider"
                  data-day-key={row.dayKey}
                  className="py-3 first:pt-1"
                >
                  <div
                    role="separator"
                    aria-label={row.label}
                    className="flex items-center gap-3"
                  >
                    <span aria-hidden="true" className="h-px flex-1 bg-edge" />
                    <span className="rounded-full border border-edge bg-surface px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                      {row.label}
                    </span>
                    <span aria-hidden="true" className="h-px flex-1 bg-edge" />
                  </div>
                </li>
              );
            case "message":
              return (
                <MessageCard
                  key={row.message.id}
                  workspaceSlug={workspaceSlug}
                  view={view}
                  message={row.message}
                  members={members}
                  activeThreadRootId={activeThreadRootId}
                  grouped={row.grouped}
                  timeContext={timeContext}
                  onOpenThread={onOpenThread}
                  onOpenRevisions={onOpenRevisions}
                  onMutated={handleMutated}
                />
              );
            default: {
              const unhandled: never = row;
              return unhandled;
            }
          }
        })}
      </ol>
    </div>
  );
}
