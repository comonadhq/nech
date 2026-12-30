"use client";

import type { WorkspaceShellChannelDto } from "@nech/contracts";
import {
  CompactButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
} from "@nech/ui";
import { Ellipsis, RefreshCw } from "lucide-react";
import * as React from "react";
import type { WorkspaceMemberRole } from "../../lib/agent-onboarding-model";
import { Subpage } from "../chrome/subpage";
import { OpenShareDialog } from "../contacts/share-dialog";
import { BackToPeople } from "./back-to-people";

export interface ConnectionsHeaderBarProps {
  readonly workspaceSlug: string;
  readonly viewerRole: WorkspaceMemberRole;
  readonly agentId: string | null;
  readonly subtitle?: string | undefined;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly children: React.ReactNode;
  readonly create?: React.ReactNode;
  readonly onRefresh: () => void;
}

export function ConnectionsHeaderBar({
  workspaceSlug,
  viewerRole,
  agentId,
  subtitle,
  channels,
  children,
  create,
  onRefresh,
}: ConnectionsHeaderBarProps): React.JSX.Element {
  const [sharing, setSharing] = React.useState(false);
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

  const canInvite = manageableChannels.length > 0;
  return (
    <Subpage
      title="Connections and keys"
      actions={
        <>
          <div className="hidden items-center gap-2 md:flex">
            <BackToPeople workspaceSlug={workspaceSlug} agentId={agentId} />
            {canInvite ? (
              <CompactButton
                variant="secondary"
                data-testid="share-trigger"
                onClick={() => setSharing(true)}
              >
                Invite somebody
              </CompactButton>
            ) : null}
            <CompactButton
              variant="ghost"
              size="bar-icon"
              aria-label="Refresh"
              onClick={onRefresh}
            >
              <RefreshCw className="size-4" aria-hidden />
            </CompactButton>
          </div>
          <Menu>
            <MenuTrigger
              render={
                <CompactButton
                  variant="ghost"
                  size="bar-icon"
                  aria-label="More actions"
                  className="md:hidden"
                >
                  <Ellipsis aria-hidden className="size-5" />
                </CompactButton>
              }
            />
            <MenuContent align="end">
              {canInvite ? (
                <MenuItem onSelect={() => setSharing(true)}>
                  Invite somebody
                </MenuItem>
              ) : null}
              <MenuItem onSelect={onRefresh}>Refresh</MenuItem>
            </MenuContent>
          </Menu>
          {create}
        </>
      }
    >
      <OpenShareDialog
        workspaceSlug={workspaceSlug}
        channels={manageableChannels}
        open={sharing}
        onOpenChange={setSharing}
      />
      {subtitle ? (
        <p className="text-xs text-ink-muted max-md:hidden">{subtitle}</p>
      ) : null}
      {children}
    </Subpage>
  );
}
