"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  Label,
  ScrollArea,
} from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Send, X } from "lucide-react";
import * as React from "react";
import {
  beginEphemeralMutation,
  cancelEphemeralMutation,
  consumeEphemeralMutation,
  EPHEMERAL_MUTATION_OPTIONS,
  initialEphemeralMutationState,
  settleEphemeralMutation,
  type EphemeralMutationState,
} from "../lib/ephemeral-mutation";
import {
  commitThreadRefreshProgress,
  initialThreadRefreshProgress,
  planThreadRefreshFetch,
  requestThreadDrain,
  type ThreadRefreshProgressState,
} from "../lib/list-sync";
import {
  createPendingSubmission,
  toRetrySendInput,
  type PendingSubmission,
} from "../lib/pending-send";
import {
  buildMessageFeedRows,
  useClientTimeContext,
} from "../lib/message-feed-model";
import { readApiError, readJsonSafe } from "../lib/shared";
import {
  parseListThreadMessagesResponse,
  parseSendMessageResponse,
  type WebListThreadMessagesResponse,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { ShareDialog } from "./contacts/share-dialog";
import { shareThreadFactsOf, shareThreadRootsOf } from "./contacts/share-model";
import { ThreadMemoryActions } from "./memory-client";
import { MessageComposer, type ActiveMemberOption } from "./message-composer";
import { FeedDayDivider } from "./feed/message-card-header";
import { MessageCard } from "./message-feed";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../lib/active-workspace";
import { useOptionalWorkspaceId, usePendingThreadReply } from "./providers";

function preferNewerThreadRoot(
  prev: WebListThreadMessagesResponse["root"],
  next: WebListThreadMessagesResponse["root"],
): WebListThreadMessagesResponse["root"] {
  if (prev.status === "deleted") return prev;
  if (next.status === "deleted") return next;
  return prev.revisionCount > next.revisionCount ? prev : next;
}

type ThreadPageFetchResult =
  | { readonly ok: true; readonly data: WebListThreadMessagesResponse }
  | { readonly ok: false; readonly error: string };

async function fetchThreadPage(params: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly threadRootMessageId: string;
  readonly afterSequence?: string | undefined;
  readonly signal: AbortSignal;
}): Promise<ThreadPageFetchResult> {
  const url = new URL(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/messages/thread`,
    window.location.origin,
  );
  url.searchParams.set("conversationId", params.conversationId);
  url.searchParams.set("threadRootMessageId", params.threadRootMessageId);
  url.searchParams.set("limit", "100");
  if (params.afterSequence !== undefined) {
    url.searchParams.set("afterSequence", params.afterSequence);
  }

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: params.signal,
    });
  } catch (err: unknown) {
    if (
      params.signal.aborted ||
      (err instanceof DOMException && err.name === "AbortError")
    ) {
      throw err;
    }
    return {
      ok: false,
      error:
        params.afterSequence !== undefined
          ? "Network error while loading more replies."
          : "Network error while loading thread.",
    };
  }

  if (params.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (response.status === 401) {
    window.location.assign("/login");
    return { ok: false, error: "Session expired." };
  }
  const payload = await readJsonSafe(response);
  if (params.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (!response.ok) {
    return {
      ok: false,
      error: readApiError(
        payload,
        params.afterSequence !== undefined
          ? "Unable to load more replies."
          : "Unable to load thread.",
      ),
    };
  }
  const parsed = parseListThreadMessagesResponse(payload);
  if (
    parsed === undefined ||
    parsed.root.conversationId !== params.conversationId ||
    parsed.root.id !== params.threadRootMessageId
  ) {
    return { ok: false, error: "Received an invalid thread response." };
  }
  return { ok: true, data: parsed };
}

export interface RetainedThreadSnapshot {
  readonly threadKey: string;
  readonly thread: WebListThreadMessagesResponse;
}

export function resolveDisplayedThread(params: {
  readonly liveThread: WebListThreadMessagesResponse | null;
  readonly retained: RetainedThreadSnapshot | null;
  readonly threadKey: string;
}): WebListThreadMessagesResponse | null {
  if (params.liveThread !== null) return params.liveThread;
  if (
    params.retained !== null &&
    params.retained.threadKey === params.threadKey
  ) {
    return params.retained.thread;
  }
  return null;
}

interface ThreadSnapshot {
  readonly thread: WebListThreadMessagesResponse;
  readonly pageError: string | null;
  readonly wasLoadingMore: boolean;
  readonly completedTick: number;
  readonly fulfilledDrainTicket: number;
}

type LoadMoreErrorOrigin =
  | { readonly kind: "none" }
  | { readonly kind: "snapshot" }
  | { readonly kind: "manual"; readonly failedCursor: string };

function isCursorPast(
  nextCursor: string | null,
  failedCursor: string,
): boolean {
  if (
    nextCursor === null ||
    !/^[1-9][0-9]*$/.test(nextCursor) ||
    !/^[1-9][0-9]*$/.test(failedCursor)
  ) {
    return false;
  }
  return BigInt(nextCursor) > BigInt(failedCursor);
}

function shouldClearLoadMoreError(
  origin: LoadMoreErrorOrigin,
  snapshot: ThreadSnapshot,
): boolean {
  switch (origin.kind) {
    case "none":
    case "snapshot":
      return true;
    case "manual":
      return (
        !snapshot.thread.hasMore ||
        snapshot.wasLoadingMore ||
        isCursorPast(snapshot.thread.nextAfterSequence, origin.failedCursor)
      );
    default: {
      const unreachable: never = origin;
      return unreachable;
    }
  }
}

interface ThreadDrawerProps {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly conversationId: string;
  readonly threadRootMessageId: string;
  readonly targetMessageId?: string | null;
  readonly refreshTick?: number;
  readonly isChannel: boolean;
  readonly isArchived: boolean;
  readonly isMobile?: boolean;
  readonly canManageChannel?: boolean;
  readonly channelName?: string | null;
  readonly members: readonly ActiveMemberOption[];
  readonly onClose: () => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onMutated: () => Promise<void>;
  readonly onLoadedSequencesChange?: (sequences: readonly string[]) => void;
}

export function ThreadDrawer({
  workspaceSlug,
  view,
  conversationId,
  threadRootMessageId,
  targetMessageId = null,
  refreshTick = 0,
  isChannel,
  isArchived,
  isMobile = false,
  canManageChannel = false,
  channelName = null,
  members,
  onClose,
  onOpenRevisions,
  onMutated,
  onLoadedSequencesChange,
}: ThreadDrawerProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const threadIdentityKey = `${workspaceSlug}:${conversationId}:${threadRootMessageId}`;
  const drawerRef = React.useRef<HTMLElement | null>(null);
  const loadMoreAbortRef = React.useRef<AbortController | null>(null);
  const loadMoreSeqRef = React.useRef(0);
  const loadingMoreRef = React.useRef<{ threadKey: string; active: boolean }>({
    threadKey: "",
    active: false,
  });
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [loadMoreError, setLoadMoreError] = React.useState<string | null>(null);
  const loadMoreErrorRef = React.useRef<string | null>(null);
  loadMoreErrorRef.current = loadMoreError;
  const loadMoreErrorOriginRef = React.useRef<LoadMoreErrorOrigin>({
    kind: "none",
  });

  const refreshProgressRef = React.useRef<{
    threadKey: string;
    state: ThreadRefreshProgressState;
  }>({
    threadKey: "",
    state: initialThreadRefreshProgress(),
  });
  const lastTargetAttemptRef = React.useRef<string | null>(null);
  const targetMessageIdRef = React.useRef<string | null>(targetMessageId);
  targetMessageIdRef.current = targetMessageId;
  const refreshTickRef = React.useRef(refreshTick);
  refreshTickRef.current = refreshTick;
  const refreshWaitersRef = React.useRef<
    Array<{ readonly targetTick: number; readonly resolve: () => void }>
  >([]);
  const threadRef = React.useRef<WebListThreadMessagesResponse | null>(null);
  const retainedThreadRef = React.useRef<RetainedThreadSnapshot | null>(null);
  const resetSendReplyRef = React.useRef<() => void>(() => undefined);

  const resolveRefreshWaiters = React.useCallback(
    (completedTick?: number): void => {
      if (completedTick === undefined) {
        const waiters = refreshWaitersRef.current.splice(0);
        for (const waiter of waiters) {
          waiter.resolve();
        }
        return;
      }
      const remaining: Array<{
        readonly targetTick: number;
        readonly resolve: () => void;
      }> = [];
      for (const waiter of refreshWaitersRef.current) {
        if (waiter.targetTick <= completedTick) {
          waiter.resolve();
        } else {
          remaining.push(waiter);
        }
      }
      refreshWaitersRef.current = remaining;
    },
    [],
  );

  React.useEffect(() => () => resolveRefreshWaiters(), [resolveRefreshWaiters]);

  const expectedWorkspaceId = useOptionalWorkspaceId();
  const { pendingReply, setPendingReply, clearAllPending } =
    usePendingThreadReply(
      expectedWorkspaceId ?? workspaceSlug,
      conversationId,
      threadRootMessageId,
    );
  const pendingReplyRef = React.useRef<PendingSubmission | null>(pendingReply);
  pendingReplyRef.current = pendingReply;

  const [replyText, setReplyText] = React.useState(
    () => pendingReply?.text ?? "",
  );
  const [broadcast, setBroadcast] = React.useState(
    () => pendingReply?.broadcastToChannel === true,
  );
  const [sendError, setSendError] = React.useState<string | null>(
    () => pendingReply?.errorMessage ?? null,
  );
  const replyAbortRef = React.useRef<AbortController | null>(null);
  const replySeqRef = React.useRef(0);
  const replySlotRef = React.useRef<
    EphemeralMutationState<{
      readonly submission: PendingSubmission;
      readonly submitThreadKey: string;
    }>
  >(initialEphemeralMutationState());

  React.useEffect(() => {
    replySeqRef.current += 1;
    replyAbortRef.current?.abort();
    const cancelled = cancelEphemeralMutation(replySlotRef.current);
    replySlotRef.current = cancelled.state;
    if (cancelled.shouldResetMutation) {
      resetSendReplyRef.current();
    }
    loadMoreSeqRef.current += 1;
    loadMoreAbortRef.current?.abort();
    if (
      retainedThreadRef.current !== null &&
      retainedThreadRef.current.threadKey !== threadIdentityKey
    ) {
      retainedThreadRef.current = null;
    }
    loadingMoreRef.current = { threadKey: threadIdentityKey, active: false };
    refreshProgressRef.current = {
      threadKey: threadIdentityKey,
      state: initialThreadRefreshProgress(),
    };
    lastTargetAttemptRef.current = null;
    const restored = pendingReplyRef.current;
    setLoadingMore(false);
    setLoadMoreError(null);
    loadMoreErrorOriginRef.current = { kind: "none" };
    setReplyText(restored?.text ?? "");
    setBroadcast(restored?.broadcastToChannel === true);
    setSendError(restored?.errorMessage ?? null);
    return () => {
      replySeqRef.current += 1;
      replyAbortRef.current?.abort();
      const cancelledOnCleanup = cancelEphemeralMutation(replySlotRef.current);
      replySlotRef.current = cancelledOnCleanup.state;
      if (cancelledOnCleanup.shouldResetMutation) {
        resetSendReplyRef.current();
      }
      loadMoreSeqRef.current += 1;
      loadMoreAbortRef.current?.abort();
      loadingMoreRef.current = { threadKey: "", active: false };
    };
  }, [workspaceSlug, conversationId, threadRootMessageId, threadIdentityKey]);

  const threadQueryKey = React.useMemo(
    () =>
      [
        "workspace-thread",
        workspaceSlug,
        conversationId,
        threadRootMessageId,
        refreshTick,
      ] as const,
    [workspaceSlug, conversationId, threadRootMessageId, refreshTick],
  );

  React.useEffect(() => {
    return () => {
      void queryClient.cancelQueries({ queryKey: threadQueryKey });
    };
  }, [queryClient, threadQueryKey]);

  const threadQuery = useQuery<ThreadSnapshot, Error>({
    queryKey: threadQueryKey,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    placeholderData: (previousData) =>
      previousData !== undefined &&
      previousData.thread.root.conversationId === conversationId &&
      previousData.thread.root.id === threadRootMessageId
        ? previousData
        : undefined,
    queryFn: async ({ signal }) => {
      const wasLoadingMore =
        loadingMoreRef.current.active &&
        loadingMoreRef.current.threadKey === threadIdentityKey;
      loadMoreSeqRef.current += 1;
      loadMoreAbortRef.current?.abort();
      loadingMoreRef.current = { threadKey: threadIdentityKey, active: false };
      setLoadingMore(false);
      if (wasLoadingMore) {
        setLoadMoreError(null);
        loadMoreErrorOriginRef.current = { kind: "none" };
      }

      const currentProgress =
        refreshProgressRef.current.threadKey === threadIdentityKey
          ? refreshProgressRef.current.state
          : initialThreadRefreshProgress();
      const currentLoaded =
        threadRef.current !== null &&
        threadRef.current.root.conversationId === conversationId &&
        threadRef.current.root.id === threadRootMessageId
          ? threadRef.current.replies.length
          : 0;
      const refreshPlan = planThreadRefreshFetch(currentProgress, {
        loadedCount: currentLoaded,
        wasLoadingMore,
      });
      refreshProgressRef.current = {
        threadKey: threadIdentityKey,
        state: refreshPlan.nextState,
      };
      const { targetLoadedCount, shouldDrainToTail, drainTicket } = refreshPlan;

      const wantedTargetId = targetMessageIdRef.current;
      lastTargetAttemptRef.current = wantedTargetId;

      const firstResult = await fetchThreadPage({
        workspaceSlug,
        conversationId,
        threadRootMessageId,
        signal,
      });
      if (!firstResult.ok) {
        throw new Error(firstResult.error);
      }

      const firstPage = firstResult.data;
      let latestRoot = firstPage.root;
      const merged = [...firstPage.replies];
      const seen = new Set(merged.map((reply) => reply.id));
      let hasMore = firstPage.hasMore;
      let nextAfterSequence = firstPage.nextAfterSequence;
      let pageError: string | null = null;

      const needsMoreReplies = (): boolean =>
        shouldDrainToTail ||
        merged.length < targetLoadedCount ||
        (wantedTargetId !== null &&
          latestRoot.id !== wantedTargetId &&
          !seen.has(wantedTargetId));

      if (hasMore && nextAfterSequence === null) {
        pageError = "Unable to load more replies.";
      }

      while (
        !signal.aborted &&
        pageError === null &&
        hasMore &&
        nextAfterSequence !== null &&
        needsMoreReplies()
      ) {
        const prevCursor = nextAfterSequence;
        const nextResult = await fetchThreadPage({
          workspaceSlug,
          conversationId,
          threadRootMessageId,
          afterSequence: nextAfterSequence,
          signal,
        });
        if (!nextResult.ok) {
          pageError = nextResult.error;
          break;
        }
        const nextPage = nextResult.data;
        if (
          nextPage.hasMore &&
          (nextPage.nextAfterSequence === null ||
            nextPage.nextAfterSequence === prevCursor)
        ) {
          pageError = "Unable to load more replies.";
          break;
        }
        latestRoot = preferNewerThreadRoot(latestRoot, nextPage.root);
        for (const reply of nextPage.replies) {
          if (!seen.has(reply.id)) {
            seen.add(reply.id);
            merged.push(reply);
          }
        }
        hasMore = nextPage.hasMore;
        nextAfterSequence = nextPage.nextAfterSequence;
      }

      if (signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const fulfilledDrainTicket =
        shouldDrainToTail && pageError === null && !hasMore ? drainTicket : 0;

      return {
        thread: {
          root: latestRoot,
          replies: merged,
          hasMore,
          nextAfterSequence,
        },
        pageError,
        wasLoadingMore,
        completedTick: refreshTick,
        fulfilledDrainTicket,
      };
    },
  });

  const snapshot = threadQuery.data;
  const liveThread =
    snapshot !== undefined &&
    snapshot.thread.root.conversationId === conversationId &&
    snapshot.thread.root.id === threadRootMessageId
      ? snapshot.thread
      : null;
  if (liveThread !== null) {
    retainedThreadRef.current = {
      threadKey: threadIdentityKey,
      thread: liveThread,
    };
  } else if (
    retainedThreadRef.current !== null &&
    retainedThreadRef.current.threadKey !== threadIdentityKey
  ) {
    retainedThreadRef.current = null;
  }
  const thread = resolveDisplayedThread({
    liveThread,
    retained: retainedThreadRef.current,
    threadKey: threadIdentityKey,
  });
  threadRef.current = thread;

  const loading = threadQuery.isFetching;
  const error =
    threadQuery.isError && !threadQuery.isFetching
      ? threadQuery.error.message
      : null;

  React.useEffect(() => {
    if (threadQuery.isFetching) return;
    if (threadQuery.isError) {
      setLoadMoreError(null);
      loadMoreErrorOriginRef.current = { kind: "none" };
      resolveRefreshWaiters(refreshTick);
      return;
    }
    const identityMatches =
      snapshot !== undefined &&
      snapshot.thread.root.conversationId === conversationId &&
      snapshot.thread.root.id === threadRootMessageId;
    if (
      snapshot !== undefined &&
      !threadQuery.isPlaceholderData &&
      snapshot.completedTick === refreshTick &&
      identityMatches
    ) {
      if (refreshProgressRef.current.threadKey === threadIdentityKey) {
        refreshProgressRef.current = {
          threadKey: threadIdentityKey,
          state: commitThreadRefreshProgress(refreshProgressRef.current.state, {
            activeTick: refreshTick,
            completedTick: snapshot.completedTick,
            isFetching: threadQuery.isFetching,
            isError: threadQuery.isError,
            isPlaceholderData: threadQuery.isPlaceholderData,
            identityMatches,
            mergedCount: snapshot.thread.replies.length,
            hasMore: snapshot.thread.hasMore,
            pageError: snapshot.pageError,
            fulfilledDrainTicket: snapshot.fulfilledDrainTicket,
          }),
        };
      }
      if (snapshot.pageError !== null) {
        loadMoreErrorRef.current = snapshot.pageError;
        loadMoreErrorOriginRef.current = { kind: "snapshot" };
        setLoadMoreError(snapshot.pageError);
      } else if (
        shouldClearLoadMoreError(loadMoreErrorOriginRef.current, snapshot)
      ) {
        loadMoreErrorRef.current = null;
        loadMoreErrorOriginRef.current = { kind: "none" };
        setLoadMoreError(null);
      }
      resolveRefreshWaiters(snapshot.completedTick);
    }
  }, [
    conversationId,
    threadIdentityKey,
    threadRootMessageId,
    threadQuery.isFetching,
    threadQuery.isError,
    threadQuery.isPlaceholderData,
    snapshot,
    refreshTick,
    resolveRefreshWaiters,
  ]);

  const loadMoreMutation = useMutation<void, Error, string>({
    mutationFn: async (afterSequence) => {
      loadMoreAbortRef.current?.abort();
      const controller = new AbortController();
      loadMoreAbortRef.current = controller;
      const reqSeq = ++loadMoreSeqRef.current;
      loadingMoreRef.current = { threadKey: threadIdentityKey, active: true };
      setLoadingMore(true);
      setLoadMoreError(null);
      loadMoreErrorOriginRef.current = { kind: "none" };

      try {
        const result = await fetchThreadPage({
          workspaceSlug,
          conversationId,
          threadRootMessageId,
          afterSequence,
          signal: controller.signal,
        });
        if (loadMoreSeqRef.current !== reqSeq) return;
        if (!result.ok) {
          loadMoreErrorOriginRef.current = {
            kind: "manual",
            failedCursor: afterSequence,
          };
          setLoadMoreError(result.error);
          return;
        }
        const parsed = result.data;
        if (
          parsed.hasMore &&
          (parsed.nextAfterSequence === null ||
            parsed.nextAfterSequence === afterSequence)
        ) {
          loadMoreErrorOriginRef.current = {
            kind: "manual",
            failedCursor: afterSequence,
          };
          setLoadMoreError("Unable to load more replies.");
          return;
        }
        queryClient.setQueryData<ThreadSnapshot>(threadQueryKey, (prev) => {
          const baseThread =
            prev?.thread ??
            (retainedThreadRef.current?.threadKey === threadIdentityKey
              ? retainedThreadRef.current.thread
              : null);
          if (baseThread === null) {
            threadRef.current = parsed;
            return {
              thread: parsed,
              pageError: null,
              wasLoadingMore: false,
              completedTick: refreshTick,
              fulfilledDrainTicket: 0,
            };
          }
          const seen = new Set(baseThread.replies.map((reply) => reply.id));
          const nextReplies = [...baseThread.replies];
          for (const reply of parsed.replies) {
            if (!seen.has(reply.id)) {
              seen.add(reply.id);
              nextReplies.push(reply);
            }
          }
          const nextThread: WebListThreadMessagesResponse = {
            root: preferNewerThreadRoot(baseThread.root, parsed.root),
            replies: nextReplies,
            hasMore: parsed.hasMore,
            nextAfterSequence: parsed.nextAfterSequence,
          };
          threadRef.current = nextThread;
          return {
            thread: nextThread,
            pageError: null,
            wasLoadingMore: prev?.wasLoadingMore ?? false,
            completedTick: prev?.completedTick ?? refreshTick,
            fulfilledDrainTicket: 0,
          };
        });
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (loadMoreSeqRef.current === reqSeq) {
          loadMoreErrorOriginRef.current = {
            kind: "manual",
            failedCursor: afterSequence,
          };
          setLoadMoreError("Network error while loading more replies.");
        }
      } finally {
        if (loadMoreSeqRef.current === reqSeq) {
          loadingMoreRef.current = {
            threadKey: threadIdentityKey,
            active: false,
          };
          setLoadingMore(false);
        }
      }
    },
  });

  function handleLoadMoreReplies(): void {
    if (
      loading ||
      loadingMore ||
      thread === null ||
      !thread.hasMore ||
      thread.nextAfterSequence === null
    ) {
      return;
    }
    loadMoreMutation.mutate(thread.nextAfterSequence);
  }

  React.useEffect(() => {
    if (loading || targetMessageId === null) return;
    if (
      (loadMoreErrorRef.current !== null ||
        (snapshot !== undefined && snapshot.pageError !== null)) &&
      lastTargetAttemptRef.current === targetMessageId
    ) {
      return;
    }
    const current = threadRef.current;
    if (
      current === null ||
      current.root.conversationId !== conversationId ||
      current.root.id !== threadRootMessageId ||
      current.root.id === targetMessageId ||
      current.replies.some((reply) => reply.id === targetMessageId) ||
      !current.hasMore ||
      current.nextAfterSequence === null
    ) {
      return;
    }
    lastTargetAttemptRef.current = targetMessageId;

    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    const reqSeq = ++loadMoreSeqRef.current;
    let active = true;
    loadingMoreRef.current = { threadKey: threadIdentityKey, active: true };
    setLoadingMore(true);
    setLoadMoreError(null);
    loadMoreErrorOriginRef.current = { kind: "none" };

    const reportTargetPageError = (message: string): void => {
      loadMoreErrorRef.current = message;
      loadMoreErrorOriginRef.current = { kind: "snapshot" };
      setLoadMoreError(message);
      queryClient.setQueryData<ThreadSnapshot>(threadQueryKey, (prev) =>
        prev === undefined ? prev : { ...prev, pageError: message },
      );
    };

    void (async () => {
      try {
        let latestRoot = current.root;
        const merged = [...current.replies];
        const seen = new Set(merged.map((reply) => reply.id));
        let hasMore = current.hasMore;
        let nextAfterSequence: string | null = current.nextAfterSequence;

        while (
          active &&
          loadMoreSeqRef.current === reqSeq &&
          hasMore &&
          nextAfterSequence !== null &&
          latestRoot.id !== targetMessageId &&
          !seen.has(targetMessageId)
        ) {
          const prevCursor = nextAfterSequence;
          const result = await fetchThreadPage({
            workspaceSlug,
            conversationId,
            threadRootMessageId,
            afterSequence: nextAfterSequence,
            signal: controller.signal,
          });
          if (!active || loadMoreSeqRef.current !== reqSeq) return;
          if (!result.ok) {
            reportTargetPageError(result.error);
            return;
          }
          const parsed = result.data;
          if (
            parsed.hasMore &&
            (parsed.nextAfterSequence === null ||
              parsed.nextAfterSequence === prevCursor)
          ) {
            reportTargetPageError("Unable to load more replies.");
            break;
          }
          latestRoot = preferNewerThreadRoot(latestRoot, parsed.root);
          for (const reply of parsed.replies) {
            if (!seen.has(reply.id)) {
              seen.add(reply.id);
              merged.push(reply);
            }
          }
          hasMore = parsed.hasMore;
          nextAfterSequence = parsed.nextAfterSequence;
          queryClient.setQueryData<ThreadSnapshot>(threadQueryKey, (prev) => {
            const nextThread: WebListThreadMessagesResponse = {
              root:
                prev === undefined
                  ? latestRoot
                  : preferNewerThreadRoot(prev.thread.root, latestRoot),
              replies: [...merged],
              hasMore,
              nextAfterSequence,
            };
            threadRef.current = nextThread;
            return {
              thread: nextThread,
              pageError: null,
              wasLoadingMore: false,
              completedTick: refreshTick,
              fulfilledDrainTicket: 0,
            };
          });
        }
      } catch (err: unknown) {
        if (!active || loadMoreSeqRef.current !== reqSeq) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        reportTargetPageError("Network error while loading more replies.");
      } finally {
        if (active && loadMoreSeqRef.current === reqSeq) {
          loadingMoreRef.current = {
            threadKey: threadIdentityKey,
            active: false,
          };
          setLoadingMore(false);
        }
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (loadMoreSeqRef.current === reqSeq) {
        loadMoreSeqRef.current += 1;
        loadingMoreRef.current = { threadKey: "", active: false };
        setLoadingMore(false);
      }
    };
  }, [
    workspaceSlug,
    conversationId,
    threadRootMessageId,
    threadIdentityKey,
    targetMessageId,
    loading,
    queryClient,
    threadQueryKey,
    refreshTick,
  ]);

  React.useEffect(() => {
    if (targetMessageId === null || thread === null) return;
    const found =
      thread.root.id === targetMessageId ||
      thread.replies.some((reply) => reply.id === targetMessageId);
    if (!found) return;
    const node = drawerRef.current?.querySelector(
      `[data-message-id="${CSS.escape(targetMessageId)}"]`,
    );
    if (
      node instanceof HTMLElement &&
      typeof node.scrollIntoView === "function"
    ) {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [targetMessageId, thread]);

  React.useEffect(() => {
    if (onLoadedSequencesChange === undefined) return;
    if (thread === null) {
      onLoadedSequencesChange([]);
      return;
    }
    onLoadedSequencesChange([
      thread.root.sequence,
      ...thread.replies.map((reply) => reply.sequence),
    ]);
  }, [thread, onLoadedSequencesChange]);

  React.useEffect(() => {
    return () => {
      onLoadedSequencesChange?.([]);
    };
  }, [onLoadedSequencesChange]);

  async function refreshBoth(): Promise<void> {
    const targetTick = refreshTickRef.current + 1;
    const threadReloaded = new Promise<void>((resolve) => {
      refreshWaitersRef.current.push({ targetTick, resolve });
    });
    const shellDone = onMutated().catch((err: unknown) => {
      resolveRefreshWaiters(targetTick);
      throw err;
    });
    await Promise.all([shellDone, threadReloaded]);
  }

  const sendReplyMutation = useMutation<void, Error, number>({
    ...EPHEMERAL_MUTATION_OPTIONS,
    mutationFn: async (runId) => {
      const consumed = consumeEphemeralMutation(replySlotRef.current, runId);
      replySlotRef.current = consumed.state;
      if (consumed.payload === null) return;
      const { submission, submitThreadKey } = consumed.payload;

      replyAbortRef.current?.abort();
      const controller = new AbortController();
      replyAbortRef.current = controller;
      const reqSeq = ++replySeqRef.current;

      try {
        const response = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              ...(expectedWorkspaceId !== undefined
                ? { [EXPECTED_WORKSPACE_ID_HEADER]: expectedWorkspaceId }
                : {}),
            },
            signal: controller.signal,
            body: JSON.stringify(toRetrySendInput(submission)),
          },
        );
        if (replySeqRef.current !== reqSeq) return;
        if (response.status === 401) {
          clearAllPending();
          window.location.assign("/login");
          return;
        }
        const payload = await readJsonSafe(response);
        if (replySeqRef.current !== reqSeq) return;
        if (!response.ok) {
          const message = readApiError(payload, "Unable to post thread reply.");
          setPendingReply({ ...submission, errorMessage: message });
          setSendError(message);
          return;
        }
        if (parseSendMessageResponse(payload) === undefined) {
          const message = "Received an invalid thread reply confirmation.";
          setPendingReply({ ...submission, errorMessage: message });
          setSendError(message);
          return;
        }
        setPendingReply(null);
        setReplyText("");
        setBroadcast(false);
        const baseProgress =
          refreshProgressRef.current.threadKey === submitThreadKey
            ? refreshProgressRef.current.state
            : initialThreadRefreshProgress();
        refreshProgressRef.current = {
          threadKey: submitThreadKey,
          state: requestThreadDrain(baseProgress),
        };
        await refreshBoth();
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (replySeqRef.current === reqSeq) {
          const message = "Network error while posting thread reply.";
          setPendingReply({ ...submission, errorMessage: message });
          setSendError(message);
        }
      }
    },
  });

  resetSendReplyRef.current = sendReplyMutation.reset;
  const sending = sendReplyMutation.isPending;

  function handleReplySubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (sending || isArchived || !view.viewer.canSend) return;
    const trimmed = replyText.trim();
    if (trimmed === "") {
      setSendError("Enter a reply before sending.");
      return;
    }

    const effectiveBroadcast = isChannel && broadcast;
    const matchesPending =
      pendingReply !== null &&
      pendingReply.text === trimmed &&
      (pendingReply.broadcastToChannel === true) === effectiveBroadcast;
    const idempotencyKey = matchesPending
      ? pendingReply.idempotencyKey
      : crypto.randomUUID();
    const submission = createPendingSubmission({
      idempotencyKey,
      conversationId,
      channelSlug: view.activeChannel?.slug ?? "thread",
      channelName: view.activeChannel?.name ?? "Thread",
      text: trimmed,
      threadRootMessageId,
      ...(effectiveBroadcast ? { broadcastToChannel: true } : {}),
    });
    const started = beginEphemeralMutation(replySlotRef.current, {
      submission,
      submitThreadKey: threadIdentityKey,
    });
    if (!started.accepted) return;
    replySlotRef.current = started.state;
    setPendingReply(submission);
    setSendError(null);
    void (async () => {
      try {
        await sendReplyMutation.mutateAsync(started.runId);
      } finally {
        const settled = settleEphemeralMutation(
          replySlotRef.current,
          started.runId,
        );
        replySlotRef.current = settled.state;
        if (settled.shouldResetMutation) {
          sendReplyMutation.reset();
        }
      }
    })();
  }

  const latestReplyMessage = thread?.replies[thread.replies.length - 1];
  const timeRefreshKey =
    latestReplyMessage !== undefined
      ? `${thread?.replies.length ?? 0}:${latestReplyMessage.id}:${latestReplyMessage.postedAt}`
      : (thread?.root.id ?? "empty");
  const timeContext = useClientTimeContext(timeRefreshKey);
  const rootDeleted = thread?.root.status === "deleted";
  const canReply = view.viewer.canSend && !isArchived && !rootDeleted;
  const replyRows =
    thread !== null ? buildMessageFeedRows(thread.replies, timeContext) : [];

  const panelBody = (
    <aside
      ref={drawerRef}
      aria-label="Thread panel"
      data-testid="thread-drawer"
      className="flex h-full min-h-0 w-full flex-col bg-surface-subtle"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface px-4 py-3">
        <div className="min-w-0">
          {isMobile ? (
            <DrawerTitle className="text-sm font-semibold text-ink">
              Thread
            </DrawerTitle>
          ) : (
            <h2 className="text-sm font-semibold text-ink">Thread</h2>
          )}
          <p className="text-xs uppercase text-ink-muted">
            {thread !== null
              ? `${thread.root.replyCount} ${thread.root.replyCount === 1 ? "reply" : "replies"}`
              : "Loading replies..."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {thread !== null &&
          isChannel &&
          canManageChannel &&
          channelName !== null &&
          !isArchived &&
          !rootDeleted ? (
            <ShareDialog
              key={threadIdentityKey}
              workspaceSlug={workspaceSlug}
              channels={[{ conversationId, name: channelName }]}
              thread={shareThreadFactsOf(thread)}
              threadRoots={shareThreadRootsOf(view.messages, conversationId)}
              triggerLabel="Share"
              triggerTestId="share-thread-trigger"
              onChanged={() => void onMutated()}
            />
          ) : null}
          {thread !== null ? (
            <ThreadMemoryActions
              layout="header"
              conversationId={conversationId}
              messages={[thread.root, ...thread.replies]}
            />
          ) : null}
          {isMobile ? (
            <DrawerClose aria-label="Close thread">
              <X className="h-4 w-4" aria-hidden="true" />
            </DrawerClose>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Close thread"
              onClick={onClose}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <ScrollArea className="flex-1 px-4 py-4">
        {loading && thread === null ? (
          <p className="text-sm text-ink-muted">Loading thread...</p>
        ) : thread === null && error !== null ? (
          <Alert tone="danger">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : thread !== null ? (
          <div className="space-y-4">
            {error !== null ? (
              <Alert tone="danger">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <ol aria-label="Thread root message" className="space-y-1">
              <MessageCard
                workspaceSlug={workspaceSlug}
                view={view}
                message={thread.root}
                members={members}
                inThreadView
                timeContext={timeContext}
                onOpenRevisions={onOpenRevisions}
                onMutated={refreshBoth}
              />
            </ol>

            <div className="border-t border-edge pt-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Replies
              </h3>
              {thread.replies.length === 0 ? (
                <p className="text-xs text-ink-muted">
                  No replies yet. Start the thread below.
                </p>
              ) : (
                <ol aria-label="Thread replies" className="space-y-0.5">
                  {replyRows.map((row) => {
                    switch (row.kind) {
                      case "day_divider":
                        return (
                          <FeedDayDivider
                            key={`day-${row.dayKey}`}
                            dayKey={row.dayKey}
                            label={row.label}
                          />
                        );
                      case "message":
                        return (
                          <MessageCard
                            key={row.message.id}
                            workspaceSlug={workspaceSlug}
                            view={view}
                            message={row.message}
                            members={members}
                            inThreadView
                            grouped={row.grouped}
                            timeContext={timeContext}
                            onOpenRevisions={onOpenRevisions}
                            onMutated={refreshBoth}
                          />
                        );
                      default: {
                        const unhandled: never = row;
                        return unhandled;
                      }
                    }
                  })}
                </ol>
              )}
              {loadMoreError !== null ? (
                <Alert
                  tone="danger"
                  data-testid="thread-load-more-error"
                  className="mt-3"
                >
                  <AlertDescription>{loadMoreError}</AlertDescription>
                </Alert>
              ) : null}
              {thread.hasMore && thread.nextAfterSequence !== null ? (
                <div className="mt-3 flex justify-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    data-testid="load-more-thread-replies"
                    disabled={loading || loadingMore}
                    onClick={handleLoadMoreReplies}
                  >
                    {loadingMore ? "Loading..." : "Load more replies"}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </ScrollArea>

      <div className="border-t border-edge bg-surface p-4">
        {rootDeleted ? (
          <Alert tone="warning">
            <AlertDescription>
              The root message was deleted. Existing replies stay readable, but
              new replies are closed.
            </AlertDescription>
          </Alert>
        ) : (
          <form onSubmit={handleReplySubmit} className="space-y-2.5">
            {sendError !== null ? (
              <Alert tone="danger">
                <AlertDescription>{sendError}</AlertDescription>
              </Alert>
            ) : null}
            <Label htmlFor="thread-reply-input">Reply in thread</Label>
            <MessageComposer
              members={members}
              id="thread-reply-input"
              value={replyText}
              onChange={(text) => {
                setReplyText(text);
                setPendingReply(null);
              }}
              placeholder="Write a thread reply..."
              disabled={!canReply || sending}
            />
            {isChannel ? (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="thread-broadcast-checkbox"
                  checked={broadcast}
                  disabled={!canReply || sending}
                  onCheckedChange={(checked) => {
                    setBroadcast(checked === true);
                    setPendingReply(null);
                  }}
                />
                <Label
                  htmlFor="thread-broadcast-checkbox"
                  className="text-xs font-normal text-ink-secondary cursor-pointer"
                >
                  Also send to channel
                </Label>
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={!canReply || sending || replyText.trim() === ""}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{sending ? "Sending..." : "Send reply"}</span>
              </Button>
            </div>
          </form>
        )}
      </div>
    </aside>
  );

  if (isMobile) {
    return (
      <Drawer
        open
        side="right"
        modal
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DrawerBackdrop />
        <DrawerContent className="p-0">{panelBody}</DrawerContent>
      </Drawer>
    );
  }

  return panelBody;
}
