"use client";

import type {
  GetParticipantResponseDto,
  GetSelfProfileResponseDto,
  ParticipantProfileDto,
} from "@nech/contracts";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";
import { mergePaginatedItems } from "../../lib/list-sync";
import { useListSelection } from "../../lib/use-list-selection";
import { createDirectMessage } from "../knowledge/knowledge-api";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import {
  fetchKnowledgeSourcesPage,
  fetchParticipantDetail,
  fetchSelfProfile,
  submitProfilePatch,
} from "./agents-api";
import {
  isSourcesQueryEnabled,
  resolveProfileSavePatch,
  type AgentDirectoryTab,
  type UnsentOwnerMessages,
} from "./agents-model";

export interface UseAgentsDataParams {
  readonly workspaceSlug: string;
  readonly selectedId: string | null;
  readonly firstAiId: string | undefined;
  readonly onSelect: (nextId: string | null) => void;
  readonly onDirectoryChange: () => Promise<void>;
}

export function useAgentsData({
  workspaceSlug,
  selectedId,
  firstAiId,
  onSelect,
  onDirectoryChange,
}: UseAgentsDataParams) {
  const chrome = useWorkspaceChrome();
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [tab, setTab] = React.useState<AgentDirectoryTab>("people");
  const [domains, setDomains] = React.useState<readonly string[]>([]);
  const [kinds, setKinds] = React.useState<readonly string[]>([
    "agent",
    "service",
  ]);
  const [editing, setEditing] = React.useState<ParticipantProfileDto | null>(
    null,
  );
  const [self, setSelf] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const [writeError, setWriteError] = React.useState("");
  const [unsentOwnerMessages, setUnsentOwnerMessages] =
    React.useState<UnsentOwnerMessages | null>(null);
  const [original, setOriginal] = React.useState<ParticipantProfileDto | null>(
    null,
  );
  const prevSelectedIdRef = React.useRef<string | null>(selectedId);
  const pendingInternalIdRef = React.useRef<string | null | undefined>(
    undefined,
  );

  React.useEffect(() => {
    if (selectedId === prevSelectedIdRef.current) return;
    prevSelectedIdRef.current = selectedId;
    if (pendingInternalIdRef.current === selectedId) {
      pendingInternalIdRef.current = undefined;
      return;
    }
    pendingInternalIdRef.current = undefined;
    setEditing(null);
    setSelf(false);
    setAsking(false);
    setWriteError("");
  }, [selectedId]);

  const queryEnabled = isSourcesQueryEnabled({ tab, kinds, domains });
  const sourcesQueryKey = [
    "knowledge-sources",
    workspaceScope,
    kinds.join(","),
    domains.join(","),
  ] as const;

  const sourcesQuery = useInfiniteQuery({
    queryKey: sourcesQueryKey,
    initialPageParam: "",
    enabled: queryEnabled,
    retry: false,
    queryFn: ({ pageParam, signal }) =>
      fetchKnowledgeSourcesPage({
        workspaceSlug,
        kinds,
        domains,
        cursor: pageParam !== "" ? pageParam : undefined,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextCursor !== null ? lastPage.nextCursor : undefined,
  });

  const rows = React.useMemo<readonly ParticipantProfileDto[]>(() => {
    if (!queryEnabled) return [];
    const pages = sourcesQuery.data?.pages ?? [];
    let merged: readonly ParticipantProfileDto[] = [];
    for (const page of pages) {
      merged = mergePaginatedItems(
        merged,
        page.rows,
        (item) => item.participantId,
      );
    }
    return merged;
  }, [queryEnabled, sourcesQuery.data]);

  const { activeId, select: selectRow } = useListSelection({
    selectedId,
    firstRowId: tab === "people" ? firstAiId : rows[0]?.participantId,
    onSelect,
  });
  const participantId = activeId ?? undefined;
  const detailQuery = useQuery<GetParticipantResponseDto, Error>({
    queryKey: ["agent-detail", workspaceScope, participantId ?? ""] as const,
    enabled: participantId !== undefined,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => {
      if (participantId === undefined) {
        throw new Error("No participant selected.");
      }
      return fetchParticipantDetail({ workspaceSlug, participantId, signal });
    },
  });

  const meQuery = useQuery<GetSelfProfileResponseDto, Error>({
    queryKey: ["agent-self", workspaceScope] as const,
    enabled: self,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => fetchSelfProfile({ workspaceSlug, signal }),
  });

  const detailData = detailQuery.isError ? undefined : detailQuery.data;
  const meData = meQuery.isError ? undefined : meQuery.data;
  const profile = self ? meData?.participant : detailData?.participant;

  const refresh = React.useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["knowledge-sources", workspaceScope],
    });
    void queryClient.invalidateQueries({
      queryKey: ["agent-detail", workspaceScope],
    });
    if (self) {
      void queryClient.invalidateQueries({
        queryKey: ["agent-self", workspaceScope],
      });
    }
  }, [queryClient, workspaceScope, self]);

  useWorkspaceEvent(["agents"], refresh);

  const openCountRef = React.useRef(0);
  const open = React.useCallback(
    (id: string | null, own = false) => {
      openCountRef.current += 1;
      const normalized = id !== null ? id.toLowerCase() : null;
      if (normalized !== prevSelectedIdRef.current) {
        pendingInternalIdRef.current = normalized;
      }
      if (!own) {
        queryClient.removeQueries({
          queryKey: ["agent-self", workspaceScope],
          exact: true,
        });
      }
      setSelf(own);
      selectRow(normalized);
      setEditing(null);
      setAsking(false);
      setWriteError("");
    },
    [selectRow, queryClient, workspaceScope],
  );

  const startEdit = React.useCallback((item: ParticipantProfileDto) => {
    setOriginal(item);
    setEditing(item);
  }, []);

  React.useEffect(() => {
    if (self && meData && !editing) {
      startEdit(meData.participant);
    }
  }, [self, meData, editing, startEdit]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!original || !editing) {
        return { ok: false as const, status: 400, message: "" };
      }
      const patch = resolveProfileSavePatch({
        self,
        observed: original,
        edited: editing,
      });
      if (!patch) {
        return {
          ok: false as const,
          status: 400,
          message: "Change a field and check the handle and tags.",
        };
      }
      return submitProfilePatch({
        workspaceSlug,
        self,
        participantId: editing.participantId,
        patch,
      });
    },
    onMutate: () => {
      setWriteError("");
      setUnsentOwnerMessages(null);
      return { openCount: openCountRef.current };
    },
    onSuccess: (result, _variables, { openCount }) => {
      const isStillOpen = openCount === openCountRef.current;
      if (!result.ok) {
        if (result.message && isStillOpen) setWriteError(result.message);
        return;
      }
      const { participant, unsentOwnerMessages: recipientIds = [] } =
        result.data;
      if (isStillOpen) open(participant.participantId, false);
      setUnsentOwnerMessages({
        agentName: participant.displayName,
        recipientIds,
      });
      refresh();
      void onDirectoryChange();
      if (chrome.status === "ready") void chrome.refreshSidebar();
    },
  });

  const dmMutation = useMutation({
    mutationFn: async (targetParticipantId: string) =>
      createDirectMessage({
        workspaceSlug,
        participantId: targetParticipantId,
      }),
    onMutate: () => {
      setWriteError("");
    },
    onSuccess: (result) => {
      if (!result.ok) {
        setWriteError(result.message);
      }
    },
  });

  const reloadProfile = React.useCallback(async () => {
    setWriteError("");
    const result = self ? await meQuery.refetch() : await detailQuery.refetch();
    if (!result.isError && result.data !== undefined && editing !== null) {
      startEdit(result.data.participant);
    }
  }, [self, meQuery, detailQuery, editing, startEdit]);

  return {
    tab,
    domains,
    kinds,
    rows,
    activeId,
    profile,
    original,
    editing,
    self,
    asking,
    sourcesError: sourcesQuery.isError ? sourcesQuery.error.message : "",
    profileError: self
      ? meQuery.isError
        ? meQuery.error.message
        : ""
      : detailQuery.isError
        ? detailQuery.error.message
        : "",
    writeError,
    unsentOwnerMessages,
    writeBusy: saveMutation.isPending || dmMutation.isPending,
    hasMore: queryEnabled && Boolean(sourcesQuery.hasNextPage),
    loadingMore: sourcesQuery.isFetchingNextPage,
    setTab: (next: AgentDirectoryTab) => {
      setTab(next);
      setDomains([]);
      open(null, false);
    },
    setDomains,
    setKinds,
    setEditing,
    setAsking,
    open,
    openSelfProfile: (viewerParticipantId: string) => {
      queryClient.removeQueries({
        queryKey: ["agent-self", workspaceScope],
        exact: true,
      });
      open(viewerParticipantId, true);
      if (self) void meQuery.refetch();
    },
    startEdit,
    saveProfile: async () => {
      await saveMutation.mutateAsync();
    },
    openDirectMessage: async (targetParticipantId: string) => {
      const result = await dmMutation.mutateAsync(targetParticipantId);
      return result.ok ? result.data : null;
    },
    reloadProfile,
    loadMore: () => {
      if (sourcesQuery.hasNextPage && !sourcesQuery.isFetchingNextPage) {
        void sourcesQuery.fetchNextPage();
      }
    },
  };
}
