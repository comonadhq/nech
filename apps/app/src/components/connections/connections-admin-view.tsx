"use client";

import type {
  ConnectionSummaryDto,
  WorkspaceShellChannelDto,
} from "@nech/contracts";
import type * as React from "react";
import type { AdminConnectionsTab } from "./connections-view-model";
import { ConnectionsWorkspaceView } from "./connections-workspace-view";

export interface ConnectionsAdminClientProps {
  readonly workspaceSlug: string;
  readonly initialTab?: AdminConnectionsTab | undefined;
  readonly initialConnections: readonly ConnectionSummaryDto[];
  readonly channels?: readonly WorkspaceShellChannelDto[] | undefined;
  readonly apiOrigin?: string | undefined;
  readonly docsOrigin?: string | undefined;
}

export function ConnectionsAdminClient({
  workspaceSlug,
  initialConnections,
  initialTab = "connections",
  channels,
  apiOrigin,
  docsOrigin,
}: ConnectionsAdminClientProps): React.JSX.Element {
  return (
    <ConnectionsWorkspaceView
      workspaceSlug={workspaceSlug}
      viewerRole="admin"
      heading="Connections and Deliveries"
      listHeading="Workspace connections"
      initialTab={initialTab}
      initialConnections={initialConnections}
      channels={channels}
      apiOrigin={apiOrigin}
      docsOrigin={docsOrigin}
      initialPreset="custom"
      initialTransport="webhook"
    />
  );
}
