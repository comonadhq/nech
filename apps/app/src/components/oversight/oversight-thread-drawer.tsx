"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  ScrollArea,
} from "@nech/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import * as React from "react";
import {
  parseOversightListThreadResponse,
  type WebOversightListThreadResponse,
  type OversightConversationSummary,
} from "../../lib/oversight-model";
import { readApiError, readApiErrorDto, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { useOptionalWorkspaceId } from "../providers";
import { OversightMessageCard } from "./oversight-message-blocks";

interface OversightThreadDrawerProps {
  readonly workspaceSlug: string;
  readonly accessibleChannelSlugs?: readonly string[] | undefined;
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly members?: OversightConversationSummary["members"] | undefined;
  readonly conversationId: string;
  readonly threadRootMessageId: string;
  readonly targetMessageId: string | null;
  readonly isMobile: boolean;
  readonly onClose: () => void;
  readonly onOpenRevisions: (messageId: string) => void;
  readonly onAccessLost: () => void;
}

class OversightThreadFetchError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isOversightThreadAccessLoss(
  status: number,
  payload: unknown,
): boolean {
  if (status !== 404) return false;
  return readApiErrorDto(payload)?.code !== "MESSAGE_UNAVAILABLE";
}

export function OversightThreadDrawer({
  workspaceSlug,
  accessibleChannelSlugs = [],
  participants,
  members,
  conversationId,
  threadRootMessageId,
  targetMessageId,
  isMobile,
  onClose,
  onOpenRevisions,
  onAccessLost,
}: OversightThreadDrawerProps): React.JSX.Element {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const encodedSlug = encodeURIComponent(workspaceSlug);

  const initialPageParam: string | undefined = undefined;
  const threadQuery = useInfiniteQuery<
    WebOversightListThreadResponse,
    OversightThreadFetchError,
    {
      readonly pages: readonly WebOversightListThreadResponse[];
      readonly pageParams: readonly (string | undefined)[];
    },
    readonly unknown[],
    string | undefined
  >({
    queryKey: [
      "oversight",
      workspaceScope,
      "thread",
      conversationId,
      threadRootMessageId,
    ],
    initialPageParam,
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      const url = new URL(
        `/api/workspaces/${encodedSlug}/oversight/conversations/${encodeURIComponent(conversationId)}/threads/${encodeURIComponent(threadRootMessageId)}`,
        window.location.origin,
      );
      url.searchParams.set("limit", "100");
      if (typeof pageParam === "string") {
        url.searchParams.set("afterSequence", pageParam);
      }
      const response = await fetchWorkspaceApi(url.toString(), {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      });
      if (response.status === 401) {
        window.location.assign("/login");
        throw new OversightThreadFetchError(401, "Session expired.");
      }
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        if (isOversightThreadAccessLoss(response.status, raw)) {
          onAccessLost();
        }
        throw new OversightThreadFetchError(
          response.status,
          readApiError(raw, "Unable to load thread."),
        );
      }
      const parsed = parseOversightListThreadResponse(raw);
      if (parsed === undefined) {
        throw new OversightThreadFetchError(
          503,
          "Invalid oversight thread response.",
        );
      }
      return parsed;
    },
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextAfterSequence !== null
        ? lastPage.nextAfterSequence
        : undefined,
  });

  const pages = threadQuery.data?.pages ?? [];
  const root = pages[pages.length - 1]?.root ?? null;
  const replies = React.useMemo(() => {
    const merged: WebConversationMessage[] = [];
    const seen = new Set<string>();
    for (const page of pages) {
      for (const reply of page.replies) {
        if (!seen.has(reply.id)) {
          seen.add(reply.id);
          merged.push(reply);
        }
      }
    }
    return merged;
  }, [pages]);

  React.useEffect(() => {
    if (
      targetMessageId === null ||
      root === null ||
      root.id === targetMessageId ||
      replies.some((reply) => reply.id === targetMessageId) ||
      !threadQuery.hasNextPage ||
      threadQuery.isFetchingNextPage
    ) {
      return;
    }
    void threadQuery.fetchNextPage();
  }, [
    targetMessageId,
    root,
    replies,
    threadQuery.hasNextPage,
    threadQuery.isFetchingNextPage,
    threadQuery.fetchNextPage,
  ]);

  React.useEffect(() => {
    if (targetMessageId === null) return;
    const node = containerRef.current?.querySelector(
      `[data-message-id="${CSS.escape(targetMessageId)}"]`,
    );
    if (
      node instanceof HTMLElement &&
      typeof node.scrollIntoView === "function"
    ) {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [targetMessageId, replies]);

  const body = (
    <div
      ref={containerRef}
      data-testid="oversight-thread-drawer"
      aria-label="Read-only oversight thread"
      className="flex h-full min-h-0 flex-col bg-surface-subtle"
    >
      <div className="flex items-center justify-between gap-2 border-b border-edge bg-surface px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            {isMobile ? (
              <DrawerTitle className="text-sm font-semibold text-ink">
                Thread
              </DrawerTitle>
            ) : (
              <h2 className="text-sm font-semibold text-ink">Thread</h2>
            )}
            <Badge tone="neutral">Read-only</Badge>
          </div>
          <p className="text-xs text-ink-muted">
            {root !== null
              ? `${root.replyCount} ${root.replyCount === 1 ? "reply" : "replies"}`
              : "Loading replies..."}
          </p>
        </div>
        {isMobile ? (
          <DrawerClose aria-label="Close oversight thread">
            <X className="h-4 w-4" aria-hidden="true" />
          </DrawerClose>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Close oversight thread"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      <ScrollArea className="flex-1 px-4 py-4">
        {threadQuery.isPending && root === null ? (
          <p className="text-sm text-ink-muted">Loading thread...</p>
        ) : threadQuery.isError && root === null ? (
          <Alert tone="danger">
            <AlertDescription>{threadQuery.error.message}</AlertDescription>
          </Alert>
        ) : root !== null ? (
          <div className="space-y-4">
            <ol aria-label="Oversight thread root" className="space-y-2">
              <OversightMessageCard
                workspaceSlug={workspaceSlug}
                accessibleChannelSlugs={accessibleChannelSlugs}
                participants={participants}
                members={members}
                message={root}
                inThreadView
                isHighlighted={targetMessageId === root.id}
                onOpenRevisions={onOpenRevisions}
              />
            </ol>
            <div className="border-t border-edge pt-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Replies
              </h3>
              {replies.length === 0 ? (
                <p className="text-xs text-ink-muted">No replies yet.</p>
              ) : (
                <ol
                  aria-label="Oversight thread replies"
                  className="space-y-2.5"
                >
                  {replies.map((reply) => (
                    <OversightMessageCard
                      key={reply.id}
                      workspaceSlug={workspaceSlug}
                      accessibleChannelSlugs={accessibleChannelSlugs}
                      participants={participants}
                      members={members}
                      message={reply}
                      inThreadView
                      isHighlighted={targetMessageId === reply.id}
                      onOpenRevisions={onOpenRevisions}
                    />
                  ))}
                </ol>
              )}
              {threadQuery.hasNextPage ? (
                <div className="mt-3 flex justify-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={threadQuery.isFetchingNextPage}
                    onClick={() => void threadQuery.fetchNextPage()}
                  >
                    {threadQuery.isFetchingNextPage
                      ? "Loading..."
                      : "Load more replies"}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </ScrollArea>
    </div>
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
        <DrawerContent className="p-0">{body}</DrawerContent>
      </Drawer>
    );
  }

  return body;
}
