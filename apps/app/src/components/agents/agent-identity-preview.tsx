"use client";
import { getAgentPreset, type ConnectionSummaryDto } from "@nech/contracts";
import { Badge } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { useOptionalQueryClient } from "../providers";
import { fetchParticipantDetail } from "./agents-api";

export function useAgentIdentity(workspaceSlug: string, participantId: string) {
  const client = useOptionalQueryClient();
  return useQuery(
    {
      queryKey: ["agent-detail", workspaceSlug, participantId],
      queryFn: ({ signal }) =>
        fetchParticipantDetail({ workspaceSlug, participantId, signal }),
    },
    client,
  );
}

export function ExistingAgentPreview({
  connection,
  workspaceSlug,
}: {
  readonly connection: ConnectionSummaryDto;
  readonly workspaceSlug: string;
}) {
  const profile = useAgentIdentity(workspaceSlug, connection.participantId);
  return (
    <AgentIdentityPreview
      name={
        profile.data?.participant.displayName ??
        connection.participantDisplayName
      }
      provider={connection.provider}
      handle={profile.data?.participant.handle ?? null}
    />
  );
}

export function AgentIdentityPreview({
  name,
  provider,
  handle,
}: {
  readonly name: string;
  readonly provider: string;
  readonly handle?: string | null;
}) {
  const preview =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 32)
      .replace(/^-|-$/g, "") || "agent";
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-2 break-all">
        <strong>{name.trim() || "Nech coder"}</strong>
        <Badge tone="neutral">
          {getAgentPreset(provider)?.displayName ?? provider}
        </Badge>
        <span className="text-ink-muted">
          {handle === null ? "Handle unavailable" : "@" + (handle ?? preview)}
        </span>
      </div>
      {handle === undefined ? (
        <p className="text-xs text-ink-muted">
          Choose a nickname for each device or role, such as Claude Code macbook
          or Nech coder. The badge shows the provider. This @handle is
          provisional until Nech assigns it.
        </p>
      ) : null}
    </div>
  );
}
