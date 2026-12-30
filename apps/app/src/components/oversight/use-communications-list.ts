"use client";
import type { OversightListConversationsResponseDto } from "@nech/contracts";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  parseAsBoolean,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs";
import * as React from "react";
import {
  OVERSIGHT_CONVERSATION_KINDS,
  parseOversightListConversationsResponse,
  parseOversightSearchMessagesResponse,
  type OversightConversationSummary,
  type WebOversightSearchResponse,
} from "../../lib/oversight-model";

import { UUID_PATTERN } from "../../lib/return-url";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
import { useOptionalWorkspaceId } from "../providers";

export function useCommunicationsList(
  workspaceSlug: string,
  initialList: OversightListConversationsResponseDto,
) {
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

  return {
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
  };
}
