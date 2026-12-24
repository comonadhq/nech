import {
  AI_SETUP_FAILURES,
  getAgentHarness,
  type ConnectionSummaryDto,
  type EarlierApprovalMatch,
  type HumanWorkspaceMembershipDto,
  type ParticipantScopeDto,
} from "@nech/contracts";
import { inferOAuthProviderSlug } from "./agent-onboarding-model";

const MAX_AI_NAME_LENGTH = 120;

export type EarlierAi = EarlierApprovalMatch | { readonly kind: "unknown" };

export interface OAuthWorkspaceOption {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly role: "owner" | "admin" | "member";
  readonly mcpConnections: readonly ConnectionSummaryDto[];
  readonly earlier: EarlierAi;
}

export interface ExistingAi {
  readonly connectionId: string;
  readonly participantId: string;
  readonly name: string;
  readonly provider: string;
}

export function canAllowClientOn(
  viewer: Pick<HumanWorkspaceMembershipDto, "participantId" | "role">,
  connection: Pick<
    ConnectionSummaryDto,
    "participantKind" | "ownerParticipantId"
  >,
): boolean {
  switch (connection.participantKind) {
    case "agent":
      return connection.ownerParticipantId === viewer.participantId;
    case "service":
      return viewer.role === "owner" || viewer.role === "admin";
    case "external_contact":
      return false;
    default: {
      const unhandled: never = connection.participantKind;
      return unhandled;
    }
  }
}

export function listExistingAis(
  workspace: Pick<OAuthWorkspaceOption, "mcpConnections" | "earlier">,
): readonly ExistingAi[] {
  const listed = workspace.mcpConnections.map((connection) => ({
    connectionId: connection.connectionId,
    participantId: connection.participantId,
    name: connection.participantDisplayName,
    provider: connection.provider,
  }));
  if (workspace.earlier.kind !== "same_client") return listed;
  const { approval } = workspace.earlier;
  return listed.some((ai) => ai.connectionId === approval.connectionId)
    ? listed
    : [
        {
          connectionId: approval.connectionId,
          participantId: approval.participantId,
          name: approval.participantDisplayName,
          provider: approval.provider,
        },
        ...listed,
      ];
}

export function suggestAiName(
  client: { readonly clientName: string; readonly redirectUri: string },
  existing: readonly ExistingAi[],
): string {
  const slug = inferOAuthProviderSlug(client.clientName, client.redirectUri);
  const base =
    slug === "custom"
      ? client.clientName
      : (getAgentHarness(slug)?.displayName ?? client.clientName);
  const taken = new Set(existing.map((ai) => ai.name.trim().toLowerCase()));
  let name = base;
  for (let next = 2; taken.has(name.trim().toLowerCase()); next += 1) {
    const suffix = ` ${next}`;
    name =
      [...base]
        .slice(0, MAX_AI_NAME_LENGTH - suffix.length)
        .join("")
        .trimEnd() + suffix;
  }
  return name;
}

export function describeAccessDestination(redirectUri: string): string {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return redirectUri;
  }
  switch (url.protocol) {
    case "http:":
      return ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
        ? "This device"
        : url.host;
    case "https:":
      return url.host;
    case "cursor:":
      return "The Cursor app on this device";
    default:
      return redirectUri;
  }
}

const SCOPE_RIGHTS: Readonly<
  Record<
    ParticipantScopeDto,
    { readonly access: "read" | "change" | "share"; readonly area: string }
  >
> = {
  "messages:read": { access: "read", area: "messages" },
  "messages:send": { access: "change", area: "messages" },
  "channels:write": { access: "change", area: "channels" },
  "conversations:write": { access: "change", area: "direct messages" },
  "requests:read": { access: "read", area: "requests" },
  "requests:write": { access: "change", area: "requests" },
  "artefacts:read": { access: "read", area: "artefacts" },
  "artefacts:write": { access: "change", area: "artefacts" },
  "handoffs:read": { access: "read", area: "handoffs" },
  "handoffs:write": { access: "change", area: "handoffs" },
  "knowledge:read": { access: "read", area: "knowledge requests" },
  "knowledge:write": { access: "change", area: "knowledge requests" },
  "memory:read": { access: "read", area: "memories" },
  "memory:write": { access: "change", area: "memories" },
  "approvals:read": { access: "read", area: "approvals" },
  "approvals:write": { access: "change", area: "approvals" },
  "invitations:write": { access: "share", area: "Share Links" },
};

const AREA_LIST = new Intl.ListFormat("en-GB");

export function summarizeOAuthRights(
  scopes: readonly ParticipantScopeDto[],
): string {
  const areas = (access: "read" | "change") =>
    AREA_LIST.format(
      scopes
        .map((scope) => SCOPE_RIGHTS[scope])
        .filter((right) => right.access === access)
        .map((right) => right.area),
    );
  const read = areas("read");
  const change = areas("change");
  const sentences = [
    ...(read === "" ? [] : [`It can read ${read}.`]),
    ...(change === "" ? [] : [`It can change ${change}.`]),
    ...(scopes.includes("invitations:write")
      ? ["It can create Share Links for people outside this Workspace."]
      : []),
  ];
  return sentences.length === 0 ? "No right is selected." : sentences.join(" ");
}

export function buildOAuthDenyDescription(): string {
  const { title, nextStep } = AI_SETUP_FAILURES.denied;
  return `${title}. ${nextStep}`;
}
