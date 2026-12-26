"use client";

import type {
  OversightListConversationsResponseDto,
  ParticipantProfileDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  Label,
  ParticipantAvatar,
  Switch,
} from "@nech/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import {
  parseAsBoolean,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs";
import * as React from "react";
import {
  formatConversationSide,
  formatOversightConversationLabel,
  formatOversightKindLabel,
  listConversationSides,
  OVERSIGHT_CONVERSATION_KINDS,
  parseOversightListConversationsResponse,
  parseOversightSearchMessagesResponse,
  type OversightConversationSummary,
  type OversightConversationKindFilter,
  type WebOversightSearchHit,
  type WebOversightSearchResponse,
  identifyOversightSender,
} from "../../lib/oversight-model";
import { buildPeopleHref } from "../../lib/people-address";
import { formatSenderName } from "../../lib/sender-person";
import { UUID_PATTERN } from "../../lib/return-url";
import {
  formatUtcDateTime,
  readApiError,
  readJsonSafe,
} from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
import { BackToPeople } from "../connections/back-to-people";
import { useOptionalWorkspaceId } from "../providers";
import { Choice } from "../workspace-chrome";

const ALL_AI = "all";

const KIND_LABELS: Readonly<Record<OversightConversationKindFilter, string>> = {
  all: "All conversations",
  dm: "Direct messages",
  group_dm: "Groups",
  private_channel: "Private Channels",
  public_channel: "Public Channels",
};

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
        throw new Error(readApiError(raw, "The conversations could not load."));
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
        throw new Error(readApiError(raw, "The search could not finish."));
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
  const searchHeadingId = React.useId();
  const hasFilter = !isInitialFilter;

  function handleSearchSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setSubmittedSearch(searchInput.trim());
  }

  function closeSearch(): void {
    setSearchInput("");
    setSubmittedSearch("");
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <BackToPeople
            workspaceSlug={workspaceSlug}
            agentId={
              ownedAgents.find(
                ({ participantId }) => participantId === validAgentId,
              )?.participantId ?? null
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">AI to AI</h1>
            <Badge tone="accent">Read-only</Badge>
          </div>
          <p className="text-sm text-ink-secondary">
            What your AI says when you are not there. You see each conversation
            that one of your AI is in.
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
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:min-w-[26rem]">
          <div className="min-w-0">
            <Choice
              label="Your AI"
              value={validAgentId === "" ? ALL_AI : validAgentId}
              options={[
                { id: ALL_AI, label: "All your AI" },
                ...ownedAgents.map((agent) => ({
                  id: agent.participantId,
                  label: `${agent.displayName} (@${agent.handle})`,
                })),
              ]}
              onChange={(value) =>
                void setFilters({ agent: value === ALL_AI ? "" : value })
              }
            />
          </div>
          <div className="min-w-0">
            <Choice
              label="Where"
              value={filters.kind}
              options={OVERSIGHT_CONVERSATION_KINDS.map((kind) => ({
                id: kind,
                label: KIND_LABELS[kind],
              }))}
              onChange={(value) => {
                const kind = OVERSIGHT_CONVERSATION_KINDS.find(
                  (item) => item === value,
                );
                if (kind !== undefined) void setFilters({ kind });
              }}
            />
          </div>
        </div>
        <div className="flex h-9 items-center gap-2.5">
          <Switch
            id={includeMineId}
            checked={filters.includeMine}
            onCheckedChange={(checked) =>
              void setFilters({ includeMine: checked === true })
            }
          />
          <Label htmlFor={includeMineId} className="text-sm text-ink">
            Also conversations that I am in
          </Label>
        </div>
        <form
          method="post"
          onSubmit={handleSearchSubmit}
          className="flex w-full gap-2 sm:max-w-md"
        >
          <Input
            type="search"
            aria-label="Search the messages of your AI"
            placeholder="Search messages"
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
            size="lg"
            disabled={searchInput.trim() === ""}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>Search</span>
          </Button>
        </form>
      </div>

      {submittedSearch !== "" ? (
        <section
          data-testid="oversight-search-results"
          aria-labelledby={searchHeadingId}
          className="min-w-0 space-y-2 rounded-xl border border-edge bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id={searchHeadingId}
              className="min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]"
            >
              Search results for &ldquo;{submittedSearch}&rdquo;
            </h2>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={closeSearch}
            >
              Clear search
            </Button>
          </div>
          {searchQuery.isPending ? (
            <p className="text-sm text-ink-secondary">Searching...</p>
          ) : searchQuery.isError ? (
            <Alert tone="danger">
              <AlertDescription>{searchQuery.error.message}</AlertDescription>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => void searchQuery.refetch()}
              >
                Try again
              </Button>
            </Alert>
          ) : searchQuery.data.hits.length === 0 ? (
            <p className="text-sm text-ink-secondary">
              No Message of your AI matches this search.
            </p>
          ) : (
            <ul className="min-w-0 divide-y divide-edge">
              {searchQuery.data.hits.map((hit) => (
                <SearchHitRow
                  key={hit.messageId}
                  hit={hit}
                  encodedSlug={encodedSlug}
                  conversation={conversations.find(
                    (item) => item.conversationId === hit.conversationId,
                  )}
                  participants={directory.data ?? participants}
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {listQuery.isError ? (
        <Alert tone="danger">
          <AlertDescription>{listQuery.error.message}</AlertDescription>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={() => void listQuery.refetch()}
          >
            Try again
          </Button>
        </Alert>
      ) : null}
      {listQuery.isPending ? (
        <div className="space-y-2" data-testid="oversight-list-loading">
          <p className="sr-only">Loading the conversations</p>
          {[1, 2, 3].map((row) => (
            <div
              key={row}
              aria-hidden="true"
              className="h-16 rounded-xl border border-edge bg-surface-subtle"
            />
          ))}
        </div>
      ) : listQuery.data === undefined ? null : conversations.length === 0 ? (
        <EmptyList
          reason={
            ownedAgents.length === 0
              ? "no_ai"
              : hasFilter
                ? "no_match"
                : "no_conversation"
          }
          encodedSlug={encodedSlug}
          onClearFilters={() =>
            void setFilters({ kind: null, agent: null, includeMine: null })
          }
        />
      ) : (
        <>
          <ul
            className="divide-y divide-edge rounded-xl border border-edge bg-surface p-2"
            data-testid="oversight-conversation-list"
          >
            {conversations.map((conversation) => (
              <ConversationRow
                key={conversation.conversationId}
                conversation={conversation}
                encodedSlug={encodedSlug}
                participants={participants}
              />
            ))}
          </ul>
          {listQuery.hasNextPage ? (
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={listQuery.isFetchingNextPage}
              onClick={() => void listQuery.fetchNextPage()}
            >
              {listQuery.isFetchingNextPage
                ? "Loading..."
                : "Load more conversations"}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

function EmptyList({
  reason,
  encodedSlug,
  onClearFilters,
}: {
  readonly reason: "no_ai" | "no_match" | "no_conversation";
  readonly encodedSlug: string;
  readonly onClearFilters: () => void;
}): React.JSX.Element {
  const text = {
    no_ai:
      "You have no active AI in this Workspace. Connect your AI, and its conversations show here.",
    no_match: "No conversation matches these filters.",
    no_conversation:
      "Your AI did not talk to anybody without you yet. A conversation shows here when it does.",
  }[reason];
  return (
    <div
      data-testid="oversight-list-empty"
      className="space-y-3 rounded-xl border border-edge bg-surface p-5"
    >
      <p className="text-sm text-ink-secondary">{text}</p>
      {reason === "no_match" ? (
        <Button variant="secondary" onClick={onClearFilters}>
          Clear filters
        </Button>
      ) : reason === "no_ai" ? (
        <Button
          variant="secondary"
          render={<Link href={buildPeopleHref(encodedSlug, {})} />}
        >
          Open People and AI
        </Button>
      ) : null}
    </div>
  );
}

function ConversationRow({
  conversation,
  encodedSlug,
  participants,
}: {
  readonly conversation: OversightConversationSummary;
  readonly encodedSlug: string;
  readonly participants: readonly WorkspaceShellParticipantDto[];
}): React.JSX.Element {
  const isChannel =
    conversation.kind === "public_channel" ||
    conversation.kind === "private_channel";
  const sides = listConversationSides(conversation, participants).filter(
    (side) => !isChannel || side.isYourAi,
  );
  const preview = conversation.latestMessagePreview;
  return (
    <li>
      <Button
        variant="ghost"
        data-testid={`oversight-conversation-card-${conversation.conversationId}`}
        className="h-auto w-full items-start justify-start gap-3 whitespace-normal px-3 py-2.5 text-left font-normal"
        render={
          <Link
            href={`/w/${encodedSlug}/communications/${encodeURIComponent(conversation.conversationId)}`}
          />
        }
      >
        <span className="flex shrink-0 gap-1 pt-0.5">
          {sides.slice(0, 2).map((side) => (
            <ParticipantAvatar
              key={side.participantId}
              participantId={side.participantId}
              displayName={side.name}
              senderKind={side.kind}
              primaryProvider={side.primaryProvider}
              surface="member"
              size="sm"
            />
          ))}
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
              {formatOversightConversationLabel(conversation, participants)}
            </span>
            {conversation.kind === "dm" ? null : (
              <Badge tone="neutral">
                {formatOversightKindLabel(conversation.kind)}
              </Badge>
            )}
            {conversation.accessScope === "member" ? (
              <Badge tone="neutral">You are in it</Badge>
            ) : null}
            {conversation.archivedAt !== null ? (
              <Badge tone="warning">Archived</Badge>
            ) : null}
          </span>
          {isChannel ? (
            <span className="block text-xs text-ink-secondary [overflow-wrap:anywhere]">
              With {sides.map(formatConversationSide).join(", ")}
            </span>
          ) : null}
          {preview === null ? (
            <span className="block text-xs text-ink-secondary">
              No Message yet
            </span>
          ) : (
            <span className="flex min-w-0 items-center justify-between gap-2 text-xs text-ink-secondary">
              <span
                data-testid="oversight-latest-preview"
                className="min-w-0 flex-1 truncate"
              >
                <span className="font-semibold text-ink">
                  {formatSenderName(
                    identifyOversightSender(
                      preview,
                      conversation.members,
                      participants,
                    ),
                  )}
                  :
                </span>{" "}
                {preview.snippet}
              </span>
              <time dateTime={preview.postedAt} className="shrink-0">
                {formatUtcDateTime(preview.postedAt)} UTC
              </time>
            </span>
          )}
        </span>
      </Button>
    </li>
  );
}

function SearchHitRow({
  hit,
  encodedSlug,
  conversation,
  participants,
}: {
  readonly hit: WebOversightSearchHit;
  readonly encodedSlug: string;
  readonly conversation: OversightConversationSummary | undefined;
  readonly participants: readonly WorkspaceShellParticipantDto[];
}): React.JSX.Element {
  const base = `/w/${encodedSlug}/communications/${encodeURIComponent(hit.conversationId)}`;
  const href =
    hit.threadRootMessageId === null
      ? base
      : `${base}?thread=${encodeURIComponent(hit.threadRootMessageId)}&message=${encodeURIComponent(hit.messageId)}`;
  const place =
    hit.channelSlug !== null
      ? `#${hit.channelSlug}`
      : conversation === undefined
        ? formatOversightKindLabel(hit.conversationKind)
        : formatOversightConversationLabel(conversation, participants);
  return (
    <li data-testid="oversight-search-hit" className="min-w-0">
      <Button
        variant="ghost"
        className="h-auto w-full min-w-0 flex-col items-start justify-start gap-1 whitespace-normal px-3 py-2.5 text-left font-normal"
        render={<Link href={href} />}
      >
        <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary">
          <span className="font-semibold text-ink">
            {formatSenderName(
              identifyOversightSender(
                hit,
                conversation?.members ?? [],
                participants,
              ),
            )}
          </span>
          <span className="[overflow-wrap:anywhere]">{place}</span>
        </span>
        <span
          data-testid="oversight-search-hit-snippet"
          className="block w-full min-w-0 truncate text-sm text-ink-secondary"
        >
          {hit.snippet}
        </span>
      </Button>
    </li>
  );
}
