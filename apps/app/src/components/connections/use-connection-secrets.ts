"use client";

import type {
  ConnectionSummaryDto,
  SigningSecretMetadataDto,
} from "@nech/contracts";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import * as React from "react";
import {
  buildOutboundSecretPayload,
  isSelectedConnectionCurrent,
  runGuardedConnectionEffect,
  type EphemeralSecretModalState,
  type OutboundSecretMode,
} from "../../lib/connections-model";
import { useOptionalWorkspaceId } from "../providers";
import {
  fetchConnectionSecrets,
  revokeConnectionSigningSecret,
  setInboundSigningSecret,
  submitOutboundSigningSecret,
} from "./connections-secrets-api";
import { evaluateSecretMintLock } from "./connections-view-model";

export interface ConnectionSecretsContext {
  readonly queryClient: QueryClient;
  readonly workspaceSlug: string;
  readonly selectedConnectionId: string | null;
  readonly selectedConnection: ConnectionSummaryDto | null;
  readonly selectedConnectionIdRef: React.RefObject<string | null>;
  readonly secretMintPendingRef: React.RefObject<boolean>;
  readonly setSecretMintPending: (pending: boolean) => void;
  readonly enqueueEphemeralSecretItem: (
    item: EphemeralSecretModalState,
  ) => void;
  readonly refreshConnections: (
    preferConnectionId?: string,
  ) => Promise<unknown>;
  readonly refreshDetails: (connectionId: string) => Promise<void>;
  readonly setConnectionsError: (message: string | null) => void;
  readonly setConnectionsNotice: (message: string | null) => void;
}

export function useConnectionSecrets(ctx: ConnectionSecretsContext) {
  const workspaceScope = useOptionalWorkspaceId() ?? ctx.workspaceSlug;
  const [secretsActionError, setSecretsActionError] = React.useState<
    string | null
  >(null);
  const [outboundSecretMode, setOutboundSecretMode] =
    React.useState<OutboundSecretMode>("generate");
  const [outboundSecretInput, setOutboundSecretInput] = React.useState("");
  const [outboundSecretStatus, setOutboundSecretStatus] = React.useState<
    string | null
  >(null);
  const [inboundSecretInput, setInboundSecretInput] = React.useState("");
  const [submittingSecretTarget, setSubmittingSecretTarget] = React.useState<{
    readonly connectionId: string;
    readonly action: "outbound" | "inbound";
  } | null>(null);
  const [busySecretId, setBusySecretId] = React.useState<string | null>(null);

  const secretsQuery = useQuery<readonly SigningSecretMetadataDto[], Error>(
    {
      queryKey: [
        "admin-connection-secrets",
        workspaceScope,
        ctx.selectedConnectionId,
      ],
      enabled: ctx.selectedConnectionId !== null,
      gcTime: 0,
      queryFn: ({ signal }) => {
        if (ctx.selectedConnectionId === null) return Promise.resolve([]);
        return fetchConnectionSecrets(
          ctx.workspaceSlug,
          ctx.selectedConnectionId,
          signal,
        );
      },
    },
    ctx.queryClient,
  );

  React.useEffect(() => {
    setOutboundSecretMode("generate");
    setOutboundSecretInput("");
    setOutboundSecretStatus(null);
  }, [
    ctx.selectedConnection?.connectionId,
    ctx.selectedConnection?.destinationUrl,
  ]);

  async function handleSubmitOutboundSecret(
    mode: OutboundSecretMode,
  ): Promise<void> {
    if (
      ctx.selectedConnection === null ||
      submittingSecretTarget !== null ||
      ctx.secretMintPendingRef.current
    ) {
      return;
    }
    const built = buildOutboundSecretPayload(mode, outboundSecretInput);
    if (!built.ok) {
      setSecretsActionError(built.error);
      return;
    }
    const targetConnectionId = ctx.selectedConnection.connectionId;
    const targetConnectionName = ctx.selectedConnection.participantDisplayName;
    ctx.secretMintPendingRef.current = true;
    ctx.setSecretMintPending(true);
    setSubmittingSecretTarget({
      connectionId: targetConnectionId,
      action: "outbound",
    });
    setSecretsActionError(null);
    setOutboundSecretStatus(null);
    try {
      const outcome = await submitOutboundSigningSecret(
        ctx.workspaceSlug,
        targetConnectionId,
        mode,
        built.body,
      );
      if (!outcome.ok) {
        if (
          isSelectedConnectionCurrent(
            ctx.selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setSecretsActionError(outcome.error);
        } else {
          ctx.setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
        }
        return;
      }
      const lockCheck = evaluateSecretMintLock({
        secretMintPending: false,
        issuingConnectionId: null,
        busyCredentialId: null,
        submittingSecretAction: null,
        outboundMode: mode,
        returnedSecret: outcome.data.ephemeralSecret,
      });
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => ctx.selectedConnectionIdRef.current,
        refreshList: () => ctx.refreshConnections(),
        onAlways: () => {
          if (
            lockCheck.shouldEnqueueCopyOnce &&
            outcome.data.ephemeralSecret !== undefined
          ) {
            ctx.enqueueEphemeralSecretItem({
              title: `Copy your outbound webhook signing secret (${targetConnectionName})`,
              description: `Store this Standard Webhooks secret for ${targetConnectionName} on your receiver. It is displayed once and never persisted in browser storage.`,
              value: outcome.data.ephemeralSecret,
            });
          }
        },
        onCurrentSelected: async () => {
          if (mode === "import") {
            setOutboundSecretInput("");
            setOutboundSecretStatus("Imported receiver signing secret saved.");
          }
          await ctx.refreshDetails(targetConnectionId);
        },
      });
    } finally {
      ctx.secretMintPendingRef.current = false;
      ctx.setSecretMintPending(false);
      setSubmittingSecretTarget(null);
    }
  }

  async function handleSetInboundSecret(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (ctx.selectedConnection === null || submittingSecretTarget !== null)
      return;
    const trimmed = inboundSecretInput.trim();
    if (trimmed === "") {
      setSecretsActionError("Paste the provider inbound verification secret.");
      return;
    }
    const targetConnectionId = ctx.selectedConnection.connectionId;
    const targetConnectionName = ctx.selectedConnection.participantDisplayName;
    setSubmittingSecretTarget({
      connectionId: targetConnectionId,
      action: "inbound",
    });
    setSecretsActionError(null);
    try {
      const outcome = await setInboundSigningSecret(
        ctx.workspaceSlug,
        targetConnectionId,
        trimmed,
      );
      if (!outcome.ok) {
        if (
          isSelectedConnectionCurrent(
            ctx.selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setSecretsActionError(outcome.error);
        } else {
          ctx.setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => ctx.selectedConnectionIdRef.current,
        refreshList: () => ctx.refreshConnections(),
        onCurrentSelected: async () => {
          setInboundSecretInput("");
          await ctx.refreshDetails(targetConnectionId);
        },
        onSwitchedAway: () =>
          ctx.setConnectionsNotice(
            `Inbound verification secret saved for ${targetConnectionName}.`,
          ),
      });
    } finally {
      setSubmittingSecretTarget(null);
    }
  }

  async function handleRevokeSecret(secretId: string): Promise<void> {
    if (ctx.selectedConnection === null || busySecretId !== null) return;
    const targetConnectionId = ctx.selectedConnection.connectionId;
    const targetConnectionName = ctx.selectedConnection.participantDisplayName;
    setBusySecretId(secretId);
    setSecretsActionError(null);
    try {
      const outcome = await revokeConnectionSigningSecret(
        ctx.workspaceSlug,
        targetConnectionId,
        secretId,
      );
      if (!outcome.ok) {
        if (
          isSelectedConnectionCurrent(
            ctx.selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setSecretsActionError(outcome.error);
        } else {
          ctx.setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => ctx.selectedConnectionIdRef.current,
        refreshList: () => ctx.refreshConnections(),
        onCurrentSelected: () => ctx.refreshDetails(targetConnectionId),
        onSwitchedAway: () =>
          ctx.setConnectionsNotice(
            `Signing secret revoked for ${targetConnectionName}.`,
          ),
      });
    } finally {
      setBusySecretId(null);
    }
  }

  return {
    secrets: secretsQuery.isError ? [] : (secretsQuery.data ?? []),
    loadingSecrets: secretsQuery.isPending,
    secretsError:
      secretsActionError ??
      (secretsQuery.isError ? secretsQuery.error.message : null),
    setSecretsActionError,
    outboundSecretMode,
    setOutboundSecretMode,
    outboundSecretInput,
    setOutboundSecretInput,
    outboundSecretStatus,
    setOutboundSecretStatus,
    inboundSecretInput,
    setInboundSecretInput,
    submittingSecretTarget,
    busySecretId,
    handleSubmitOutboundSecret,
    handleSetInboundSecret,
    handleRevokeSecret,
  };
}
