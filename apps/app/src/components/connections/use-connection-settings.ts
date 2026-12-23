"use client";

import type { ConnectionSummaryDto } from "@nech/contracts";
import { useMutation, type QueryClient } from "@tanstack/react-query";
import * as React from "react";
import {
  isSelectedConnectionCurrent,
  runGuardedConnectionEffect,
} from "../../lib/connections-model";
import {
  updateConnectionDestination,
  updateConnectionProvider,
  type ApiOutcome,
} from "./connections-api";

export interface UseConnectionSettingsOptions {
  readonly queryClient: QueryClient;
  readonly workspaceSlug: string;
  readonly initialConnection: ConnectionSummaryDto | undefined;
  readonly selectedConnection: ConnectionSummaryDto | null;
  readonly selectedConnectionIdRef: React.RefObject<string | null>;
  readonly refreshConnections: () => Promise<
    readonly ConnectionSummaryDto[] | null
  >;
  readonly setConnectionsError: (error: string | null) => void;
  readonly setConnectionsNotice: (notice: string | null) => void;
}

export function useConnectionSettings({
  queryClient,
  workspaceSlug,
  initialConnection,
  selectedConnection,
  selectedConnectionIdRef,
  refreshConnections,
  setConnectionsError,
  setConnectionsNotice,
}: UseConnectionSettingsOptions) {
  const [editDestinationUrl, setEditDestinationUrl] = React.useState(
    initialConnection?.destinationUrl ?? "",
  );
  const [destinationError, setDestinationError] = React.useState<string | null>(
    null,
  );
  const [editProvider, setEditProvider] = React.useState(
    initialConnection?.provider ?? "custom",
  );
  const [providerError, setProviderError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setEditDestinationUrl(selectedConnection?.destinationUrl ?? "");
    setDestinationError(null);
  }, [selectedConnection?.connectionId, selectedConnection?.destinationUrl]);

  React.useEffect(() => {
    setEditProvider(selectedConnection?.provider ?? "custom");
    setProviderError(null);
  }, [selectedConnection?.connectionId, selectedConnection?.provider]);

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
  const providerMutation = useMutation(
    {
      mutationFn: (input: {
        readonly connectionId: string;
        readonly provider: string;
      }) =>
        updateConnectionProvider(
          workspaceSlug,
          input.connectionId,
          input.provider,
        ),
    },
    queryClient,
  );

  async function runFieldUpdate(params: {
    readonly execute: (connectionId: string) => Promise<ApiOutcome<void>>;
    readonly setFieldError: (error: string | null) => void;
    readonly currentNotice: string;
    readonly switchedNoticePrefix: string;
  }): Promise<void> {
    if (selectedConnection === null) return;
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    params.setFieldError(null);
    setConnectionsNotice(null);
    const outcome = await params.execute(targetConnectionId);
    if (!outcome.ok) {
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        params.setFieldError(outcome.error);
      } else {
        setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
      }
      return;
    }
    await runGuardedConnectionEffect({
      targetConnectionId,
      getSelectedConnectionId: () => selectedConnectionIdRef.current,
      refreshList: refreshConnections,
      onCurrentSelected: () => setConnectionsNotice(params.currentNotice),
      onSwitchedAway: () =>
        setConnectionsNotice(
          `${params.switchedNoticePrefix} ${targetConnectionName}.`,
        ),
    });
  }

  async function handleUpdateDestination(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (selectedConnection === null || destinationMutation.isPending) return;
    const trimmed = editDestinationUrl.trim();
    await runFieldUpdate({
      execute: (connectionId) =>
        destinationMutation.mutateAsync({
          connectionId,
          destinationUrl: trimmed === "" ? null : trimmed,
        }),
      setFieldError: setDestinationError,
      currentNotice: "Destination URL updated.",
      switchedNoticePrefix: "Destination URL updated for",
    });
  }

  async function handleUpdateProvider(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (selectedConnection === null || providerMutation.isPending) return;
    const trimmed = editProvider.trim();
    if (trimmed === "") {
      setProviderError("Select a harness provider first.");
      return;
    }
    await runFieldUpdate({
      execute: (connectionId) =>
        providerMutation.mutateAsync({ connectionId, provider: trimmed }),
      setFieldError: setProviderError,
      currentNotice: "Connection provider updated.",
      switchedNoticePrefix: "Connection provider updated for",
    });
  }

  function clearFieldErrors(): void {
    setDestinationError(null);
    setProviderError(null);
  }

  return {
    editDestinationUrl,
    setEditDestinationUrl,
    updatingDestination: destinationMutation.isPending,
    destinationError,
    handleUpdateDestination,
    editProvider,
    setEditProvider,
    updatingProvider: providerMutation.isPending,
    providerError,
    handleUpdateProvider,
    clearFieldErrors,
  };
}
