"use client";

import type {
  OversightGetConversationResponseDto,
  OversightListEntitiesResponseDto,
} from "@nech/contracts";
import {
  useInfiniteQuery,
  useQuery,
  type QueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import { nextQuestionRefreshMs } from "../../lib/ai-questions-model";
import {
  parseOversightGetConversationResponse,
  parseOversightListEntitiesResponse,
  parseOversightListMessagesResponse,
  type WebOversightListMessagesResponse,
} from "../../lib/oversight-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { useWorkspaceEvent } from "../workspace-chrome";

class OversightHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function fetchOversightJson<T>(
  url: string,
  signal: AbortSignal,
  fallbackError: string,
  invalidPayloadMessage: string,
  parse: (raw: unknown) => T | undefined,
  onNotFound: () => void,
): Promise<T> {
  const response = await fetchWorkspaceApi(url, {
    cache: "no-store",
    headers: { accept: "application/json" },
    signal,
  });
  if (response.status === 401) {
    window.location.assign("/login");
    throw new OversightHttpError(401, "Session expired.");
  }
  const raw = await readJsonSafe(response);
  if (!response.ok) {
    if (response.status === 404) onNotFound();
    throw new OversightHttpError(
      response.status,
      readApiError(raw, fallbackError),
    );
  }
  const parsed = parse(raw);
  if (parsed === undefined) {
    throw new OversightHttpError(503, invalidPayloadMessage);
  }
  return parsed;
}

export function useOversightConversationData({
  queryClient,
  workspaceScope,
  encodedSlug,
  conversationId,
  encodedConv,
  initialDetail,
  initialMessages,
  accessLost,
  isEntityTab,
  activeThreadRootId,
  revisionsMessageId,
  onMarkAccessLost,
  onBumpRevisionsTick,
}: {
  readonly queryClient: QueryClient;
  readonly workspaceScope: string;
  readonly encodedSlug: string;
  readonly conversationId: string;
  readonly encodedConv: string;
  readonly initialDetail: OversightGetConversationResponseDto;
  readonly initialMessages: WebOversightListMessagesResponse;
  readonly accessLost: boolean;
  readonly isEntityTab: boolean;
  readonly activeThreadRootId: string | null;
  readonly revisionsMessageId: string | null;
  readonly onMarkAccessLost: () => void;
  readonly onBumpRevisionsTick: () => void;
}) {
  const detailQuery = useQuery<
    OversightGetConversationResponseDto,
    OversightHttpError
  >({
    queryKey: ["oversight", workspaceScope, "detail", conversationId],
    ...(accessLost ? {} : { initialData: initialDetail }),
    enabled: !accessLost,
    retry: false,
    queryFn: ({ signal }) =>
      fetchOversightJson(
        `/api/workspaces/${encodedSlug}/oversight/conversations/${encodedConv}`,
        signal,
        "Unable to load conversation.",
        "Invalid oversight conversation payload.",
        parseOversightGetConversationResponse,
        onMarkAccessLost,
      ),
  });

  const initialPageParam: string | undefined = undefined;
  const messagesQuery = useInfiniteQuery<
    WebOversightListMessagesResponse,
    OversightHttpError,
    {
      readonly pages: readonly WebOversightListMessagesResponse[];
      readonly pageParams: readonly (string | undefined)[];
    },
    readonly unknown[],
    string | undefined
  >({
    queryKey: ["oversight", workspaceScope, "messages", conversationId],
    initialPageParam,
    ...(accessLost
      ? {}
      : { initialData: { pages: [initialMessages], pageParams: [undefined] } }),
    enabled: !accessLost,
    retry: false,
    queryFn: ({ pageParam, signal }) => {
      const url = new URL(
        `/api/workspaces/${encodedSlug}/oversight/conversations/${encodedConv}/messages`,
        window.location.origin,
      );
      url.searchParams.set("limit", "50");
      if (typeof pageParam === "string") {
        url.searchParams.set("beforeSequence", pageParam);
      }
      return fetchOversightJson(
        url.toString(),
        signal,
        "Unable to load messages.",
        "Invalid oversight messages payload.",
        parseOversightListMessagesResponse,
        onMarkAccessLost,
      );
    },
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextBeforeSequence !== null
        ? lastPage.nextBeforeSequence
        : undefined,
  });

  const messages = React.useMemo(() => {
    const pages = messagesQuery.data?.pages ?? [];
    const byId = new Map<string, WebConversationMessage>();
    for (let index = pages.length - 1; index >= 0; index -= 1) {
      const page = pages[index];
      if (page === undefined) continue;
      for (const msg of page.messages) byId.set(msg.id, msg);
    }
    return [...byId.values()].sort((left, right) => {
      const a = BigInt(left.sequence);
      const b = BigInt(right.sequence);
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }, [messagesQuery.data?.pages]);

  const readsEntities =
    isEntityTab ||
    activeThreadRootId !== null ||
    messages.some(
      (message) =>
        message.knowledgeRequestId !== null ||
        message.requestId !== null ||
        message.handoffId !== null,
    );

  const entitiesQuery = useQuery<
    OversightListEntitiesResponseDto,
    OversightHttpError
  >({
    queryKey: ["oversight", workspaceScope, "entities", conversationId],
    enabled: !accessLost && readsEntities,
    retry: false,
    refetchInterval: (query) =>
      nextQuestionRefreshMs(
        query.state.data?.knowledgeRequests ?? [],
        Date.now(),
      ),
    queryFn: ({ signal }) =>
      fetchOversightJson(
        `/api/workspaces/${encodedSlug}/oversight/conversations/${encodedConv}/entities?limit=100`,
        signal,
        "Unable to load conversation entities.",
        "Invalid oversight entities payload.",
        parseOversightListEntitiesResponse,
        onMarkAccessLost,
      ),
  });

  const refreshAnswers = React.useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ["oversight", workspaceScope, "answer", conversationId],
      }),
    [queryClient, workspaceScope, conversationId],
  );

  const refreshAll = React.useCallback(async () => {
    if (accessLost) return;
    await Promise.all([
      detailQuery.refetch(),
      messagesQuery.refetch(),
      readsEntities ? entitiesQuery.refetch() : Promise.resolve(),
      refreshAnswers(),
    ]);
    if (activeThreadRootId !== null) {
      await queryClient.invalidateQueries({
        queryKey: [
          "oversight",
          workspaceScope,
          "thread",
          conversationId,
          activeThreadRootId,
        ],
      });
    }
    if (revisionsMessageId !== null) onBumpRevisionsTick();
  }, [
    accessLost,
    detailQuery,
    messagesQuery,
    entitiesQuery,
    readsEntities,
    refreshAnswers,
    activeThreadRootId,
    revisionsMessageId,
    queryClient,
    workspaceScope,
    conversationId,
    onBumpRevisionsTick,
  ]);

  useWorkspaceEvent(
    ["oversight-detail", "thread", "revisions"],
    (matched) => {
      if (accessLost) return;
      if (matched.has("oversight-detail")) {
        void detailQuery.refetch();
        void messagesQuery.refetch();
        if (readsEntities) void entitiesQuery.refetch();
        void refreshAnswers();
      }
      if (matched.has("thread") && activeThreadRootId !== null) {
        void queryClient.invalidateQueries({
          queryKey: [
            "oversight",
            workspaceScope,
            "thread",
            conversationId,
            activeThreadRootId,
          ],
        });
      }
      if (matched.has("revisions") && revisionsMessageId !== null) {
        onBumpRevisionsTick();
      }
    },
    {
      conversationId,
      threadRootMessageId: activeThreadRootId,
      messageId: revisionsMessageId,
    },
  );

  return {
    detail: detailQuery.data ?? initialDetail,
    messages,
    messagesQuery,
    entitiesQuery,
    refreshAll,
  };
}
