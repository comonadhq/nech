"use client";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
  ScrollArea,
} from "@nech/ui";
import { Search } from "lucide-react";
import * as React from "react";
import { readApiError } from "../lib/shared";
import {
  parseSearchMessagesResponse,
  type WebSearchMessageHit,
} from "../lib/workspace-shell-model";

interface SearchDialogProps {
  readonly initialQuery?: string;
  readonly onClose?: () => void;
  readonly workspaceSlug: string;
  readonly activeConversationId: string | null;
  readonly activeConversationLabel: string;
  readonly onSelectHit: (hit: WebSearchMessageHit) => void;
}

export function SearchDialog({
  initialQuery,
  onClose,
  workspaceSlug,
  activeConversationId,
  activeConversationLabel,
  onSelectHit,
}: SearchDialogProps): React.JSX.Element {
  const [open, setOpen] = React.useState(initialQuery !== undefined);
  React.useEffect(() => {
    if (!open) onClose?.();
  }, [open, onClose]);
  const [queryText, setQueryText] = React.useState(initialQuery ?? "");
  const [currentRoomOnly, setCurrentRoomOnly] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [hits, setHits] = React.useState<readonly WebSearchMessageHit[] | null>(
    null,
  );

  const abortRef = React.useRef<AbortController | null>(null);
  const requestSeqRef = React.useRef(0);

  React.useEffect(() => {
    requestSeqRef.current += 1;
    abortRef.current?.abort();
    setHits(null);
    setError(null);
    setLoading(false);
    return () => {
      requestSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, [workspaceSlug, open]);

  async function runSearch(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    const trimmed = queryText.trim();
    if (trimmed === "") {
      setError("Enter search terms first.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestSeqRef.current;

    setLoading(true);
    setError(null);

    const url = new URL(
      `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages/search`,
      window.location.origin,
    );
    url.searchParams.set("query", trimmed);
    if (currentRoomOnly && activeConversationId !== null) {
      url.searchParams.set("conversationId", activeConversationId);
    }
    url.searchParams.set("limit", "25");

    try {
      const response = await fetch(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (requestSeqRef.current !== reqId) return;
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
      if (requestSeqRef.current !== reqId) return;
      if (!response.ok) {
        setError(readApiError(payload, "Search failed."));
        return;
      }
      const parsed = parseSearchMessagesResponse(payload);
      if (parsed === undefined) {
        setError("Received an invalid search payload.");
        return;
      }
      setHits(parsed.hits);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (requestSeqRef.current === reqId) {
        setError("Network error while searching messages.");
      }
    } finally {
      if (requestSeqRef.current === reqId) {
        setLoading(false);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {initialQuery === undefined ? (
        <DialogTrigger
          aria-label="Search messages"
          data-testid="open-search-button"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-hover cursor-pointer"
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Search</span>
        </DialogTrigger>
      ) : null}
      <DialogBackdrop />
      <DialogContent className="max-w-xl">
        <DialogTitle>Search messages</DialogTitle>
        <DialogDescription>
          Full-text search scoped to conversations you can read under PostgreSQL
          row-level security.
        </DialogDescription>

        <form onSubmit={(e) => void runSearch(e)} className="mt-4 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="workspace-search-input">Search query</Label>
            <div className="flex gap-2">
              <Input
                id="workspace-search-input"
                type="search"
                placeholder="Search accessible messages..."
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                disabled={loading}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={loading || queryText.trim() === ""}
              >
                {loading ? "Searching..." : "Search"}
              </Button>
            </div>
          </div>

          {activeConversationId !== null ? (
            <div className="flex items-center gap-2">
              <Checkbox
                id="search-current-room-checkbox"
                checked={currentRoomOnly}
                disabled={loading}
                onCheckedChange={(checked) =>
                  setCurrentRoomOnly(checked === true)
                }
              />
              <Label
                htmlFor="search-current-room-checkbox"
                className="text-xs font-normal text-ink-secondary cursor-pointer"
              >
                Only search {activeConversationLabel}
              </Label>
            </div>
          ) : null}
        </form>

        <div className="mt-4">
          {error !== null ? (
            <Alert tone="danger">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : hits === null ? (
            <p className="text-xs text-ink-muted">
              Enter keywords to search live messages across accessible channels
              and direct messages.
            </p>
          ) : hits.length === 0 ? (
            <p
              data-testid="search-empty"
              className="rounded-lg border border-dashed border-edge p-4 text-center text-sm text-ink-muted"
            >
              No matching messages found.
            </p>
          ) : (
            <ScrollArea className="max-h-72 pr-2">
              <ol aria-label="Search results" className="space-y-2">
                {hits.map((hit) => {
                  const locationLabel =
                    hit.channelSlug !== null
                      ? `#${hit.channelSlug}`
                      : "Direct message";
                  return (
                    <li
                      key={hit.messageId}
                      data-testid="search-hit"
                      className="rounded-lg border border-edge bg-surface-subtle p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <Badge tone="neutral">{locationLabel}</Badge>
                          <span className="font-semibold text-ink">
                            {hit.senderDisplayName}
                          </span>
                          <span className="font-mono text-ink-muted">
                            #{hit.sequence}
                          </span>
                          {hit.threadRootMessageId !== null ? (
                            <Badge tone="neutral">Thread reply</Badge>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2 text-xs"
                          onClick={() => {
                            setOpen(false);
                            onSelectHit(hit);
                          }}
                        >
                          Open
                        </Button>
                      </div>
                      <p className="mt-1.5 text-sm text-ink-secondary">
                        {hit.snippet}
                      </p>
                    </li>
                  );
                })}
              </ol>
            </ScrollArea>
          )}
        </div>

        <div className="mt-5 flex justify-end">
          <DialogClose>Close</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
