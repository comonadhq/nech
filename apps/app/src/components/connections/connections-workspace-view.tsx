"use client";

import {
  AGENT_PRESET_SLUGS,
  type AgentPresetSlug,
  type AgentPresetTransport,
  type ConnectionSummaryDto,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import {
  CompactButton,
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
import { Plus, X } from "lucide-react";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import * as React from "react";
import {
  resolveCreatedGuideDisplay,
  shouldDismissCreatedGuide,
  type WorkspaceMemberRole,
} from "../../lib/agent-onboarding-model";
import type { ConnectionPerson } from "../../lib/connection-access-model";
import { DEFAULT_API_BASE_URL, DEFAULT_DOCS_ORIGIN } from "../../lib/env";
import { AgentSetupGuideCard } from "./agent-setup-guide-card";
import { ConnectionsHeaderBar } from "./connections-header-bar";
import { ConnectionsListSidebar } from "./connections-list-sidebar";
import {
  findAgentConnections,
  pickOpenedConnection,
  type AdminConnectionsTab,
} from "./connections-view-model";
import { CreateConnectionCard } from "./create-connection-card";
import { DeliveriesTabPanel } from "./deliveries-tab-panel";
import { HeldWakesPanel } from "./held-wakes-panel";
import { RevokeConnectionDialog } from "./revoke-connection-dialog";
import { SelectedConnectionPanel } from "./selected-connection-panel";
import { useAgentOnboarding } from "./use-agent-onboarding";
import { useConnectionsAdmin } from "./use-connections-admin";
import { useDeliveriesAdmin } from "./use-deliveries-admin";

export interface ConnectionsWorkspaceViewProps {
  readonly workspaceSlug: string;
  readonly viewerRole: WorkspaceMemberRole;
  readonly viewerParticipantId: string;
  readonly people: readonly ConnectionPerson[];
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
  viewerParticipantId,
  people,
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
  const [{ agent, new: requested, preset }] = useQueryStates({
    agent: parseAsString,
    new: parseAsString,
    preset: parseAsStringLiteral(AGENT_PRESET_SLUGS),
  });
  const [adding, setAdding] = React.useState(
    () => requested === "1" || preset !== null,
  );
  const guideRef = React.useRef<HTMLDivElement>(null);
  const ofAgent = findAgentConnections(initialConnections, agent);
  const admin = useConnectionsAdmin(
    workspaceSlug,
    initialConnections,
    initialTab,
    pickOpenedConnection(initialConnections, agent),
  );
  const onboarding = useAgentOnboarding({
    workspaceSlug,
    viewerRole,
    channels,
    initialPreset: preset ?? initialPreset,
    initialTransport: preset ? undefined : initialTransport,
    enqueueSecret: admin.enqueueEphemeralSecretItem,
    secretMintPendingRef: admin.secretMintPendingRef,
    onSecretMintPendingChange: admin.setSecretMintPending,
    onCreated: async (created) => {
      setAdding(false);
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
    ofAgent?.onlyActiveId,
  );

  const viewer = { participantId: viewerParticipantId, role: viewerRole };

  const { createdGuide, dismissCreatedGuide, clearMintPatError } = onboarding;
  const createdGuideDisplay =
    createdGuide !== null
      ? resolveCreatedGuideDisplay(createdGuide, admin.connections)
      : null;
  React.useEffect(() => {
    if (createdGuide === null) return;
    if (
      shouldDismissCreatedGuide(createdGuide.connectionId, admin.connections, {
        participantId: viewerParticipantId,
        role: viewerRole,
      })
    ) {
      dismissCreatedGuide();
    }
  }, [
    admin.connections,
    createdGuide,
    dismissCreatedGuide,
    viewerParticipantId,
    viewerRole,
  ]);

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

  React.useEffect(() => {
    if (createdGuide) guideRef.current?.focus();
  }, [createdGuide]);
  const showForm = adding || (admin.connections.length === 0 && !createdGuide);

  const newConnection = (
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
  );

  const guide =
    createdGuide && createdGuideDisplay ? (
      <div ref={guideRef} tabIndex={-1} className="scroll-mt-4">
        <AgentSetupGuideCard
          key={createdGuide.connectionId}
          participantId={createdGuide.participantId}
          channels={channels.filter((item) =>
            createdGuide.enrolledChannelIds.includes(item.conversationId),
          )}
          connectionId={createdGuide.connectionId}
          agentName={createdGuideDisplay.agentName}
          presetSlug={createdGuideDisplay.presetSlug}
          provider={createdGuideDisplay.provider}
          transport={createdGuide.transport}
          workspaceSlug={workspaceSlug}
          apiOrigin={apiOrigin}
          docsOrigin={docsOrigin}
          enrolledChannelCount={createdGuide.enrolledChannelIds.length}
          mintingPat={onboarding.mintingPat || admin.isSecretMintBusy}
          mintPatError={onboarding.getMintPatError(createdGuide.connectionId)}
          onMintRecommendedPat={onboarding.handleMintRecommendedPat}
          onDismiss={onboarding.dismissCreatedGuide}
        />
      </div>
    ) : null;

  return (
    <div className="min-h-[calc(100dvh-var(--shell-top)-var(--shell-bottom))] bg-canvas text-ink">
      <main className="max-md:[&_h1]:text-base">
        <ConnectionsHeaderBar
          workspaceSlug={workspaceSlug}
          viewerRole={viewerRole}
          agentId={ofAgent?.agentId ?? null}
          subtitle={showForm ? subtitle : undefined}
          create={
            admin.activeTab === "connections" &&
            admin.connections.length > 0 ? (
              <CompactButton
                variant={adding ? "secondary" : "primary"}
                aria-expanded={adding}
                disabled={onboarding.creating}
                onClick={() => {
                  if (!adding) dismissCreatedGuide();
                  setAdding(!adding);
                }}
              >
                {adding ? (
                  <X aria-hidden className="size-4" />
                ) : (
                  <Plus aria-hidden className="size-4" />
                )}
                <span className="max-lg:sr-only">
                  {adding ? "Close form" : "Add connection"}
                </span>
              </CompactButton>
            ) : null
          }
          channels={channels}
          onRefresh={() => void admin.refreshConnections()}
        >
          <Tabs value={admin.activeTab} onValueChange={admin.handleTabChange}>
            <TabsList look="line" className="grid grid-cols-3 sm:flex">
              <TabsTab
                look="line"
                className="whitespace-normal"
                value="connections"
              >
                Connections ({admin.connections.length})
              </TabsTab>
              <TabsTab
                look="line"
                className="whitespace-normal"
                value="deliveries"
              >
                Failed deliveries
              </TabsTab>
              <TabsTab look="line" className="whitespace-normal" value="held">
                Waiting to send
              </TabsTab>
            </TabsList>

            <TabsPanel value="held">
              <HeldWakesPanel workspaceSlug={workspaceSlug} />
            </TabsPanel>

            <TabsPanel value="connections" className="mt-3 space-y-3">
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

              {guide}
              {showForm ? newConnection : null}

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <ConnectionsListSidebar
                  heading={listHeading}
                  connections={admin.connections}
                  selectedConnectionId={admin.selectedConnectionId}
                  onSelect={handleSelectConnection}
                />

                <div className="min-w-0 space-y-3 lg:col-span-8">
                  {admin.selectedConnection === null ? (
                    <Card>
                      <CardContent className="py-8 text-center text-sm text-ink-muted">
                        Select a connection to inspect credentials, signing
                        secrets, and destination settings.
                      </CardContent>
                    </Card>
                  ) : (
                    <SelectedConnectionPanel
                      connection={admin.selectedConnection}
                      viewer={viewer}
                      people={people}
                      workspaceSlug={workspaceSlug}
                      channels={channels}
                      apiOrigin={apiOrigin}
                      docsOrigin={docsOrigin}
                      admin={admin}
                      onboarding={onboarding}
                      onSelectConnection={handleSelectConnection}
                    />
                  )}
                </div>
              </div>
            </TabsPanel>

            <TabsPanel value="deliveries" className="mt-6 space-y-6">
              <DeliveriesTabPanel
                viewer={viewer}
                people={people}
                connections={admin.connections}
                connectionById={deliveries.connectionById}
                filteredBatchConnection={deliveries.filteredBatchConnection}
                deliveryStatusFilter={deliveries.deliveryStatusFilter}
                deliveryConnectionFilter={deliveries.deliveryConnectionFilter}
                onStatusFilterChange={deliveries.handleStatusFilterChange}
                onConnectionFilterChange={
                  deliveries.handleConnectionFilterChange
                }
                deliveries={deliveries.deliveries}
                loadingDeliveries={deliveries.loadingDeliveries}
                deliveriesHasMore={deliveries.deliveriesHasMore}
                deliveriesError={deliveries.deliveriesError}
                redriveSummary={deliveries.redriveSummary}
                redrivingKey={deliveries.redrivingKey}
                onReload={() => {
                  void admin.refreshConnections();
                  deliveries.reloadDeliveries();
                }}
                onLoadMore={deliveries.loadMoreDeliveries}
                onRedriveSingle={deliveries.handleRedriveSingle}
                onRedriveBatch={deliveries.handleRedriveBatch}
              />
            </TabsPanel>
          </Tabs>
        </ConnectionsHeaderBar>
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
