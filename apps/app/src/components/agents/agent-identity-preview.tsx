"use client";
import {
  resolveAgentHarness,
  type ConnectionSummaryDto,
} from "@nech/contracts";
import { Badge, HarnessIcon } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { fetchParticipantDetail } from "./agents-api";

export function useAgentIdentity(workspaceSlug: string, participantId: string) {
  const client = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  return useQuery(
    {
      queryKey: ["agent-detail", workspaceScope, participantId],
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

const RESERVED_PARTICIPANT_HANDLES: ReadonlySet<string> = new Set([
  "all",
  "channel",
  "everyone",
  "here",
  "nech",
  "system",
]);

export function previewParticipantHandle(
  name: string,
  kind: "agent" | "service" | "human" | "contact" = "agent",
): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 27)
    .replace(/^-+|-+$/g, "");
  if (base.length < 2 || RESERVED_PARTICIPANT_HANDLES.has(base)) {
    switch (kind) {
      case "human":
        return "user";
      case "agent":
        return "agent";
      case "service":
        return "service";
      case "contact":
        return "contact";
      default: {
        const unhandled: never = kind;
        return unhandled;
      }
    }
  }
  return base;
}

export function AgentIdentityPreview({
  name,
  provider,
  kind = "agent",
  handle,
}: {
  readonly name: string;
  readonly provider: string;
  readonly kind?: "agent" | "service" | "human" | "contact";
  readonly handle?: string | null;
}) {
  const preview = previewParticipantHandle(name, kind);
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-2 break-all">
        <strong>{name.trim() || "Nech coder"}</strong>
        <Badge tone="neutral" className="inline-flex items-center gap-1">
          <HarnessIcon
            harness={provider}
            colorMode="brand"
            className="h-3 w-3"
          />
          <span>{resolveAgentHarness(provider)?.displayName ?? provider}</span>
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
