"use client";

import type { ConnectionSummaryDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  ScrollArea,
  ShellHeader,
  ShellMain,
} from "@nech/ui";
import { RefreshCw } from "lucide-react";
import type * as React from "react";
import { MemberConnectionDetailCard } from "./member-connection-detail-card";
import { MemberCreateConnectionCard } from "./member-create-connection-card";
import { MemberRevokeDialogs } from "./member-revoke-dialogs";
import { useMemberConnections } from "./use-member-connections";

export interface MemberConnectionsClientProps {
  readonly workspaceSlug: string;
  readonly initialConnections: readonly ConnectionSummaryDto[];
}

export function MemberConnectionsClient({
  workspaceSlug,
  initialConnections,
}: MemberConnectionsClientProps): React.JSX.Element {
  const state = useMemberConnections(workspaceSlug, initialConnections);

  return (
    <ShellMain className="min-h-[calc(100dvh-3rem)] bg-canvas md:min-h-screen">
      <ShellHeader>
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-ink">
            My Agent Connections
          </h1>
          <p className="text-xs text-ink-muted">
            Create and revoke your own MCP agent connections and OAuth tokens.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={state.refresh}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </ShellHeader>

      <ScrollArea className="flex-1 p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {state.connectionsError !== null ? (
            <Alert tone="danger">
              <AlertTitle>Unable to load connections</AlertTitle>
              <AlertDescription>{state.connectionsError}</AlertDescription>
            </Alert>
          ) : null}

          {state.actionError !== null ? (
            <Alert tone="danger">
              <AlertDescription>{state.actionError}</AlertDescription>
            </Alert>
          ) : null}

          <MemberCreateConnectionCard
            displayName={state.displayName}
            setDisplayName={state.setDisplayName}
            provider={state.provider}
            setProvider={state.setProvider}
            creating={state.creating}
            formError={state.formError}
            onSubmit={state.handleCreateSubmit}
          />

          <MemberConnectionDetailCard
            connections={state.connections}
            selectedConnection={state.selectedConnection}
            onSelect={state.selectConnection}
            credentials={state.credentials}
            loadingCredentials={state.loadingCredentials}
            credentialsError={state.credentialsError}
            revokingConn={state.revokingConn}
            revokingCred={state.revokingCred}
            onOpenRevokeConn={() => state.setRevokeConnOpen(true)}
            onSelectRevokeCred={state.setRevokeCredTarget}
          />
        </div>
      </ScrollArea>

      <MemberRevokeDialogs
        selectedConnection={state.selectedConnection}
        revokeConnOpen={state.revokeConnOpen}
        setRevokeConnOpen={state.setRevokeConnOpen}
        revokingConn={state.revokingConn}
        onConfirmRevokeConn={state.confirmRevokeConnection}
        revokeCredTarget={state.revokeCredTarget}
        setRevokeCredTarget={state.setRevokeCredTarget}
        revokingCred={state.revokingCred}
        onConfirmRevokeCred={state.confirmRevokeCredential}
      />
    </ShellMain>
  );
}
