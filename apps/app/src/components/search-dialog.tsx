"use client";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Checkbox,
  CompactButton,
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
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import * as React from "react";
import { formatSenderName } from "../lib/sender-person";
import { readApiError, readJsonSafe } from "../lib/shared";
import { fetchWorkspaceApi } from "../lib/workspace-fetch";
import {
  parseSearchMessagesResponse,
  type WebSearchMessageHit,
} from "../lib/workspace-shell-model";
import { useOptionalWorkspaceId } from "./providers";

interface SearchDialogProps {
  readonly initialQuery?: string;
  readonly onClose?: () => void;
  readonly workspaceSlug: string;
  readonly activeConversationId: string | null;
  readonly activeConversationLabel: string;
  readonly onSelectHit: (hit: WebSearchMessageHit) => void;
}

interface SubmittedSearch {
  readonly query: string;
  readonly conversationId: string | null;
  readonly seq: number;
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
  const [validationError, setValidationError] = React.useState<string | null>(
    null,
  );
  const [submittedSearch, setSubmittedSearch] =
    React.useState<SubmittedSearch | null>(null);

  React.useEffect(() => {
    setSubmittedSearch(null);
    setValidationError(null);
  }, [workspaceSlug, open]);

  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const searchQuery = useQuery<readonly WebSearchMessageHit[], Error>({
    queryKey: [
      "workspace-search",
      workspaceScope,
      submittedSearch?.query ?? "",
      submittedSearch?.conversationId ?? "",
      submittedSearch?.seq ?? 0,
    ],
    enabled: open && submittedSearch !== null,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (submittedSearch === null) return [];
      const url = new URL(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages/search`,
        window.location.origin,
      );
      url.searchParams.set("query", submittedSearch.query);
      if (submittedSearch.conversationId !== null) {
        url.searchParams.set("conversationId", submittedSearch.conversationId);
      }
      url.searchParams.set("limit", "25");

      let response: Response;
      try {
        response = await fetchWorkspaceApi(url.toString(), {
          method: "GET",
          cache: "no-store",
          headers: { accept: "application/json" },
          signal,
        });
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") {
          throw err;
        }
        throw new Error("Network error while searching messages.");
      }

      if (response.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Search failed."));
      }
      const parsed = parseSearchMessagesResponse(payload);
      if (parsed === undefined) {
        throw new Error("Received an invalid search payload.");
      }
      return parsed.hits;
    },
  });

  function runSearch(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = queryText.trim();
    if (trimmed === "") {
      setValidationError("Enter search terms first.");
      return;
    }
    setValidationError(null);
    setSubmittedSearch((prev) => ({
      query: trimmed,
      conversationId: currentRoomOnly ? activeConversationId : null,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }

  const loading = searchQuery.isFetching;
  const error =
    validationError ?? (searchQuery.isError ? searchQuery.error.message : null);
  const hits =
    submittedSearch !== null && searchQuery.isSuccess ? searchQuery.data : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {initialQuery === undefined ? (
        <DialogTrigger
          render={
            <CompactButton
              variant="ghost"
              size="bar-icon"
              aria-label="Search messages"
              data-testid="open-search-button"
            >
              <Search
                className="h-4 w-4 touch:h-5 touch:w-5"
                aria-hidden="true"
              />
            </CompactButton>
          }
        />
      ) : null}
      <DialogBackdrop />
      <DialogContent className="max-w-xl overflow-x-hidden">
        <DialogTitle>Search messages</DialogTitle>
        <DialogDescription>
          Full-text search scoped to conversations you can read under PostgreSQL
          row-level security.
        </DialogDescription>

        <form method="post" onSubmit={runSearch} className="mt-4 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="workspace-search-input">Search query</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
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

        <div className="mt-4 min-w-0">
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
              <ol aria-label="Search results" className="min-w-0 space-y-2">
                {hits.map((hit) => {
                  const locationLabel =
                    hit.channelSlug !== null
                      ? `#${hit.channelSlug}`
                      : "Direct message";
                  return (
                    <li
                      key={hit.messageId}
                      data-testid="search-hit"
                      className="min-w-0 overflow-hidden rounded-lg border border-edge bg-surface-subtle p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <Badge tone="neutral">{locationLabel}</Badge>
                          <span className="font-semibold text-ink">
                            {formatSenderName(hit)}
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
                      <p
                        data-testid="search-hit-snippet"
                        className="mt-1.5 min-w-0 truncate text-sm text-ink-secondary"
                      >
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
