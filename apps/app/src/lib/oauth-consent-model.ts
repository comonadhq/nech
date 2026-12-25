import {
  AI_SETUP_FAILURES,
  getAgentHarness,
  resolveAgentHarness,
  type ClientApproval,
  type ConnectionSummaryDto,
  type EarlierApprovalMatch,
  type ParticipantScopeDto,
} from "@nech/contracts";
import { inferOAuthProviderSlug } from "./agent-onboarding-model";
import { formatLastContact } from "./people-directory-model";

const MAX_AI_NAME_LENGTH = 120;

export type EarlierAi = EarlierApprovalMatch | { readonly kind: "unknown" };

export interface OAuthWorkspaceOption {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly role: "owner" | "admin" | "member";
  readonly mcpConnections: readonly ConnectionSummaryDto[];
  readonly earlier: EarlierAi;
  readonly sameApp: readonly SameAppAi[];
  readonly takenNames: readonly string[];
}

export interface ExistingAi {
  readonly connectionId: string;
  readonly participantId: string;
  readonly name: string;
  readonly provider: string;
}

export interface SameAppAi extends ExistingAi {
  readonly note: string;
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

export interface NamedClient {
  readonly clientName: string;
  readonly redirectUri: string;
}

function knownAppSlug(clientName: string): string | undefined {
  return resolveAgentHarness(clientName.replace(/\s*\([^()]*\)\s*$/, ""))?.slug;
}

export function listOwnAisOfSameApp(
  client: NamedClient,
  {
    personId,
    connections,
    approvals,
  }: {
    readonly personId: string;
    readonly connections: readonly ConnectionSummaryDto[];
    readonly approvals: readonly ClientApproval[];
  },
): readonly ConnectionSummaryDto[] {
  const slug = knownAppSlug(client.clientName);
  if (slug === undefined || slug === "custom") return [];
  return connections.filter(
    ({ connectionId, ownerParticipantId, provider }) =>
      ownerParticipantId === personId &&
      (resolveAgentHarness(provider)?.slug === slug ||
        approvals.some(
          (approval) =>
            approval.connectionId === connectionId &&
            knownAppSlug(approval.clientName) === slug,
        )),
  );
}

export function appName(client: NamedClient): string {
  const slug = inferOAuthProviderSlug(client.clientName, client.redirectUri);
  return slug === "custom"
    ? client.clientName
    : (getAgentHarness(slug)?.displayName ?? client.clientName);
}

export type TakenNames = readonly string[];

export function suggestAiName(
  client: NamedClient,
  takenNames: TakenNames,
  purpose = "",
): string {
  const difference = purpose.trim().replace(/^for\s+/i, "");
  const base = [
    ...(difference === ""
      ? appName(client)
      : `${appName(client)} for ${difference}`),
  ]
    .slice(0, MAX_AI_NAME_LENGTH)
    .join("");
  const taken = new Set(takenNames.map((name) => name.trim().toLowerCase()));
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

interface AccessPlace {
  readonly now: string;
  readonly earlier: string;
}

function readAccessPlace(redirectUri: string): AccessPlace {
  const same = (place: string) => ({ now: place, earlier: place });
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return same(redirectUri);
  }
  switch (url.protocol) {
    case "http:":
      return ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
        ? { now: "This device", earlier: "a program on a computer" }
        : same(url.host);
    case "https:":
      return same(url.host);
    case "cursor:":
      return {
        now: "The Cursor app on this device",
        earlier: "the Cursor app on a computer",
      };
    default:
      return same(redirectUri);
  }
}

export function describeAccessDestination(redirectUri: string): string {
  return readAccessPlace(redirectUri).now;
}

export function describeExistingAi({
  lastMessageAt,
  approval,
  nowMs,
}: {
  readonly lastMessageAt: string | null | undefined;
  readonly approval:
    Pick<ClientApproval, "approvedAt" | "redirectUri"> | undefined;
  readonly nowMs: number;
}): string {
  return [
    ...(lastMessageAt === undefined
      ? []
      : [
          lastMessageAt === null
            ? "No message that you can see."
            : `Last message that you can see: ${formatLastContact(lastMessageAt, nowMs)}.`,
        ]),
    ...(approval === undefined
      ? []
      : [
          `Allowed ${formatLastContact(approval.approvedAt, nowMs)} for ${readAccessPlace(approval.redirectUri).earlier}.`,
        ]),
  ].join(" ");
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
