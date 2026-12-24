"use client";

import type {
  OversightListConversationsResponseDto,
  ParticipantProfileDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  ShellHeader,
  ShellMain,
  Switch,
} from "@nech/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Eye, RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import {
  parseAsBoolean,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs";
import * as React from "react";
import {
  formatOversightConversationLabel,
  formatOversightKindLabel,
  OVERSIGHT_CONVERSATION_KINDS,
  parseOversightListConversationsResponse,
  parseOversightSearchMessagesResponse,
  type OversightConversationSummary,
  type WebOversightSearchResponse,
  identifyOversightSender,
} from "../../lib/oversight-model";
import { formatSenderName } from "../../lib/sender-person";
import { UUID_PATTERN } from "../../lib/return-url";
import {
  formatUtcDateTime,
  readApiError,
  readJsonSafe,
} from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
import { useOptionalWorkspaceId } from "../providers";

interface CommunicationsListClientProps {
  readonly workspaceSlug: string;
  readonly ownedAgents: readonly ParticipantProfileDto[];
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly initialList: OversightListConversationsResponseDto;
}

export function CommunicationsListClient({
  workspaceSlug,
  ownedAgents,
  participants = [],
  initialList,
}: CommunicationsListClientProps): React.JSX.Element {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const encodedSlug = encodeURIComponent(workspaceSlug);
  const [filters, setFilters] = useQueryStates(
    {
      kind: parseAsStringLiteral(OVERSIGHT_CONVERSATION_KINDS).withDefault(
        "all",
      ),
      agent: parseAsString.withDefault(""),
      includeMine: parseAsBoolean.withDefault(false),
    },
    { history: "replace" },
  );

  const validAgentId = UUID_PATTERN.test(filters.agent) ? filters.agent : "";
  const [searchInput, setSearchInput] = React.useState("");
  const [submittedSearch, setSubmittedSearch] = React.useState("");

  const isInitialFilter =
    filters.kind === "all" && validAgentId === "" && !filters.includeMine;

  const initialPageParam: string | undefined = undefined;
  const listQuery = useInfiniteQuery<
    OversightListConversationsResponseDto,
    Error,
    {
      readonly pages: readonly OversightListConversationsResponseDto[];
      readonly pageParams: readonly (string | undefined)[];
    },
    readonly unknown[],
    string | undefined
  >({
    queryKey: [
      "oversight",
      workspaceScope,
      "list",
      filters.kind,
      validAgentId,
      filters.includeMine,
    ],
    initialPageParam,
    ...(isInitialFilter
      ? { initialData: { pages: [initialList], pageParams: [undefined] } }
      : {}),
    queryFn: async ({ pageParam, signal }) => {
      const url = new URL(
        `/api/workspaces/${encodedSlug}/oversight/conversations`,
        window.location.origin,
      );
      if (filters.kind !== "all") url.searchParams.set("kind", filters.kind);
      if (validAgentId !== "") {
        url.searchParams.set("agentParticipantId", validAgentId);
      }
      url.searchParams.set(
        "includeMemberConversations",
        filters.includeMine ? "true" : "false",
      );
      url.searchParams.set("limit", "30");
      if (typeof pageParam === "string") {
        url.searchParams.set("cursor", pageParam);
      }
      const response = await fetchWorkspaceApi(url.toString(), {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      });
      if (response.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(
          readApiError(raw, "Unable to load agent communications."),
        );
      }
      const parsed = parseOversightListConversationsResponse(raw);
      if (parsed === undefined) {
        throw new Error("Invalid oversight conversations response.");
      }
      return parsed;
    },
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextCursor !== null
        ? lastPage.nextCursor
        : undefined,
  });

  const searchQuery = useQuery<WebOversightSearchResponse>({
    queryKey: [
      "oversight",
      workspaceScope,
      "search",
      submittedSearch,
      validAgentId,
    ],
    enabled: submittedSearch !== "",
    retry: false,
    queryFn: async ({ signal }) => {
      const url = new URL(
        `/api/workspaces/${encodedSlug}/oversight/search`,
        window.location.origin,
      );
      url.searchParams.set("query", submittedSearch);
      if (validAgentId !== "") {
        url.searchParams.set("agentParticipantId", validAgentId);
      }
      url.searchParams.set("limit", "25");
      const response = await fetchWorkspaceApi(url.toString(), {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      });
      if (response.status === 401) {
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(
          readApiError(raw, "Unable to search agent communications."),
        );
      }
      const parsed = parseOversightSearchMessagesResponse(raw);
      if (parsed === undefined) {
        throw new Error("Invalid oversight search response.");
      }
      return parsed;
    },
  });
  const directory = useQuery({
    ...peopleDirectoryQuery(workspaceSlug, workspaceScope),
    enabled: (searchQuery.data?.hits.length ?? 0) > 0,
  });

  const conversations = React.useMemo(() => {
    const merged: OversightConversationSummary[] = [];
    const seen = new Set<string>();
    for (const page of listQuery.data?.pages ?? []) {
      for (const item of page.conversations) {
        if (!seen.has(item.conversationId)) {
          seen.add(item.conversationId);
          merged.push(item);
        }
      }
    }
    return merged;
  }, [listQuery.data?.pages]);

  const includeMineId = React.useId();

  function handleSearchSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSubmittedSearch(searchInput.trim());
  }

  return (
    <ShellMain className="min-h-[calc(100dvh-3rem)] bg-canvas md:min-h-screen">
      <ShellHeader>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Eye className="h-4 w-4 text-accent" aria-hidden="true" />
            <h1 className="text-lg font-semibold text-ink">
              Agent Communications
            </h1>
            <Badge tone="neutral">Read-only</Badge>
          </div>
          <p className="text-xs text-ink-muted">
            Inspect live DMs and channels involving agents you own.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void listQuery.refetch()}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </ShellHeader>

      <ScrollArea className="flex-1 p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {ownedAgents.length === 0 && conversations.length === 0 ? (
            <Alert tone="info">
              <AlertTitle>No owned active agents</AlertTitle>
              <AlertDescription>
                You do not own any active agents in this workspace yet.
                Authorize or register an agent in Connections to inspect its
                conversations here.
              </AlertDescription>
              <div className="mt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  render={<Link href={`/w/${encodedSlug}/connections`} />}
                >
                  Open Connections
                </Button>
              </div>
            </Alert>
          ) : null}

          <Card>
            <CardContent className="space-y-4 pt-5">
              <div className="grid gap-4 md:grid-cols-3">
                <Select
                  value={filters.kind}
                  onValueChange={(value) => {
                    for (const item of OVERSIGHT_CONVERSATION_KINDS) {
                      if (item === value) {
                        void setFilters({ kind: item });
                        break;
                      }
                    }
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-xs font-medium text-ink">
                    Conversation kind
                  </SelectLabel>
                  <SelectTrigger aria-label="Conversation kind">
                    <SelectValue placeholder="All kinds" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectList>
                      <SelectItem value="all">All conversations</SelectItem>
                      <SelectItem value="dm">Agent DMs</SelectItem>
                      <SelectItem value="group_dm">Group DMs</SelectItem>
                      <SelectItem value="private_channel">
                        Private channels
                      </SelectItem>
                      <SelectItem value="public_channel">
                        Public channels
                      </SelectItem>
                    </SelectList>
                  </SelectContent>
                </Select>

                <Select
                  value={validAgentId === "" ? "__all__" : validAgentId}
                  onValueChange={(value) => {
                    if (typeof value === "string") {
                      void setFilters({
                        agent: value === "__all__" ? "" : value,
                      });
                    }
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-xs font-medium text-ink">
                    Owned agent
                  </SelectLabel>
                  <SelectTrigger aria-label="Owned agent">
                    <SelectValue placeholder="All owned agents" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectList>
                      <SelectItem value="__all__">All owned agents</SelectItem>
                      {ownedAgents.map((agent) => (
                        <SelectItem
                          key={agent.participantId}
                          value={agent.participantId}
                          label={`${agent.displayName} (@${agent.handle})`}
                        >
                          {agent.displayName} (@{agent.handle})
                        </SelectItem>
                      ))}
                    </SelectList>
                  </SelectContent>
                </Select>

                <div className="flex items-end pb-1.5">
                  <div className="flex items-center gap-2.5">
                    <Switch
                      id={includeMineId}
                      checked={filters.includeMine}
                      onCheckedChange={(checked) =>
                        void setFilters({ includeMine: checked === true })
                      }
                    />
                    <Label htmlFor={includeMineId} className="text-xs text-ink">
                      Include my conversations
                    </Label>
                  </div>
                </div>
              </div>

              <form
                onSubmit={handleSearchSubmit}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <Input
                  type="search"
                  aria-label="Search agent messages"
                  placeholder="Search messages across owned-agent conversations..."
                  value={searchInput}
                  onChange={(event) => {
                    const next = event.target.value;
                    setSearchInput(next);
                    if (next.trim() === "") setSubmittedSearch("");
                  }}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={searchInput.trim() === ""}
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <span>Search</span>
                </Button>
              </form>
            </CardContent>
          </Card>

          {submittedSearch !== "" ? (
            <Card
              data-testid="oversight-search-results"
              className="min-w-0 overflow-hidden"
            >
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle as="h2" className="min-w-0 break-words">
                    Search results for &ldquo;{submittedSearch}&rdquo;
                  </CardTitle>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setSearchInput("");
                      setSubmittedSearch("");
                    }}
                  >
                    Clear search
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {searchQuery.isPending ? (
                  <p className="text-sm text-ink-muted">Searching...</p>
                ) : searchQuery.isError ? (
                  <Alert tone="danger">
                    <AlertDescription>
                      {searchQuery.error instanceof Error
                        ? searchQuery.error.message
                        : "Oversight search failed."}
                    </AlertDescription>
                  </Alert>
                ) : (searchQuery.data?.hits ?? []).length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No matching messages found in owned-agent conversations.
                  </p>
                ) : (
                  <ul className="min-w-0 space-y-2.5">
                    {(searchQuery.data?.hits ?? []).map((hit) => {
                      const root = hit.threadRootMessageId ?? hit.messageId;
                      const href =
                        hit.threadRootMessageId !== null
                          ? `/w/${encodedSlug}/communications/${encodeURIComponent(hit.conversationId)}?thread=${encodeURIComponent(root)}&message=${encodeURIComponent(hit.messageId)}`
                          : `/w/${encodedSlug}/communications/${encodeURIComponent(hit.conversationId)}`;
                      return (
                        <li
                          key={hit.messageId}
                          data-testid="oversight-search-hit"
                          className="min-w-0 overflow-hidden rounded-lg border border-edge bg-surface-subtle p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <Badge tone="neutral">
                                {hit.channelSlug !== null
                                  ? `#${hit.channelSlug}`
                                  : formatOversightKindLabel(
                                      hit.conversationKind,
                                    )}
                              </Badge>
                              <span className="font-semibold text-ink">
                                {formatSenderName(
                                  identifyOversightSender(
                                    hit,
                                    conversations.find(
                                      (item) =>
                                        item.conversationId ===
                                        hit.conversationId,
                                    )?.members ?? [],
                                    directory.data ?? participants,
                                  ),
                                )}
                              </span>
                              <span className="font-mono text-ink-muted">
                                #{hit.sequence}
                              </span>
                            </div>
                            <Button
                              size="sm"
                              variant="secondary"
                              render={<Link href={href} />}
                            >
                              Inspect
                            </Button>
                          </div>
                          <p
                            data-testid="oversight-search-hit-snippet"
                            className="mt-1.5 min-w-0 truncate text-sm text-ink-secondary"
                          >
                            {hit.snippet}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          ) : null}

          {listQuery.isError ? (
            <Alert tone="danger">
              <AlertDescription>
                {listQuery.error instanceof Error
                  ? listQuery.error.message
                  : "Unable to load communications."}
              </AlertDescription>
            </Alert>
          ) : conversations.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center">
                <p className="text-sm text-ink-muted">
                  No matching owned-agent conversations found.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div
              className="space-y-3"
              data-testid="oversight-conversation-list"
            >
              {conversations.map((conv) => {
                const label = formatOversightConversationLabel(conv);
                const ownedMembers = conv.members.filter((member) =>
                  conv.ownedAgentParticipantIds.includes(member.participantId),
                );
                return (
                  <Card
                    key={conv.conversationId}
                    data-testid={`oversight-conversation-card-${conv.conversationId}`}
                    className="min-w-0 overflow-hidden"
                  >
                    <CardHeader>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle as="h2" className="truncate">
                              {label}
                            </CardTitle>
                            <Badge tone="neutral">
                              {formatOversightKindLabel(conv.kind)}
                            </Badge>
                            <Badge
                              tone={
                                conv.accessScope === "agent_owner"
                                  ? "accent"
                                  : "neutral"
                              }
                            >
                              {conv.accessScope === "agent_owner"
                                ? "Agent oversight"
                                : "Member"}
                            </Badge>
                            {conv.archivedAt !== null ? (
                              <Badge tone="warning">Archived</Badge>
                            ) : null}
                          </div>
                          <CardDescription>
                            {ownedMembers.length > 0
                              ? `Owned agents: ${ownedMembers.map((m) => m.displayName).join(", ")}`
                              : `${conv.members.length} members`}
                          </CardDescription>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          render={
                            <Link
                              href={`/w/${encodedSlug}/communications/${encodeURIComponent(conv.conversationId)}`}
                            />
                          }
                        >
                          Open read-only
                        </Button>
                      </div>
                    </CardHeader>
                    {conv.latestMessagePreview !== null ? (
                      <CardContent className="flex min-w-0 items-center justify-between gap-2 text-xs text-ink-secondary">
                        <p
                          data-testid="oversight-latest-preview"
                          className="min-w-0 flex-1 truncate"
                        >
                          <span className="font-semibold text-ink">
                            {formatSenderName(
                              identifyOversightSender(
                                conv.latestMessagePreview,
                                conv.members,
                                participants,
                              ),
                            )}
                            :
                          </span>{" "}
                          {conv.latestMessagePreview.snippet}
                        </p>
                        <time
                          dateTime={conv.latestMessagePreview.postedAt}
                          className="shrink-0 text-ink-muted"
                        >
                          {formatUtcDateTime(
                            conv.latestMessagePreview.postedAt,
                          )}{" "}
                          UTC
                        </time>
                      </CardContent>
                    ) : null}
                  </Card>
                );
              })}

              {listQuery.hasNextPage ? (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={listQuery.isFetchingNextPage}
                    onClick={() => void listQuery.fetchNextPage()}
                  >
                    {listQuery.isFetchingNextPage
                      ? "Loading..."
                      : "Load more conversations"}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </ScrollArea>
    </ShellMain>
  );
}
