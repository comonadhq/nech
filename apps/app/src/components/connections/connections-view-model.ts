import type {
  AgentPresetTransport,
  ConnectionSummaryDto,
  CredentialSummaryDto,
  DeliverySummaryDto,
  SigningSecretMetadataDto,
} from "@nech/contracts";
import type { OutboundSecretMode } from "../../lib/connections-model";

export const ADMIN_CONNECTIONS_TABS = [
  "connections",
  "deliveries",
  "held",
] as const;

export type AdminConnectionsTab = (typeof ADMIN_CONNECTIONS_TABS)[number];

export interface AdminAuthSurfaceState {
  readonly secretMintLocked: boolean;
  readonly activeMintConnectionId: string | null;
  readonly copyOnceQueueDepth: number;
  readonly oauthParticipantKind: "agent" | "service";
  readonly governanceMode: "viewing" | "editing" | "conflict";
  readonly approvalAmbiguousKeys: number;
  readonly authRedirectSafe: boolean;
}

export interface SecretMintLockInput {
  readonly secretMintPending: boolean;
  readonly issuingConnectionId: string | null;
  readonly busyCredentialId: string | null;
  readonly submittingSecretAction: "outbound" | "inbound" | null;
  readonly outboundMode: OutboundSecretMode;
  readonly returnedSecret: string | undefined;
}

export interface SecretMintLockState {
  readonly blocked: boolean;
  readonly shouldEnqueueCopyOnce: boolean;
}

export function evaluateSecretMintLock(
  input: SecretMintLockInput,
): SecretMintLockState {
  const blocked =
    input.secretMintPending ||
    input.issuingConnectionId !== null ||
    input.busyCredentialId !== null ||
    input.submittingSecretAction !== null;
  const shouldEnqueueCopyOnce =
    input.outboundMode === "generate" &&
    input.returnedSecret !== undefined &&
    input.returnedSecret.trim() !== "";
  return { blocked, shouldEnqueueCopyOnce };
}

export function isAdminConnectionsTab(
  value: string | null | undefined,
): value is AdminConnectionsTab {
  return value === "connections" || value === "deliveries" || value === "held";
}

export interface AgentConnections {
  readonly agentId: string;
  readonly first: ConnectionSummaryDto;
  readonly onlyActiveId: string | undefined;
}

export function findAgentConnections(
  connections: readonly ConnectionSummaryDto[],
  agent: string | null,
): AgentConnections | null {
  const agentId = agent?.toLowerCase();
  const own = connections.filter(
    ({ participantId }) => participantId === agentId,
  );
  const [first] = own;
  if (first === undefined) return null;
  const [active, ...others] = own.filter(({ status }) => status === "active");
  return {
    agentId: first.participantId,
    first,
    onlyActiveId: others.length > 0 ? undefined : active?.connectionId,
  };
}

export function pickOpenedConnection(
  connections: readonly ConnectionSummaryDto[],
  agent: string | null,
): ConnectionSummaryDto | undefined {
  const ofAgent = findAgentConnections(connections, agent);
  return (
    connections.find(
      ({ participantId, status }) =>
        participantId === ofAgent?.agentId && status === "active",
    ) ?? ofAgent?.first
  );
}

export function suggestTransport(
  transport: AgentPresetTransport,
  isStopped: boolean,
): AgentPresetTransport {
  if (isStopped) return transport;
  return transport === "rest" ? "mcp" : "rest";
}

export function credentialStatusLabel(
  cred: CredentialSummaryDto,
  nowMs: number,
): {
  readonly label: string;
  readonly tone: "success" | "warning" | "danger" | "neutral";
} {
  if (cred.revokedAt !== null) {
    return { label: "Revoked", tone: "danger" };
  }
  if (cred.expiresAt !== null && new Date(cred.expiresAt).getTime() <= nowMs) {
    return { label: "Expired", tone: "neutral" };
  }
  if (cred.rotatedAt !== null) {
    return { label: "Rotating", tone: "warning" };
  }
  return { label: "Active", tone: "success" };
}

export function memberCredentialStatus(
  cred: CredentialSummaryDto,
  nowMs: number,
): {
  readonly label: string;
  readonly tone: "success" | "danger" | "neutral";
} {
  if (cred.revokedAt !== null) {
    return { label: "Revoked", tone: "danger" };
  }
  if (cred.expiresAt !== null && new Date(cred.expiresAt).getTime() <= nowMs) {
    return { label: "Expired", tone: "neutral" };
  }
  return { label: "Active", tone: "success" };
}

export function canRotateCredential(
  conn: ConnectionSummaryDto,
  cred: CredentialSummaryDto,
  nowMs: number,
): boolean {
  if (conn.status !== "active") return false;
  if (cred.tokenPrefix === "nech_mcp_") return false;
  if (cred.revokedAt !== null || cred.rotatedAt !== null) return false;
  if (cred.expiresAt !== null && new Date(cred.expiresAt).getTime() <= nowMs) {
    return false;
  }
  return true;
}

export function signingSecretBadgeTone(
  status: SigningSecretMetadataDto["status"],
): "success" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "active":
      return "success";
    case "overlapping":
      return "warning";
    case "revoked":
      return "danger";
    case "expired":
      return "neutral";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function deliveryBadgeTone(
  status: DeliverySummaryDto["status"],
): "success" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "sent":
      return "success";
    case "pending":
    case "leased":
      return "warning";
    case "dead_letter":
      return "danger";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function shouldSelectRefreshedConnection(input: {
  readonly refreshed: readonly ConnectionSummaryDto[] | null;
  readonly createdConnectionId: string;
  readonly originConnectionId: string;
  readonly currentSelectedConnectionId: string | null;
}): boolean {
  return (
    input.refreshed !== null &&
    input.currentSelectedConnectionId === input.originConnectionId &&
    input.refreshed.some(
      (item) => item.connectionId === input.createdConnectionId,
    )
  );
}
