"use client";

import type { ConnectionSummaryDto } from "@nech/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import * as React from "react";
import {
  isSelectedConnectionCurrent,
  runGuardedConnectionEffect,
} from "../../lib/connections-model";
import { useCopyOnce } from "../copy-once-dialog";
import { useOptionalQueryClient } from "../providers";
import {
  createAdminConnection,
  fetchAdminConnections,
  revokeAdminConnection,
  updateConnectionDestination,
} from "./connections-api";
import {
  ADMIN_CONNECTIONS_TABS,
  evaluateSecretMintLock,
  isAdminConnectionsTab,
  type AdminConnectionsTab,
} from "./connections-view-model";
import { useConnectionCredentials } from "./use-connection-credentials";
import { useConnectionSecrets } from "./use-connection-secrets";

export function useConnectionsAdmin(
  workspaceSlug: string,
  initialConnections: readonly ConnectionSummaryDto[],
  initialTab: AdminConnectionsTab,
) {
  const queryClient = useOptionalQueryClient();
  const [urlTab, setUrlTab] = useQueryState(
    "tab",
    parseAsStringLiteral(ADMIN_CONNECTIONS_TABS).withOptions({
      history: "replace",
    }),
  );
  const activeTab: AdminConnectionsTab = urlTab ?? initialTab;
  const activeTabRef = React.useRef<"connections" | "deliveries">(
    activeTab === "deliveries" ? "deliveries" : "connections",
  );
  activeTabRef.current =
    activeTab === "deliveries" ? "deliveries" : "connections";

  const [selectedConnectionId, setSelectedConnectionId] = React.useState<
    string | null
  >(initialConnections[0]?.connectionId ?? null);
  const selectedConnectionIdRef = React.useRef<string | null>(
    selectedConnectionId,
  );
  selectedConnectionIdRef.current = selectedConnectionId;

  const [connectionsError, setConnectionsError] = React.useState<string | null>(
    null,
  );
  const [connectionsNotice, setConnectionsNotice] = React.useState<
    string | null
  >(null);
  const [createDisplayName, setCreateDisplayName] = React.useState("");
  const [createKind, setCreateKind] = React.useState<"agent" | "service">(
    "agent",
  );
  const [createTransport, setCreateTransport] = React.useState<
    "webhook" | "mcp" | "rest" | "a2a"
  >("webhook");
  const [createProvider, setCreateProvider] = React.useState("custom");
  const [createDestinationUrl, setCreateDestinationUrl] = React.useState("");
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [editDestinationUrl, setEditDestinationUrl] = React.useState(
    initialConnections[0]?.destinationUrl ?? "",
  );
  const [destinationError, setDestinationError] = React.useState<string | null>(
    null,
  );
  const [revokeConnDialogOpen, setRevokeConnDialogOpen] = React.useState(false);
  const [secretMintPending, setSecretMintPending] = React.useState(false);
  const secretMintPendingRef = React.useRef(false);
  const { enqueue: enqueueEphemeralSecretItem, dialog: copyOnceDialog } =
    useCopyOnce();

  const mountId = React.useId();
  const connectionsQueryKey = React.useMemo(
    () => ["admin-connections", workspaceSlug, mountId] as const,
    [workspaceSlug, mountId],
  );
  const prevInitialConnectionsRef = React.useRef(initialConnections);

  const connectionsQuery = useQuery<readonly ConnectionSummaryDto[], Error>(
    {
      queryKey: connectionsQueryKey,
      initialData: initialConnections,
      staleTime: Infinity,
      gcTime: 0,
      queryFn: ({ signal }) => fetchAdminConnections(workspaceSlug, signal),
    },
    queryClient,
  );

  React.useEffect(() => {
    if (prevInitialConnectionsRef.current === initialConnections) return;
    prevInitialConnectionsRef.current = initialConnections;
    queryClient.setQueryData(connectionsQueryKey, initialConnections);
  }, [connectionsQueryKey, initialConnections, queryClient]);

  const connections = connectionsQuery.data ?? initialConnections;
  const selectedConnection =
    connections.find((item) => item.connectionId === selectedConnectionId) ??
    null;

  React.useEffect(() => {
    setEditDestinationUrl(selectedConnection?.destinationUrl ?? "");
    setDestinationError(null);
  }, [selectedConnection?.connectionId, selectedConnection?.destinationUrl]);

  const refreshConnections = React.useCallback(
    async (preferConnectionId?: string): Promise<void> => {
      setConnectionsError(null);
      const result = await connectionsQuery.refetch();
      if (result.isError) {
        setConnectionsError(
          result.error instanceof Error
            ? result.error.message
            : "Unable to refresh workspace connections.",
        );
        return;
      }
      const nextList = result.data ?? [];
      if (preferConnectionId !== undefined) {
        selectedConnectionIdRef.current = preferConnectionId;
        setSelectedConnectionId(preferConnectionId);
      } else if (
        selectedConnectionIdRef.current === null &&
        nextList[0] !== undefined
      ) {
        selectedConnectionIdRef.current = nextList[0].connectionId;
        setSelectedConnectionId(nextList[0].connectionId);
      }
    },
    [connectionsQuery],
  );

  const refreshDetails = React.useCallback(
    async (connectionId: string): Promise<void> => {
      if (
        !isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          connectionId,
        )
      ) {
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: [
            "admin-connection-credentials",
            workspaceSlug,
            connectionId,
          ],
        }),
        queryClient.invalidateQueries({
          queryKey: ["admin-connection-secrets", workspaceSlug, connectionId],
        }),
      ]);
    },
    [queryClient, workspaceSlug],
  );

  const credentialsState = useConnectionCredentials({
    queryClient,
    workspaceSlug,
    selectedConnectionId,
    selectedConnection,
    selectedConnectionIdRef,
    secretMintPendingRef,
    setSecretMintPending,
    enqueueEphemeralSecretItem,
    refreshDetails,
    setConnectionsError,
    setConnectionsNotice,
  });

  const secretsState = useConnectionSecrets({
    queryClient,
    workspaceSlug,
    selectedConnectionId,
    selectedConnection,
    selectedConnectionIdRef,
    secretMintPendingRef,
    setSecretMintPending,
    enqueueEphemeralSecretItem,
    refreshConnections,
    refreshDetails,
    setConnectionsError,
    setConnectionsNotice,
  });

  const isSecretMintBusy = evaluateSecretMintLock({
    secretMintPending,
    issuingConnectionId: credentialsState.issuingConnectionId,
    busyCredentialId: credentialsState.busyCredentialId,
    submittingSecretAction: secretsState.submittingSecretTarget?.action ?? null,
    outboundMode: secretsState.outboundSecretMode,
    returnedSecret: undefined,
  }).blocked;

  const createMutation = useMutation(
    {
      mutationFn: (body: Parameters<typeof createAdminConnection>[1]) =>
        createAdminConnection(workspaceSlug, body),
    },
    queryClient,
  );
  const destinationMutation = useMutation(
    {
      mutationFn: (input: {
        readonly connectionId: string;
        readonly destinationUrl: string | null;
      }) =>
        updateConnectionDestination(
          workspaceSlug,
          input.connectionId,
          input.destinationUrl,
        ),
    },
    queryClient,
  );
  const revokeConnMutation = useMutation(
    {
      mutationFn: (connectionId: string) =>
        revokeAdminConnection(workspaceSlug, connectionId),
    },
    queryClient,
  );

  function handleSelectConnection(connectionId: string): void {
    if (connectionId === selectedConnectionIdRef.current) return;
    selectedConnectionIdRef.current = connectionId;
    setRevokeConnDialogOpen(false);
    secretsState.setInboundSecretInput("");
    setConnectionsNotice(null);
    setDestinationError(null);
    credentialsState.setCredentialsActionError(null);
    secretsState.setSecretsActionError(null);
    setSelectedConnectionId(connectionId);
  }

  function handleTabChange(nextTab: string | null): void {
    if (!isAdminConnectionsTab(nextTab)) return;
    activeTabRef.current =
      nextTab === "deliveries" ? "deliveries" : "connections";
    void setUrlTab(nextTab);
  }

  async function handleCreateConnection(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (createMutation.isPending) return;
    setCreateError(null);
    setConnectionsNotice(null);
    const trimmedName = createDisplayName.trim();
    if (trimmedName === "") {
      setCreateError("Display name is required.");
      return;
    }
    const trimmedDest = createDestinationUrl.trim();
    const outcome = await createMutation.mutateAsync({
      displayName: trimmedName,
      participantKind: createKind,
      transport: createTransport,
      provider: createProvider,
      ...(trimmedDest !== "" ? { destinationUrl: trimmedDest } : {}),
    });
    if (!outcome.ok) {
      setCreateError(outcome.error);
      return;
    }
    setCreateDisplayName("");
    setCreateDestinationUrl("");
    setConnectionsNotice("Connection created.");
    await refreshConnections(outcome.data.connectionId);
  }

  async function handleUpdateDestination(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (selectedConnection === null || destinationMutation.isPending) return;
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    setDestinationError(null);
    setConnectionsNotice(null);
    const trimmed = editDestinationUrl.trim();
    const outcome = await destinationMutation.mutateAsync({
      connectionId: targetConnectionId,
      destinationUrl: trimmed === "" ? null : trimmed,
    });
    if (!outcome.ok) {
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setDestinationError(outcome.error);
      } else {
        setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
      }
      return;
    }
    await runGuardedConnectionEffect({
      targetConnectionId,
      getSelectedConnectionId: () => selectedConnectionIdRef.current,
      refreshList: () => refreshConnections(),
      onCurrentSelected: () => setConnectionsNotice("Destination URL updated."),
      onSwitchedAway: () =>
        setConnectionsNotice(
          `Destination URL updated for ${targetConnectionName}.`,
        ),
    });
  }

  async function handleRevokeConnection(): Promise<void> {
    if (selectedConnection === null || revokeConnMutation.isPending) return;
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    setConnectionsError(null);
    const outcome = await revokeConnMutation.mutateAsync(targetConnectionId);
    if (!outcome.ok) {
      setConnectionsError(
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
          ? outcome.error
          : `${targetConnectionName}: ${outcome.error}`,
      );
      return;
    }
    await runGuardedConnectionEffect({
      targetConnectionId,
      getSelectedConnectionId: () => selectedConnectionIdRef.current,
      refreshList: () => refreshConnections(),
      onCurrentSelected: async () => {
        setRevokeConnDialogOpen(false);
        setConnectionsNotice("Connection revoked.");
        await refreshDetails(targetConnectionId);
      },
      onSwitchedAway: () =>
        setConnectionsNotice(`Connection ${targetConnectionName} revoked.`),
    });
  }

  return {
    activeTab,
    activeTabRef,
    handleTabChange,
    connections,
    selectedConnectionId,
    selectedConnection,
    handleSelectConnection,
    refreshConnections,
    connectionsError,
    connectionsNotice,
    createDisplayName,
    setCreateDisplayName,
    createKind,
    setCreateKind,
    createTransport,
    setCreateTransport,
    createProvider,
    setCreateProvider,
    createDestinationUrl,
    setCreateDestinationUrl,
    creatingConnection: createMutation.isPending,
    createError,
    handleCreateConnection,
    editDestinationUrl,
    setEditDestinationUrl,
    updatingDestination: destinationMutation.isPending,
    destinationError,
    handleUpdateDestination,
    revokeConnDialogOpen,
    setRevokeConnDialogOpen,
    revokingConn: revokeConnMutation.isPending,
    handleRevokeConnection,
    isSecretMintBusy,
    copyOnceDialog,
    ...credentialsState,
    ...secretsState,
  };
}
