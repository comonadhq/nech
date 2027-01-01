"use client";

import {
  isAgentPresetSlug,
  type AccessCaller,
  type ConnectionSummaryDto,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import { Alert, AlertDescription } from "@nech/ui";
import type * as React from "react";
import {
  describeEndedAccess,
  hasOnlyEndedAccess,
  resolveConnectionAccess,
  type ConnectionPerson,
} from "../../lib/connection-access-model";
import { AgentSetupGuideCard } from "./agent-setup-guide-card";
import { ConnectionCredentialsCard } from "./connection-credentials-card";
import { SandboxTokens } from "./sandbox-tokens";
import { ConnectionDestinationCard } from "./connection-destination-card";
import { ConnectionIdentity } from "./connection-identity";
import { ConnectionSecretsCard } from "./connection-secrets-card";
import { shouldSelectRefreshedConnection } from "./connections-view-model";
import type { useAgentOnboarding } from "./use-agent-onboarding";
import type { useConnectionsAdmin } from "./use-connections-admin";

export interface SelectedConnectionPanelProps {
  readonly connection: ConnectionSummaryDto;
  readonly viewer: AccessCaller;
  readonly people: readonly ConnectionPerson[];
  readonly workspaceSlug: string;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly apiOrigin: string;
  readonly docsOrigin: string;
  readonly admin: ReturnType<typeof useConnectionsAdmin>;
  readonly onboarding: ReturnType<typeof useAgentOnboarding>;
  readonly onSelectConnection: (connectionId: string) => void;
}

export function SelectedConnectionPanel({
  connection,
  viewer,
  people,
  workspaceSlug,
  channels,
  apiOrigin,
  docsOrigin,
  admin,
  onboarding,
  onSelectConnection,
}: SelectedConnectionPanelProps): React.JSX.Element {
  const access = resolveConnectionAccess(viewer, connection, people);
  const canGiveAccess = access.kind === "permitted";
  const endedAccess = admin.loadingCredentials
    ? null
    : describeEndedAccess(connection, admin.credentials, Date.now());
  const isStopped = hasOnlyEndedAccess(
    admin.connections.filter(
      ({ participantId }) => participantId === connection.participantId,
    ),
  );
  const presetSlug =
    connection.participantKind === "agent" && connection.status === "active"
      ? isAgentPresetSlug(connection.provider)
        ? connection.provider
        : "custom"
      : null;

  return (
    <>
      {access.kind === "refused" && connection.status === "active" ? (
        <Alert tone="info" data-testid="connection-access-note">
          <AlertDescription>{access.explanation}</AlertDescription>
        </Alert>
      ) : null}
      {endedAccess !== null ? (
        <Alert tone="warning" data-testid="connection-ended-note">
          <AlertDescription>{endedAccess}</AlertDescription>
        </Alert>
      ) : null}
      {(connection.status === "active" || (isStopped && canGiveAccess)) &&
      (connection.participantKind === "agent" ||
        (connection.participantKind === "service" &&
          viewer.role !== "member")) ? (
        <ConnectionIdentity
          key={`identity-${connection.connectionId}`}
          workspaceSlug={workspaceSlug}
          connection={connection}
          canAddConnection={canGiveAccess}
          isStopped={isStopped}
          onCreated={async (id, originId) => {
            const refreshed = await admin.refreshConnections();
            if (
              shouldSelectRefreshedConnection({
                refreshed,
                createdConnectionId: id,
                originConnectionId: originId,
                currentSelectedConnectionId:
                  admin.selectedConnectionIdRef.current,
              })
            ) {
              onSelectConnection(id);
            }
          }}
        />
      ) : null}
      {onboarding.createdGuide === null &&
      canGiveAccess &&
      presetSlug !== null ? (
        <AgentSetupGuideCard
          key={connection.connectionId}
          participantId={connection.participantId}
          channels={channels}
          connectionId={connection.connectionId}
          agentName={connection.participantDisplayName}
          presetSlug={presetSlug}
          provider={connection.provider}
          transport={connection.transport}
          workspaceSlug={workspaceSlug}
          apiOrigin={apiOrigin}
          docsOrigin={docsOrigin}
          mintingPat={onboarding.mintingPat || admin.isSecretMintBusy}
          mintPatError={onboarding.getMintPatError(connection.connectionId)}
          onMintRecommendedPat={onboarding.handleMintRecommendedPat}
        />
      ) : null}

      <ConnectionDestinationCard
        connection={connection}
        canGiveAccess={canGiveAccess}
        editDestinationUrl={admin.editDestinationUrl}
        setEditDestinationUrl={admin.setEditDestinationUrl}
        updatingDestination={admin.updatingDestination}
        destinationError={admin.destinationError}
        onUpdateDestination={admin.handleUpdateDestination}
        editProvider={admin.editProvider}
        setEditProvider={admin.setEditProvider}
        updatingProvider={admin.updatingProvider}
        providerError={admin.providerError}
        onUpdateProvider={admin.handleUpdateProvider}
        onOpenRevoke={() => admin.setRevokeConnDialogOpen(true)}
      />

      {canGiveAccess &&
      connection.status === "active" &&
      connection.participantKind !== "external_contact" ? (
        <SandboxTokens
          key={"sandbox-" + connection.connectionId}
          connection={connection}
          workspaceSlug={workspaceSlug}
          credentials={admin.credentials}
          channels={channels}
          apiOrigin={apiOrigin}
        />
      ) : null}
      <ConnectionCredentialsCard
        connection={connection}
        canGiveAccess={canGiveAccess}
        credentials={admin.credentials}
        loading={admin.loadingCredentials}
        error={admin.credentialsError}
        issueScopes={admin.issueScopes}
        setIssueScopes={admin.setIssueScopes}
        issuingConnectionId={admin.issuingConnectionId}
        busyCredentialId={admin.busyCredentialId}
        isSecretMintBusy={admin.isSecretMintBusy}
        onIssue={admin.handleIssueCredential}
        onRotate={admin.handleRotateCredential}
        onRevoke={admin.handleRevokeCredential}
      />

      <ConnectionSecretsCard
        connection={connection}
        canGiveAccess={canGiveAccess}
        secrets={admin.secrets}
        loading={admin.loadingSecrets}
        error={admin.secretsError}
        setError={admin.setSecretsActionError}
        outboundMode={admin.outboundSecretMode}
        setOutboundMode={admin.setOutboundSecretMode}
        outboundInput={admin.outboundSecretInput}
        setOutboundInput={admin.setOutboundSecretInput}
        outboundStatus={admin.outboundSecretStatus}
        setOutboundStatus={admin.setOutboundSecretStatus}
        inboundInput={admin.inboundSecretInput}
        setInboundInput={admin.setInboundSecretInput}
        submittingTarget={admin.submittingSecretTarget}
        busySecretId={admin.busySecretId}
        isSecretMintBusy={admin.isSecretMintBusy}
        onSubmitOutbound={admin.handleSubmitOutboundSecret}
        onSetInbound={admin.handleSetInboundSecret}
        onRevokeSecret={admin.handleRevokeSecret}
      />
    </>
  );
}
