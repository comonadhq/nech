"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  createFileInputController,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  Label,
  ScrollArea,
} from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import * as React from "react";
import {
  commitThreadRefreshProgress,
  initialThreadRefreshProgress,
  planThreadRefreshFetch,
  requestThreadDrain,
  type ThreadRefreshProgressState,
} from "../lib/list-sync";
import {
  buildMessageFeedRows,
  placeNewLine,
  placeUnsent,
  useClientTimeContext,
} from "../lib/message-feed-model";
import type {
  WebListThreadMessagesResponse,
  WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { ThreadInboxControls } from "./thread-inbox-controls";
import { ShareDialog } from "./contacts/share-dialog";
import { shareThreadFactsOf, shareThreadRootsOf } from "./contacts/share-model";
import { ThreadMemoryActions } from "./memory-client";
import type { ActiveMemberOption } from "./message-composer";
import { FeedDayDivider, FeedNewLine } from "./feed/message-card-header";
import { PictureGallery } from "./files/picture-gallery";
import { useMessageScroll } from "./feed/use-message-scroll";
import type { Reading } from "./feed/use-reading";
import { MessageCard } from "./message-feed";
import { fetchThreadPage } from "./thread-page";
import {
  EMPTY_DRAFT,
  isEmptyDraft,
  threadScopeOf,
  type ChatScope,
} from "../lib/chat-memory";
import type { AttachableArtefactOption } from "../lib/m4-client-model";
import {
  countRetried,
  isBehindFiles,
  nextFailedKey,
  type OutboxEntry,
} from "../lib/outbox";
import type { Readers } from "../lib/readers";
import { useChatMemory, useDraft, useOutbox } from "./chat-memory-provider";
import { focusAfterUnsent, UnsentMessage } from "./feed/unsent-message";
import { useIsTouchScreen } from "./feed/use-touch-screen";
import { ChatField } from "./shell/chat-field";
import { ChatFileDrop } from "./shell/chat-file-drop";

function preferNewerThreadRoot(
  prev: WebListThreadMessagesResponse["root"],
  next: WebListThreadMessagesResponse["root"],
): WebListThreadMessagesResponse["root"] {
  if (prev.status === "deleted") return prev;
  if (next.status === "deleted") return next;
  return prev.revisionCount > next.revisionCount ? prev : next;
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

const THREAD_REPLY_INPUT_ID = "thread-reply-input";

interface ThreadDrawerProps {
  readonly chatScope: ChatScope;
  readonly isPrivate?: boolean;
  readonly attachableArtefacts?: readonly AttachableArtefactOption[] | null;
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly conversationId: string;
  readonly threadRootMessageId: string;
  readonly targetMessageId?: string | null;
  readonly newFromMessageId?: string | null;
  readonly openedCount?: number;
  readonly reading: Pick<Reading, "isUnseen" | "reportSeen">;
  readonly refreshTick?: number;
  readonly isChannel: boolean;
  readonly isArchived: boolean;
  readonly isMobile?: boolean;
  readonly canManageChannel?: boolean;
  readonly channelName?: string | null;
  readonly members: readonly ActiveMemberOption[];
  readonly onClose: () => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onFilterLabel?: ((label: string) => void) | undefined;
  readonly onMutated: () => Promise<void>;
}

export function ThreadDrawer({
  chatScope,
  isPrivate = true,
  attachableArtefacts = null,
  workspaceSlug,
  view,
  conversationId,
  threadRootMessageId,
  targetMessageId = null,
  newFromMessageId = null,
  openedCount = 0,
  reading,
  refreshTick = 0,
  isChannel,
  isArchived,
  isMobile = false,
  canManageChannel = false,
  channelName = null,
  members,
  onClose,
  onOpenRevisions,
  onFilterLabel,
  onMutated,
}: ThreadDrawerProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const threadIdentityKey = `${workspaceSlug}:${conversationId}:${threadRootMessageId}`;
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

  const memory = useChatMemory();
  const threadScope = React.useMemo(
    () => threadScopeOf(chatScope, threadRootMessageId),
    [chatScope, threadRootMessageId],
  );
  const draft = useDraft(threadScope);
  const { isAlsoForChannel } = draft;
  const outbox = useOutbox(threadScope);
  const [fileController] = React.useState(createFileInputController);
  React.useEffect(() => {
    memory.forgetSent(threadScope);
    return memory.openChat(threadScope);
  }, [memory, threadScope]);

  React.useEffect(() => {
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
    setLoadingMore(false);
    setLoadMoreError(null);
    loadMoreErrorOriginRef.current = { kind: "none" };
    return () => {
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
          ...firstPage,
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
            ...parsed,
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
              ...parsed,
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

  const wantedPlace = `${threadIdentityKey}:${targetMessageId ?? ""}:${openedCount}`;
  const [shownPlace, setShownPlace] = React.useState<string | null>(null);
  const isTargetLoaded =
    thread !== null &&
    (targetMessageId === null ||
      thread.root.id === targetMessageId ||
      !thread.hasMore ||
      loadMoreError !== null ||
      thread.replies.some((reply) => reply.id === targetMessageId));
  const { contentRef, showMessage, showEnd, focusView } = useMessageScroll({
    isReady: thread !== null && shownPlace === wantedPlace,
    isUnseen: reading.isUnseen,
    onSeen: reading.reportSeen,
  });
  React.useLayoutEffect(() => {
    if (!isTargetLoaded || shownPlace === wantedPlace) return;
    if (targetMessageId !== null) showMessage(targetMessageId);
    setShownPlace(wantedPlace);
  }, [isTargetLoaded, showMessage, shownPlace, targetMessageId, wantedPlace]);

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

  const lastSentKey =
    outbox.findLast(({ status }) => status.kind === "sent")?.submission
      .idempotencyKey ?? null;
  const showSentReply = React.useEffectEvent((): void => {
    const isInOutbox = memory
      .getOutbox(threadScope)
      .some(({ status }) => status.kind === "sent");
    if (!isInOutbox) return;
    const progress =
      refreshProgressRef.current.threadKey === threadIdentityKey
        ? refreshProgressRef.current.state
        : initialThreadRefreshProgress();
    refreshProgressRef.current = {
      threadKey: threadIdentityKey,
      state: requestThreadDrain(progress),
    };
    void refreshBoth().then(
      () => requestAnimationFrame(showEnd),
      () => undefined,
    );
  });
  React.useEffect(() => {
    if (lastSentKey !== null) showSentReply();
  }, [lastSentKey]);

  const lastReplySequence =
    thread?.replies.at(-1)?.sequence ?? thread?.root.sequence ?? "0";
  React.useEffect(() => {
    memory.showSentUpTo(threadScope, lastReplySequence);
  }, [memory, threadScope, outbox, lastReplySequence]);

  const writtenCount = React.useRef(outbox.length);
  React.useLayoutEffect(() => {
    if (outbox.length > writtenCount.current) showEnd();
    writtenCount.current = outbox.length;
  }, [outbox.length, showEnd]);

  function renderUnsent(entry: OutboxEntry): React.JSX.Element {
    const key = entry.submission.idempotencyKey;
    return (
      <UnsentMessage
        key={key}
        entry={entry}
        retriedCount={countRetried(outbox, key)}
        isBehindFiles={isBehindFiles(outbox, entry)}
        onRetry={() => {
          memory.retry(threadScope, key);
          keepFocus(null);
        }}
        onDelete={() => {
          memory.remove(threadScope, key);
          keepFocus(nextFailedKey(outbox, key));
        }}
        onStop={() => memory.stop(threadScope, key)}
        onStopLeaves={() => keepFocus(key)}
        onSendWithout={(files) => {
          memory.sendWithout(threadScope, key, files);
          keepFocus(null);
        }}
      />
    );
  }

  const isTouch = useIsTouchScreen();
  const keepFocus = (key: string | null): void =>
    focusAfterUnsent({
      key,
      inputId: THREAD_REPLY_INPUT_ID,
      isTouch,
      focusView,
    });

  const latestReplyMessage = thread?.replies[thread.replies.length - 1];
  const timeRefreshKey =
    latestReplyMessage !== undefined
      ? `${thread?.replies.length ?? 0}:${latestReplyMessage.id}:${latestReplyMessage.postedAt}`
      : (thread?.root.id ?? "empty");
  const timeContext = useClientTimeContext(timeRefreshKey);
  const rootDeleted = thread?.root.status === "deleted";
  const hasFailedToLoad = thread === null && error !== null;
  const canReply =
    view.viewer.canSend && !isArchived && !rootDeleted && !hasFailedToLoad;
  const readers: Readers = {
    members,
    viewerParticipantId: view.viewer.participantId,
    channelLabel: isChannel ? chatScope.label : null,
    isPrivate,
  };
  const newLineSequence =
    thread?.replies.find((reply) => reply.id === newFromMessageId)?.sequence ??
    null;
  const replyRows = placeUnsent(
    placeNewLine(
      buildMessageFeedRows(thread?.replies ?? [], timeContext),
      newLineSequence,
    ),
    outbox,
  );

  const panelBody = (
    <aside
      aria-label="Thread panel"
      data-testid="thread-drawer"
      className="flex h-full min-h-0 w-full flex-col bg-surface-subtle"
    >
      <div
        data-slot="thread-head"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface px-4 py-3"
      >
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
        {thread?.root.status === "live" &&
        thread.threadPreference &&
        !isArchived &&
        !threadQuery.isError ? (
          <ThreadInboxControls
            key={threadIdentityKey}
            workspaceSlug={workspaceSlug}
            conversationId={conversationId}
            rootId={thread.root.id}
            preference={thread.threadPreference}
          />
        ) : null}
      </div>

      <ChatFileDrop
        scope={threadScope}
        inputId={THREAD_REPLY_INPUT_ID}
        controller={fileController}
        readers={readers}
        disabled={!canReply}
      >
        <ScrollArea key={threadIdentityKey} className="flex-1 px-4 py-4">
          {thread === null ? (
            <div className="space-y-3">
              {error === null ? (
                <p className="text-sm text-ink-muted">Loading thread...</p>
              ) : (
                <Alert tone="danger">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              {outbox.length === 0 ? null : (
                <ol aria-label="Replies that did not go out">
                  {outbox.map(renderUnsent)}
                </ol>
              )}
            </div>
          ) : (
            <PictureGallery
              addressName="threadPicture"
              messages={[thread.root, ...thread.replies]}
              hasMoreMessages={thread.hasMore}
              surface={{ kind: "workspace", workspaceSlug }}
              timeContext={timeContext}
            >
              <div ref={contentRef} className="space-y-4">
                {error !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
                <ol aria-label="Thread root message" className="space-y-1">
                  <MessageCard
                    workspaceSlug={workspaceSlug}
                    view={view}
                    onFilterLabel={onFilterLabel}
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
                  {replyRows.length === 0 ? (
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
                          case "new_line":
                            return <FeedNewLine key="new-line" />;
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
                          case "unsent":
                            return renderUnsent(row.entry);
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
            </PictureGallery>
          )}
        </ScrollArea>

        <div className="flex min-h-0 shrink flex-col border-t border-edge bg-surface px-4 pt-2 pb-[calc(0.5rem+var(--nech-safe-bottom))]">
          {rootDeleted ? (
            <Alert tone="warning">
              <AlertDescription>
                The root message was deleted. Existing replies stay readable,
                but new replies are closed.
              </AlertDescription>
              {isEmptyDraft(draft) ? null : (
                <div className="mt-2 space-y-2">
                  {draft.text === "" ? null : (
                    <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-sm text-ink select-all">
                      {draft.text}
                    </p>
                  )}
                  {draft.files.length === 0 ? null : (
                    <p className="text-sm text-ink [overflow-wrap:anywhere]">
                      {draft.files.map(({ name }) => name).join(", ")}
                    </p>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => memory.setDraft(threadScope, EMPTY_DRAFT)}
                  >
                    Delete your reply
                  </Button>
                </div>
              )}
            </Alert>
          ) : (
            <ChatField
              key={threadIdentityKey}
              scope={threadScope}
              view={view}
              inputId={THREAD_REPLY_INPUT_ID}
              label="Reply in thread"
              sendLabel="Send reply"
              placeholder="Reply in this thread"
              isDisabled={!canReply}
              afterSequence={lastReplySequence}
              readers={readers}
              fileController={fileController}
              attachableArtefacts={attachableArtefacts}
              choice={
                isChannel ? (
                  <span className="flex items-center gap-2">
                    <Checkbox
                      id="thread-broadcast-checkbox"
                      checked={isAlsoForChannel}
                      disabled={!canReply}
                      onCheckedChange={(checked) =>
                        memory.setDraft(threadScope, {
                          isAlsoForChannel: checked === true,
                        })
                      }
                    />
                    <Label
                      htmlFor="thread-broadcast-checkbox"
                      className="cursor-pointer text-xs font-normal text-ink-secondary touch:py-3"
                    >
                      Also send to channel
                    </Label>
                  </span>
                ) : undefined
              }
            />
          )}
        </div>
      </ChatFileDrop>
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
        <DrawerContent className="pb-0">{panelBody}</DrawerContent>
      </Drawer>
    );
  }

  return panelBody;
}
