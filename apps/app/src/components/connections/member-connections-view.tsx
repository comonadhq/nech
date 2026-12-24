"use client";

import type {
  ConnectionSummaryDto,
  WorkspaceShellChannelDto,
} from "@nech/contracts";
import type * as React from "react";
import type { ConnectionPerson } from "../../lib/connection-access-model";
import type { AdminConnectionsTab } from "./connections-view-model";
import { ConnectionsWorkspaceView } from "./connections-workspace-view";

export interface MemberConnectionsClientProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly people: readonly ConnectionPerson[];
  readonly initialTab?: AdminConnectionsTab | undefined;
  readonly initialConnections: readonly ConnectionSummaryDto[];
  readonly channels?: readonly WorkspaceShellChannelDto[] | undefined;
  readonly apiOrigin?: string | undefined;
  readonly docsOrigin?: string | undefined;
}

export function MemberConnectionsClient({
  workspaceSlug,
  viewerParticipantId,
  people,
  initialConnections,
  initialTab = "connections",
  channels,
  apiOrigin,
  docsOrigin,
}: MemberConnectionsClientProps): React.JSX.Element {
  return (
    <ConnectionsWorkspaceView
      workspaceSlug={workspaceSlug}
      viewerParticipantId={viewerParticipantId}
      people={people}
      viewerRole="member"
      heading="My Agent Connections"
      subtitle="Connect your own agents across MCP, REST, webhooks, or A2A, enroll them into #general, and manage their tokens and deliveries."
      listHeading="Registered agents"
      initialTab={initialTab}
      initialConnections={initialConnections}
      channels={channels}
      apiOrigin={apiOrigin}
      docsOrigin={docsOrigin}
      initialPreset="claude-code"
    />
  );
}
