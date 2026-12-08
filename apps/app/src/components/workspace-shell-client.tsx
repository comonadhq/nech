"use client";

import type { WorkspaceShellDirectMessageDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Label,
  ScrollArea,
  ShellFrame,
  ShellHeader,
  ShellMain,
  ShellSidebar,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Textarea,
} from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCheck,
  ClipboardCheck,
  FileArchive,
  Hash,
  Info,
  Lock,
  LogOut,
  MessageCircle,
  Package,
  Plug,
  RotateCcw,
  Send,
  ShieldCheck,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import {
  ArtefactAttachmentPicker,
  MentionPicker,
  MessageFeed,
  type ActiveMemberOption,
} from "./message-feed";
import { MessageRevisionsDialog } from "./message-revisions-dialog";
import { usePendingSend } from "./providers";
import { SearchDialog } from "./search-dialog";
import { ThreadDrawer } from "./thread-drawer";
import { useWorkspaceRealtime } from "./use-workspace-realtime";
import {
  ChannelSettingsDialog,
  CreateChannelDialog,
  NewDirectMessageDialog,
  WorkspaceInvitesDialog,
  WorkspaceSwitcherDialog,
} from "./workspace-dialogs";

export type WorkspaceShellRouteKind = "channel" | "dm" | "empty";

interface WorkspaceShellClientProps {
  readonly initialView: WorkspaceShellView;
  readonly routeKind?: WorkspaceShellRouteKind | undefined;
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "N";
  const second = parts[1]?.[0] ?? parts[0]?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
}

function formatDirectMessageLabel(
  dm: WorkspaceShellDirectMessageDto,
  viewerParticipantId: string,
): string {
  const others = dm.participants.filter(
    (member) => member.participantId !== viewerParticipantId,
  );
  if (others.length === 0) {
    return dm.participants.map((member) => member.displayName).join(", ");
  }
  return others.map((member) => member.displayName).join(", ");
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

  const [signingOut, setSigningOut] = React.useState(false);

  const shellQuery = useQuery<WorkspaceShellView>({
    queryKey: ["workspace-shell", workspaceSlug, queryTargetKey],
    enabled: !signingOut,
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
  const [activeTab, setActiveTab] = React.useState<
    "messages" | "members" | "instructions"
  >("messages");
  const [draftText, setDraftText] = React.useState("");
  const [selectedMentionIds, setSelectedMentionIds] = React.useState<
    readonly string[]
  >([]);
  const [selectedArtefactVersionIds, setSelectedArtefactVersionIds] =
    React.useState<readonly string[]>([]);

  const attachableArtefactsQuery = useQuery<
    readonly AttachableArtefactOption[]
  >({
    queryKey: ["conversation-artefacts", workspaceSlug, activeConvId],
    enabled: !signingOut && activeConvId !== null,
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
  const [joinError, setJoinError] = React.useState<string | null>(null);
  const [joiningChannelId, setJoiningChannelId] = React.useState<string | null>(
    null,
  );
  const [isSending, setIsSending] = React.useState(false);

  const activeMemberOptions: readonly ActiveMemberOption[] = React.useMemo(
    () =>
      (activeConversation?.members ?? []).map((member) => ({
        participantId: member.participantId,
        displayName: member.displayName,
      })),
    [activeConversation],
  );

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
      setActiveTab("messages");
    }
  }, [activeChannel, activeTab]);

  React.useEffect(() => {
    markReadSeqRef.current += 1;
    markReadAbortRef.current?.abort();
    setActiveThreadRootId(null);
    setActiveThreadTargetMessageId(null);
    setLoadedThreadSequences([]);
    setRevisionsMessageId(null);
    setSelectedMentionIds([]);
    setSelectedArtefactVersionIds([]);
    setMarkingRead(false);
    setMarkReadError(null);
    if (typeof window !== "undefined") {
      const searchParams = new URLSearchParams(window.location.search);
      const threadParam = searchParams.get("thread");
      const messageParam = searchParams.get("message");
      if (threadParam !== null && threadParam.trim() !== "") {
        setActiveThreadRootId(threadParam.trim());
        if (messageParam !== null && messageParam.trim() !== "") {
          setActiveThreadTargetMessageId(messageParam.trim());
        }
      }
    }
    return () => {
      markReadSeqRef.current += 1;
      markReadAbortRef.current?.abort();
    };
  }, [activeConvId]);

  async function refreshShell(): Promise<void> {
    setThreadRefreshTick((tick) => tick + 1);
    setRevisionsRefreshTick((tick) => tick + 1);
    await queryClient.invalidateQueries({
      queryKey: ["workspace-shell", workspaceSlug],
    });
    if (!isStaleChannelRoute) {
      router.refresh();
    }
  }

  const realtime = useWorkspaceRealtime({
    workspaceSlug,
    enabled: !signingOut,
    activeConversationId: activeConvId,
    activeThreadRootId,
    revisionsMessageId,
    onRefreshShell: () => {
      void queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      });
    },
    onRefreshRouter: () => {
      if (isStaleChannelRoute) {
        return;
      }
      router.refresh();
    },
    onRefreshThread: () => {
      setThreadRefreshTick((tick) => tick + 1);
    },
    onRefreshRevisions: () => {
      setRevisionsRefreshTick((tick) => tick + 1);
    },
    onRefreshArtefacts: () => {
      void queryClient.invalidateQueries({
        queryKey: ["conversation-artefacts", workspaceSlug],
      });
    },
    onRevoked: () => {
      void queryClient.cancelQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      });
    },
    onUnauthorized: () => {
      clearAllPending();
      queryClient.clear();
      window.location.assign("/login");
    },
  });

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
      setActiveTab("messages");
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

  async function handleJoinPublicChannel(
    conversationId: string,
    slug: string,
  ): Promise<void> {
    setJoiningChannelId(conversationId);
    setJoinError(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/channels/join`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ conversationId }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setJoinError(readApiError(payload, "Unable to join channel."));
        return;
      }
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      });
      router.push(
        `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(slug)}`,
      );
    } catch {
      setJoinError("Network error while joining channel.");
    } finally {
      setJoiningChannelId(null);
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
    const composed = composeShellMessage(view, draftText, key, {
      ...(selectedMentionIds.length > 0
        ? { mentionParticipantIds: selectedMentionIds }
        : {}),
      ...(selectedArtefactVersionIds.length > 0
        ? { artefactVersionIds: selectedArtefactVersionIds }
        : {}),
    });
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
    setSelectedMentionIds([]);
    setSelectedArtefactVersionIds([]);
    await postSubmission(submission);
  }

  async function handleSignOut(): Promise<void> {
    realtime.abortNow();
    setSigningOut(true);
    try {
      await queryClient.cancelQueries();
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      clearAllPending();
      queryClient.removeQueries();
      window.location.assign("/login");
    }
  }

  const browseableChannels = view.discoverableChannels.filter(
    (channel) => !channel.isMember,
  );

  return (
    <ShellFrame>
      <ShellSidebar>
        <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-4 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-sidebar-ink">
              {view.workspace.name}
            </p>
            <p className="truncate font-mono text-xs text-sidebar-muted">
              /{view.workspace.slug}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {view.viewer.canManageWorkspace ? (
              <WorkspaceInvitesDialog view={view} />
            ) : null}

            <WorkspaceSwitcherDialog view={view} />

            <Dialog>
              <DialogTrigger
                aria-label="Workspace details"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
              >
                <Info className="h-4 w-4" aria-hidden="true" />
              </DialogTrigger>
              <DialogBackdrop />
              <DialogContent>
                <DialogTitle>{view.workspace.name}</DialogTitle>
                <DialogDescription>
                  Tenant-isolated Nech workspace routed through the API with
                  PostgreSQL row-level security.
                </DialogDescription>
                <dl className="mt-4 space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Slug</dt>
                    <dd className="font-mono font-medium text-ink">
                      {view.workspace.slug}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Participant</dt>
                    <dd className="font-medium text-ink">
                      {view.viewer.displayName} ({view.viewer.role})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Joined channels</dt>
                    <dd className="font-medium text-ink">
                      {view.channels.length}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Direct messages</dt>
                    <dd className="font-medium text-ink">
                      {view.directMessages.length}
                    </dd>
                  </div>
                </dl>
                <div className="mt-5 flex justify-end">
                  <DialogClose>Close</DialogClose>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <nav
          aria-label="Workspace navigation"
          className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
        >
          <div>
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                Channels
              </p>
              {view.viewer.canCreateChannel ? (
                <CreateChannelDialog
                  view={view}
                  onCreated={(createdSlug) => {
                    void queryClient.invalidateQueries({
                      queryKey: ["workspace-shell", workspaceSlug],
                    });
                    router.push(
                      `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(createdSlug)}`,
                    );
                  }}
                />
              ) : null}
            </div>

            {view.channels.length === 0 ? (
              <p className="px-2 text-xs text-sidebar-muted">
                No joined channels yet.
              </p>
            ) : (
              <ul className="space-y-1">
                {view.channels.map((channel) => {
                  const isActive =
                    activeChannel?.conversationId === channel.conversationId;
                  return (
                    <li key={channel.conversationId}>
                      <Button
                        variant="sidebar"
                        size="sm"
                        data-active={isActive ? "true" : "false"}
                        aria-current={isActive ? "page" : undefined}
                        render={
                          <Link
                            href={`/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(channel.slug)}`}
                          />
                        }
                        className="justify-between px-2.5"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {channel.kind === "private_channel" ? (
                            <Lock
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <Hash
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate">{channel.slug}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {channel.unreadCount > 0 ? (
                            <Badge
                              tone="accent"
                              data-testid="unread-badge"
                              data-conversation-id={channel.conversationId}
                            >
                              {channel.unreadCount}
                              {channel.unreadMentionCount > 0
                                ? ` (@${channel.unreadMentionCount})`
                                : ""}
                            </Badge>
                          ) : null}
                          <Badge tone="sidebar">
                            {channel.archivedAt !== null
                              ? "arch"
                              : channel.lastSequence}
                          </Badge>
                        </span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {browseableChannels.length > 0 ? (
            <div>
              <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                Browse public channels
              </p>
              {joinError !== null ? (
                <p className="px-2 pb-2 text-xs text-danger">{joinError}</p>
              ) : null}
              <ul className="space-y-1">
                {browseableChannels.map((channel) => (
                  <li
                    key={channel.conversationId}
                    className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-sidebar-muted"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Hash
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{channel.slug}</span>
                    </span>
                    {channel.canJoin ? (
                      <Button
                        type="button"
                        variant="sidebar"
                        size="sm"
                        className="h-6 w-auto px-2 text-xs"
                        disabled={joiningChannelId === channel.conversationId}
                        onClick={() =>
                          void handleJoinPublicChannel(
                            channel.conversationId,
                            channel.slug,
                          )
                        }
                      >
                        {joiningChannelId === channel.conversationId
                          ? "Joining..."
                          : "Join"}
                      </Button>
                    ) : (
                      <Badge tone="sidebar">Blocked</Badge>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                Direct messages
              </p>
              {view.viewer.canCreateDm ? (
                <NewDirectMessageDialog
                  view={view}
                  onOpened={(conversationId) => {
                    void queryClient.invalidateQueries({
                      queryKey: ["workspace-shell", workspaceSlug],
                    });
                    router.push(
                      `/w/${encodeURIComponent(workspaceSlug)}/dm/${encodeURIComponent(conversationId)}`,
                    );
                  }}
                />
              ) : null}
            </div>

            {view.directMessages.length === 0 ? (
              <p className="px-2 text-xs text-sidebar-muted">
                No direct messages yet.
              </p>
            ) : (
              <ul className="space-y-1">
                {view.directMessages.map((dm) => {
                  const isActive =
                    activeDm?.conversationId === dm.conversationId;
                  const label = formatDirectMessageLabel(
                    dm,
                    view.viewer.participantId,
                  );
                  return (
                    <li key={dm.conversationId}>
                      <Button
                        variant="sidebar"
                        size="sm"
                        data-active={isActive ? "true" : "false"}
                        aria-current={isActive ? "page" : undefined}
                        render={
                          <Link
                            href={`/w/${encodeURIComponent(workspaceSlug)}/dm/${encodeURIComponent(dm.conversationId)}`}
                          />
                        }
                        className="justify-between px-2.5"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {dm.kind === "group_dm" ? (
                            <Users
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <MessageCircle
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate">{label}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {dm.unreadCount > 0 ? (
                            <Badge
                              tone="accent"
                              data-testid="unread-badge"
                              data-conversation-id={dm.conversationId}
                            >
                              {dm.unreadCount}
                              {dm.unreadMentionCount > 0
                                ? ` (@${dm.unreadMentionCount})`
                                : ""}
                            </Badge>
                          ) : null}
                          <Badge tone="sidebar">{dm.lastSequence}</Badge>
                        </span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div>
            <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
              Workflows
            </p>
            <ul className="space-y-1">
              <li>
                <Button
                  variant="sidebar"
                  size="sm"
                  render={
                    <Link
                      href={`/w/${encodeURIComponent(workspaceSlug)}/requests`}
                    />
                  }
                  className="justify-start px-2.5"
                >
                  <ClipboardCheck
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">Requests</span>
                </Button>
              </li>
              <li>
                <Button
                  variant="sidebar"
                  size="sm"
                  render={
                    <Link
                      href={`/w/${encodeURIComponent(workspaceSlug)}/artefacts`}
                    />
                  }
                  className="justify-start px-2.5"
                >
                  <FileArchive
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">Artefacts</span>
                </Button>
              </li>
              <li>
                <Button
                  variant="sidebar"
                  size="sm"
                  render={
                    <Link
                      href={`/w/${encodeURIComponent(workspaceSlug)}/handoffs`}
                    />
                  }
                  className="justify-start px-2.5"
                >
                  <Package
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">Handoffs</span>
                </Button>
              </li>
            </ul>
          </div>

          {view.viewer.canManageWorkspace ? (
            <div>
              <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
                Administration
              </p>
              <ul className="space-y-1">
                <li>
                  <Button
                    variant="sidebar"
                    size="sm"
                    render={
                      <Link
                        href={`/w/${encodeURIComponent(workspaceSlug)}/connections`}
                      />
                    }
                    className="justify-start px-2.5"
                  >
                    <Plug className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">Connections</span>
                  </Button>
                </li>
              </ul>
            </div>
          ) : null}
        </nav>

        <div className="border-t border-sidebar-border p-3">
          <div className="flex items-center justify-between gap-2 rounded-lg bg-sidebar-surface px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Avatar className="h-8 w-8 border-sidebar-border bg-accent text-accent-ink">
                <AvatarFallback>
                  {initialsFor(view.viewer.displayName)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-sidebar-ink">
                  {view.viewer.displayName}
                </p>
                <p className="truncate text-[11px] text-sidebar-muted">
                  {view.viewer.role}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Badge
                tone="sidebar"
                data-testid="realtime-status"
                data-realtime-state={realtime.status}
              >
                {realtime.status === "connected"
                  ? "Live"
                  : realtime.status === "revoked"
                    ? "Revoked"
                    : realtime.status === "reconnecting"
                      ? "Reconnecting"
                      : realtime.status === "connecting"
                        ? "Connecting"
                        : "Offline"}
              </Badge>
              <Button
                type="button"
                variant="sidebar"
                size="sm"
                aria-label="Sign out"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                className="w-auto px-2"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">Sign out</span>
              </Button>
            </div>
          </div>
        </div>
      </ShellSidebar>

      <ShellMain>
        <ShellHeader>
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
            <Badge tone="success" className="hidden sm:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>RLS active</span>
            </Badge>
          </div>
        </ShellHeader>

        {realtime.status === "revoked" ? (
          <div className="px-6 pt-4" data-testid="realtime-revoked-alert">
            <Alert tone="danger">
              <AlertTitle>Realtime access revoked</AlertTitle>
              <AlertDescription>
                Your workspace session no longer has live stream access. Sign in
                again or contact a workspace owner.
              </AlertDescription>
            </Alert>
          </div>
        ) : null}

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
                nextVal === "messages" ||
                nextVal === "members" ||
                nextVal === "instructions"
              ) {
                setActiveTab(nextVal);
              }
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="border-b border-edge bg-surface px-6 py-2">
              <TabsList aria-label="Conversation views">
                <TabsTab
                  value="messages"
                  className="flex-none whitespace-nowrap"
                >
                  Messages
                </TabsTab>
                <TabsTab
                  value="members"
                  className="flex-none whitespace-nowrap"
                >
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
              </TabsList>
            </div>

            <TabsPanel
              value="messages"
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
                          Message and instruction history stays readable, but
                          new posts are disabled.
                        </AlertDescription>
                      </Alert>
                    </div>
                  ) : null}

                  <MessageFeed
                    workspaceSlug={workspaceSlug}
                    view={view}
                    activeLabel={activeLabel}
                    members={activeMemberOptions}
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
                    <Textarea
                      id="channel-message-input"
                      name="message"
                      rows={3}
                      placeholder={
                        activeIsArchived
                          ? "This channel is archived and read-only."
                          : `Write a message in ${activeLabel}...`
                      }
                      value={draftText}
                      onChange={(e) => {
                        setDraftText(e.target.value);
                        if (composerError !== null) setComposerError(null);
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          void handleSendMessage();
                        }
                      }}
                      disabled={
                        !view.viewer.canSend ||
                        activeIsArchived ||
                        !conversationReady ||
                        pendingSend !== null ||
                        isSending
                      }
                    />
                    <MentionPicker
                      members={activeMemberOptions}
                      selectedIds={selectedMentionIds}
                      disabled={
                        !view.viewer.canSend ||
                        activeIsArchived ||
                        !conversationReady ||
                        pendingSend !== null ||
                        isSending
                      }
                      onChange={setSelectedMentionIds}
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
                        {pendingSend !== null &&
                        pendingSend.errorMessage !== null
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
    </ShellFrame>
  );
}
