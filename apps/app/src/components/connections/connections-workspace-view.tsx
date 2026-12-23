"use client";

import {
  isAgentPresetSlug,
  type AgentPresetSlug,
  type AgentPresetTransport,
  type ConnectionSummaryDto,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Card,
  CardContent,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import * as React from "react";
import {
  shouldDismissCreatedGuide,
  type WorkspaceMemberRole,
} from "../../lib/agent-onboarding-model";
import { DEFAULT_API_BASE_URL, DEFAULT_DOCS_ORIGIN } from "../../lib/env";
import { AgentSetupGuideCard } from "./agent-setup-guide-card";
import { ConnectionIdentity } from "./connection-identity";
import { ConnectionCredentialsCard } from "./connection-credentials-card";
import { ConnectionDestinationCard } from "./connection-destination-card";
import { ConnectionSecretsCard } from "./connection-secrets-card";
import { ConnectionsHeaderBar } from "./connections-header-bar";
import { ConnectionsListSidebar } from "./connections-list-sidebar";
import {
  shouldSelectRefreshedConnection,
  type AdminConnectionsTab,
} from "./connections-view-model";
import { CreateConnectionCard } from "./create-connection-card";
import { DeliveriesTabPanel } from "./deliveries-tab-panel";
import { HeldWakesPanel } from "./held-wakes-panel";
import { RevokeConnectionDialog } from "./revoke-connection-dialog";
import { useAgentOnboarding } from "./use-agent-onboarding";
import { useConnectionsAdmin } from "./use-connections-admin";
import { useDeliveriesAdmin } from "./use-deliveries-admin";

export interface ConnectionsWorkspaceViewProps {
  readonly workspaceSlug: string;
  readonly viewerRole: WorkspaceMemberRole;
  readonly heading: string;
  readonly subtitle?: string | undefined;
  readonly listHeading?: string | undefined;
  readonly initialTab?: AdminConnectionsTab | undefined;
  readonly initialConnections: readonly ConnectionSummaryDto[];
  readonly channels?: readonly WorkspaceShellChannelDto[] | undefined;
  readonly apiOrigin?: string | undefined;
  readonly docsOrigin?: string | undefined;
  readonly initialPreset?: AgentPresetSlug | undefined;
  readonly initialTransport?: AgentPresetTransport | undefined;
}

export function ConnectionsWorkspaceView({
  workspaceSlug,
  viewerRole,
  heading,
  subtitle,
  listHeading,
  initialConnections,
  initialTab = "connections",
  channels = [],
  apiOrigin = DEFAULT_API_BASE_URL,
  docsOrigin = DEFAULT_DOCS_ORIGIN,
  initialPreset = "claude-code",
  initialTransport,
}: ConnectionsWorkspaceViewProps): React.JSX.Element {
  const admin = useConnectionsAdmin(
    workspaceSlug,
    initialConnections,
    initialTab,
  );
  const onboarding = useAgentOnboarding({
    workspaceSlug,
    viewerRole,
    channels,
    initialPreset,
    initialTransport,
    enqueueSecret: admin.enqueueEphemeralSecretItem,
    secretMintPendingRef: admin.secretMintPendingRef,
    onSecretMintPendingChange: admin.setSecretMintPending,
    onCreated: async (created) => {
      await admin.refreshConnections(created.connectionId);
    },
    onPatIssued: async (connectionId) => {
      await Promise.all([
        admin.refreshConnections(),
        admin.refreshDetails(connectionId),
      ]);
    },
  });
  const deliveries = useDeliveriesAdmin(
    workspaceSlug,
    admin.activeTab,
    admin.activeTabRef,
    admin.connections,
  );

  const selectedPresetSlug =
    admin.selectedConnection !== null &&
    admin.selectedConnection.participantKind === "agent" &&
    admin.selectedConnection.status === "active"
      ? isAgentPresetSlug(admin.selectedConnection.provider)
        ? admin.selectedConnection.provider
        : "custom"
      : null;

  const { createdGuide, dismissCreatedGuide, clearMintPatError } = onboarding;
  React.useEffect(() => {
    if (createdGuide === null) return;
    if (
      shouldDismissCreatedGuide(createdGuide.connectionId, admin.connections)
    ) {
      dismissCreatedGuide();
    }
  }, [admin.connections, createdGuide, dismissCreatedGuide]);

  const handleSelectConnection = React.useCallback(
    (connectionId: string) => {
      if (connectionId !== admin.selectedConnectionId) {
        dismissCreatedGuide();
        clearMintPatError();
      }
      admin.handleSelectConnection(connectionId);
    },
    [admin, clearMintPatError, dismissCreatedGuide],
  );

  return (
    <div className="min-h-[calc(100dvh-3rem)] bg-canvas text-ink md:min-h-screen">
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-4 sm:px-6 sm:py-6">
        <ConnectionsHeaderBar
          workspaceSlug={workspaceSlug}
          viewerRole={viewerRole}
          heading={heading}
          subtitle={subtitle}
          channels={channels}
          onRefresh={() => void admin.refreshConnections()}
        />

        <Tabs value={admin.activeTab} onValueChange={admin.handleTabChange}>
          <TabsList>
            <TabsTab value="connections">
              Connections ({admin.connections.length})
            </TabsTab>
            <TabsTab value="deliveries">Dead-Letter &amp; Deliveries</TabsTab>
            <TabsTab value="held">Held wakes</TabsTab>
          </TabsList>

          <TabsPanel value="held">
            <HeldWakesPanel workspaceSlug={workspaceSlug} />
          </TabsPanel>

          <TabsPanel value="connections" className="mt-6 space-y-6">
            {admin.connectionsError !== null ? (
              <Alert tone="danger">
                <AlertTitle>Connection error</AlertTitle>
                <AlertDescription>{admin.connectionsError}</AlertDescription>
              </Alert>
            ) : null}
            {admin.connectionsNotice !== null ? (
              <Alert tone="success">
                <AlertDescription>{admin.connectionsNotice}</AlertDescription>
              </Alert>
            ) : null}

            <CreateConnectionCard
              displayName={onboarding.displayName}
              setDisplayName={onboarding.setDisplayName}
              kind={onboarding.participantKind}
              setKind={onboarding.setParticipantKind}
              participantKindLocked={onboarding.participantKindLocked}
              transport={onboarding.transport}
              setTransport={onboarding.setTransport}
              provider={onboarding.provider}
              setProvider={onboarding.handleProviderChange}
              presetSlug={onboarding.presetSlug}
              onSelectPreset={onboarding.handleSelectPreset}
              docsOrigin={docsOrigin}
              enrollablePlan={onboarding.enrollablePlan}
              joinGeneral={onboarding.joinGeneral}
              setJoinGeneral={onboarding.setJoinGeneral}
              selectedChannelIds={onboarding.selectedChannelIds}
              onToggleChannel={onboarding.handleToggleChannel}
              destinationUrl={onboarding.destinationUrl}
              setDestinationUrl={onboarding.setDestinationUrl}
              creating={onboarding.creating}
              error={onboarding.createError}
              onSubmit={onboarding.handleCreateSubmit}
            />

            {onboarding.createdGuide !== null ? (
              <AgentSetupGuideCard
                key={onboarding.createdGuide.connectionId}
                workspaceId={onboarding.createdGuide.workspaceId}
                channels={channels.filter((item) =>
                  onboarding.createdGuide?.enrolledChannelIds.includes(
                    item.conversationId,
                  ),
                )}
                connectionId={onboarding.createdGuide.connectionId}
                agentName={
                  admin.connections.find(
                    (item) => item.connectionId === createdGuide?.connectionId,
                  )?.participantDisplayName ??
                  onboarding.createdGuide.participantDisplayName
                }
                presetSlug={onboarding.createdGuide.presetSlug}
                provider={onboarding.createdGuide.provider}
                transport={onboarding.createdGuide.transport}
                workspaceSlug={workspaceSlug}
                apiOrigin={apiOrigin}
                docsOrigin={docsOrigin}
                enrolledChannelCount={
                  onboarding.createdGuide.enrolledChannelIds.length
                }
                mintingPat={onboarding.mintingPat || admin.isSecretMintBusy}
                mintPatError={onboarding.getMintPatError(
                  onboarding.createdGuide.connectionId,
                )}
                onMintRecommendedPat={onboarding.handleMintRecommendedPat}
                onDismiss={onboarding.dismissCreatedGuide}
              />
            ) : null}

            <div className="grid gap-6 lg:grid-cols-12">
              <ConnectionsListSidebar
                heading={listHeading}
                connections={admin.connections}
                selectedConnectionId={admin.selectedConnectionId}
                onSelect={handleSelectConnection}
              />

              <div className="space-y-6 lg:col-span-8">
                {admin.selectedConnection === null ? (
                  <Card>
                    <CardContent className="py-8 text-center text-sm text-ink-muted">
                      Select a connection to inspect credentials, signing
                      secrets, and destination settings.
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    {onboarding.createdGuide === null &&
                    selectedPresetSlug !== null ? (
                      <AgentSetupGuideCard
                        key={admin.selectedConnection.connectionId}
                        workspaceId={admin.selectedConnection.workspaceId}
                        channels={channels}
                        connectionId={admin.selectedConnection.connectionId}
                        agentName={
                          admin.selectedConnection.participantDisplayName
                        }
                        presetSlug={selectedPresetSlug}
                        provider={admin.selectedConnection.provider}
                        transport={admin.selectedConnection.transport}
                        workspaceSlug={workspaceSlug}
                        apiOrigin={apiOrigin}
                        docsOrigin={docsOrigin}
                        mintingPat={
                          onboarding.mintingPat || admin.isSecretMintBusy
                        }
                        mintPatError={onboarding.getMintPatError(
                          admin.selectedConnection.connectionId,
                        )}
                        onMintRecommendedPat={
                          onboarding.handleMintRecommendedPat
                        }
                      />
                    ) : null}

                    {admin.selectedConnection.status === "active" &&
                    (admin.selectedConnection.participantKind === "agent" ||
                      (admin.selectedConnection.participantKind === "service" &&
                        viewerRole !== "member")) ? (
                      <ConnectionIdentity
                        key={`identity-${admin.selectedConnection.connectionId}`}
                        workspaceSlug={workspaceSlug}
                        connection={admin.selectedConnection}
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
                            handleSelectConnection(id);
                          }
                        }}
                      />
                    ) : null}
                    <ConnectionDestinationCard
                      connection={admin.selectedConnection}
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

                    <ConnectionCredentialsCard
                      connection={admin.selectedConnection}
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
                      connection={admin.selectedConnection}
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
                )}
              </div>
            </div>
          </TabsPanel>

          <TabsPanel value="deliveries" className="mt-6 space-y-6">
            <DeliveriesTabPanel
              connections={admin.connections}
              connectionById={deliveries.connectionById}
              filteredBatchConnection={deliveries.filteredBatchConnection}
              deliveryStatusFilter={deliveries.deliveryStatusFilter}
              deliveryConnectionFilter={deliveries.deliveryConnectionFilter}
              onStatusFilterChange={deliveries.handleStatusFilterChange}
              onConnectionFilterChange={deliveries.handleConnectionFilterChange}
              deliveries={deliveries.deliveries}
              loadingDeliveries={deliveries.loadingDeliveries}
              deliveriesHasMore={deliveries.deliveriesHasMore}
              deliveriesError={deliveries.deliveriesError}
              redriveSummary={deliveries.redriveSummary}
              redrivingKey={deliveries.redrivingKey}
              onReload={deliveries.reloadDeliveries}
              onLoadMore={deliveries.loadMoreDeliveries}
              onRedriveSingle={deliveries.handleRedriveSingle}
              onRedriveBatch={deliveries.handleRedriveBatch}
            />
          </TabsPanel>
        </Tabs>
      </main>

      {admin.copyOnceDialog}

      <RevokeConnectionDialog
        open={admin.revokeConnDialogOpen}
        onOpenChange={admin.setRevokeConnDialogOpen}
        displayName={
          admin.selectedConnection?.participantDisplayName ?? "this connection"
        }
        revoking={admin.revokingConn}
        onConfirm={admin.handleRevokeConnection}
      />
    </div>
  );
}
