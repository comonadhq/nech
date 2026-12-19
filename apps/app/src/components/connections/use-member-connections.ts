"use client";

import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
} from "@nech/contracts";
import { toast } from "@nech/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { useOptionalQueryClient } from "../providers";
import {
  createMemberConnection,
  fetchMemberConnections,
  fetchMemberCredentials,
  revokeMemberConnection,
  revokeMemberCredential,
} from "./connections-secrets-api";

export function useMemberConnections(
  workspaceSlug: string,
  initialConnections: readonly ConnectionSummaryDto[],
) {
  const queryClient = useOptionalQueryClient();
  const [selectedConnectionId, setSelectedConnectionId] = React.useState<
    string | null
  >(initialConnections[0]?.connectionId ?? null);
  const [displayName, setDisplayName] = React.useState("");
  const [provider, setProvider] = React.useState("chatgpt");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [revokeConnOpen, setRevokeConnOpen] = React.useState(false);
  const [revokeCredTarget, setRevokeCredTarget] =
    React.useState<CredentialSummaryDto | null>(null);

  const connectionsQuery = useQuery<readonly ConnectionSummaryDto[]>(
    {
      queryKey: ["member-connections", workspaceSlug],
      initialData: initialConnections,
      queryFn: ({ signal }) => fetchMemberConnections(workspaceSlug, signal),
    },
    queryClient,
  );

  const connections = connectionsQuery.data ?? [];
  const selectedConnection =
    connections.find((item) => item.connectionId === selectedConnectionId) ??
    connections[0] ??
    null;
  const activeConnectionId = selectedConnection?.connectionId ?? null;

  const credentialsQuery = useQuery<readonly CredentialSummaryDto[]>(
    {
      queryKey: [
        "member-connection-credentials",
        workspaceSlug,
        activeConnectionId,
      ],
      enabled: activeConnectionId !== null,
      gcTime: 0,
      queryFn: ({ signal }) => {
        if (activeConnectionId === null) return Promise.resolve([]);
        return fetchMemberCredentials(
          workspaceSlug,
          activeConnectionId,
          signal,
        );
      },
    },
    queryClient,
  );

  const createMutation = useMutation(
    {
      mutationFn: (input: {
        readonly displayName: string;
        readonly provider: string;
      }) => createMemberConnection(workspaceSlug, input),
      onSuccess: async (raw) => {
        setDisplayName("");
        setFormError(null);
        await queryClient.invalidateQueries({
          queryKey: ["member-connections", workspaceSlug],
        });
        await queryClient.invalidateQueries({
          queryKey: ["oversight", workspaceSlug],
        });
        if (
          typeof raw === "object" &&
          raw !== null &&
          "connectionId" in raw &&
          typeof raw.connectionId === "string"
        ) {
          setSelectedConnectionId(raw.connectionId);
        }
        toast.success("MCP agent connection created.");
      },
      onError: (err) => {
        setFormError(
          err instanceof Error
            ? err.message
            : "Unable to create agent connection.",
        );
      },
    },
    queryClient,
  );

  const revokeConnectionMutation = useMutation(
    {
      mutationFn: (connectionId: string) =>
        revokeMemberConnection(workspaceSlug, connectionId),
      onSuccess: async () => {
        setRevokeConnOpen(false);
        setActionError(null);
        await queryClient.invalidateQueries({
          queryKey: ["member-connections", workspaceSlug],
        });
        await queryClient.invalidateQueries({
          queryKey: ["member-connection-credentials", workspaceSlug],
        });
        await queryClient.invalidateQueries({
          queryKey: ["oversight", workspaceSlug],
        });
        toast.success("Agent connection revoked.");
      },
      onError: (err) => {
        setRevokeConnOpen(false);
        setActionError(
          err instanceof Error
            ? err.message
            : "Unable to revoke agent connection.",
        );
      },
    },
    queryClient,
  );

  const revokeCredentialMutation = useMutation(
    {
      mutationFn: (input: {
        readonly connectionId: string;
        readonly credentialId: string;
      }) =>
        revokeMemberCredential(
          workspaceSlug,
          input.connectionId,
          input.credentialId,
        ),
      onSuccess: async () => {
        setRevokeCredTarget(null);
        setActionError(null);
        await queryClient.invalidateQueries({
          queryKey: ["member-connection-credentials", workspaceSlug],
        });
        toast.success("MCP OAuth token revoked.");
      },
      onError: (err) => {
        setRevokeCredTarget(null);
        setActionError(
          err instanceof Error ? err.message : "Unable to revoke OAuth token.",
        );
      },
    },
    queryClient,
  );

  function handleCreateSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed === "") {
      setFormError("Enter a display name for your agent.");
      return;
    }
    setFormError(null);
    createMutation.mutate({ displayName: trimmed, provider });
  }

  return {
    connections,
    connectionsError: connectionsQuery.isError
      ? connectionsQuery.error instanceof Error
        ? connectionsQuery.error.message
        : "Connection list request failed."
      : null,
    selectedConnection,
    selectConnection: (connectionId: string) => {
      setSelectedConnectionId(connectionId);
      setActionError(null);
    },
    credentials: credentialsQuery.isError ? [] : (credentialsQuery.data ?? []),
    loadingCredentials: credentialsQuery.isLoading,
    credentialsError: credentialsQuery.isError
      ? credentialsQuery.error instanceof Error
        ? credentialsQuery.error.message
        : "Unable to load credentials."
      : null,
    displayName,
    setDisplayName,
    provider,
    setProvider,
    formError,
    actionError,
    creating: createMutation.isPending,
    handleCreateSubmit,
    revokeConnOpen,
    setRevokeConnOpen,
    revokingConn: revokeConnectionMutation.isPending,
    confirmRevokeConnection: () => {
      if (selectedConnection !== null) {
        revokeConnectionMutation.mutate(selectedConnection.connectionId);
      }
    },
    revokeCredTarget,
    setRevokeCredTarget,
    revokingCred: revokeCredentialMutation.isPending,
    confirmRevokeCredential: () => {
      if (revokeCredTarget !== null && selectedConnection !== null) {
        revokeCredentialMutation.mutate({
          connectionId: selectedConnection.connectionId,
          credentialId: revokeCredTarget.credentialId,
        });
      }
    },
    refresh: () => {
      void connectionsQuery.refetch();
      void credentialsQuery.refetch();
    },
  };
}
