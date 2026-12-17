"use client";
import Link from "next/link";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Label,
  ScrollArea,
  ShellHeader,
  ShellMain,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Textarea,
} from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, RotateCcw, Send } from "lucide-react";
import { MessageComposer } from "./message-composer";
import { useSearchParams, useRouter } from "next/navigation";
import * as React from "react";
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
import { channelAuditConversationId } from "../lib/workspace-shell-model";
import { ChannelAuditPanel } from "./channel-audit-panel";
import { conversationViews, UUID_PATTERN } from "../lib/return-url";
import { RequestsPanel } from "./m4-requests-client";
import { KnowledgePanel } from "./knowledge-client";
import { MemoryPanel } from "./memory-client";
import { readApiError } from "../lib/shared";
import {
  activeConversationIdOf,
  composeShellMessage,
  parseMarkConversationReadResponse,
  parseSendMessageResponse,
  parseWorkspaceShellView,
  resolveLoadedReadSequence,
  type WebSearchMessageHit,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";
import {
  ChannelInstructionsPanel,
  ConversationMembersPanel,
} from "./conversation-panels";
import { ArtefactAttachmentPicker, MessageFeed } from "./message-feed";
import { MessageRevisionsDialog } from "./message-revisions-dialog";
import { usePendingSend } from "./providers";
import { SearchDialog } from "./search-dialog";
import { ThreadDrawer } from "./thread-drawer";
import {
  formatDirectMessageLabel,
  useWorkspaceEvent,
  useWorkspaceChrome,
} from "./workspace-chrome";
import { ChannelSettingsDialog } from "./workspace-dialogs";

export type WorkspaceShellRouteKind = "channel" | "dm" | "empty";

interface WorkspaceShellClientProps {
  readonly initialView: WorkspaceShellView;
  readonly routeKind?: WorkspaceShellRouteKind | undefined;
}

export function WorkspaceShellClient({
  initialView,
  routeKind = "channel",
}: WorkspaceShellClientProps): React.JSX.Element {
  const router = useRouter();
  const queryClient = useQueryClient();
  const workspaceSlug = initialView.workspace.slug;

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
    queryKey: ["workspace-shell", workspaceSlug, queryTargetKey],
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
        headers: { accept: "application/json" },
        signal,
      });
      if (response.status === 401) {
        queryClient.clear();
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        data = undefined;
      }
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
    usePendingSend(workspaceSlug);
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] =
    React.useState<(typeof conversationViews)[number]>("threads");
  const [draftText, setDraftText] = React.useState("");
  const [selectedArtefactVersionIds, setSelectedArtefactVersionIds] =
    React.useState<readonly string[]>([]);

  const attachableArtefactsQuery = useQuery<
    readonly AttachableArtefactOption[]
  >({
    queryKey: ["conversation-artefacts", workspaceSlug, activeConvId],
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
        headers: { accept: "application/json" },
        signal,
      });
      if (!response.ok) return [];
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        return [];
      }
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
  const [activeThreadRootId, setActiveThreadRootId] = React.useState<
    string | null
  >(null);
  const [activeThreadTargetMessageId, setActiveThreadTargetMessageId] =
    React.useState<string | null>(null);
  const [threadRefreshTick, setThreadRefreshTick] = React.useState(0);
  const [historyRefreshTick, setHistoryRefreshTick] = React.useState(0);
  const [loadedThreadSequences, setLoadedThreadSequences] = React.useState<
    readonly string[]
  >([]);
  const [revisionsMessageId, setRevisionsMessageId] = React.useState<
    string | null
  >(null);
  const [revisionsRefreshTick, setRevisionsRefreshTick] = React.useState(0);
  const [markingRead, setMarkingRead] = React.useState(false);
  const [markReadError, setMarkReadError] = React.useState<string | null>(null);
  const markReadAbortRef = React.useRef<AbortController | null>(null);
  const markReadSeqRef = React.useRef(0);
  const [composerError, setComposerError] = React.useState<string | null>(null);
  const [isSending, setIsSending] = React.useState(false);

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
    if (activeChannel === null && activeTab === "instructions") {
      setActiveTab("threads");
    }
  }, [activeChannel, activeTab]);

  React.useEffect(() => {
    markReadSeqRef.current += 1;
    markReadAbortRef.current?.abort();
    setActiveThreadRootId(null);
    setActiveThreadTargetMessageId(null);
    setLoadedThreadSequences([]);
    setRevisionsMessageId(null);

    setSelectedArtefactVersionIds([]);
    setMarkingRead(false);
    setMarkReadError(null);
    if (typeof window !== "undefined") {
      setActiveTab(
        conversationViews.find(
          (item) =>
            item === searchParams.get("view") &&
            (item !== "audit" || auditConversationId !== undefined),
        ) ?? "threads",
      );
      const threadParam = searchParams.get("thread");
      const messageParam = searchParams.get("message");
      if (threadParam !== null && UUID_PATTERN.test(threadParam)) {
        setActiveThreadRootId(threadParam.trim());
        if (messageParam !== null && UUID_PATTERN.test(messageParam)) {
          setActiveThreadTargetMessageId(messageParam.trim());
        }
      }
    }
    return () => {
      markReadSeqRef.current += 1;
      markReadAbortRef.current?.abort();
    };
  }, [activeConvId, searchParams, auditConversationId]);

  async function refreshShell(): Promise<void> {
    setThreadRefreshTick((tick) => tick + 1);
    setRevisionsRefreshTick((tick) => tick + 1);
    await queryClient.invalidateQueries({
      queryKey: ["workspace-shell", workspaceSlug],
    });
    setHistoryRefreshTick((tick) => tick + 1);
    if (!isStaleChannelRoute) {
      router.refresh();
    }
  }

  useWorkspaceEvent(
    ["thread", "revisions", "artefacts"],
    (intents) => {
      if (intents.has("thread")) setThreadRefreshTick((tick) => tick + 1);
      if (intents.has("revisions")) setRevisionsRefreshTick((tick) => tick + 1);
      if (intents.has("artefacts"))
        void queryClient.invalidateQueries({
          queryKey: ["conversation-artefacts", workspaceSlug],
        });
    },
    {
      conversationId: activeConvId,
      threadRootMessageId: activeThreadRootId,
      messageId: revisionsMessageId,
    },
  );
  async function handleMarkActiveRead(): Promise<void> {
    if (
      activeConvId === null ||
      activeLoadedHeadSequence === null ||
      markingRead
    ) {
      return;
    }
    markReadAbortRef.current?.abort();
    const controller = new AbortController();
    markReadAbortRef.current = controller;
    const reqSeq = ++markReadSeqRef.current;
    setMarkingRead(true);
    setMarkReadError(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/conversations/read`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            conversationId: activeConvId,
            lastReadSequence: activeLoadedHeadSequence,
          }),
        },
      );
      if (markReadSeqRef.current !== reqSeq) return;
      if (response.status === 401) {
        clearAllPending();
        queryClient.clear();
        window.location.assign("/login");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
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
    } finally {
      if (markReadSeqRef.current === reqSeq) {
        setMarkingRead(false);
      }
    }
  }

  function handleSelectSearchHit(hit: WebSearchMessageHit): void {
    const targetThreadRootId = hit.threadRootMessageId ?? hit.messageId;
    const targetMessageId =
      hit.threadRootMessageId !== null ? hit.messageId : null;
    if (hit.conversationId === activeConvId) {
      setActiveTab("threads");
      setActiveThreadRootId(targetThreadRootId);
      setActiveThreadTargetMessageId(targetMessageId);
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

  async function postSubmission(submission: PendingSubmission): Promise<void> {
    setIsSending(true);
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
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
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

      const posted = parseSendMessageResponse(payload);
      if (posted === undefined) {
        setPendingSend({
          ...submission,
          errorMessage: "Received an invalid confirmation from the API.",
        });
        return;
      }

      setPendingSend(null);
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      });
    } catch {
      setPendingSend({
        ...submission,
        errorMessage:
          "Network error while sending. Retry will reuse the original conversation and idempotency key.",
      });
    } finally {
      setIsSending(false);
    }
  }

  async function handleSendMessage(
    event?: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event?.preventDefault();
    if (isSending || pendingSend !== null || !conversationReady) return;
    const key = crypto.randomUUID();
    const composed = composeShellMessage(
      view,
      draftText,
      key,
      selectedArtefactVersionIds.length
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
    await postSubmission(submission);
  }

  return (
    <ShellMain className="relative md:h-dvh md:min-h-0 md:overflow-hidden">
      <ShellHeader className="flex-wrap">
        <div className="min-w-0">
          <div className="flex shrink-0 items-center gap-2">
            <h1 className="truncate text-lg font-semibold text-ink">
              {activeLabel}
            </h1>
            {activeChannel !== null ? (
              <>
                <Badge
                  tone={
                    activeChannel.kind === "private_channel"
                      ? "warning"
                      : "neutral"
                  }
                >
                  {activeChannel.kind === "private_channel"
                    ? "Private"
                    : "Public"}
                </Badge>
                {activeIsArchived ? (
                  <Badge tone="warning">Archived</Badge>
                ) : null}
              </>
            ) : activeDm !== null ? (
              <Badge tone="neutral">
                {activeDm.kind === "group_dm" ? "Group DM" : "Direct message"}
              </Badge>
            ) : null}
          </div>
          {activeChannel !== null && activeChannel.purpose !== "" ? (
            <p className="truncate text-xs text-ink-muted">
              {activeChannel.purpose}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeChannel ? (
            <Button
              variant="secondary"
              size="sm"
              render={
                <Link
                  href={
                    "/w/" +
                    workspaceSlug +
                    "/governance?scope=channel&conversationId=" +
                    activeChannel.conversationId
                  }
                />
              }
            >
              Policy
            </Button>
          ) : null}
          <SearchDialog
            workspaceSlug={workspaceSlug}
            activeConversationId={activeConvId}
            activeConversationLabel={activeLabel}
            onSelectHit={handleSelectSearchHit}
          />
          {canMarkLoadedRead ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="mark-read-button"
              disabled={markingRead}
              onClick={() => void handleMarkActiveRead()}
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {markingRead
                  ? "Marking..."
                  : `Mark as read (${activeUnreadCount})`}
              </span>
            </Button>
          ) : null}
          {canManageActiveChannel && activeChannel !== null ? (
            <ChannelSettingsDialog
              workspaceSlug={workspaceSlug}
              channel={activeChannel}
              onUpdated={(nextSlug) => {
                void queryClient.invalidateQueries({
                  queryKey: ["workspace-shell", workspaceSlug],
                });
                if (nextSlug !== activeChannel.slug || isStaleChannelRoute) {
                  router.push(
                    `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(nextSlug)}`,
                  );
                } else {
                  router.refresh();
                }
              }}
              onArchived={() => {
                void refreshShell();
              }}
            />
          ) : null}
          <Button
            aria-label="Refresh"
            variant="ghost"
            size="sm"
            onClick={() => void refreshShell()}
          >
            <RotateCcw className="size-4" aria-hidden />
          </Button>
          {activeConversation ? (
            <Button
              size="sm"
              disabled={activeIsArchived}
              onClick={() => {
                setActiveTab("threads");
                requestAnimationFrame(() =>
                  document.getElementById("channel-message-input")?.focus(),
                );
              }}
            >
              + New thread
            </Button>
          ) : null}
        </div>
      </ShellHeader>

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
              setActiveTab(nextVal);
              if (nextVal === "audit" || activeTab === "audit") {
                const url = new URL(window.location.href);
                url.searchParams.set("view", nextVal);
                window.history.replaceState(window.history.state, "", url);
              }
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
              {auditConversationId && (
                <TabsTab value="audit">Channel Audit</TabsTab>
              )}
            </TabsList>
          </div>

          <TabsPanel
            value="threads"
            className="mt-0 flex min-h-0 flex-1 flex-row"
          >
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <ScrollArea className="flex-1 px-6 py-5">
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
                        Message and instruction history stays readable, but new
                        posts are disabled.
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
                  onOpenThread={(rootId) => {
                    setActiveThreadRootId(rootId);
                    setActiveThreadTargetMessageId(null);
                  }}
                  onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
                  onMutated={refreshShell}
                />
              </ScrollArea>

              <footer className="border-t border-edge bg-surface px-6 py-4">
                {pendingSend !== null && pendingSend.errorMessage !== null ? (
                  <div className="mb-3">
                    <Alert tone="danger">
                      <AlertTitle>
                        Message to {pendingSend.channelSlug} not sent
                      </AlertTitle>
                      <AlertDescription>
                        {pendingSend.errorMessage}
                      </AlertDescription>
                      <p className="mt-1 truncate text-xs text-ink-secondary">
                        Queued text: &ldquo;{pendingSend.text}&rdquo;
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={isSending}
                          onClick={() => void postSubmission(pendingSend)}
                        >
                          <RotateCcw
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>
                            {isSending
                              ? "Retrying..."
                              : `Retry send to ${pendingSend.channelSlug}`}
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={isSending}
                          onClick={() => setPendingSend(null)}
                        >
                          Discard
                        </Button>
                      </div>
                    </Alert>
                  </div>
                ) : null}

                {composerError !== null ? (
                  <div className="mb-3">
                    <Alert tone="warning">
                      <AlertDescription>{composerError}</AlertDescription>
                    </Alert>
                  </div>
                ) : null}

                <form
                  onSubmit={(e) => void handleSendMessage(e)}
                  className="space-y-3"
                >
                  <Label htmlFor="channel-message-input">
                    Message {activeLabel}
                  </Label>
                  <MessageComposer
                    members={activeMemberOptions}
                    id="channel-message-input"
                    placeholder={
                      activeIsArchived
                        ? "This channel is archived and read-only."
                        : "Write a message in " + activeLabel + "..."
                    }
                    value={draftText}
                    onChange={(text) => {
                      setDraftText(text);
                      setComposerError(null);
                    }}
                    disabled={
                      !view.viewer.canSend ||
                      activeIsArchived ||
                      !conversationReady ||
                      pendingSend !== null ||
                      isSending
                    }
                  />
                  <ArtefactAttachmentPicker
                    artefacts={attachableArtefacts}
                    selectedVersionIds={selectedArtefactVersionIds}
                    disabled={
                      !view.viewer.canSend ||
                      activeIsArchived ||
                      !conversationReady ||
                      pendingSend !== null ||
                      isSending
                    }
                    onChange={setSelectedArtefactVersionIds}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-ink-muted">
                      {pendingSend !== null && pendingSend.errorMessage !== null
                        ? "Retry or discard the unsent message above before sending another."
                        : "Press Cmd/Ctrl + Enter to send"}
                    </p>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={
                        !view.viewer.canSend ||
                        activeIsArchived ||
                        !conversationReady ||
                        pendingSend !== null ||
                        isSending ||
                        draftText.trim() === ""
                      }
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      <span>{isSending ? "Sending..." : "Send message"}</span>
                    </Button>
                  </div>
                </form>
              </footer>
            </div>

            {activeThreadRootId !== null && activeConvId !== null ? (
              <ThreadDrawer
                workspaceSlug={workspaceSlug}
                view={view}
                conversationId={activeConvId}
                threadRootMessageId={activeThreadRootId}
                targetMessageId={activeThreadTargetMessageId}
                refreshTick={threadRefreshTick}
                isChannel={activeChannel !== null}
                isArchived={activeIsArchived}
                members={activeMemberOptions}
                onClose={() => {
                  setActiveThreadRootId(null);
                  setActiveThreadTargetMessageId(null);
                  setLoadedThreadSequences([]);
                }}
                onLoadedSequencesChange={setLoadedThreadSequences}
                onOpenRevisions={(msgId) => setRevisionsMessageId(msgId)}
                onMutated={refreshShell}
              />
            ) : null}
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
            className="mt-0 min-h-0 flex-1 overflow-y-auto px-6 py-5"
          >
            <ConversationMembersPanel
              view={view}
              onMutated={refreshShell}
              onLeft={() => {
                void queryClient.invalidateQueries({
                  queryKey: ["workspace-shell", workspaceSlug],
                });
                router.push(`/w/${encodeURIComponent(workspaceSlug)}`);
              }}
            />
          </TabsPanel>

          {activeConversation.kind === "channel" ? (
            <TabsPanel
              value="instructions"
              className="mt-0 min-h-0 flex-1 overflow-y-auto px-6 py-5"
            >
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
          {auditConversationId && (
            <TabsPanel value="audit">
              <ChannelAuditPanel
                key={auditConversationId}
                workspaceSlug={workspaceSlug}
                conversationId={auditConversationId}
              />
            </TabsPanel>
          )}
        </Tabs>
      ) : (
        <div className="flex flex-1 flex-col justify-between">
          <ScrollArea className="flex-1 px-6 py-5">
            <div className="rounded-xl border border-edge bg-surface p-8 text-center">
              <h2 className="text-base font-semibold text-ink">
                No accessible channels
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Create a channel or join a public channel from the sidebar to
                view and post messages.
              </p>
            </div>
          </ScrollArea>

          <footer className="border-t border-edge bg-surface px-6 py-4">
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
          conversationId={activeConvId}
          messageId={revisionsMessageId}
          refreshTick={revisionsRefreshTick}
          onClose={() => setRevisionsMessageId(null)}
        />
      ) : null}
    </ShellMain>
  );
}
