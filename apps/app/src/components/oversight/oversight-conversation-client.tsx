"use client";

import type {
  OversightGetConversationResponseDto,
  OversightListEntitiesResponseDto,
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
  CardHeader,
  CardTitle,
  Resizable,
  ResizableHandle,
  ResizablePanel,
  ScrollArea,
  ShellHeader,
  ShellMain,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { ArrowLeft, Eye, RefreshCw } from "lucide-react";
import Link from "next/link";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import * as React from "react";
import {
  formatOversightConversationLabel,
  formatOversightKindLabel,
  OVERSIGHT_DETAIL_TABS,
  parseOversightGetConversationResponse,
  parseOversightListEntitiesResponse,
  parseOversightListMessagesResponse,
  type WebOversightListMessagesResponse,
} from "../../lib/oversight-model";
import { UUID_PATTERN } from "../../lib/return-url";
import {
  formatUtcDateTime,
  readApiError,
  readJsonSafe,
} from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { DESKTOP_MEDIA_QUERY } from "../chrome/mobile-shell-model";
import { MessageRevisionsDialog } from "../message-revisions-dialog";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { OversightEntitiesPanel } from "./oversight-entities-panel";
import { OversightMessageCard } from "./oversight-message-blocks";
import { OversightThreadDrawer } from "./oversight-thread-drawer";

interface OversightConversationClientProps {
  readonly workspaceSlug: string;
  readonly accessibleChannelSlugs?: readonly string[] | undefined;
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly initialDetail: OversightGetConversationResponseDto;
  readonly initialMessages: WebOversightListMessagesResponse;
}

class OversightHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function purgeOversightConversationCache(
  queryClient: Pick<QueryClient, "removeQueries" | "invalidateQueries">,
  workspaceScope: string,
  conversationId: string,
): void {
  queryClient.removeQueries({
    queryKey: ["oversight", workspaceScope, "detail", conversationId],
  });
  queryClient.removeQueries({
    queryKey: ["oversight", workspaceScope, "messages", conversationId],
  });
  queryClient.removeQueries({
    queryKey: ["oversight", workspaceScope, "entities", conversationId],
  });
  queryClient.removeQueries({
    queryKey: ["oversight", workspaceScope, "thread", conversationId],
  });
  queryClient.removeQueries({
    queryKey: ["oversight-revisions", workspaceScope, conversationId],
  });
  queryClient.removeQueries({
    queryKey: ["oversight", workspaceScope, "search"],
  });
  void queryClient.invalidateQueries({
    queryKey: ["oversight", workspaceScope, "sidebar"],
  });
  void queryClient.invalidateQueries({
    queryKey: ["oversight", workspaceScope, "list"],
  });
}

export function OversightConversationClient({
  workspaceSlug,
  accessibleChannelSlugs = [],
  participants,
  initialDetail,
  initialMessages,
}: OversightConversationClientProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const encodedSlug = encodeURIComponent(workspaceSlug);
  const conversationId = initialDetail.conversation.conversationId;
  const encodedConv = encodeURIComponent(conversationId);

  const [urlState, setUrlState] = useQueryStates(
    {
      tab: parseAsStringLiteral(OVERSIGHT_DETAIL_TABS).withDefault("messages"),
      thread: parseAsString.withDefault(""),
      message: parseAsString.withDefault(""),
    },
    { history: "replace" },
  );

  const [accessLost, setAccessLost] = React.useState(false);
  const [revisionsMessageId, setRevisionsMessageId] = React.useState<
    string | null
  >(null);
  const [revisionsTick, setRevisionsTick] = React.useState(0);
  const [isMobile, setIsMobile] = React.useState(false);

  React.useEffect(() => {
    const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
    setIsMobile(!media.matches);
    const onChange = (event: MediaQueryListEvent) =>
      setIsMobile(!event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const activeThreadRootId = UUID_PATTERN.test(urlState.thread)
    ? urlState.thread
    : null;
  const activeTargetMessageId =
    activeThreadRootId !== null && UUID_PATTERN.test(urlState.message)
      ? urlState.message
      : null;

  const markAccessLost = React.useCallback(() => {
    setAccessLost(true);
    setRevisionsMessageId(null);
    purgeOversightConversationCache(
      queryClient,
      workspaceScope,
      conversationId,
    );
  }, [queryClient, workspaceScope, conversationId]);

  React.useEffect(() => {
    if (!accessLost) return;
    purgeOversightConversationCache(
      queryClient,
      workspaceScope,
      conversationId,
    );
  }, [accessLost, queryClient, workspaceScope, conversationId]);

  const detailQuery = useQuery<
    OversightGetConversationResponseDto,
    OversightHttpError
  >({
    queryKey: ["oversight", workspaceScope, "detail", conversationId],
    ...(accessLost ? {} : { initialData: initialDetail }),
    enabled: !accessLost,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetchWorkspaceApi(
        `/api/workspaces/${encodedSlug}/oversight/conversations/${encodedConv}`,
        { cache: "no-store", headers: { accept: "application/json" }, signal },
      );
      if (response.status === 401) {
        window.location.assign("/login");
        throw new OversightHttpError(401, "Session expired.");
      }
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        if (response.status === 404) markAccessLost();
        throw new OversightHttpError(
          response.status,
          readApiError(raw, "Unable to load conversation."),
        );
      }
      const parsed = parseOversightGetConversationResponse(raw);
      if (parsed === undefined) {
        throw new OversightHttpError(
          503,
          "Invalid oversight conversation payload.",
        );
      }
      return parsed;
    },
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
    queryFn: async ({ pageParam, signal }) => {
      const url = new URL(
        `/api/workspaces/${encodedSlug}/oversight/conversations/${encodedConv}/messages`,
        window.location.origin,
      );
      url.searchParams.set("limit", "50");
      if (typeof pageParam === "string") {
        url.searchParams.set("beforeSequence", pageParam);
      }
      const response = await fetchWorkspaceApi(url.toString(), {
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
        if (response.status === 404) markAccessLost();
        throw new OversightHttpError(
          response.status,
          readApiError(raw, "Unable to load messages."),
        );
      }
      const parsed = parseOversightListMessagesResponse(raw);
      if (parsed === undefined) {
        throw new OversightHttpError(
          503,
          "Invalid oversight messages payload.",
        );
      }
      return parsed;
    },
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextBeforeSequence !== null
        ? lastPage.nextBeforeSequence
        : undefined,
  });

  const isEntityTab =
    urlState.tab === "requests" ||
    urlState.tab === "handoffs" ||
    urlState.tab === "approvals" ||
    urlState.tab === "knowledge" ||
    urlState.tab === "memory" ||
    urlState.tab === "artefacts";

  const entitiesQuery = useQuery<
    OversightListEntitiesResponseDto,
    OversightHttpError
  >({
    queryKey: ["oversight", workspaceScope, "entities", conversationId],
    enabled: !accessLost && isEntityTab,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetchWorkspaceApi(
        `/api/workspaces/${encodedSlug}/oversight/conversations/${encodedConv}/entities?limit=100`,
        { cache: "no-store", headers: { accept: "application/json" }, signal },
      );
      if (response.status === 401) {
        window.location.assign("/login");
        throw new OversightHttpError(401, "Session expired.");
      }
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        if (response.status === 404) markAccessLost();
        throw new OversightHttpError(
          response.status,
          readApiError(raw, "Unable to load conversation entities."),
        );
      }
      const parsed = parseOversightListEntitiesResponse(raw);
      if (parsed === undefined) {
        throw new OversightHttpError(
          503,
          "Invalid oversight entities payload.",
        );
      }
      return parsed;
    },
  });

  const refreshAll = React.useCallback(async () => {
    if (accessLost) return;
    await Promise.all([
      detailQuery.refetch(),
      messagesQuery.refetch(),
      isEntityTab ? entitiesQuery.refetch() : Promise.resolve(),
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
    if (revisionsMessageId !== null) {
      setRevisionsTick((tick) => tick + 1);
    }
  }, [
    accessLost,
    detailQuery,
    messagesQuery,
    entitiesQuery,
    isEntityTab,
    activeThreadRootId,
    revisionsMessageId,
    queryClient,
    workspaceScope,
    conversationId,
  ]);

  useWorkspaceEvent(
    ["oversight-detail", "thread", "revisions"],
    (matched) => {
      if (accessLost) return;
      if (matched.has("oversight-detail")) {
        void detailQuery.refetch();
        void messagesQuery.refetch();
        if (isEntityTab) void entitiesQuery.refetch();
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
        setRevisionsTick((tick) => tick + 1);
      }
    },
    {
      conversationId,
      threadRootMessageId: activeThreadRootId,
      messageId: revisionsMessageId,
    },
  );

  const detail = detailQuery.data ?? initialDetail;
  const conversation = detail.conversation;
  const label = formatOversightConversationLabel(conversation);
  const ownedAgents = conversation.members.filter((member) =>
    conversation.ownedAgentParticipantIds.includes(member.participantId),
  );
  const isChannel =
    conversation.kind === "public_channel" ||
    conversation.kind === "private_channel";

  const messages = React.useMemo(() => {
    const pages = messagesQuery.data?.pages ?? [];
    const byId = new Map<string, WebConversationMessage>();
    for (let index = pages.length - 1; index >= 0; index -= 1) {
      const page = pages[index];
      if (page === undefined) continue;
      for (const msg of page.messages) {
        byId.set(msg.id, msg);
      }
    }
    return [...byId.values()].sort((left, right) => {
      const a = BigInt(left.sequence);
      const b = BigInt(right.sequence);
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }, [messagesQuery.data?.pages]);

  if (accessLost) {
    return (
      <ShellMain className="min-h-screen bg-canvas">
        <ShellHeader>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold text-ink">
              Oversight access ended
            </h1>
          </div>
        </ShellHeader>
        <div className="p-6">
          <Alert tone="warning" data-testid="oversight-access-lost">
            <AlertTitle>Conversation no longer accessible</AlertTitle>
            <AlertDescription>
              You no longer have Agent Oversight access to this conversation.
              Agent ownership may have transferred, the agent may have been
              revoked, or the agent may have left the conversation.
            </AlertDescription>
            <div className="mt-4">
              <Button
                variant="secondary"
                size="sm"
                render={<Link href={`/w/${encodedSlug}/communications`} />}
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to Agent Communications</span>
              </Button>
            </div>
          </Alert>
        </div>
      </ShellMain>
    );
  }

  const messagesFeedContent = (
    <ScrollArea className="h-full flex-1 px-4 py-4 sm:px-6 sm:py-5">
      <div className="mb-4">
        <Alert tone="info" data-testid="oversight-readonly-banner">
          <AlertTitle>Read-only Agent Oversight</AlertTitle>
          <AlertDescription>
            {conversation.accessScope === "agent_owner"
              ? `Visible because you own ${ownedAgents.map((a) => a.displayName).join(", ") || "an active agent"} in this conversation. Posting, editing, and actions are disabled.`
              : "You are inspecting this conversation in read-only Agent Oversight mode."}
          </AlertDescription>
        </Alert>
      </div>

      {messagesQuery.hasNextPage ? (
        <div className="mb-4 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={messagesQuery.isFetchingNextPage}
            onClick={() => void messagesQuery.fetchNextPage()}
          >
            {messagesQuery.isFetchingNextPage
              ? "Loading..."
              : "Load older messages"}
          </Button>
        </div>
      ) : null}

      {messages.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No messages in this conversation yet.
        </p>
      ) : (
        <ol
          aria-label="Oversight messages"
          data-testid="oversight-message-feed"
          className="space-y-3"
        >
          {messages.map((message) => (
            <OversightMessageCard
              key={message.id}
              workspaceSlug={workspaceSlug}
              accessibleChannelSlugs={accessibleChannelSlugs}
              participants={participants}
              message={message}
              isActiveThread={activeThreadRootId === message.id}
              onOpenThread={(rootId) =>
                void setUrlState({ thread: rootId, message: "" })
              }
              onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
            />
          ))}
        </ol>
      )}
    </ScrollArea>
  );

  return (
    <ShellMain className="relative min-h-[calc(100dvh-3rem)] md:h-dvh md:min-h-0 md:overflow-hidden">
      <ShellHeader className="flex-wrap">
        <div className="min-w-[min(12rem,100%)] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Back to Agent Communications"
              render={<Link href={`/w/${encodedSlug}/communications`} />}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Eye className="h-4 w-4 text-accent" aria-hidden="true" />
            <h1 className="truncate text-lg font-semibold text-ink">{label}</h1>
            <Badge tone="neutral">
              {formatOversightKindLabel(conversation.kind)}
            </Badge>
            <Badge tone="accent">Read-only oversight</Badge>
            {conversation.archivedAt !== null ? (
              <Badge tone="warning">Archived</Badge>
            ) : null}
          </div>
          {conversation.purpose !== null && conversation.purpose !== "" ? (
            <p className="truncate text-xs text-ink-muted">
              {conversation.purpose}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Refresh oversight conversation"
          onClick={() => void refreshAll()}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      </ShellHeader>

      <Tabs
        value={urlState.tab}
        onValueChange={(next) => {
          for (const candidate of OVERSIGHT_DETAIL_TABS) {
            if (candidate === next) {
              void setUrlState({ tab: candidate });
              break;
            }
          }
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="shrink-0 overflow-x-auto border-b border-edge bg-surface px-4 py-1">
          <TabsList aria-label="Oversight conversation views">
            <TabsTab value="messages">Messages</TabsTab>
            <TabsTab value="requests">Requests</TabsTab>
            <TabsTab value="handoffs">Handoffs</TabsTab>
            <TabsTab value="approvals">Approvals</TabsTab>
            <TabsTab value="knowledge">Knowledge</TabsTab>
            <TabsTab value="memory">Memory</TabsTab>
            <TabsTab value="artefacts">Artefacts</TabsTab>
            <TabsTab value="members">
              Members ({conversation.members.length})
            </TabsTab>
            {isChannel ? (
              <TabsTab value="instructions">Instructions</TabsTab>
            ) : null}
          </TabsList>
        </div>

        <TabsPanel
          value="messages"
          className="mt-0 flex min-h-0 flex-1 flex-row"
        >
          {isMobile ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {messagesFeedContent}
              {activeThreadRootId !== null ? (
                <OversightThreadDrawer
                  workspaceSlug={workspaceSlug}
                  accessibleChannelSlugs={accessibleChannelSlugs}
                  participants={participants}
                  conversationId={conversationId}
                  threadRootMessageId={activeThreadRootId}
                  targetMessageId={activeTargetMessageId}
                  isMobile
                  onClose={() => void setUrlState({ thread: "", message: "" })}
                  onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
                  onAccessLost={markAccessLost}
                />
              ) : null}
            </div>
          ) : (
            <Resizable orientation="horizontal" className="min-h-0 flex-1">
              <ResizablePanel
                id="oversight-feed"
                minSize={35}
                className="flex min-h-0 flex-col"
              >
                {messagesFeedContent}
              </ResizablePanel>
              {activeThreadRootId !== null ? (
                <>
                  <ResizableHandle aria-label="Resize oversight thread panel" />
                  <ResizablePanel
                    id="oversight-thread"
                    defaultSize={40}
                    minSize={25}
                    maxSize={60}
                    className="flex min-h-0 flex-col border-l border-edge"
                  >
                    <OversightThreadDrawer
                      workspaceSlug={workspaceSlug}
                      accessibleChannelSlugs={accessibleChannelSlugs}
                      participants={participants}
                      conversationId={conversationId}
                      threadRootMessageId={activeThreadRootId}
                      targetMessageId={activeTargetMessageId}
                      isMobile={false}
                      onClose={() =>
                        void setUrlState({ thread: "", message: "" })
                      }
                      onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
                      onAccessLost={markAccessLost}
                    />
                  </ResizablePanel>
                </>
              ) : null}
            </Resizable>
          )}
        </TabsPanel>

        {(
          [
            "requests",
            "handoffs",
            "approvals",
            "knowledge",
            "memory",
            "artefacts",
          ] as const
        ).map((entityTab) => (
          <TabsPanel
            key={entityTab}
            value={entityTab}
            className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
          >
            <OversightEntitiesPanel
              workspaceSlug={workspaceSlug}
              tab={entityTab}
              entities={entitiesQuery.data ?? null}
              loading={entitiesQuery.isPending}
              error={entitiesQuery.isError ? entitiesQuery.error.message : null}
            />
          </TabsPanel>
        ))}

        <TabsPanel
          value="members"
          className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
        >
          <div className="space-y-2.5">
            {conversation.members.map((member) => {
              const isOwned = conversation.ownedAgentParticipantIds.includes(
                member.participantId,
              );
              return (
                <Card key={member.participantId}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div>
                      <p className="text-sm font-medium text-ink">
                        {member.displayName}{" "}
                        <span className="font-mono text-xs text-ink-muted">
                          @{member.handle}
                        </span>
                      </p>
                      <p className="text-xs text-ink-muted">
                        {member.kind} · {member.conversationRole}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {isOwned ? (
                        <Badge tone="accent">Owned agent</Badge>
                      ) : null}
                      <Badge tone={member.active ? "success" : "neutral"}>
                        {member.active ? "Active" : "Inactive"}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsPanel>

        {isChannel ? (
          <TabsPanel
            value="instructions"
            className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
          >
            {detail.instructions === null ||
            detail.instructions.latest === null ? (
              <p className="text-sm text-ink-muted">
                No channel instructions published yet.
              </p>
            ) : (
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle as="h2">
                      Version {detail.instructions.latest.version}
                    </CardTitle>
                    <time
                      dateTime={detail.instructions.latest.createdAt}
                      className="text-xs text-ink-muted"
                    >
                      {formatUtcDateTime(detail.instructions.latest.createdAt)}{" "}
                      UTC
                    </time>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="whitespace-pre-wrap break-words text-sm text-ink">
                    {detail.instructions.latest.body}
                  </p>
                </CardContent>
              </Card>
            )}
          </TabsPanel>
        ) : null}
      </Tabs>

      <MessageRevisionsDialog
        workspaceSlug={workspaceSlug}
        accessibleChannelSlugs={accessibleChannelSlugs}
        conversationId={conversationId}
        messageId={revisionsMessageId}
        refreshTick={revisionsTick}
        oversight
        onClose={() => setRevisionsMessageId(null)}
      />
    </ShellMain>
  );
}
