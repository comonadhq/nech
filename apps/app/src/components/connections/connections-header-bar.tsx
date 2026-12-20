"use client";

import type { WorkspaceShellChannelDto } from "@nech/contracts";
import { Button } from "@nech/ui";
import { RefreshCw } from "lucide-react";
import type * as React from "react";
import type { WorkspaceMemberRole } from "../../lib/agent-onboarding-model";
import { ShareChannelDialog } from "../contacts/share-channel-dialog";

export interface ConnectionsHeaderBarProps {
  readonly workspaceSlug: string;
  readonly viewerRole: WorkspaceMemberRole;
  readonly heading: string;
  readonly subtitle?: string | undefined;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly onRefresh: () => void;
}

export function ConnectionsHeaderBar({
  workspaceSlug,
  viewerRole,
  heading,
  subtitle,
  channels,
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
        <h1 className="text-xl font-semibold">{heading}</h1>
        {subtitle !== undefined ? (
          <p className="text-xs text-ink-muted">{subtitle}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {manageableChannels.length > 0 ? (
          <ShareChannelDialog
            workspaceSlug={workspaceSlug}
            channels={manageableChannels}
            triggerLabel="Share channel link"
          />
        ) : null}
        <Button type="button" variant="secondary" size="sm" onClick={onRefresh}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>
    </div>
  );
}
