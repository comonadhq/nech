"use client";

import type { ConnectionSummaryDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import { RefreshCw } from "lucide-react";
import type * as React from "react";
import { ConnectionCredentialsCard } from "./connection-credentials-card";
import { ConnectionDestinationCard } from "./connection-destination-card";
import { ConnectionSecretsCard } from "./connection-secrets-card";
import { ConnectionsListSidebar } from "./connections-list-sidebar";
import type { AdminConnectionsTab } from "./connections-view-model";
import { CreateConnectionCard } from "./create-connection-card";
import { DeliveriesTabPanel } from "./deliveries-tab-panel";
import { HeldWakesPanel } from "./held-wakes-panel";
import { RevokeConnectionDialog } from "./revoke-connection-dialog";
import { useConnectionsAdmin } from "./use-connections-admin";
import { useDeliveriesAdmin } from "./use-deliveries-admin";

export interface ConnectionsAdminClientProps {
  readonly workspaceSlug: string;
  readonly initialTab?: AdminConnectionsTab;
  readonly initialConnections: readonly ConnectionSummaryDto[];
}

export function ConnectionsAdminClient({
  workspaceSlug,
  initialConnections,
  initialTab = "connections",
}: ConnectionsAdminClientProps): React.JSX.Element {
  const admin = useConnectionsAdmin(
    workspaceSlug,
    initialConnections,
    initialTab,
  );
  const deliveries = useDeliveriesAdmin(
    workspaceSlug,
    admin.activeTab,
    admin.activeTabRef,
    admin.connections,
  );

  return (
    <div className="min-h-[calc(100dvh-3rem)] bg-canvas text-ink md:min-h-screen">
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-4 sm:px-6 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">Connections and Deliveries</h1>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void admin.refreshConnections()}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        </div>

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
              displayName={admin.createDisplayName}
              setDisplayName={admin.setCreateDisplayName}
              kind={admin.createKind}
              setKind={admin.setCreateKind}
              transport={admin.createTransport}
              setTransport={admin.setCreateTransport}
              provider={admin.createProvider}
              setProvider={admin.setCreateProvider}
              destinationUrl={admin.createDestinationUrl}
              setDestinationUrl={admin.setCreateDestinationUrl}
              creating={admin.creatingConnection}
              error={admin.createError}
              onSubmit={admin.handleCreateConnection}
            />

            <div className="grid gap-6 lg:grid-cols-12">
              <ConnectionsListSidebar
                connections={admin.connections}
                selectedConnectionId={admin.selectedConnectionId}
                onSelect={admin.handleSelectConnection}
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
                    <ConnectionDestinationCard
                      connection={admin.selectedConnection}
                      editDestinationUrl={admin.editDestinationUrl}
                      setEditDestinationUrl={admin.setEditDestinationUrl}
                      updatingDestination={admin.updatingDestination}
                      destinationError={admin.destinationError}
                      onUpdateDestination={admin.handleUpdateDestination}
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
