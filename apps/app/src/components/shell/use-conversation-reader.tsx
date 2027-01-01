"use client";

import type { Readers } from "../../lib/readers";
import { Alert, AlertDescription, AlertTitle, ScrollArea } from "@nech/ui";
import * as React from "react";
import { UUID_PATTERN } from "../../lib/uuid-pattern";
import type { WebSearchMessageHit } from "../../lib/workspace-shell-model";
import { COMPOSER_INPUT_ID } from "../message-composer";
import { FilteredThreads } from "../feed/filtered-threads";
import { MessageFeed } from "../message-feed";
import { UnreadNoticeBar } from "../feed/unread-notice-bar";
import { useReading } from "../feed/use-reading";
import { ChatFileDrop } from "./chat-file-drop";
import { ConversationComposerFooter } from "./conversation-composer-footer";
import type { ConversationTab } from "./conversation-tabs";
import { ThreadDrawer } from "../thread-drawer";
import { useAddressEntry, type AddressPatch } from "../use-address-entry";
import { useWorkspaceEvent } from "../workspace-chrome";
import type { useConversationView } from "./use-conversation-view";

interface OpenedThread {
  readonly rootId: string;
  readonly targetMessageId: string | null;
  readonly newFromMessageId: string | null;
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

export function useConversationReader(
  state: ReturnType<typeof useConversationView>,
  activeTab: ConversationTab,
  urlState: { thread: string; message: string; label: string },
  write: (patch: AddressPatch) => void,
) {
  const {
    router,
    refreshPage,
    queryClient,
    workspaceSlug,
    workspaceId,
    isMobile,
    chrome,
    shellQueryKey,
    loadedCount,
    isLoadedSinceOpen,
    view,
    activeConversation,
    activeChannel,
    activeDm,
    activeConvId,
    isStaleChannelRoute,
    activeLabel,
    activeIsArchived,
    conversationReady,
    canManageActiveChannel,
    memory,
    scope,
    outbox,
    fileController,
    attachableArtefacts,
  } = state;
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
    write,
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

  function filterLabel(label: string) {
    write({ ...CLOSED_THREAD, label: label || null });
  }
  const isFeedShown = activeTab === "threads" && !urlState.label;
  React.useEffect(
    () => (isFeedShown ? memory.openChat(scope) : undefined),
    [isFeedShown, memory, scope],
  );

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
      refreshPage();
    }
  }, [queryClient, workspaceId, isStaleChannelRoute, refreshPage]);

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

        {urlState.label && activeConvId ? (
          <FilteredThreads
            workspaceSlug={workspaceSlug}
            conversationId={activeConvId}
            view={view}
            members={activeMemberOptions}
            label={urlState.label}
            onFilterLabel={filterLabel}
            onOpenThread={openThread}
            onOpenRevisions={setRevisionsMessageId}
            onMutated={refreshShell}
            activeThreadRootId={activeThreadRootId}
          />
        ) : (
          <MessageFeed
            onFilterLabel={filterLabel}
            key={activeConvId}
            activeThreadRootId={activeThreadRootId}
            workspaceSlug={workspaceSlug}
            view={view}
            readers={readers}
            canWrite={view.viewer.canSend && !activeIsArchived}
            refreshTick={historyRefreshTick}
            reading={reading}
            outbox={outbox}
            onRetryUnsent={(key) => memory.retry(scope, key)}
            onDeleteUnsent={(key) => memory.remove(scope, key)}
            onStopUnsent={(key) => memory.stop(scope, key)}
            onSendWithout={(key, files) =>
              memory.sendWithout(scope, key, files)
            }
            onOpenThread={openThread}
            onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
            onMutated={refreshShell}
          />
        )}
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
        onFilterLabel={filterLabel}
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

  return {
    revisionsMessageId,
    setRevisionsMessageId,
    revisionsRefreshTick,
    activeMemberOptions,
    reading,
    refreshShell,
    handleSelectSearchHit,
    showThreadPanel,
    feedAndComposer,
    threadDrawerNode,
  };
}
