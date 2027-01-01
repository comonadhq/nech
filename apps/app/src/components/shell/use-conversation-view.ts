"use client";

import type { OpenChat } from "../../lib/conversation-head";
import { createFileInputController } from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { isEmptyDraft } from "../../lib/chat-memory";
import { formatDirectMessageLabel } from "../../lib/chats-model";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import {
  filterAttachableCleanArtefacts,
  parseListArtefactsResponse,
  type AttachableArtefactOption,
} from "../../lib/m4-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import {
  activeConversationIdOf,
  channelAuditConversationId,
  parseWorkspaceShellView,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { DESKTOP_MEDIA_QUERY } from "../chrome/mobile-shell-model";
import { usePageRefresh } from "../chrome/page-refresh";
import { useChatMemory, useOutbox } from "../chat-memory-provider";
import { useWorkspaceChrome } from "../workspace-chrome";
import type { WorkspaceShellRouteKind } from "../workspace-shell-client";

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

export function useConversationView(
  initialView: WorkspaceShellView,
  routeKind: WorkspaceShellRouteKind,
) {
  const router = useRouter();
  const refreshPage = usePageRefresh();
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

  return {
    router,
    refreshPage,
    queryClient,
    workspaceSlug,
    workspaceId,
    isMobile,
    chrome,
    shellQueryKey,
    shellQuery,
    loadedCount,
    isLoadedSinceOpen,
    view,
    activeConversation,
    activeChannel,
    auditConversationId,
    activeDm,
    activeConvId,
    isStaleChannelRoute,
    activeLabel,
    openChat,
    activeIsArchived,
    conversationReady,
    canManageActiveChannel,
    memory,
    scope,
    outbox,
    fileController,
    attachableArtefacts,
  };
}
