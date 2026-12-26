"use client";
import { ProjectAgentConnectPanel } from "./conversations/project-agent-connect-panel";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  createFileInputController,
  Label,
  Resizable,
  ResizableHandle,
  ResizablePanel,
  ScrollArea,
  ShellMain,
  Tabs,
  TabsPanel,
  Textarea,
} from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { parseAsString, useQueryStates } from "nuqs";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../lib/active-workspace";
import { isEmptyDraft } from "../lib/chat-memory";
import type { OpenChat } from "../lib/conversation-head";
import { firstPlaceOf } from "../lib/first-place";
import { isInFeed } from "../lib/read-position";
import type { Readers } from "../lib/readers";
import { fetchWorkspaceApi } from "../lib/workspace-fetch";
import {
  filterAttachableCleanArtefacts,
  parseListArtefactsResponse,
  type AttachableArtefactOption,
} from "../lib/m4-client-model";
import { conversationViews, UUID_PATTERN } from "../lib/return-url";
import { readApiError, readJsonSafe } from "../lib/shared";
import {
  activeConversationIdOf,
  channelAuditConversationId,
  parseWorkspaceShellView,
  type WebSearchMessageHit,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import { DESKTOP_MEDIA_QUERY } from "./chrome/mobile-shell-model";
import { ChannelAuditPanel } from "./channel-audit-panel";
import {
  ChannelInstructionsPanel,
  ConversationMembersPanel,
} from "./conversation-panels";
import { KnowledgePanel } from "./knowledge-client";
import { RequestsPanel } from "./m4-requests-client";
import { MemoryPanel } from "./memory-client";
import { COMPOSER_INPUT_ID } from "./message-composer";
import { MessageFeed } from "./message-feed";
import { MessageRevisionsDialog } from "./message-revisions-dialog";
import { useChatMemory, useOutbox } from "./chat-memory-provider";
import { FirstPlaceScript } from "./feed/first-place-script";
import { UnreadNoticeBar } from "./feed/unread-notice-bar";
import { useReading } from "./feed/use-reading";
import { ChatFileDrop } from "./shell/chat-file-drop";
import { ConversationComposerFooter } from "./shell/conversation-composer-footer";
import { ConversationHeader } from "./shell/conversation-header";
import {
  ConversationTabs,
  type ConversationTab,
} from "./shell/conversation-tabs";
import { ThreadDrawer } from "./thread-drawer";
import { useAddressEntry, type AddressPatch } from "./use-address-entry";
import { useOnePageForItsSteps } from "./use-one-page-for-its-steps";
import {
  formatDirectMessageLabel,
  useWorkspaceChrome,
  useWorkspaceEvent,
} from "./workspace-chrome";

export type WorkspaceShellRouteKind = "channel" | "dm" | "empty";

interface OpenedThread {
  readonly rootId: string;
  readonly targetMessageId: string | null;
  readonly newFromMessageId: string | null;
}

interface WorkspaceShellClientProps {
  readonly apiOrigin?: string;
  readonly initialView: WorkspaceShellView;
  readonly routeKind?: WorkspaceShellRouteKind | undefined;
}

const CLOSED_THREAD: AddressPatch = {
  thread: null,
  message: null,
  threadPicture: null,
};

function focusReader(readerIsIn: "feed" | "thread"): void {
  const viewport = '[data-slot="scroll-area-viewport"]';
  document
    .querySelector<HTMLElement>(
      readerIsIn === "feed"
        ? `${viewport}:has([data-testid="message-feed"])`
        : `[data-testid="thread-drawer"] ${viewport}`,
    )
    ?.focus({ preventScroll: true });
}

function newerView(
  cached: WorkspaceShellView | undefined,
  fromServer: WorkspaceShellView,
): WorkspaceShellView {
  if (cached === undefined) return fromServer;
  const age = (view: WorkspaceShellView): bigint => {
    const chat = view.activeConversation;
    if (chat === null) return 0n;
    const { lastSequence, lastReadSequence } =
      chat.kind === "channel" ? chat.channel : chat.directMessage;
    return BigInt(lastSequence) + BigInt(lastReadSequence);
  };
  return age(cached) > age(fromServer) ? cached : fromServer;
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = React.useState(false);

  React.useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    )
      return;
    const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const update = (): void => setIsMobile(!mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return isMobile;
}

export function WorkspaceShellClient({
  initialView,
  routeKind = "channel",
  apiOrigin,
}: WorkspaceShellClientProps): React.JSX.Element {
  const router = useRouter();
  useOnePageForItsSteps();
  const queryClient = useQueryClient();
  const workspaceSlug = initialView.workspace.slug;
  const workspaceId = initialView.workspace.id;
  const isMobile = useIsMobileViewport();

  const targetChannelSlug =
    routeKind === "channel" ? (initialView.activeChannel?.slug ?? null) : null;
  const targetConversationId =
    routeKind === "dm" || routeKind === "channel"
      ? activeConversationIdOf(initialView)
      : null;
  const queryTargetKey =
    routeKind === "dm"
      ? `dm:${targetConversationId ?? "none"}`
      : routeKind === "channel"
        ? `ch:${targetConversationId ?? "none"}:${targetChannelSlug ?? "none"}`
        : "empty";

  const chrome = useWorkspaceChrome();

  const shellQueryKey = ["workspace-shell", workspaceId, queryTargetKey];
  const shellQuery = useQuery<WorkspaceShellView>({
    queryKey: shellQueryKey,
    enabled: chrome.status === "ready" && chrome.realtimeStatus !== "revoked",
    queryFn: async ({ signal }) => {
      const url = new URL(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/shell`,
        window.location.origin,
      );
      if (
        (routeKind === "dm" || routeKind === "channel") &&
        targetConversationId !== null
      ) {
        url.searchParams.set("conversationId", targetConversationId);
        url.searchParams.set("strict", "1");
      } else if (routeKind === "channel" && targetChannelSlug !== null) {
        url.searchParams.set("channel", targetChannelSlug);
        url.searchParams.set("strict", "1");
      }
      url.searchParams.set("unread", "1");
      const response = await fetchWorkspaceApi(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: {
          accept: "application/json",
          [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
        },
        signal,
      });
      if (response.status === 401) {
        queryClient.clear();
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const data = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(data, "Unable to load conversation."));
      }
      const parsedView = parseWorkspaceShellView(data);
      if (parsedView === undefined) {
        throw new Error("Invalid workspace shell payload.");
      }
      return parsedView;
    },
    initialData: initialView,
  });

  const loadedCount =
    queryClient.getQueryState(shellQueryKey)?.dataUpdateCount ?? 0;
  const [opened, setOpened] = React.useState({ queryTargetKey, loadedCount });
  if (opened.queryTargetKey !== queryTargetKey)
    setOpened({ queryTargetKey, loadedCount });
  const isLoadedSinceOpen =
    shellQuery.dataUpdatedAt > 0 &&
    opened.queryTargetKey === queryTargetKey &&
    loadedCount > opened.loadedCount;
  const view = isLoadedSinceOpen
    ? (shellQuery.data ?? initialView)
    : newerView(shellQuery.data, initialView);
  const activeConversation = view.activeConversation;
  const activeChannel =
    activeConversation?.kind === "channel"
      ? activeConversation.channel
      : view.activeChannel;
  const auditConversationId = channelAuditConversationId(
    view.viewer.canManageWorkspace,
    activeConversation,
    activeChannel?.conversationId,
  );
  const activeDm =
    activeConversation?.kind === "direct_message"
      ? activeConversation.directMessage
      : null;

  const activeConvId = activeConversationIdOf(view);
  const activeChannelSlug = activeChannel?.slug ?? null;
  const isStaleChannelRoute =
    routeKind === "channel" &&
    activeChannelSlug !== null &&
    targetChannelSlug !== null &&
    activeChannelSlug !== targetChannelSlug;
  const activeLabel =
    activeChannel !== null
      ? `#${activeChannel.slug}`
      : activeDm !== null
        ? formatDirectMessageLabel(activeDm, view.viewer.participantId)
        : view.workspace.name;
  const openChat: OpenChat | null =
    activeConversation ??
    (activeChannel === null
      ? null
      : { kind: "channel", channel: activeChannel });
  const activeIsArchived =
    activeChannel !== null && activeChannel.archivedAt !== null;

  const conversationReady = activeConvId !== null && !shellQuery.isError;
  const canManageActiveChannel =
    activeChannel !== null &&
    (activeChannel.viewerRole === "owner" ||
      (activeChannel.kind === "public_channel" &&
        view.viewer.canManageWorkspace));

  const [urlState, setUrlState] = useQueryStates(
    {
      view: parseAsString.withDefault(""),
      thread: parseAsString.withDefault(""),
      message: parseAsString.withDefault(""),
    },
    { history: "replace", shallow: true },
  );

  const isTabShown = (tab: ConversationTab): boolean =>
    (tab !== "audit" || auditConversationId !== undefined) &&
    (tab !== "instructions" || activeChannel !== null);
  const activeTab =
    conversationViews.find((tab) => tab === urlState.view && isTabShown(tab)) ??
    "threads";

  const urlThreadRootId = UUID_PATTERN.test(urlState.thread.trim())
    ? urlState.thread.trim()
    : null;
  const urlThreadTargetMessageId =
    urlThreadRootId !== null && UUID_PATTERN.test(urlState.message.trim())
      ? urlState.message.trim()
      : null;

  const threadEntry = useAddressEntry({
    layer: "thread",
    isOpen: urlThreadRootId !== null,
    write: (patch) => void setUrlState(patch),
  });
  const [openedThread, setOpenedThread] = React.useState<OpenedThread | null>(
    null,
  );
  const [threadOpenedCount, setThreadOpenedCount] = React.useState(0);
  if (openedThread !== null && threadEntry.isLeaving) setOpenedThread(null);
  function showThread(thread: OpenedThread, patch: AddressPatch = {}): void {
    setThreadOpenedCount((count) => count + 1);
    setOpenedThread(thread);
    threadEntry.open({
      ...patch,
      ...CLOSED_THREAD,
      thread: thread.rootId,
    });
  }

  const activeThreadRootId = threadEntry.isLeaving ? null : urlThreadRootId;
  const pressedThread =
    openedThread?.rootId === activeThreadRootId ? openedThread : null;
  const activeThreadTargetMessageId =
    urlThreadTargetMessageId ?? pressedThread?.targetMessageId ?? null;

  const memory = useChatMemory();
  const scope = React.useMemo(
    () => ({
      workspaceId,
      workspaceSlug,
      participantId: view.viewer.participantId,
      conversationId: activeConvId ?? "none",
      label: activeLabel,
      href:
        activeChannelSlug !== null
          ? `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(activeChannelSlug)}`
          : `/w/${encodeURIComponent(workspaceSlug)}/dm/${encodeURIComponent(activeConvId ?? "")}`,
    }),
    [
      workspaceId,
      workspaceSlug,
      view.viewer.participantId,
      activeConvId,
      activeLabel,
      activeChannelSlug,
    ],
  );
  const outbox = useOutbox(scope);
  const [fileController] = React.useState(createFileInputController);
  const isFeedShown = activeTab === "threads";
  React.useEffect(
    () => (isFeedShown ? memory.openChat(scope) : undefined),
    [isFeedShown, memory, scope],
  );

  const attachableArtefactsQuery = useQuery<
    readonly AttachableArtefactOption[]
  >({
    queryKey: ["conversation-artefacts", workspaceId, activeConvId],
    enabled:
      chrome.status === "ready" &&
      chrome.realtimeStatus !== "revoked" &&
      activeConvId !== null,
    queryFn: async ({ signal }) => {
      if (activeConvId === null) return [];
      const url = new URL(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts`,
        window.location.origin,
      );
      url.searchParams.set("conversationId", activeConvId);
      url.searchParams.set("limit", "50");
      const response = await fetchWorkspaceApi(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: {
          accept: "application/json",
          [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
        },
        signal,
      });
      const parsed = parseListArtefactsResponse(await readJsonSafe(response));
      if (!response.ok || parsed === undefined) {
        throw new Error("Unable to load files.");
      }
      return filterAttachableCleanArtefacts(parsed.artefacts);
    },
  });
  const attachableArtefacts = attachableArtefactsQuery.data ?? null;

  React.useEffect(() => {
    if (
      routeKind !== "channel" ||
      !isLoadedSinceOpen ||
      activeChannelSlug === null ||
      targetChannelSlug === null ||
      activeChannelSlug === targetChannelSlug
    ) {
      return;
    }
    const expectedPath = `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(activeChannelSlug)}`;
    const expected = expectedPath + window.location.search;
    if (isEmptyDraft(memory.getDraft(scope))) {
      router.replace(expected);
    } else if (window.location.pathname !== expectedPath) {
      window.history.replaceState(null, "", expected);
    }
  }, [
    routeKind,
    isLoadedSinceOpen,
    workspaceSlug,
    targetChannelSlug,
    activeChannelSlug,
    memory,
    scope,
    router,
  ]);

  const [threadRefreshTick, setThreadRefreshTick] = React.useState(0);
  const [historyRefreshTick, setHistoryRefreshTick] = React.useState(0);
  const [revisionsMessageId, setRevisionsMessageId] = React.useState<
    string | null
  >(null);
  const [revisionsRefreshTick, setRevisionsRefreshTick] = React.useState(0);
  const activeMemberOptions = activeConversation?.members ?? [];
  const activeLastReadSequence =
    activeChannel !== null
      ? activeChannel.lastReadSequence
      : activeDm !== null
        ? activeDm.lastReadSequence
        : "0";
  const activeLastSequence =
    activeChannel?.lastSequence ?? activeDm?.lastSequence ?? "0";
  React.useEffect(() => {
    memory.showSentUpTo(scope, activeLastSequence);
  }, [memory, scope, outbox, activeLastSequence]);
  const reading = useReading({
    workspaceId,
    workspaceSlug,
    conversationId: activeConvId,
    lastReadSequence: activeLastReadSequence,
    snapshotSequence: activeLastSequence,
    unread: view.unread,
    isFresh: isLoadedSinceOpen,
    isFeedShown,
    loadedCount,
    refresh: () => {
      void queryClient.refetchQueries({ queryKey: shellQueryKey, exact: true });
    },
    isLive: chrome.status === "ready" && chrome.realtimeStatus === "connected",
    onSignedOut: () => {
      memory.clear();
      queryClient.clear();
      window.location.assign("/login");
    },
  });

  React.useEffect(() => {
    setOpenedThread(null);
    setRevisionsMessageId(null);
  }, [activeConvId]);

  function openThread(rootId: string): void {
    const firstUnread =
      reading.unreadThreads.get(rootId)?.firstMessageId ?? null;
    showThread({
      rootId,
      targetMessageId: firstUnread,
      newFromMessageId: firstUnread,
    });
  }

  const refreshShell = React.useCallback(async (): Promise<void> => {
    setThreadRefreshTick((tick) => tick + 1);
    setRevisionsRefreshTick((tick) => tick + 1);
    await queryClient.invalidateQueries({
      queryKey: ["workspace-shell", workspaceId],
    });
    setHistoryRefreshTick((tick) => tick + 1);
    if (!isStaleChannelRoute) {
      router.refresh();
    }
  }, [queryClient, workspaceId, isStaleChannelRoute, router]);

  useWorkspaceEvent(
    ["thread", "revisions", "artefacts"],
    (intents) => {
      if (intents.has("thread")) setThreadRefreshTick((tick) => tick + 1);
      if (intents.has("revisions")) setRevisionsRefreshTick((tick) => tick + 1);
      if (intents.has("artefacts"))
        void queryClient.invalidateQueries({
          queryKey: ["conversation-artefacts", workspaceId],
        });
    },
    {
      conversationId: activeConvId,
      threadRootMessageId: activeThreadRootId,
      messageId: revisionsMessageId,
    },
  );

  function handleSelectSearchHit(hit: WebSearchMessageHit): void {
    const targetThreadRootId = hit.threadRootMessageId ?? hit.messageId;
    const targetMessageId =
      hit.threadRootMessageId !== null ? hit.messageId : null;
    if (hit.conversationId === activeConvId) {
      showThread(
        {
          rootId: targetThreadRootId,
          targetMessageId,
          newFromMessageId: null,
        },
        { view: null },
      );
      return;
    }
    const queryParams = new URLSearchParams({ thread: targetThreadRootId });
    if (targetMessageId !== null) {
      queryParams.set("message", targetMessageId);
    }
    const threadQuery = `?${queryParams.toString()}`;
    if (hit.channelSlug !== null) {
      router.push(
        `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(hit.channelSlug)}${threadQuery}`,
      );
    } else {
      router.push(
        `/w/${encodeURIComponent(workspaceSlug)}/dm/${encodeURIComponent(hit.conversationId)}${threadQuery}`,
      );
    }
  }

  const showThreadPanel = activeThreadRootId !== null && activeConvId !== null;

  const isFieldDisabled =
    !view.viewer.canSend || activeIsArchived || !conversationReady;
  const readers: Readers = {
    members: activeMemberOptions,
    viewerParticipantId: view.viewer.participantId,
    channelLabel: activeChannel === null ? null : activeLabel,
    isPrivate: activeChannel?.kind !== "public_channel",
  };
  const feedAndComposer = (
    <ChatFileDrop
      scope={scope}
      inputId={COMPOSER_INPUT_ID}
      controller={fileController}
      readers={readers}
      disabled={isFieldDisabled}
    >
      <ScrollArea className="flex-1 px-4 py-4 sm:px-6 sm:py-5">
        {activeIsArchived ? (
          <div className="mb-4">
            <Alert tone="warning">
              <AlertTitle>This channel is archived</AlertTitle>
              <AlertDescription>
                Message and instruction history stays readable, but new posts
                are disabled.
              </AlertDescription>
            </Alert>
          </div>
        ) : null}

        <MessageFeed
          key={activeConvId}
          activeThreadRootId={activeThreadRootId}
          workspaceSlug={workspaceSlug}
          view={view}
          activeLabel={activeLabel}
          members={activeMemberOptions}
          refreshTick={historyRefreshTick}
          reading={reading}
          outbox={outbox}
          onRetryUnsent={(key) => memory.retry(scope, key)}
          onDeleteUnsent={(key) => memory.remove(scope, key)}
          onStopUnsent={(key) => memory.stop(scope, key)}
          onSendWithout={(key, files) => memory.sendWithout(scope, key, files)}
          onOpenThread={openThread}
          onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
          onMutated={refreshShell}
        />
      </ScrollArea>

      <UnreadNoticeBar
        reading={reading}
        onOpenThread={openThread}
        onClosedAfterPress={focusReader}
      />

      <ConversationComposerFooter
        scope={scope}
        view={view}
        activeLabel={activeLabel}
        activeIsArchived={activeIsArchived}
        isDisabled={isFieldDisabled}
        readers={readers}
        fileController={fileController}
        attachableArtefacts={attachableArtefacts}
      />
    </ChatFileDrop>
  );

  const threadDrawerNode =
    showThreadPanel && activeConvId !== null && activeThreadRootId !== null ? (
      <ThreadDrawer
        chatScope={scope}
        isPrivate={readers.isPrivate}
        attachableArtefacts={attachableArtefacts}
        workspaceSlug={workspaceSlug}
        view={view}
        conversationId={activeConvId}
        threadRootMessageId={activeThreadRootId}
        targetMessageId={activeThreadTargetMessageId}
        openedCount={threadOpenedCount}
        newFromMessageId={pressedThread?.newFromMessageId ?? null}
        reading={reading}
        refreshTick={threadRefreshTick}
        isChannel={activeChannel !== null}
        isArchived={activeIsArchived}
        isMobile={isMobile}
        canManageChannel={canManageActiveChannel}
        channelName={activeChannel?.name ?? null}
        members={activeMemberOptions}
        onClose={() => threadEntry.close(CLOSED_THREAD)}
        onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
        onMutated={refreshShell}
      />
    ) : null;

  return (
    <ShellMain className="relative h-[calc(100dvh-var(--shell-top))] min-h-0 overflow-hidden">
      <ConversationHeader
        workspaceSlug={workspaceSlug}
        activeLabel={activeLabel}
        activeConvId={activeConvId}
        chat={openChat}
        members={activeMemberOptions}
        viewerParticipantId={view.viewer.participantId}
        messages={view.messages}
        canManageActiveChannel={canManageActiveChannel}
        isMobile={isMobile}
        onSelectSearchHit={handleSelectSearchHit}
        onChannelUpdated={(nextSlug) => {
          void queryClient.invalidateQueries({
            queryKey: ["workspace-shell", workspaceId],
          });
          if (
            activeChannel !== null &&
            (nextSlug !== activeChannel.slug || isStaleChannelRoute)
          ) {
            router.push(
              `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(nextSlug)}`,
            );
          } else {
            router.refresh();
          }
        }}
        onChannelArchived={() => {
          void refreshShell();
        }}
        onRefresh={() => {
          void refreshShell();
        }}
      />

      {shellQuery.isError ? (
        <div className="p-5">
          <Alert tone="danger">
            <AlertTitle>Unable to refresh conversation</AlertTitle>
            <AlertDescription>
              {shellQuery.error instanceof Error
                ? shellQuery.error.message
                : "Conversation request failed."}
            </AlertDescription>
            <div className="mt-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void shellQuery.refetch()}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            </div>
          </Alert>
        </div>
      ) : null}

      {activeConversation !== null ? (
        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            const tab = conversationViews.find((item) => item === next);
            if (tab !== undefined && isTabShown(tab)) {
              void setUrlState({ view: tab === "threads" ? "" : tab });
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <ConversationTabs
            active={activeTab}
            shown={conversationViews.filter(isTabShown)}
          />

          <TabsPanel
            value="threads"
            className="mt-0 flex min-h-0 flex-1 flex-row"
          >
            <Resizable orientation="horizontal" className="min-h-0 flex-1">
              <ResizablePanel
                id="workspace-feed-panel"
                minSize={35}
                className="flex min-h-0 flex-col"
              >
                {feedAndComposer}
              </ResizablePanel>
              {showThreadPanel && !isMobile ? (
                <>
                  <ResizableHandle
                    aria-label="Resize thread panel"
                    className="max-md:hidden"
                  />
                  <ResizablePanel
                    id="workspace-thread-panel"
                    defaultSize={40}
                    minSize={25}
                    maxSize={55}
                    className="flex min-h-0 flex-col border-l border-edge max-md:hidden"
                  >
                    {threadDrawerNode}
                  </ResizablePanel>
                </>
              ) : null}
            </Resizable>
            <FirstPlaceScript
              place={firstPlaceOf({
                messages: view.messages,
                target: reading.unseen.find(isInFeed) ?? null,
                hasOlder: view.nextBeforeSequence !== null,
              })}
            />
            {isMobile ? threadDrawerNode : null}
          </TabsPanel>

          {activeConvId ? (
            <>
              <TabsPanel value="tasks" className="mt-0 overflow-auto">
                {activeTab === "tasks" ? (
                  <RequestsPanel
                    key={activeConvId}
                    workspaceSlug={workspaceSlug}
                    viewerParticipantId={view.viewer.participantId}
                    canManageWorkspace={view.viewer.canManageWorkspace}
                    participants={view.participants}
                    conversations={[
                      {
                        id: activeConvId,
                        label: activeLabel,
                        kind:
                          activeConversation.kind === "channel"
                            ? activeConversation.channel.kind
                            : activeConversation.directMessage.kind,
                        archived: activeIsArchived,
                      },
                    ]}
                    lockedId={activeConvId}
                    initialRequests={[]}
                    initialSelectedRequestId={null}
                  />
                ) : null}
              </TabsPanel>
              <TabsPanel value="knowledge" className="mt-0 overflow-auto">
                {activeTab === "knowledge" ? (
                  <KnowledgePanel view={view} conversationId={activeConvId} />
                ) : null}
              </TabsPanel>
              <TabsPanel value="memory" className="mt-0 overflow-auto">
                {activeTab === "memory" ? (
                  <MemoryPanel view={view} conversationId={activeConvId} />
                ) : null}
              </TabsPanel>
            </>
          ) : null}
          <TabsPanel
            value="members"
            className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
          >
            <ConversationMembersPanel
              view={view}
              onMutated={refreshShell}
              onLeft={() => {
                void queryClient.invalidateQueries({
                  queryKey: ["workspace-shell", workspaceId],
                });
                router.push(`/w/${encodeURIComponent(workspaceSlug)}`);
              }}
            />
          </TabsPanel>

          {activeConversation.kind === "channel" ? (
            <TabsPanel
              value="instructions"
              className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
            >
              {!activeIsArchived && apiOrigin ? (
                <ProjectAgentConnectPanel
                  key={activeConversation.channel.conversationId}
                  apiOrigin={apiOrigin}
                  workspaceId={view.workspace.id}
                  workspaceSlug={workspaceSlug}
                  channel={activeConversation.channel}
                  participants={view.participants}
                />
              ) : null}
              <ChannelInstructionsPanel
                workspaceSlug={workspaceSlug}
                conversationId={activeConversation.channel.conversationId}
                instructions={activeConversation.instructions}
                canPublish={view.viewer.canManageWorkspace}
                isArchived={activeIsArchived}
                onPublished={refreshShell}
              />
            </TabsPanel>
          ) : null}
          {auditConversationId ? (
            <TabsPanel
              value="audit"
              className="mt-0 min-h-0 flex-1 overflow-y-auto"
            >
              <ChannelAuditPanel
                key={auditConversationId}
                workspaceSlug={workspaceSlug}
                conversationId={auditConversationId}
              />
            </TabsPanel>
          ) : null}
        </Tabs>
      ) : (
        <div className="flex flex-1 flex-col justify-between">
          <ScrollArea className="flex-1 px-4 py-4 sm:px-6 sm:py-5">
            <div className="rounded-xl border border-edge bg-surface p-5 sm:p-8 text-center">
              <h2 className="text-base font-semibold text-ink">
                No accessible channels
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Create a channel or join a public channel from the sidebar to
                view and post messages.
              </p>
            </div>
          </ScrollArea>

          <footer className="border-t border-edge bg-surface px-4 py-3 sm:px-6 sm:py-4">
            <form
              method="post"
              onSubmit={(e) => e.preventDefault()}
              className="space-y-3"
            >
              <Label htmlFor="channel-message-input">Message</Label>
              <Textarea
                id="channel-message-input"
                name="message"
                rows={3}
                placeholder="Select a channel first..."
                value=""
                readOnly
                disabled
              />
              <div className="flex justify-end">
                <Button type="submit" variant="primary" disabled>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Send message</span>
                </Button>
              </div>
            </form>
          </footer>
        </div>
      )}
      {activeConvId !== null ? (
        <MessageRevisionsDialog
          workspaceSlug={workspaceSlug}
          accessibleChannelSlugs={view.channels.map((channel) => channel.slug)}
          conversationId={activeConvId}
          messageId={revisionsMessageId}
          refreshTick={revisionsRefreshTick}
          onClose={() => setRevisionsMessageId(null)}
        />
      ) : null}
    </ShellMain>
  );
}
