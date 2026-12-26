"use client";

import type { ConnectionSummaryDto } from "@nech/contracts";
import { useMutation } from "@tanstack/react-query";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import * as React from "react";
import {
  isSelectedConnectionCurrent,
  runGuardedConnectionEffect,
} from "../../lib/connections-model";
import { useCopyOnce } from "../copy-once-dialog";
import {
  useOptionalQueryClient,
  useOptionalWorkspaceId,
  useServerSeededQuery,
} from "../providers";
import {
  fetchAdminConnections,
  revokeAdminConnection,
} from "./connections-api";
import {
  ADMIN_CONNECTIONS_TABS,
  evaluateSecretMintLock,
  isAdminConnectionsTab,
  type AdminConnectionsTab,
} from "./connections-view-model";
import {
  DEFAULT_PAT_ISSUE_SCOPES,
  useConnectionCredentials,
} from "./use-connection-credentials";
import { useConnectionSecrets } from "./use-connection-secrets";
import { useConnectionSettings } from "./use-connection-settings";

export function useConnectionsAdmin(
  workspaceSlug: string,
  initialConnections: readonly ConnectionSummaryDto[],
  initialTab: AdminConnectionsTab,
  initialConnection: ConnectionSummaryDto | undefined = initialConnections[0],
) {
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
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
  >(initialConnection?.connectionId ?? null);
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
  const [revokeConnDialogOpen, setRevokeConnDialogOpen] = React.useState(false);
  const [secretMintPending, setSecretMintPending] = React.useState(false);
  const secretMintPendingRef = React.useRef(false);
  const { enqueue: enqueueEphemeralSecretItem, dialog: copyOnceDialog } =
    useCopyOnce();

  const connectionsQuery = useServerSeededQuery<
    readonly ConnectionSummaryDto[]
  >({
    queryClient,
    queryKeyPrefix: ["admin-connections", workspaceSlug],
    initialData: initialConnections,
    queryFn: ({ signal }) => fetchAdminConnections(workspaceSlug, signal),
  });

  const connections = connectionsQuery.data ?? initialConnections;
  const selectedConnection =
    connections.find((item) => item.connectionId === selectedConnectionId) ??
    null;

  const refreshConnections = React.useCallback(
    async (
      preferConnectionId?: string,
    ): Promise<readonly ConnectionSummaryDto[] | null> => {
      setConnectionsError(null);
      const result = await connectionsQuery.refetch();
      if (result.isError) {
        setConnectionsError(
          result.error instanceof Error
            ? result.error.message
            : "Unable to refresh workspace connections.",
        );
        return null;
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
      return nextList;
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
            workspaceScope,
            connectionId,
          ],
        }),
        queryClient.invalidateQueries({
          queryKey: ["admin-connection-secrets", workspaceScope, connectionId],
        }),
      ]);
    },
    [queryClient, workspaceScope],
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

  const settingsState = useConnectionSettings({
    queryClient,
    workspaceSlug,
    initialConnection,
    selectedConnection,
    selectedConnectionIdRef,
    refreshConnections,
    setConnectionsError,
    setConnectionsNotice,
  });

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
    settingsState.clearFieldErrors();
    credentialsState.setCredentialsActionError(null);
    credentialsState.setIssueScopes(DEFAULT_PAT_ISSUE_SCOPES);
    secretsState.setSecretsActionError(null);
    setSelectedConnectionId(connectionId);
  }

  function handleTabChange(nextTab: string | null): void {
    if (!isAdminConnectionsTab(nextTab)) return;
    activeTabRef.current =
      nextTab === "deliveries" ? "deliveries" : "connections";
    void setUrlTab(nextTab);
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
    selectedConnectionIdRef,
    selectedConnection,
    handleSelectConnection,
    refreshConnections,
    refreshDetails,
    connectionsError,
    connectionsNotice,
    editDestinationUrl: settingsState.editDestinationUrl,
    setEditDestinationUrl: settingsState.setEditDestinationUrl,
    updatingDestination: settingsState.updatingDestination,
    destinationError: settingsState.destinationError,
    handleUpdateDestination: settingsState.handleUpdateDestination,
    editProvider: settingsState.editProvider,
    setEditProvider: settingsState.setEditProvider,
    updatingProvider: settingsState.updatingProvider,
    providerError: settingsState.providerError,
    handleUpdateProvider: settingsState.handleUpdateProvider,
    revokeConnDialogOpen,
    setRevokeConnDialogOpen,
    revokingConn: revokeConnMutation.isPending,
    handleRevokeConnection,
    isSecretMintBusy,
    secretMintPendingRef,
    setSecretMintPending,
    enqueueEphemeralSecretItem,
    copyOnceDialog,
    ...credentialsState,
    ...secretsState,
  };
}
