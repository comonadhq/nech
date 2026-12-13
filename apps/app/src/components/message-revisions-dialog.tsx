"use client";

import type { ListMessageRevisionsResponseDto } from "@nech/contracts";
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
import * as React from "react";
import { readApiError } from "../lib/shared";
import { parseListMessageRevisionsResponse } from "../lib/workspace-shell-model";

interface MessageRevisionsDialogProps {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly messageId: string | null;
  readonly refreshTick?: number | undefined;
  readonly onClose: () => void;
}

function formatUtcTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}

export function MessageRevisionsDialog({
  workspaceSlug,
  conversationId,
  messageId,
  refreshTick = 0,
  onClose,
}: MessageRevisionsDialogProps): React.JSX.Element {
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [data, setData] =
    React.useState<ListMessageRevisionsResponseDto | null>(null);
  const loadedMessageIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (messageId === null) {
      loadedMessageIdRef.current = null;
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    const isSameMessage = loadedMessageIdRef.current === messageId;
    if (!isSameMessage) {
      setLoading(true);
      setData(null);
    }
    setError(null);

    const url = new URL(
      `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages/revisions`,
      window.location.origin,
    );
    url.searchParams.set("conversationId", conversationId);
    url.searchParams.set("messageId", messageId);

    void fetch(url.toString(), {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!active) return;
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
        if (!active) return;
        if (!response.ok) {
          setError(readApiError(payload, "Unable to load edit history."));
          return;
        }
        const parsed = parseListMessageRevisionsResponse(payload);
        if (parsed === undefined) {
          setError("Received an invalid revision history payload.");
          return;
        }
        loadedMessageIdRef.current = messageId;
        setData(parsed);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Network error while loading edit history.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [workspaceSlug, conversationId, messageId, refreshTick]);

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
                        {formatUtcTimestamp(data.editedAt)} UTC
                      </time>
                    ) : null}
                  </div>
                  <div className="mt-2 space-y-1 text-sm text-ink">
                    {data.currentBlocks.map((block, index) => (
                      <p
                        key={`current-${index}`}
                        className="whitespace-pre-wrap break-words"
                      >
                        {block.type === "text"
                          ? block.text
                          : block.type === "artefact_ref"
                            ? `[Artefact: ${block.filename} v${block.versionNumber}]`
                            : block.type === "handoff_ref"
                              ? `[Handoff: ${block.status}]`
                              : block.type === "knowledge_ref"
                                ? `[Knowledge: ${block.status}]`
                                : `[Request: ${block.status}]`}
                      </p>
                    ))}
                  </div>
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
                            {formatUtcTimestamp(rev.createdAt)} UTC
                          </time>
                        </div>
                        <div className="mt-1.5 space-y-1 text-sm text-ink-secondary">
                          {rev.previousBlocks.map((block, index) => (
                            <p
                              key={`${rev.id}-${index}`}
                              className="whitespace-pre-wrap break-words"
                            >
                              {block.type === "text"
                                ? block.text
                                : block.type === "artefact_ref"
                                  ? `[Artefact: ${block.filename} v${block.versionNumber}]`
                                  : block.type === "handoff_ref"
                                    ? `[Handoff: ${block.status}]`
                                    : block.type === "knowledge_ref"
                                      ? `[Knowledge: ${block.status}]`
                                      : `[Request: ${block.status}]`}
                            </p>
                          ))}
                        </div>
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
