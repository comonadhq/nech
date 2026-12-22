"use client";

import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
} from "@nech/contracts";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import * as React from "react";
import {
  isSelectedConnectionCurrent,
  runGuardedConnectionEffect,
  type EphemeralSecretModalState,
  type ParticipantScopeDto,
} from "../../lib/connections-model";
import { useOptionalWorkspaceId } from "../providers";
import {
  fetchConnectionCredentials,
  issueConnectionCredential,
  revokeConnectionCredential,
  rotateConnectionCredential,
} from "./connections-api";

export interface ConnectionCredentialsContext {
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
  readonly refreshDetails: (connectionId: string) => Promise<void>;
  readonly setConnectionsError: (message: string | null) => void;
  readonly setConnectionsNotice: (message: string | null) => void;
}

export const DEFAULT_PAT_ISSUE_SCOPES: readonly ParticipantScopeDto[] = [
  "messages:read",
  "messages:send",
];

export function useConnectionCredentials(ctx: ConnectionCredentialsContext) {
  const workspaceScope = useOptionalWorkspaceId() ?? ctx.workspaceSlug;
  const [issueScopes, setIssueScopes] = React.useState<
    readonly ParticipantScopeDto[]
  >(DEFAULT_PAT_ISSUE_SCOPES);
  const [issuingConnectionId, setIssuingConnectionId] = React.useState<
    string | null
  >(null);
  const [busyCredentialId, setBusyCredentialId] = React.useState<string | null>(
    null,
  );
  const [credentialsActionError, setCredentialsActionError] = React.useState<
    string | null
  >(null);
  const previousConnectionIdRef = React.useRef<string | null>(
    ctx.selectedConnectionId,
  );

  React.useEffect(() => {
    if (previousConnectionIdRef.current !== ctx.selectedConnectionId) {
      previousConnectionIdRef.current = ctx.selectedConnectionId;
      setIssueScopes(DEFAULT_PAT_ISSUE_SCOPES);
    }
  }, [ctx.selectedConnectionId]);

  const credentialsQuery = useQuery<readonly CredentialSummaryDto[], Error>(
    {
      queryKey: [
        "admin-connection-credentials",
        workspaceScope,
        ctx.selectedConnectionId,
      ],
      enabled: ctx.selectedConnectionId !== null,
      gcTime: 0,
      queryFn: ({ signal }) => {
        if (ctx.selectedConnectionId === null) return Promise.resolve([]);
        return fetchConnectionCredentials(
          ctx.workspaceSlug,
          ctx.selectedConnectionId,
          signal,
        );
      },
    },
    ctx.queryClient,
  );

  async function handleIssueCredential(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (
      ctx.selectedConnection === null ||
      issuingConnectionId !== null ||
      ctx.secretMintPendingRef.current
    ) {
      return;
    }
    if (issueScopes.length === 0) {
      setCredentialsActionError("Select at least one scope for the new PAT.");
      return;
    }
    const targetConnectionId = ctx.selectedConnection.connectionId;
    const targetConnectionName = ctx.selectedConnection.participantDisplayName;
    ctx.secretMintPendingRef.current = true;
    ctx.setSecretMintPending(true);
    setIssuingConnectionId(targetConnectionId);
    setCredentialsActionError(null);
    try {
      const outcome = await issueConnectionCredential(
        ctx.workspaceSlug,
        targetConnectionId,
        issueScopes,
      );
      if (!outcome.ok) {
        if (
          isSelectedConnectionCurrent(
            ctx.selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setCredentialsActionError(outcome.error);
        } else {
          ctx.setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => ctx.selectedConnectionIdRef.current,
        onAlways: () => {
          if (outcome.data.rawToken !== undefined) {
            ctx.enqueueEphemeralSecretItem({
              title: `Copy your new PAT credential (${targetConnectionName})`,
              description: `This bearer token for ${targetConnectionName} is shown once and is never stored in browser storage.`,
              value: outcome.data.rawToken,
              hint:
                outcome.data.tokenHint !== undefined
                  ? `Token hint: ...${outcome.data.tokenHint}`
                  : undefined,
            });
          }
        },
        onCurrentSelected: () => ctx.refreshDetails(targetConnectionId),
      });
    } finally {
      ctx.secretMintPendingRef.current = false;
      ctx.setSecretMintPending(false);
      setIssuingConnectionId(null);
    }
  }

  async function handleRotateCredential(credentialId: string): Promise<void> {
    if (
      ctx.selectedConnection === null ||
      busyCredentialId !== null ||
      ctx.secretMintPendingRef.current
    ) {
      return;
    }
    const targetConnectionId = ctx.selectedConnection.connectionId;
    const targetConnectionName = ctx.selectedConnection.participantDisplayName;
    ctx.secretMintPendingRef.current = true;
    ctx.setSecretMintPending(true);
    setBusyCredentialId(credentialId);
    setCredentialsActionError(null);
    try {
      const outcome = await rotateConnectionCredential(
        ctx.workspaceSlug,
        targetConnectionId,
        credentialId,
      );
      if (!outcome.ok) {
        if (
          isSelectedConnectionCurrent(
            ctx.selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setCredentialsActionError(outcome.error);
        } else {
          ctx.setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => ctx.selectedConnectionIdRef.current,
        onAlways: () => {
          if (outcome.data.rawToken !== undefined) {
            ctx.enqueueEphemeralSecretItem({
              title: `Copy your rotated PAT credential (${targetConnectionName})`,
              description: `This replacement bearer token for ${targetConnectionName} is shown once while the prior token remains valid during the overlap window.`,
              value: outcome.data.rawToken,
              hint:
                outcome.data.tokenHint !== undefined
                  ? `Token hint: ...${outcome.data.tokenHint}`
                  : undefined,
            });
          }
        },
        onCurrentSelected: () => ctx.refreshDetails(targetConnectionId),
      });
    } finally {
      ctx.secretMintPendingRef.current = false;
      ctx.setSecretMintPending(false);
      setBusyCredentialId(null);
    }
  }

  async function handleRevokeCredential(credentialId: string): Promise<void> {
    if (ctx.selectedConnection === null || busyCredentialId !== null) return;
    const targetConnectionId = ctx.selectedConnection.connectionId;
    const targetConnectionName = ctx.selectedConnection.participantDisplayName;
    setBusyCredentialId(credentialId);
    setCredentialsActionError(null);
    try {
      const outcome = await revokeConnectionCredential(
        ctx.workspaceSlug,
        targetConnectionId,
        credentialId,
      );
      if (!outcome.ok) {
        if (
          isSelectedConnectionCurrent(
            ctx.selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setCredentialsActionError(outcome.error);
        } else {
          ctx.setConnectionsError(`${targetConnectionName}: ${outcome.error}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => ctx.selectedConnectionIdRef.current,
        onCurrentSelected: () => ctx.refreshDetails(targetConnectionId),
        onSwitchedAway: () =>
          ctx.setConnectionsNotice(
            `Credential revoked for ${targetConnectionName}.`,
          ),
      });
    } finally {
      setBusyCredentialId(null);
    }
  }

  return {
    credentials: credentialsQuery.isError ? [] : (credentialsQuery.data ?? []),
    loadingCredentials: credentialsQuery.isPending,
    credentialsError:
      credentialsActionError ??
      (credentialsQuery.isError ? credentialsQuery.error.message : null),
    setCredentialsActionError,
    issueScopes,
    setIssueScopes,
    issuingConnectionId,
    busyCredentialId,
    handleIssueCredential,
    handleRotateCredential,
    handleRevokeCredential,
  };
}
