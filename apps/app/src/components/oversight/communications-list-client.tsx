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
  CompactButton,
  Input,
  Label,
  Switch,
} from "@nech/ui";
import { RefreshCw, Search } from "lucide-react";
import * as React from "react";
import {
  OVERSIGHT_CONVERSATION_KINDS,
  type OversightConversationKindFilter,
} from "../../lib/oversight-model";
import { Subpage } from "../chrome/subpage";
import {
  EmptyList,
  ConversationRow,
  SearchHitRow,
} from "./communications-rows";
import { useCommunicationsList } from "./use-communications-list";
import { BackToPeople } from "../connections/back-to-people";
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
  const {
    encodedSlug,
    filters,
    setFilters,
    validAgentId,
    searchInput,
    setSearchInput,
    submittedSearch,
    setSubmittedSearch,
    isInitialFilter,
    listQuery,
    searchQuery,
    directory,
    conversations,
  } = useCommunicationsList(workspaceSlug, initialList);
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
    <Subpage
      title="AI to AI"
      className="max-w-5xl"
      facts={
        <>
          <Badge tone="accent">Read-only</Badge>
          <span className="hidden md:block">
            <BackToPeople
              workspaceSlug={workspaceSlug}
              agentId={
                ownedAgents.find(
                  ({ participantId }) => participantId === validAgentId,
                )?.participantId ?? null
              }
            />
          </span>
        </>
      }
      actions={
        <CompactButton
          variant="ghost"
          size="bar-icon"
          aria-label="Refresh"
          onClick={() => void listQuery.refetch()}
        >
          <RefreshCw aria-hidden className="size-4" />
        </CompactButton>
      }
      filters={{
        count: [
          filters.kind !== "all",
          validAgentId,
          filters.includeMine,
          submittedSearch,
        ].filter(Boolean).length,
        clear: () => {
          closeSearch();
          void setFilters(null);
        },
        fields: (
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
        ),
      }}
    >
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
    </Subpage>
  );
}
