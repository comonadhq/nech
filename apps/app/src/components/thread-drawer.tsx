"use client";
import { MessageComposer, type ActiveMemberOption } from "./message-composer";
import { ThreadMemoryActions } from "./memory-client";

import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Label,
  ScrollArea,
} from "@nech/ui";
import { Send, X } from "lucide-react";
import * as React from "react";
import {
  computeThreadRefreshTarget,
  resolvePendingLoadMoreTarget,
} from "../lib/list-sync";
import {
  createPendingSubmission,
  toRetrySendInput,
  type PendingSubmission,
} from "../lib/pending-send";
import { readApiError } from "../lib/shared";
import {
  parseListThreadMessagesResponse,
  parseSendMessageResponse,
  type WebListThreadMessagesResponse,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { MessageCard } from "./message-feed";
import { usePendingThreadReply } from "./providers";

function preferNewerThreadRoot(
  prev: WebListThreadMessagesResponse["root"],
  next: WebListThreadMessagesResponse["root"],
): WebListThreadMessagesResponse["root"] {
  if (prev.status === "deleted") return prev;
  if (next.status === "deleted") return next;
  return prev.revisionCount > next.revisionCount ? prev : next;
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
  members,
  onClose,
  onOpenRevisions,
  onMutated,
  onLoadedSequencesChange,
}: ThreadDrawerProps): React.JSX.Element {
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = React.useState<string | null>(null);
  const [thread, setThread] =
    React.useState<WebListThreadMessagesResponse | null>(null);
  const threadIdentityKey = `${workspaceSlug}:${conversationId}:${threadRootMessageId}`;
  const drawerRef = React.useRef<HTMLElement | null>(null);
  const loadMoreAbortRef = React.useRef<AbortController | null>(null);
  const loadMoreSeqRef = React.useRef(0);
  const loadingMoreRef = React.useRef(false);
  const drainRequestRef = React.useRef<{ threadKey: string; ticket: number }>({
    threadKey: "",
    ticket: 0,
  });
  const drainDoneRef = React.useRef<{ threadKey: string; ticket: number }>({
    threadKey: "",
    ticket: 0,
  });
  const pendingLoadMoreTargetRef = React.useRef<{
    threadKey: string;
    count: number;
  }>({
    threadKey: "",
    count: 0,
  });
  const loadMoreErrorRef = React.useRef<string | null>(null);
  loadMoreErrorRef.current = loadMoreError;
  const lastTargetAttemptRef = React.useRef<string | null>(null);
  const threadRef = React.useRef<WebListThreadMessagesResponse | null>(null);
  threadRef.current = thread;
  const currentThreadMatchesIdentity =
    thread !== null &&
    thread.root.conversationId === conversationId &&
    thread.root.id === threadRootMessageId;
  const loadedCountRef = React.useRef(0);
  loadedCountRef.current = currentThreadMatchesIdentity
    ? thread.replies.length
    : 0;
  const targetMessageIdRef = React.useRef<string | null>(targetMessageId);
  targetMessageIdRef.current = targetMessageId;
  const refreshTickRef = React.useRef(refreshTick);
  refreshTickRef.current = refreshTick;
  const refreshWaitersRef = React.useRef<
    Array<{ readonly targetTick: number; readonly resolve: () => void }>
  >([]);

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

  const { pendingReply, setPendingReply, clearAllPending } =
    usePendingThreadReply(workspaceSlug, conversationId, threadRootMessageId);
  const pendingReplyRef = React.useRef<PendingSubmission | null>(pendingReply);
  pendingReplyRef.current = pendingReply;

  const [replyText, setReplyText] = React.useState(
    () => pendingReply?.text ?? "",
  );
  const [broadcast, setBroadcast] = React.useState(
    () => pendingReply?.broadcastToChannel === true,
  );
  const [sending, setSending] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(
    () => pendingReply?.errorMessage ?? null,
  );
  const replyAbortRef = React.useRef<AbortController | null>(null);
  const replySeqRef = React.useRef(0);

  React.useEffect(() => {
    replySeqRef.current += 1;
    replyAbortRef.current?.abort();
    loadMoreSeqRef.current += 1;
    loadMoreAbortRef.current?.abort();
    loadingMoreRef.current = false;
    drainRequestRef.current = { threadKey: threadIdentityKey, ticket: 0 };
    drainDoneRef.current = { threadKey: threadIdentityKey, ticket: 0 };
    pendingLoadMoreTargetRef.current = {
      threadKey: threadIdentityKey,
      count: 0,
    };
    lastTargetAttemptRef.current = null;
    const restored = pendingReplyRef.current;
    setThread(null);
    setLoadingMore(false);
    setLoadMoreError(null);
    setReplyText(restored?.text ?? "");
    setBroadcast(restored?.broadcastToChannel === true);
    setSending(false);
    setSendError(restored?.errorMessage ?? null);
    return () => {
      replySeqRef.current += 1;
      replyAbortRef.current?.abort();
      loadMoreSeqRef.current += 1;
      loadMoreAbortRef.current?.abort();
      loadingMoreRef.current = false;
    };
  }, [workspaceSlug, conversationId, threadRootMessageId, threadIdentityKey]);

  React.useEffect(() => {
    const wasLoadingMore = loadingMoreRef.current;
    loadMoreSeqRef.current += 1;
    loadMoreAbortRef.current?.abort();
    loadingMoreRef.current = false;
    setLoadingMore(false);
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);
    if (wasLoadingMore) {
      setLoadMoreError(null);
    }
    const drainTicket =
      drainRequestRef.current.threadKey === threadIdentityKey
        ? drainRequestRef.current.ticket
        : 0;
    const doneTicket =
      drainDoneRef.current.threadKey === threadIdentityKey
        ? drainDoneRef.current.ticket
        : 0;
    const shouldDrainToTail = drainTicket > doneTicket;
    let pageError: string | null = null;
    const previousPendingTarget =
      pendingLoadMoreTargetRef.current.threadKey === threadIdentityKey
        ? pendingLoadMoreTargetRef.current.count
        : 0;
    const targetLoadedCount = computeThreadRefreshTarget({
      loadedCount: loadedCountRef.current,
      wasLoadingMore,
      pendingLoadMoreTarget: previousPendingTarget,
    });
    if (wasLoadingMore && targetLoadedCount > previousPendingTarget) {
      pendingLoadMoreTargetRef.current = {
        threadKey: threadIdentityKey,
        count: targetLoadedCount,
      };
    }
    const wantedTargetId = targetMessageIdRef.current;
    lastTargetAttemptRef.current = wantedTargetId;

    async function fetchPage(
      afterSequence?: string,
    ): Promise<WebListThreadMessagesResponse | null> {
      const url = new URL(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages/thread`,
        window.location.origin,
      );
      url.searchParams.set("conversationId", conversationId);
      url.searchParams.set("threadRootMessageId", threadRootMessageId);
      url.searchParams.set("limit", "100");
      if (afterSequence !== undefined) {
        url.searchParams.set("afterSequence", afterSequence);
      }
      const response = await fetch(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!active) return null;
      if (response.status === 401) {
        window.location.assign("/login");
        return null;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!active) return null;
      if (!response.ok) {
        if (afterSequence !== undefined) {
          pageError = readApiError(payload, "Unable to load more replies.");
        } else {
          setError(readApiError(payload, "Unable to load thread."));
          setLoadMoreError(null);
        }
        return null;
      }
      const parsed = parseListThreadMessagesResponse(payload);
      if (parsed === undefined) {
        if (afterSequence !== undefined) {
          pageError = "Received an invalid thread response.";
        } else {
          setError("Received an invalid thread response.");
          setLoadMoreError(null);
        }
        return null;
      }
      return parsed;
    }

    void (async () => {
      try {
        const firstPage = await fetchPage();
        if (!active || firstPage === null) return;
        let latestRoot = firstPage.root;
        const merged = [...firstPage.replies];
        const seen = new Set(merged.map((reply) => reply.id));
        let hasMore = firstPage.hasMore;
        let nextAfterSequence = firstPage.nextAfterSequence;

        while (
          active &&
          hasMore &&
          nextAfterSequence !== null &&
          (shouldDrainToTail ||
            merged.length < targetLoadedCount ||
            (wantedTargetId !== null &&
              latestRoot.id !== wantedTargetId &&
              !seen.has(wantedTargetId)))
        ) {
          const prevCursor = nextAfterSequence;
          let nextPage: WebListThreadMessagesResponse | null;
          try {
            nextPage = await fetchPage(nextAfterSequence);
          } catch (err: unknown) {
            if (!active) return;
            if (err instanceof DOMException && err.name === "AbortError") {
              throw err;
            }
            pageError = "Network error while loading more replies.";
            break;
          }
          if (!active) return;
          if (nextPage === null) break;
          latestRoot = preferNewerThreadRoot(latestRoot, nextPage.root);
          for (const reply of nextPage.replies) {
            if (!seen.has(reply.id)) {
              seen.add(reply.id);
              merged.push(reply);
            }
          }
          hasMore = nextPage.hasMore;
          nextAfterSequence = nextPage.nextAfterSequence;
          if (nextAfterSequence === prevCursor) break;
        }

        if (!active) return;
        setThread({
          root: latestRoot,
          replies: merged,
          hasMore,
          nextAfterSequence,
        });
        if (
          pageError ||
          !hasMore ||
          nextAfterSequence !== firstPage.nextAfterSequence
        )
          setLoadMoreError(pageError);
        if (
          shouldDrainToTail &&
          pageError === null &&
          drainRequestRef.current.threadKey === threadIdentityKey
        ) {
          drainDoneRef.current = {
            threadKey: threadIdentityKey,
            ticket: drainTicket,
          };
        }
        if (pendingLoadMoreTargetRef.current.threadKey === threadIdentityKey) {
          pendingLoadMoreTargetRef.current = {
            threadKey: threadIdentityKey,
            count: resolvePendingLoadMoreTarget({
              currentTarget: pendingLoadMoreTargetRef.current.count,
              mergedCount: merged.length,
              hasMore,
              pageError,
            }),
          };
        }
      } catch (err: unknown) {
        if (!active) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Network error while loading thread.");
        setLoadMoreError(null);
      } finally {
        if (active) {
          setLoading(false);
          resolveRefreshWaiters(refreshTick);
        }
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    workspaceSlug,
    conversationId,
    threadRootMessageId,
    threadIdentityKey,
    refreshTick,
    resolveRefreshWaiters,
  ]);

  async function handleLoadMoreReplies(): Promise<void> {
    if (
      loading ||
      loadingMore ||
      thread === null ||
      !thread.hasMore ||
      thread.nextAfterSequence === null
    ) {
      return;
    }
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    const reqSeq = ++loadMoreSeqRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const url = new URL(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages/thread`,
        window.location.origin,
      );
      url.searchParams.set("conversationId", conversationId);
      url.searchParams.set("threadRootMessageId", threadRootMessageId);
      url.searchParams.set("limit", "100");
      url.searchParams.set("afterSequence", thread.nextAfterSequence);
      const response = await fetch(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (loadMoreSeqRef.current !== reqSeq) return;
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (loadMoreSeqRef.current !== reqSeq) return;
      if (!response.ok) {
        setLoadMoreError(readApiError(payload, "Unable to load more replies."));
        return;
      }
      const parsed = parseListThreadMessagesResponse(payload);
      if (parsed === undefined) {
        setLoadMoreError("Received an invalid thread response.");
        return;
      }
      setThread((prev) => {
        if (prev === null) return parsed;
        const seen = new Set(prev.replies.map((reply) => reply.id));
        const nextReplies = [...prev.replies];
        for (const reply of parsed.replies) {
          if (!seen.has(reply.id)) {
            seen.add(reply.id);
            nextReplies.push(reply);
          }
        }
        return {
          root: preferNewerThreadRoot(prev.root, parsed.root),
          replies: nextReplies,
          hasMore: parsed.hasMore,
          nextAfterSequence: parsed.nextAfterSequence,
        };
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (loadMoreSeqRef.current === reqSeq) {
        setLoadMoreError("Network error while loading more replies.");
      }
    } finally {
      if (loadMoreSeqRef.current === reqSeq) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }

  React.useEffect(() => {
    if (loading || targetMessageId === null) return;
    if (
      loadMoreErrorRef.current !== null &&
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
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);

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
          const url = new URL(
            `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages/thread`,
            window.location.origin,
          );
          url.searchParams.set("conversationId", conversationId);
          url.searchParams.set("threadRootMessageId", threadRootMessageId);
          url.searchParams.set("limit", "100");
          url.searchParams.set("afterSequence", nextAfterSequence);
          const response = await fetch(url.toString(), {
            method: "GET",
            cache: "no-store",
            headers: { accept: "application/json" },
            signal: controller.signal,
          });
          if (!active || loadMoreSeqRef.current !== reqSeq) return;
          if (response.status === 401) {
            window.location.assign("/login");
            return;
          }
          let payload: unknown;
          try {
            payload = await response.json();
          } catch {
            payload = undefined;
          }
          if (!active || loadMoreSeqRef.current !== reqSeq) return;
          if (!response.ok) {
            setLoadMoreError(
              readApiError(payload, "Unable to load more replies."),
            );
            return;
          }
          const parsed = parseListThreadMessagesResponse(payload);
          if (parsed === undefined) {
            setLoadMoreError("Received an invalid thread response.");
            return;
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
          setThread((prev) => ({
            root:
              prev === null
                ? latestRoot
                : preferNewerThreadRoot(prev.root, latestRoot),
            replies: [...merged],
            hasMore,
            nextAfterSequence,
          }));
          if (nextAfterSequence === prevCursor) break;
        }
      } catch (err: unknown) {
        if (!active || loadMoreSeqRef.current !== reqSeq) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setLoadMoreError("Network error while loading more replies.");
      } finally {
        if (active && loadMoreSeqRef.current === reqSeq) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    })();

    return () => {
      active = false;
      loadMoreSeqRef.current += 1;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      controller.abort();
    };
  }, [
    workspaceSlug,
    conversationId,
    threadRootMessageId,
    targetMessageId,
    loading,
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

  async function handleReplySubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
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
    setPendingReply(submission);
    replyAbortRef.current?.abort();
    const controller = new AbortController();
    replyAbortRef.current = controller;
    const reqSeq = ++replySeqRef.current;
    const submitThreadKey = threadIdentityKey;
    setSending(true);
    setSendError(null);

    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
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
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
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
      const nextDrainTicket =
        drainRequestRef.current.threadKey === submitThreadKey
          ? drainRequestRef.current.ticket + 1
          : 1;
      drainRequestRef.current = {
        threadKey: submitThreadKey,
        ticket: nextDrainTicket,
      };
      await refreshBoth();
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (replySeqRef.current === reqSeq) {
        const message = "Network error while posting thread reply.";
        setPendingReply({ ...submission, errorMessage: message });
        setSendError(message);
      }
    } finally {
      if (replySeqRef.current === reqSeq) {
        setSending(false);
      }
    }
  }

  const rootDeleted = thread?.root.status === "deleted";
  const canReply = view.viewer.canSend && !isArchived && !rootDeleted;

  return (
    <aside
      ref={drawerRef}
      aria-label="Thread panel"
      data-testid="thread-drawer"
      className="flex w-full max-w-[42%] min-w-80 shrink-0 max-md:absolute max-md:inset-0 max-md:z-20 max-md:max-w-full flex-col border-l border-edge bg-surface-subtle"
    >
      <div className="flex items-center justify-between gap-2 border-b border-edge bg-surface px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Thread</h2>
          <p className="text-xs uppercase text-ink-muted">
            {thread !== null
              ? `${thread.root.replyCount} ${thread.root.replyCount === 1 ? "reply" : "replies"}`
              : "Loading replies..."}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Close thread"
          onClick={onClose}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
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
            <ThreadMemoryActions
              conversationId={conversationId}
              messages={[thread.root, ...thread.replies]}
            />
            <ol aria-label="Thread root message" className="space-y-2">
              <MessageCard
                workspaceSlug={workspaceSlug}
                view={view}
                message={thread.root}
                members={members}
                inThreadView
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
                <ol aria-label="Thread replies" className="space-y-2.5">
                  {thread.replies.map((reply) => (
                    <MessageCard
                      key={reply.id}
                      workspaceSlug={workspaceSlug}
                      view={view}
                      message={reply}
                      members={members}
                      inThreadView
                      onOpenRevisions={onOpenRevisions}
                      onMutated={refreshBoth}
                    />
                  ))}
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
                    onClick={() => void handleLoadMoreReplies()}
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
          <form
            onSubmit={(e) => void handleReplySubmit(e)}
            className="space-y-2.5"
          >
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
}
