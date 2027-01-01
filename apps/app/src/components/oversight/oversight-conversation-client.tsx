"use client";

import type {
  OversightGetConversationResponseDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  Resizable,
  ResizableHandle,
  ResizablePanel,
  ShellMain,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import * as React from "react";
import { indexLiveWork } from "../../lib/ai-questions-model";
import {
  listSidesToMessage,
  OVERSIGHT_DETAIL_TABS,
  type WebOversightListMessagesResponse,
} from "../../lib/oversight-model";
import { UUID_PATTERN } from "../../lib/return-url";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
import { DESKTOP_MEDIA_QUERY } from "../chrome/mobile-shell-model";
import { MessageRevisionsDialog } from "../message-revisions-dialog";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceChrome } from "../workspace-chrome";
import {
  OversightAccessLostView,
  OversightConversationHeader,
  OversightInstructionsPanel,
  OversightMembersPanel,
  OversightMessagesFeed,
  useMinuteClock,
} from "./oversight-conversation-views";
import { OversightEntitiesPanel } from "./oversight-entities-panel";
import { OversightThreadDrawer } from "./oversight-thread-drawer";
import { useOversightConversationData } from "./use-oversight-conversation";

interface OversightConversationClientProps {
  readonly workspaceSlug: string;
  readonly accessibleChannelSlugs?: readonly string[] | undefined;
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly initialDetail: OversightGetConversationResponseDto;
  readonly initialMessages: WebOversightListMessagesResponse;
}

const ENTITY_TABS = [
  "requests",
  "handoffs",
  "approvals",
  "knowledge",
  "memory",
  "artefacts",
] as const;

export function purgeOversightConversationCache(
  queryClient: Pick<QueryClient, "removeQueries" | "invalidateQueries">,
  workspaceScope: string,
  conversationId: string,
): void {
  for (const key of [
    "detail",
    "messages",
    "entities",
    "thread",
    "answer",
  ] as const) {
    queryClient.removeQueries({
      queryKey: ["oversight", workspaceScope, key, conversationId],
    });
  }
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
  participants: shellParticipants,
  initialDetail,
  initialMessages,
}: OversightConversationClientProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const directory = useQuery(
    peopleDirectoryQuery(workspaceSlug, workspaceScope),
  );
  const participants = directory.data ?? shellParticipants;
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

  const bumpRevisionsTick = React.useCallback(() => {
    setRevisionsTick((tick) => tick + 1);
  }, []);

  const isEntityTab = ENTITY_TABS.some((tab) => tab === urlState.tab);
  const { detail, messages, messagesQuery, entitiesQuery, refreshAll } =
    useOversightConversationData({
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
      onMarkAccessLost: markAccessLost,
      onBumpRevisionsTick: bumpRevisionsTick,
    });

  const chrome = useWorkspaceChrome();
  const { data, isError, isFetching } = entitiesQuery;
  const live = React.useMemo(
    () => indexLiveWork({ data, isError, isFetching }),
    [data, isError, isFetching],
  );
  const nowMs = useMinuteClock();
  const conversation = detail.conversation;
  const sidesToMessage =
    chrome.status === "ready" && chrome.viewer.canCreateDm
      ? listSidesToMessage(
          conversation,
          chrome.viewer.participantId,
          participants,
        )
      : [];
  const isChannel =
    conversation.kind === "public_channel" ||
    conversation.kind === "private_channel";

  if (accessLost) {
    return <OversightAccessLostView />;
  }

  const messagesFeedContent = (
    <OversightMessagesFeed
      workspaceSlug={workspaceSlug}
      workspaceScope={workspaceScope}
      accessibleChannelSlugs={accessibleChannelSlugs}
      participants={participants}
      conversation={conversation}
      messages={messages}
      live={live}
      nowMs={nowMs}
      error={
        messagesQuery.error?.message ??
        (entitiesQuery.isError
          ? `The current states could not load. ${entitiesQuery.error.message}`
          : null)
      }
      activeThreadRootId={activeThreadRootId}
      hasNextPage={messagesQuery.hasNextPage}
      isFetchingNextPage={messagesQuery.isFetchingNextPage}
      onFetchNextPage={() => void messagesQuery.fetchNextPage()}
      onRetry={() => void refreshAll()}
      onAccessLost={markAccessLost}
      onOpenThread={(rootId) =>
        void setUrlState({ thread: rootId, message: "" })
      }
      onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
    />
  );

  const threadDrawer =
    activeThreadRootId !== null ? (
      <OversightThreadDrawer
        workspaceSlug={workspaceSlug}
        accessibleChannelSlugs={accessibleChannelSlugs}
        participants={participants}
        members={conversation.members}
        conversationId={conversationId}
        threadRootMessageId={activeThreadRootId}
        targetMessageId={activeTargetMessageId}
        live={live}
        nowMs={nowMs}
        isMobile={isMobile}
        onClose={() => void setUrlState({ thread: "", message: "" })}
        onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
        onAccessLost={markAccessLost}
      />
    ) : null;

  return (
    <ShellMain className="relative h-[calc(100dvh-var(--shell-top)-var(--shell-bottom))] min-h-0 overflow-hidden">
      <OversightConversationHeader
        workspaceSlug={workspaceSlug}
        workspaceScope={workspaceScope}
        conversation={conversation}
        participants={participants}
        sidesToMessage={sidesToMessage}
        onRefresh={() => void refreshAll()}
      />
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
        <div className="shrink-0">
          <TabsList look="line" aria-label="Parts of this conversation">
            <TabsTab look="line" value="messages">
              Messages
            </TabsTab>
            <TabsTab look="line" value="requests">
              Requests
            </TabsTab>
            <TabsTab look="line" value="handoffs">
              Handoffs
            </TabsTab>
            <TabsTab look="line" value="approvals">
              Approvals
            </TabsTab>
            <TabsTab look="line" value="knowledge">
              Knowledge
            </TabsTab>
            <TabsTab look="line" value="memory">
              Memory
            </TabsTab>
            <TabsTab look="line" value="artefacts">
              Artefacts
            </TabsTab>
            <TabsTab look="line" value="members">
              Members ({conversation.members.length})
            </TabsTab>
            {isChannel ? (
              <TabsTab look="line" value="instructions">
                Instructions
              </TabsTab>
            ) : null}
          </TabsList>
        </div>

        <TabsPanel
          value="messages"
          className="mt-0 flex min-h-0 flex-1 flex-row"
        >
          <Resizable orientation="horizontal" className="min-h-0 flex-1">
            <ResizablePanel
              id="oversight-feed"
              minSize={35}
              className="flex min-h-0 flex-col"
            >
              {messagesFeedContent}
            </ResizablePanel>
            {threadDrawer !== null && !isMobile ? (
              <>
                <ResizableHandle aria-label="Resize oversight thread panel" />
                <ResizablePanel
                  id="oversight-thread"
                  defaultSize={40}
                  minSize={25}
                  maxSize={60}
                  className="flex min-h-0 flex-col border-l border-edge"
                >
                  {threadDrawer}
                </ResizablePanel>
              </>
            ) : null}
          </Resizable>
          {isMobile ? threadDrawer : null}
        </TabsPanel>

        {ENTITY_TABS.map((entityTab) => (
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
              onRetry={() => void refreshAll()}
            />
          </TabsPanel>
        ))}

        <TabsPanel
          value="members"
          className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
        >
          <OversightMembersPanel conversation={conversation} />
        </TabsPanel>

        {isChannel ? (
          <TabsPanel
            value="instructions"
            className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
          >
            <OversightInstructionsPanel instructions={detail.instructions} />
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
