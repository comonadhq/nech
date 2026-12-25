import type {
  ClientApproval,
  ConnectionSummaryDto,
  CreateConnectionResponseDto,
  CredentialSummaryDto,
  DeliverySummaryDto,
  ListConnectionApprovalsResponseDto,
  ListConnectionCredentialsResponseDto,
  ListConnectionsResponseDto,
  ListDeliveriesResponseDto,
  ListSigningSecretsResponseDto,
  ParticipantScopeDto,
  RedriveDeliveriesResponseDto,
  RedrivenDeliveryDto,
  SigningSecretMetadataDto,
} from "@nech/contracts";
import { isRecord } from "./shared";

export type { ParticipantScopeDto };

export const ALL_PARTICIPANT_SCOPES: readonly ParticipantScopeDto[] = [
  "messages:read",
  "messages:send",
  "channels:write",
  "conversations:write",
  "requests:read",
  "requests:write",
  "artefacts:read",
  "artefacts:write",
  "handoffs:read",
  "handoffs:write",
  "knowledge:read",
  "knowledge:write",
  "memory:read",
  "memory:write",
  "approvals:read",
  "approvals:write",
  "invitations:write",
];

const PARTICIPANT_SCOPE_SET: Readonly<Record<ParticipantScopeDto, true>> = {
  "messages:read": true,
  "messages:send": true,
  "channels:write": true,
  "conversations:write": true,
  "requests:read": true,
  "requests:write": true,
  "artefacts:read": true,
  "artefacts:write": true,
  "handoffs:read": true,
  "handoffs:write": true,
  "knowledge:read": true,
  "knowledge:write": true,
  "memory:read": true,
  "memory:write": true,
  "approvals:read": true,
  "approvals:write": true,
  "invitations:write": true,
};

export function isParticipantScopeDto(
  value: unknown,
): value is ParticipantScopeDto {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(PARTICIPANT_SCOPE_SET, value)
  );
}

export function parseScopeArray(
  raw: unknown,
): readonly ParticipantScopeDto[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const result: ParticipantScopeDto[] = [];
  for (const item of raw) {
    if (!isParticipantScopeDto(item)) return undefined;
    result.push(item);
  }
  return result;
}

export function isConnectionTransport(
  value: unknown,
): value is ConnectionSummaryDto["transport"] {
  return (
    value === "mcp" ||
    value === "webhook" ||
    value === "rest" ||
    value === "a2a"
  );
}

export function isSigningSecretPurpose(
  value: unknown,
): value is SigningSecretMetadataDto["purpose"] {
  return value === "inbound_verify" || value === "outbound_sign";
}

export function isSigningSecretStatus(
  value: unknown,
): value is SigningSecretMetadataDto["status"] {
  return (
    value === "active" ||
    value === "overlapping" ||
    value === "expired" ||
    value === "revoked"
  );
}

function isDeliveryStatus(
  value: unknown,
): value is DeliverySummaryDto["status"] {
  return (
    value === "pending" ||
    value === "leased" ||
    value === "sent" ||
    value === "dead_letter"
  );
}

const DELIVERY_DEAD_LETTER_REASONS: ReadonlySet<string> = new Set([
  "HTTP_4XX",
  "HTTP_UNEXPECTED_STATUS",
  "REDIRECT_REFUSED",
  "DESTINATION_SYNTAX",
  "DESTINATION_ADDRESS",
  "RESPONSE_TOO_LARGE",
  "MISSING_SIGNING_SECRET",
  "SECRET_UNREADABLE",
  "TARGET_REVOKED",
  "MAX_ATTEMPTS",
  "TTL_EXPIRED",
]);

const DELIVERY_FAILURE_CODES: ReadonlySet<string> = new Set([
  "HTTP_408",
  "HTTP_429",
  "HTTP_5XX",
  "DNS_FAILURE",
  "TIMEOUT",
  "TRANSPORT_ERROR",
  "HTTP_4XX",
  "HTTP_UNEXPECTED_STATUS",
  "REDIRECT_REFUSED",
  "DESTINATION_SYNTAX",
  "DESTINATION_ADDRESS",
  "RESPONSE_TOO_LARGE",
  "MISSING_SIGNING_SECRET",
  "SECRET_UNREADABLE",
  "TARGET_REVOKED",
  "MAX_ATTEMPTS",
  "TTL_EXPIRED",
  "LEASE_EXPIRED",
]);

function isDeadLetterReason(
  value: unknown,
): value is NonNullable<DeliverySummaryDto["deadLetterReason"]> {
  return typeof value === "string" && DELIVERY_DEAD_LETTER_REASONS.has(value);
}

function isLastFailureCode(
  value: unknown,
): value is NonNullable<DeliverySummaryDto["lastFailureCode"]> {
  return typeof value === "string" && DELIVERY_FAILURE_CODES.has(value);
}

function parseConnectionSummary(
  raw: unknown,
): ConnectionSummaryDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.connectionId !== "string" ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.participantId !== "string" ||
    typeof raw.participantDisplayName !== "string" ||
    (raw.participantKind !== "agent" &&
      raw.participantKind !== "service" &&
      raw.participantKind !== "external_contact") ||
    (raw.ownerParticipantId !== undefined &&
      raw.ownerParticipantId !== null &&
      typeof raw.ownerParticipantId !== "string") ||
    (raw.contactId !== undefined &&
      raw.contactId !== null &&
      typeof raw.contactId !== "string") ||
    (raw.payloadMode !== undefined &&
      raw.payloadMode !== "pointer" &&
      raw.payloadMode !== "full") ||
    !isConnectionTransport(raw.transport) ||
    typeof raw.provider !== "string" ||
    (raw.status !== "active" && raw.status !== "revoked") ||
    (raw.destinationUrl !== null && typeof raw.destinationUrl !== "string") ||
    typeof raw.activeInboundSecretCount !== "number" ||
    typeof raw.activeOutboundSecretCount !== "number" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string" ||
    (raw.revokedAt !== null && typeof raw.revokedAt !== "string") ||
    (raw.revokeReason !== null && typeof raw.revokeReason !== "string")
  ) {
    return undefined;
  }
  return {
    connectionId: raw.connectionId,
    workspaceId: raw.workspaceId,
    participantId: raw.participantId,
    participantDisplayName: raw.participantDisplayName,
    participantKind: raw.participantKind,
    ownerParticipantId: raw.ownerParticipantId ?? null,
    ...(raw.contactId === undefined ? {} : { contactId: raw.contactId }),
    ...(raw.payloadMode === undefined ? {} : { payloadMode: raw.payloadMode }),
    transport: raw.transport,
    provider: raw.provider,
    status: raw.status,
    destinationUrl: raw.destinationUrl,
    activeInboundSecretCount: raw.activeInboundSecretCount,
    activeOutboundSecretCount: raw.activeOutboundSecretCount,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    revokedAt: raw.revokedAt,
    revokeReason: raw.revokeReason,
  };
}

export function parseCreateConnectionClientResponse(
  raw: unknown,
): CreateConnectionResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.connectionId !== "string" ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.participantId !== "string" ||
    typeof raw.participantDisplayName !== "string" ||
    (raw.participantKind !== "agent" &&
      raw.participantKind !== "service" &&
      raw.participantKind !== "external_contact") ||
    (raw.ownerParticipantId !== undefined &&
      raw.ownerParticipantId !== null &&
      typeof raw.ownerParticipantId !== "string") ||
    (raw.contactId !== undefined &&
      raw.contactId !== null &&
      typeof raw.contactId !== "string") ||
    (raw.payloadMode !== undefined &&
      raw.payloadMode !== "pointer" &&
      raw.payloadMode !== "full") ||
    !isConnectionTransport(raw.transport) ||
    typeof raw.provider !== "string" ||
    (raw.status !== "active" && raw.status !== "revoked") ||
    (raw.destinationUrl !== null && typeof raw.destinationUrl !== "string") ||
    typeof raw.createdAt !== "string"
  ) {
    return undefined;
  }
  let enrolledChannelIds: readonly string[] | undefined;
  if (raw.enrolledChannelIds !== undefined) {
    if (
      !Array.isArray(raw.enrolledChannelIds) ||
      !raw.enrolledChannelIds.every((item) => typeof item === "string")
    ) {
      return undefined;
    }
    enrolledChannelIds = raw.enrolledChannelIds;
  }
  return {
    connectionId: raw.connectionId,
    workspaceId: raw.workspaceId,
    participantId: raw.participantId,
    participantDisplayName: raw.participantDisplayName,
    participantKind: raw.participantKind,
    ownerParticipantId: raw.ownerParticipantId ?? null,
    ...(raw.contactId === undefined ? {} : { contactId: raw.contactId }),
    ...(raw.payloadMode === undefined ? {} : { payloadMode: raw.payloadMode }),
    ...(enrolledChannelIds === undefined ? {} : { enrolledChannelIds }),
    transport: raw.transport,
    provider: raw.provider,
    status: raw.status,
    destinationUrl: raw.destinationUrl,
    createdAt: raw.createdAt,
  };
}

export function parseListConnectionsResponse(
  raw: unknown,
): ListConnectionsResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.connections)) return undefined;
  const connections: ConnectionSummaryDto[] = [];
  for (const item of raw.connections) {
    const parsed = parseConnectionSummary(item);
    if (parsed === undefined) return undefined;
    connections.push(parsed);
  }
  return { connections };
}

function parseCredentialSummary(
  raw: unknown,
): CredentialSummaryDto | undefined {
  if (!isRecord(raw)) return undefined;
  const scopes = parseScopeArray(raw.scopes);
  if (
    scopes === undefined ||
    typeof raw.credentialId !== "string" ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.connectionId !== "string" ||
    typeof raw.participantId !== "string" ||
    (raw.tokenPrefix !== null && typeof raw.tokenPrefix !== "string") ||
    (raw.tokenHint !== null && typeof raw.tokenHint !== "string") ||
    typeof raw.createdAt !== "string" ||
    (raw.expiresAt !== null && typeof raw.expiresAt !== "string") ||
    (raw.rotatedAt !== null && typeof raw.rotatedAt !== "string") ||
    (raw.rotatedFromCredentialId !== null &&
      typeof raw.rotatedFromCredentialId !== "string") ||
    (raw.revokedAt !== null && typeof raw.revokedAt !== "string") ||
    (raw.revokeReason !== null && typeof raw.revokeReason !== "string")
  ) {
    return undefined;
  }
  return {
    credentialId: raw.credentialId,
    workspaceId: raw.workspaceId,
    connectionId: raw.connectionId,
    participantId: raw.participantId,
    scopes,
    tokenPrefix: raw.tokenPrefix,
    tokenHint: raw.tokenHint,
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
    rotatedAt: raw.rotatedAt,
    rotatedFromCredentialId: raw.rotatedFromCredentialId,
    revokedAt: raw.revokedAt,
    revokeReason: raw.revokeReason,
  };
}

export function parseListCredentialsResponse(
  raw: unknown,
): ListConnectionCredentialsResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.credentials)) return undefined;
  const credentials: CredentialSummaryDto[] = [];
  for (const item of raw.credentials) {
    const parsed = parseCredentialSummary(item);
    if (parsed === undefined) return undefined;
    credentials.push(parsed);
  }
  return { credentials };
}

function parseSigningSecretMetadata(
  raw: unknown,
): SigningSecretMetadataDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.secretId !== "string" ||
    typeof raw.connectionId !== "string" ||
    typeof raw.workspaceId !== "string" ||
    !isSigningSecretPurpose(raw.purpose) ||
    typeof raw.version !== "number" ||
    !isSigningSecretStatus(raw.status) ||
    typeof raw.createdAt !== "string" ||
    (raw.expiresAt !== null && typeof raw.expiresAt !== "string") ||
    (raw.revokedAt !== null && typeof raw.revokedAt !== "string")
  ) {
    return undefined;
  }
  return {
    secretId: raw.secretId,
    connectionId: raw.connectionId,
    workspaceId: raw.workspaceId,
    purpose: raw.purpose,
    version: raw.version,
    status: raw.status,
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
    revokedAt: raw.revokedAt,
  };
}

export function parseListSigningSecretsResponse(
  raw: unknown,
): ListSigningSecretsResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.secrets)) return undefined;
  const secrets: SigningSecretMetadataDto[] = [];
  for (const item of raw.secrets) {
    const parsed = parseSigningSecretMetadata(item);
    if (parsed === undefined) return undefined;
    secrets.push(parsed);
  }
  return { secrets };
}

function parseDeliverySummary(raw: unknown): DeliverySummaryDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.outboxId !== "string" ||
    typeof raw.messageId !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.connectionId !== "string" ||
    typeof raw.recipientParticipantId !== "string" ||
    !isDeliveryStatus(raw.status) ||
    typeof raw.attempts !== "number" ||
    typeof raw.redriveGeneration !== "number" ||
    (raw.lastFailureCode !== null && !isLastFailureCode(raw.lastFailureCode)) ||
    (raw.deadLetterReason !== null &&
      !isDeadLetterReason(raw.deadLetterReason)) ||
    typeof raw.nextAttemptAt !== "string" ||
    typeof raw.expiresAt !== "string" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    outboxId: raw.outboxId,
    messageId: raw.messageId,
    conversationId: raw.conversationId,
    connectionId: raw.connectionId,
    recipientParticipantId: raw.recipientParticipantId,
    status: raw.status,
    attempts: raw.attempts,
    redriveGeneration: raw.redriveGeneration,
    lastFailureCode: raw.lastFailureCode,
    deadLetterReason: raw.deadLetterReason,
    nextAttemptAt: raw.nextAttemptAt,
    expiresAt: raw.expiresAt,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function parseListDeliveriesResponse(
  raw: unknown,
): ListDeliveriesResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.items) ||
    typeof raw.hasMore !== "boolean" ||
    (raw.nextBeforeDeliveryId !== null &&
      typeof raw.nextBeforeDeliveryId !== "string")
  ) {
    return undefined;
  }
  const items: DeliverySummaryDto[] = [];
  for (const item of raw.items) {
    const parsed = parseDeliverySummary(item);
    if (parsed === undefined) return undefined;
    items.push(parsed);
  }
  return {
    items,
    hasMore: raw.hasMore,
    nextBeforeDeliveryId: raw.nextBeforeDeliveryId,
  };
}

export function parseRedriveDeliveriesResponse(
  raw: unknown,
): RedriveDeliveriesResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.connectionId !== "string" ||
    !Array.isArray(raw.redriven) ||
    typeof raw.skippedInactive !== "number" ||
    typeof raw.hasMore !== "boolean"
  ) {
    return undefined;
  }
  const redriven: RedrivenDeliveryDto[] = [];
  for (const item of raw.redriven) {
    if (
      !isRecord(item) ||
      typeof item.deliveryId !== "string" ||
      typeof item.redriveGeneration !== "number" ||
      typeof item.expiresAt !== "string"
    ) {
      return undefined;
    }
    redriven.push({
      deliveryId: item.deliveryId,
      redriveGeneration: item.redriveGeneration,
      expiresAt: item.expiresAt,
    });
  }
  return {
    connectionId: raw.connectionId,
    redriven,
    skippedInactive: raw.skippedInactive,
    hasMore: raw.hasMore,
  };
}

export function isSelectedConnectionCurrent(
  activeConnectionId: string | null,
  targetConnectionId: string,
): boolean {
  return (
    activeConnectionId !== null && activeConnectionId === targetConnectionId
  );
}

export async function runGuardedConnectionEffect(params: {
  readonly targetConnectionId: string;
  readonly getSelectedConnectionId: () => string | null;
  readonly refreshList?: () => Promise<unknown>;
  readonly onAlways?: () => void;
  readonly onCurrentSelected: () => Promise<void> | void;
  readonly onSwitchedAway?: () => void;
}): Promise<boolean> {
  params.onAlways?.();
  if (params.refreshList !== undefined) {
    await params.refreshList();
  }
  if (
    !isSelectedConnectionCurrent(
      params.getSelectedConnectionId(),
      params.targetConnectionId,
    )
  ) {
    params.onSwitchedAway?.();
    return false;
  }
  await params.onCurrentSelected();
  return true;
}

export type DeliveryStatusFilter =
  "all" | "dead_letter" | "pending" | "leased" | "sent";

export interface DeliveryFilterState {
  readonly status: DeliveryStatusFilter;
  readonly connectionId: string;
}

export function areDeliveryFiltersEqual(
  left: DeliveryFilterState,
  right: DeliveryFilterState,
): boolean {
  return (
    left.status === right.status && left.connectionId === right.connectionId
  );
}

export async function runRedriveWithLiveFilterReload(params: {
  readonly executeRedrive: () => Promise<boolean>;
  readonly getActiveTab: () => "connections" | "deliveries";
  readonly getCurrentFilters: () => DeliveryFilterState;
  readonly reloadDeliveries: (filters: DeliveryFilterState) => Promise<void>;
}): Promise<DeliveryFilterState | null> {
  const succeeded = await params.executeRedrive();
  if (!succeeded || params.getActiveTab() !== "deliveries") {
    return null;
  }
  const currentFilters = params.getCurrentFilters();
  await params.reloadDeliveries(currentFilters);
  return currentFilters;
}

export interface EphemeralSecretModalState {
  readonly title: string;
  readonly description: string;
  readonly value: string;
  readonly hint?: string | undefined;
}

export function enqueueEphemeralSecret<T>(
  queue: readonly T[],
  next: T,
): readonly T[] {
  return [...queue, next];
}

export function dismissCurrentEphemeralSecret<T>(
  queue: readonly T[],
): readonly T[] {
  return queue.length <= 1 ? [] : queue.slice(1);
}

export type OutboundSecretMode = "generate" | "import";

export type OutboundSecretPayloadResult =
  | {
      readonly ok: true;
      readonly body: {
        readonly purpose: "outbound_sign";
        readonly secret?: string;
      };
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export function buildOutboundSecretPayload(
  mode: OutboundSecretMode,
  rawSecret: string,
): OutboundSecretPayloadResult {
  switch (mode) {
    case "generate":
      return { ok: true, body: { purpose: "outbound_sign" } };
    case "import": {
      const trimmed = rawSecret.trim();
      if (
        trimmed === "" ||
        !trimmed.startsWith("whsec_") ||
        /\s/.test(trimmed)
      ) {
        return {
          ok: false,
          error: "Paste a valid whsec_ receiver signing secret.",
        };
      }
      return { ok: true, body: { purpose: "outbound_sign", secret: trimmed } };
    }
    default: {
      const unhandled: never = mode;
      return unhandled;
    }
  }
}

export function extractOutboundEphemeralSecret(
  data: unknown,
): string | undefined {
  if (!isRecord(data) || typeof data.signingSecret !== "string") {
    return undefined;
  }
  return data.signingSecret.length > 0 ? data.signingSecret : undefined;
}

function parseClientApproval(raw: unknown): ClientApproval | undefined {
  if (!isRecord(raw)) return undefined;
  const scopes = parseScopeArray(raw.scopes);
  if (
    scopes === undefined ||
    typeof raw.connectionId !== "string" ||
    typeof raw.participantId !== "string" ||
    typeof raw.participantDisplayName !== "string" ||
    typeof raw.provider !== "string" ||
    typeof raw.clientName !== "string" ||
    (raw.clientIdUri !== null && typeof raw.clientIdUri !== "string") ||
    typeof raw.redirectUri !== "string" ||
    typeof raw.approvedAt !== "string" ||
    (raw.signedInAt !== null && typeof raw.signedInAt !== "string") ||
    typeof raw.codeExpiresAt !== "string"
  ) {
    return undefined;
  }
  return {
    connectionId: raw.connectionId,
    participantId: raw.participantId,
    participantDisplayName: raw.participantDisplayName,
    provider: raw.provider,
    clientName: raw.clientName,
    clientIdUri: raw.clientIdUri,
    redirectUri: raw.redirectUri,
    scopes,
    approvedAt: raw.approvedAt,
    signedInAt: raw.signedInAt,
    codeExpiresAt: raw.codeExpiresAt,
  };
}

export type ConnectionApprovalsView = Pick<
  ListConnectionApprovalsResponseDto,
  "observedAt"
> & {
  readonly approvals: readonly ClientApproval[];
};

export function parseConnectionApprovals(
  raw: unknown,
): ConnectionApprovalsView | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.approvals) ||
    typeof raw.observedAt !== "string"
  ) {
    return undefined;
  }
  const approvals: ClientApproval[] = [];
  for (const item of raw.approvals) {
    const parsed = parseClientApproval(item);
    if (parsed === undefined) return undefined;
    approvals.push(parsed);
  }
  return { approvals, observedAt: raw.observedAt };
}
