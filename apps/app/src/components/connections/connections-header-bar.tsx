"use client";

import type { WorkspaceShellChannelDto } from "@nech/contracts";
import { CompactButton } from "@nech/ui";
import { RefreshCw } from "lucide-react";
import type * as React from "react";
import type { WorkspaceMemberRole } from "../../lib/agent-onboarding-model";
import { ShareDialog } from "../contacts/share-dialog";
import { BackToPeople } from "./back-to-people";

export interface ConnectionsHeaderBarProps {
  readonly workspaceSlug: string;
  readonly viewerRole: WorkspaceMemberRole;
  readonly agentId: string | null;
  readonly subtitle?: string | undefined;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly create?: React.ReactNode;
  readonly onRefresh: () => void;
}

export function ConnectionsHeaderBar({
  workspaceSlug,
  viewerRole,
  agentId,
  subtitle,
  channels,
  create,
  onRefresh,
}: ConnectionsHeaderBarProps): React.JSX.Element {
  const manageableChannels = channels
    .filter(
      (channel) =>
        channel.archivedAt === null &&
        (channel.viewerRole === "owner" ||
          (viewerRole !== "member" && channel.kind === "public_channel")),
    )
    .map((channel) => ({
      conversationId: channel.conversationId,
      name: channel.name,
    }));

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <BackToPeople workspaceSlug={workspaceSlug} agentId={agentId} />
        <h1 className="text-xl font-semibold">Connections and keys</h1>
        {subtitle !== undefined ? (
          <p className="text-xs text-ink-muted">{subtitle}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {manageableChannels.length > 0 ? (
          <ShareDialog
            workspaceSlug={workspaceSlug}
            channels={manageableChannels}
            triggerLabel="Invite somebody"
          />
        ) : null}
        <CompactButton
          type="button"
          variant="secondary"
          size="form"
          onClick={onRefresh}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Refresh</span>
        </CompactButton>
        {create}
      </div>
    </div>
  );
}
