"use client";
import { ProjectAgentConnectPanel } from "./conversations/project-agent-connect-panel";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Label,
  Resizable,
  ResizableHandle,
  ResizablePanel,
  ScrollArea,
  ShellMain,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Textarea,
} from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { parseAsString, useQueryStates } from "nuqs";
import * as React from "react";
import { formatSenderName } from "../lib/sender-person";
import {
  EXPECTED_WORKSPACE_ID_HEADER,
  writeBrowserActiveWorkspaceCookie,
} from "../lib/active-workspace";
import {
  beginEphemeralMutation,
  cancelEphemeralMutation,
  consumeEphemeralMutation,
  EPHEMERAL_MUTATION_OPTIONS,
  initialEphemeralMutationState,
  settleEphemeralMutation,
  type EphemeralMutationState,
} from "../lib/ephemeral-mutation";
import {
  filterAttachableCleanArtefacts,
  parseListArtefactsResponse,
  type AttachableArtefactOption,
} from "../lib/m4-client-model";
import {
  createPendingSubmission,
  toRetrySendInput,
  type PendingSubmission,
} from "../lib/pending-send";
import { conversationViews, UUID_PATTERN } from "../lib/return-url";
import { readApiError, readJsonSafe } from "../lib/shared";
import {
  activeConversationIdOf,
  channelAuditConversationId,
  composeShellMessage,
  parseMarkConversationReadResponse,
  parseSendMessageResponse,
  parseWorkspaceShellView,
  resolveLoadedReadSequence,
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
import { MessageFeed } from "./message-feed";
import { MessageRevisionsDialog } from "./message-revisions-dialog";
import { usePendingSend } from "./providers";
import { ConversationComposerFooter } from "./shell/conversation-composer-footer";
import { ConversationHeader } from "./shell/conversation-header";
import { ThreadDrawer } from "./thread-drawer";
import {
  formatDirectMessageLabel,
  useWorkspaceChrome,
  useWorkspaceEvent,
} from "./workspace-chrome";

export type WorkspaceShellRouteKind = "channel" | "dm" | "empty";

interface WorkspaceShellClientProps {
  readonly apiOrigin?: string;
  readonly initialView: WorkspaceShellView;
  readonly routeKind?: WorkspaceShellRouteKind | undefined;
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

  const shellQuery = useQuery<WorkspaceShellView>({
    queryKey: ["workspace-shell", workspaceId, queryTargetKey],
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
      const response = await fetch(url.toString(), {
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

  const view = shellQuery.data ?? initialView;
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
  const activeIsArchived =
    activeChannel !== null && activeChannel.archivedAt !== null;

  const conversationReady = activeConvId !== null && !shellQuery.isError;
  const canManageActiveChannel =
    activeChannel !== null &&
    (activeChannel.viewerRole === "owner" ||
      (activeChannel.kind === "public_channel" &&
        view.viewer.canManageWorkspace));

  const { pendingSend, setPendingSend, clearAllPending } =
    usePendingSend(workspaceId);

  React.useEffect(() => {
    if (routeKind === "empty") {
      writeBrowserActiveWorkspaceCookie({
        workspaceId,
        conversationId: null,
      });
      return;
    }
    if (activeConvId === null) return;
    if (routeKind === "channel" && activeIsArchived) {
      writeBrowserActiveWorkspaceCookie({
        workspaceId,
        conversationId: null,
        preserveConversationWhenNull: true,
      });
      return;
    }
    writeBrowserActiveWorkspaceCookie({
      workspaceId,
      conversationId: activeConvId,
    });
  }, [workspaceId, routeKind, activeConvId, activeIsArchived]);

  const [urlState, setUrlState] = useQueryStates(
    {
      view: parseAsString.withDefault(""),
      thread: parseAsString.withDefault(""),
      message: parseAsString.withDefault(""),
    },
    { history: "replace", shallow: true },
  );

  const activeTab: (typeof conversationViews)[number] = React.useMemo(() => {
    const requested = urlState.view;
    const matched = conversationViews.find(
      (item) =>
        item === requested &&
        (item !== "audit" || auditConversationId !== undefined) &&
        (item !== "instructions" || activeChannel !== null),
    );
    return matched ?? "threads";
  }, [urlState.view, auditConversationId, activeChannel]);

  const urlThreadRootId = UUID_PATTERN.test(urlState.thread.trim())
    ? urlState.thread.trim()
    : null;
  const urlThreadTargetMessageId =
    urlThreadRootId !== null && UUID_PATTERN.test(urlState.message.trim())
      ? urlState.message.trim()
      : null;

  const [localThread, setLocalThread] = React.useState<{
    readonly rootId: string;
    readonly targetMessageId: string | null;
  } | null>(null);

  const activeThreadRootId = localThread?.rootId ?? urlThreadRootId;
  const activeThreadTargetMessageId =
    localThread !== null
      ? localThread.targetMessageId
      : urlThreadTargetMessageId;

  const [draftText, setDraftText] = React.useState("");
  const [selectedArtefactVersionIds, setSelectedArtefactVersionIds] =
    React.useState<readonly string[]>([]);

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
      const response = await fetch(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: {
          accept: "application/json",
          [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
        },
        signal,
      });
      if (!response.ok) return [];
      const data = await readJsonSafe(response);
      const parsed = parseListArtefactsResponse(data);
      return parsed === undefined
        ? []
        : filterAttachableCleanArtefacts(parsed.artefacts);
    },
  });
  const attachableArtefacts = attachableArtefactsQuery.data ?? [];

  React.useEffect(() => {
    if (
      routeKind !== "channel" ||
      !shellQuery.isFetchedAfterMount ||
      activeChannelSlug === null ||
      targetChannelSlug === null ||
      activeChannelSlug === targetChannelSlug
    ) {
      return;
    }
    const expectedPath = `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(activeChannelSlug)}`;
    if (draftText === "") {
      router.replace(expectedPath);
    } else if (
      typeof window !== "undefined" &&
      window.location.pathname !== expectedPath
    ) {
      window.history.replaceState(window.history.state, "", expectedPath);
    }
  }, [
    routeKind,
    shellQuery.isFetchedAfterMount,
    workspaceSlug,
    targetChannelSlug,
    activeChannelSlug,
    draftText,
    router,
  ]);

  const [threadRefreshTick, setThreadRefreshTick] = React.useState(0);
  const [historyRefreshTick, setHistoryRefreshTick] = React.useState(0);
  const [loadedThreadSequences, setLoadedThreadSequences] = React.useState<
    readonly string[]
  >([]);
  const [revisionsMessageId, setRevisionsMessageId] = React.useState<
    string | null
  >(null);
  const [revisionsRefreshTick, setRevisionsRefreshTick] = React.useState(0);
  const [markReadError, setMarkReadError] = React.useState<string | null>(null);
  const markReadAbortRef = React.useRef<AbortController | null>(null);
  const markReadSeqRef = React.useRef(0);
  const [composerError, setComposerError] = React.useState<string | null>(null);

  const activeMemberOptions = activeConversation?.members ?? [];
  const activeUnreadCount =
    activeChannel !== null
      ? activeChannel.unreadCount
      : activeDm !== null
        ? activeDm.unreadCount
        : 0;
  const activeLastReadSequence =
    activeChannel !== null
      ? activeChannel.lastReadSequence
      : activeDm !== null
        ? activeDm.lastReadSequence
        : "0";
  const activeLastSequence =
    activeChannel !== null
      ? activeChannel.lastSequence
      : activeDm !== null
        ? activeDm.lastSequence
        : null;
  const activeLoadedHeadSequence = resolveLoadedReadSequence(
    view.messages,
    loadedThreadSequences,
    activeLastSequence,
  );
  const canMarkLoadedRead =
    activeUnreadCount > 0 &&
    activeConvId !== null &&
    activeLoadedHeadSequence !== null &&
    /^(0|[1-9][0-9]*)$/.test(activeLastReadSequence) &&
    BigInt(activeLoadedHeadSequence) > BigInt(activeLastReadSequence);

  React.useEffect(() => {
    markReadSeqRef.current += 1;
    markReadAbortRef.current?.abort();
    setLocalThread(null);
    setLoadedThreadSequences([]);
    setRevisionsMessageId(null);
    setSelectedArtefactVersionIds([]);
    setMarkReadError(null);
    return () => {
      markReadSeqRef.current += 1;
      markReadAbortRef.current?.abort();
    };
  }, [activeConvId]);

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

  const markReadMutation = useMutation<
    void,
    Error,
    { readonly conversationId: string; readonly lastReadSequence: string }
  >({
    mutationFn: async ({ conversationId, lastReadSequence }) => {
      markReadAbortRef.current?.abort();
      const controller = new AbortController();
      markReadAbortRef.current = controller;
      const reqSeq = ++markReadSeqRef.current;

      try {
        const response = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/conversations/read`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
            },
            signal: controller.signal,
            body: JSON.stringify({ conversationId, lastReadSequence }),
          },
        );
        if (markReadSeqRef.current !== reqSeq) return;
        if (response.status === 401) {
          clearAllPending();
          queryClient.clear();
          window.location.assign("/login");
          return;
        }
        const payload = await readJsonSafe(response);
        if (markReadSeqRef.current !== reqSeq) return;
        if (!response.ok) {
          setMarkReadError(readApiError(payload, "Unable to mark as read."));
          return;
        }
        if (parseMarkConversationReadResponse(payload) === undefined) {
          setMarkReadError("Received an invalid mark-read confirmation.");
          return;
        }
        await refreshShell();
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (markReadSeqRef.current === reqSeq) {
          setMarkReadError("Network error while marking conversation read.");
        }
      }
    },
    onMutate: () => {
      setMarkReadError(null);
    },
  });

  function handleMarkActiveRead(): void {
    if (
      activeConvId === null ||
      activeLoadedHeadSequence === null ||
      markReadMutation.isPending
    ) {
      return;
    }
    markReadMutation.mutate({
      conversationId: activeConvId,
      lastReadSequence: activeLoadedHeadSequence,
    });
  }

  function handleSelectSearchHit(hit: WebSearchMessageHit): void {
    const targetThreadRootId = hit.threadRootMessageId ?? hit.messageId;
    const targetMessageId =
      hit.threadRootMessageId !== null ? hit.messageId : null;
    if (hit.conversationId === activeConvId) {
      void setUrlState({ view: "" });
      setLocalThread({ rootId: targetThreadRootId, targetMessageId });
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

  const sendSlotRef = React.useRef<EphemeralMutationState<PendingSubmission>>(
    initialEphemeralMutationState(),
  );

  React.useEffect(() => {
    return () => {
      sendSlotRef.current = cancelEphemeralMutation(sendSlotRef.current).state;
    };
  }, []);

  const sendMessageMutation = useMutation<void, Error, number>({
    ...EPHEMERAL_MUTATION_OPTIONS,
    mutationFn: async (runId) => {
      const consumed = consumeEphemeralMutation(sendSlotRef.current, runId);
      sendSlotRef.current = consumed.state;
      const submission = consumed.payload;
      if (submission === null) return;

      setComposerError(null);
      setPendingSend(submission);
      try {
        const response = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
            },
            body: JSON.stringify(toRetrySendInput(submission)),
          },
        );
        if (response.status === 401) {
          clearAllPending();
          queryClient.clear();
          window.location.assign("/login");
          return;
        }
        const payload = await readJsonSafe(response);
        if (!response.ok) {
          setPendingSend({
            ...submission,
            errorMessage: readApiError(
              payload,
              "Message delivery failed. Retry to preserve order without duplicates.",
            ),
          });
          return;
        }
        if (parseSendMessageResponse(payload) === undefined) {
          setPendingSend({
            ...submission,
            errorMessage: "Received an invalid confirmation from the API.",
          });
          return;
        }
        setPendingSend(null);
        await queryClient.invalidateQueries({
          queryKey: ["workspace-shell", workspaceId],
        });
      } catch {
        setPendingSend({
          ...submission,
          errorMessage:
            "Network error while sending. Retry will reuse the original conversation and idempotency key.",
        });
      }
    },
  });

  const isSending = sendMessageMutation.isPending;

  function runSendMessage(submission: PendingSubmission): void {
    const started = beginEphemeralMutation(sendSlotRef.current, submission);
    if (!started.accepted) return;
    sendSlotRef.current = started.state;
    void (async () => {
      try {
        await sendMessageMutation.mutateAsync(started.runId);
      } finally {
        const settled = settleEphemeralMutation(
          sendSlotRef.current,
          started.runId,
        );
        sendSlotRef.current = settled.state;
        if (settled.shouldResetMutation) {
          sendMessageMutation.reset();
        }
      }
    })();
  }

  function handleSendMessage(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (
      sendSlotRef.current.run.activeRunId !== null ||
      isSending ||
      pendingSend !== null ||
      !conversationReady
    ) {
      return;
    }
    const key = crypto.randomUUID();
    const composed = composeShellMessage(
      view,
      draftText,
      key,
      selectedArtefactVersionIds.length > 0
        ? { artefactVersionIds: selectedArtefactVersionIds }
        : {},
    );
    if (!composed.ok) {
      setComposerError(composed.reason);
      return;
    }
    const submission = createPendingSubmission({
      idempotencyKey: composed.input.idempotencyKey,
      conversationId: composed.input.conversationId,
      channelSlug: activeChannel !== null ? activeChannel.slug : activeLabel,
      channelName: activeChannel !== null ? activeChannel.name : activeLabel,
      text: draftText,
      ...(composed.input.mentionParticipantIds !== undefined
        ? { mentionParticipantIds: composed.input.mentionParticipantIds }
        : {}),
      ...(composed.input.artefactVersionIds !== undefined
        ? { artefactVersionIds: composed.input.artefactVersionIds }
        : {}),
    });
    setDraftText("");
    setSelectedArtefactVersionIds([]);
    runSendMessage(submission);
  }

  const showThreadPanel = activeThreadRootId !== null && activeConvId !== null;

  const feedAndComposer = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ScrollArea className="flex-1 px-4 py-4 sm:px-6 sm:py-5">
        {markReadError !== null ? (
          <div className="mb-4">
            <Alert tone="danger">
              <AlertDescription>{markReadError}</AlertDescription>
            </Alert>
          </div>
        ) : null}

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
          onOpenThread={(rootId) =>
            setLocalThread({ rootId, targetMessageId: null })
          }
          onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
          onMutated={refreshShell}
        />
      </ScrollArea>

      <ConversationComposerFooter
        activeLabel={activeLabel}
        activeIsArchived={activeIsArchived}
        canSend={view.viewer.canSend}
        conversationReady={conversationReady}
        activeMemberOptions={activeMemberOptions}
        attachableArtefacts={attachableArtefacts}
        draftText={draftText}
        selectedArtefactVersionIds={selectedArtefactVersionIds}
        pendingSend={pendingSend}
        composerError={composerError}
        isSending={isSending}
        onDraftChange={(text) => {
          setDraftText(text);
          setComposerError(null);
        }}
        onSelectedArtefactsChange={setSelectedArtefactVersionIds}
        onRetryPending={(submission) => runSendMessage(submission)}
        onDiscardPending={() => setPendingSend(null)}
        onSubmit={handleSendMessage}
      />
    </div>
  );

  const threadDrawerNode =
    showThreadPanel && activeConvId !== null && activeThreadRootId !== null ? (
      <ThreadDrawer
        workspaceSlug={workspaceSlug}
        view={view}
        conversationId={activeConvId}
        threadRootMessageId={activeThreadRootId}
        targetMessageId={activeThreadTargetMessageId}
        refreshTick={threadRefreshTick}
        isChannel={activeChannel !== null}
        isArchived={activeIsArchived}
        isMobile={isMobile}
        members={activeMemberOptions}
        onClose={() => {
          setLocalThread(null);
          if (urlThreadRootId !== null || urlThreadTargetMessageId !== null) {
            void setUrlState({ thread: "", message: "" });
          }
          setLoadedThreadSequences([]);
        }}
        onLoadedSequencesChange={setLoadedThreadSequences}
        onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
        onMutated={refreshShell}
      />
    ) : null;

  return (
    <ShellMain className="relative min-h-[calc(100dvh-3rem)] md:h-dvh md:min-h-0 md:overflow-hidden">
      <ConversationHeader
        workspaceSlug={workspaceSlug}
        activeLabel={activeLabel}
        activeConvId={activeConvId}
        activeChannel={activeChannel}
        activeDm={activeDm}
        activeIsArchived={activeIsArchived}
        activeUnreadCount={activeUnreadCount}
        activeExternalCount={
          activeMemberOptions.filter((m) => m.kind === "external_contact")
            .length
        }
        shareThreadRoots={
          activeConvId === null
            ? []
            : view.messages
                .filter(
                  (msg) =>
                    msg.conversationId === activeConvId &&
                    msg.threadRootMessageId === null &&
                    msg.status === "live",
                )
                .slice(0, 30)
                .map((msg) => {
                  const textBlock = msg.blocks.find(
                    (block) => block.type === "text",
                  );
                  const preview =
                    textBlock?.type === "text"
                      ? textBlock.text.slice(0, 80)
                      : `Message ${msg.sequence}`;
                  return {
                    id: msg.id,
                    label: `${formatSenderName(msg)} · ${preview}`,
                  };
                })
        }
        canMarkLoadedRead={canMarkLoadedRead}
        markingRead={markReadMutation.isPending}
        canManageActiveChannel={canManageActiveChannel}
        hasActiveConversation={activeConversation !== null}
        onSelectSearchHit={handleSelectSearchHit}
        onMarkActiveRead={handleMarkActiveRead}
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
        onNewThread={() => {
          void setUrlState({ view: "" });
          requestAnimationFrame(() =>
            document.getElementById("channel-message-input")?.focus(),
          );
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
          onValueChange={(nextVal) => {
            if (
              nextVal === "threads" ||
              nextVal === "tasks" ||
              nextVal === "knowledge" ||
              nextVal === "memory" ||
              nextVal === "members" ||
              nextVal === "instructions" ||
              (nextVal === "audit" && auditConversationId !== undefined)
            ) {
              void setUrlState({
                view: nextVal === "threads" ? "" : nextVal,
              });
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="overflow-x-auto border-b border-edge bg-surface px-4 py-1 shrink-0">
            <TabsList
              aria-label="Conversation views"
              className="border-0 bg-transparent [&>*]:rounded-none [&>*]:border-b-2 [&>*]:border-transparent [&>*]:data-[selected]:border-accent"
            >
              <TabsTab value="threads" className="flex-none whitespace-nowrap">
                Threads
              </TabsTab>
              <TabsTab value="tasks">Tasks</TabsTab>
              <TabsTab value="knowledge">Knowledge</TabsTab>
              <TabsTab value="memory">Memory</TabsTab>
              <TabsTab value="members" className="flex-none whitespace-nowrap">
                Members ({activeConversation.members.length})
              </TabsTab>
              {activeConversation.kind === "channel" ? (
                <TabsTab
                  value="instructions"
                  className="flex-none whitespace-nowrap"
                >
                  Instructions
                  {activeConversation.channel.instructionVersion > 0
                    ? ` (v${activeConversation.channel.instructionVersion})`
                    : ""}
                </TabsTab>
              ) : null}
              {auditConversationId ? (
                <TabsTab value="audit">Channel Audit</TabsTab>
              ) : null}
            </TabsList>
          </div>

          <TabsPanel
            value="threads"
            className="mt-0 flex min-h-0 flex-1 flex-row"
          >
            {isMobile ? (
              <>
                {feedAndComposer}
                {threadDrawerNode}
              </>
            ) : (
              <Resizable orientation="horizontal" className="min-h-0 flex-1">
                <ResizablePanel
                  id="workspace-feed-panel"
                  minSize={35}
                  className="flex min-h-0 flex-col"
                >
                  {feedAndComposer}
                </ResizablePanel>
                {showThreadPanel ? (
                  <>
                    <ResizableHandle aria-label="Resize thread panel" />
                    <ResizablePanel
                      id="workspace-thread-panel"
                      defaultSize={40}
                      minSize={25}
                      maxSize={55}
                      className="flex min-h-0 flex-col border-l border-edge"
                    >
                      {threadDrawerNode}
                    </ResizablePanel>
                  </>
                ) : null}
              </Resizable>
            )}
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
            <TabsPanel value="audit">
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
            <form onSubmit={(e) => e.preventDefault()} className="space-y-3">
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
