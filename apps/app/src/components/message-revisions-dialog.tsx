"use client";

import { StructuredDataCard } from "./structured-data-card";
import type {
  ListMessageRevisionsResponseDto,
  StoredBlockDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  ScrollArea,
} from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { buildRichMessageView, richTextDocumentAt } from "../lib/rich-message";
import { formatUtcDateTime, readApiError, readJsonSafe } from "../lib/shared";
import { fetchWorkspaceApi } from "../lib/workspace-fetch";
import { parseListMessageRevisionsResponse } from "../lib/workspace-shell-model";
import { useOptionalWorkspaceId } from "./providers";
import { RichTextView } from "./rich-message/rich-text-view";
import { useWorkspaceOrigins } from "./rich-message/use-workspace-origins";

export interface RevisionBlocksViewProps {
  readonly cacheId?: string | undefined;
  readonly workspaceSlug: string;
  readonly accessibleChannelSlugs?: readonly string[] | undefined;
  readonly workspaceOrigins: readonly string[];
  readonly blocks: readonly StoredBlockDto[];
  readonly keyPrefix: string;
  readonly className?: string | undefined;
}

export function RevisionBlocksView({
  cacheId,
  workspaceSlug,
  accessibleChannelSlugs = [],
  workspaceOrigins,
  blocks,
  keyPrefix,
  className,
}: RevisionBlocksViewProps): React.JSX.Element {
  const richView = buildRichMessageView({
    cacheId,
    blocks,
    mentions: [],
    surface: {
      kind: "workspace",
      workspaceSlug,
      workspaceOrigins,
      accessibleChannelSlugs,
      linkMentions: false,
    },
  });

  return (
    <div className={className}>
      {blocks.map((block, index) => {
        if (block.type === "data")
          return <StructuredDataCard key={index} block={block} />;
        if (block.type === "text") {
          return (
            <RichTextView
              key={`${keyPrefix}-${index}`}
              document={richTextDocumentAt(
                richView.documents,
                index,
                block.text,
              )}
            />
          );
        }
        return (
          <p
            key={`${keyPrefix}-${index}`}
            className="whitespace-pre-wrap break-words"
          >
            {block.type === "redacted"
              ? "Content redacted"
              : block.type === "artefact_ref"
                ? `[File: ${block.filename} v${block.versionNumber}]`
                : block.type === "handoff_ref"
                  ? `[Handoff: ${block.status}]`
                  : block.type === "knowledge_ref"
                    ? `[Knowledge: ${block.status}]`
                    : `[Request: ${block.status}]`}
          </p>
        );
      })}
    </div>
  );
}

interface MessageRevisionsDialogProps {
  readonly workspaceSlug: string;
  readonly accessibleChannelSlugs?: readonly string[] | undefined;
  readonly conversationId: string;
  readonly messageId: string | null;
  readonly refreshTick?: number | undefined;
  readonly oversight?: boolean | undefined;
  readonly onClose: () => void;
}

export function MessageRevisionsDialog({
  workspaceSlug,
  accessibleChannelSlugs = [],
  conversationId,
  messageId,
  refreshTick = 0,
  oversight = false,
  onClose,
}: MessageRevisionsDialogProps): React.JSX.Element {
  const { origins: workspaceOrigins } = useWorkspaceOrigins();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const revisionsQuery = useQuery<ListMessageRevisionsResponseDto>({
    queryKey: [
      oversight ? "oversight-revisions" : "message-revisions",
      workspaceScope,
      conversationId,
      messageId,
      refreshTick,
    ],
    enabled: messageId !== null,
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey;
      if (
        Array.isArray(prevKey) &&
        prevKey[1] === workspaceScope &&
        prevKey[2] === conversationId &&
        prevKey[3] === messageId
      ) {
        return previousData;
      }
      return undefined;
    },
    queryFn: async ({ signal }) => {
      if (messageId === null) {
        throw new Error("No message selected.");
      }
      const encodedSlug = encodeURIComponent(workspaceSlug);
      const targetUrl = oversight
        ? `/api/workspaces/${encodedSlug}/oversight/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/revisions`
        : `/api/workspaces/${encodedSlug}/messages/revisions?conversationId=${encodeURIComponent(conversationId)}&messageId=${encodeURIComponent(messageId)}`;
      const response = await fetchWorkspaceApi(targetUrl, {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      });
      if (response.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to load edit history."));
      }
      const parsed = parseListMessageRevisionsResponse(payload);
      if (parsed === undefined) {
        throw new Error("Received an invalid revision history payload.");
      }
      return parsed;
    },
  });

  const data = revisionsQuery.data ?? null;
  const error = revisionsQuery.isError
    ? revisionsQuery.error instanceof Error
      ? revisionsQuery.error.message
      : "Unable to load edit history."
    : null;
  const loading = revisionsQuery.isPending && data === null;

  return (
    <Dialog
      open={messageId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogBackdrop />
      <DialogContent className="max-w-lg">
        <DialogTitle>Edit history</DialogTitle>
        <DialogDescription>
          Append-only revision snapshots recorded automatically before each body
          edit.
        </DialogDescription>

        <div className="mt-4">
          {loading ? (
            <p className="text-sm text-ink-muted">Loading revisions...</p>
          ) : error !== null ? (
            <Alert tone="danger">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : data !== null ? (
            <ScrollArea className="max-h-80 pr-2">
              <div className="space-y-3">
                <div
                  data-testid="revision-current"
                  className="rounded-lg border border-accent/30 bg-surface-subtle p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone="accent">
                      Current (rev {data.revisionCount})
                    </Badge>
                    {data.editedAt !== null ? (
                      <time
                        dateTime={data.editedAt}
                        className="text-xs text-ink-muted"
                      >
                        {formatUtcDateTime(data.editedAt)} UTC
                      </time>
                    ) : null}
                  </div>
                  <RevisionBlocksView
                    cacheId={`rev-cur:${messageId ?? ""}:${data.revisionCount}`}
                    workspaceSlug={workspaceSlug}
                    accessibleChannelSlugs={accessibleChannelSlugs}
                    workspaceOrigins={workspaceOrigins}
                    blocks={data.currentBlocks}
                    keyPrefix="current"
                    className="mt-2 space-y-1 text-sm text-ink"
                  />
                </div>

                {data.revisions.length === 0 ? (
                  <p className="text-xs text-ink-muted">
                    No prior revisions recorded for this message.
                  </p>
                ) : (
                  <ol
                    aria-label="Prior message revisions"
                    className="space-y-2"
                  >
                    {data.revisions.map((rev) => (
                      <li
                        key={rev.id}
                        data-testid="revision-item"
                        className="rounded-lg border border-edge bg-surface p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-ink">
                            Prior snapshot #{rev.revisionNumber} by{" "}
                            {rev.editedByDisplayName}
                          </span>
                          <time
                            dateTime={rev.createdAt}
                            className="text-ink-muted"
                          >
                            {formatUtcDateTime(rev.createdAt)} UTC
                          </time>
                        </div>
                        <RevisionBlocksView
                          cacheId={`rev-hist:${rev.id}`}
                          workspaceSlug={workspaceSlug}
                          accessibleChannelSlugs={accessibleChannelSlugs}
                          workspaceOrigins={workspaceOrigins}
                          blocks={rev.previousBlocks}
                          keyPrefix={rev.id}
                          className="mt-1.5 space-y-1 text-sm text-ink-secondary"
                        />
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </ScrollArea>
          ) : null}
        </div>

        <div className="mt-5 flex justify-end">
          <DialogClose>Close</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
