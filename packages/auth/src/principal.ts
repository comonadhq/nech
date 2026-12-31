import {
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Result } from "./result";
import type { SecretKeyRing } from "./secret-cipher";

declare const idBrand: unique symbol;
const verifiedAuthority: unique symbol = Symbol("nech.verifiedAuthority");
const verifiedPrincipals = new WeakSet<object>();

function sealPrincipal<T extends object>(value: T): T {
  const frozen = Object.freeze(value);
  verifiedPrincipals.add(frozen);
  return frozen;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Brand<Tag extends string> = { readonly [idBrand]: Tag };
type Id<Tag extends string> = string & Brand<Tag>;

export type WorkspaceId = Id<"Workspace">;
export type ParticipantId = Id<"Participant">;
export type ConversationId = Id<"Conversation">;
export type UserId = Id<"User">;
export type ConnectionId = Id<"Connection">;
export type ConnectionSecretId = Id<"ConnectionSecret">;
export type CredentialId = Id<"Credential">;
export type ContactId = Id<"Contact">;
export type MessageId = Id<"Message">;
export type MessageRevisionId = Id<"MessageRevision">;
export type OutboxId = Id<"Outbox">;
export type DeliveryId = Id<"Delivery">;
export type WorkspaceInviteId = Id<"WorkspaceInvite">;
export type ChannelInstructionId = Id<"ChannelInstruction">;
export type OAuthClientId = Id<"OAuthClient">;
export type OAuthFamilyId = Id<"OAuthFamily">;
export type ApprovalId = Id<"Approval">;
export type HeldWakeId = Id<"HeldWake">;
export type RequestId = Id<"Request">;
export type RequestResponseId = Id<"RequestResponse">;
export type RequestTransitionId = Id<"RequestTransition">;
export type ArtefactId = Id<"Artefact">;
export type ArtefactVersionId = Id<"ArtefactVersion">;
export type HandoffId = Id<"Handoff">;
export type HandoffItemId = Id<"HandoffItem">;
export type HandoffTransitionId = Id<"HandoffTransition">;
export type HandoffExportId = Id<"HandoffExport">;
export type UploadAddressId = Id<"UploadAddress">;
export type KnowledgeRequestId = Id<"KnowledgeRequest">;
export type KnowledgeResponseId = Id<"KnowledgeResponse">;
export type MemoryId = Id<"Memory">;
export type MemoryConflictId = Id<"MemoryConflict">;
export type IdempotencyKey = Id<"IdempotencyKey">;

export const PARTICIPANT_SCOPES = [
  "messages:send",
  "messages:read",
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
] as const;
export type ParticipantScope = (typeof PARTICIPANT_SCOPES)[number];

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);

function isUuidFor<Tag extends string>(value: string): value is Id<Tag> {
  return UUID_PATTERN.test(value);
}

function parseUuid<Tag extends string>(
  raw: string,
  label: Tag,
): Result<Id<Tag>, string> {
  const normalized = raw.trim().toLowerCase();
  if (!isUuidFor<Tag>(normalized)) {
    return { ok: false, error: `invalid ${label} UUID "${raw}"` };
  }
  return { ok: true, value: normalized };
}

export function parseWorkspaceId(raw: string): Result<WorkspaceId, string> {
  return parseUuid(raw, "Workspace");
}

export function parseParticipantId(raw: string): Result<ParticipantId, string> {
  return parseUuid(raw, "Participant");
}

export function parseConversationId(
  raw: string,
): Result<ConversationId, string> {
  return parseUuid(raw, "Conversation");
}

export function parseUserId(raw: string): Result<UserId, string> {
  return parseUuid(raw, "User");
}

export function parseConnectionId(raw: string): Result<ConnectionId, string> {
  return parseUuid(raw, "Connection");
}

export function parseConnectionSecretId(
  raw: string,
): Result<ConnectionSecretId, string> {
  return parseUuid(raw, "ConnectionSecret");
}

export function parseCredentialId(raw: string): Result<CredentialId, string> {
  return parseUuid(raw, "Credential");
}

export function parseContactId(raw: string): Result<ContactId, string> {
  return parseUuid(raw, "Contact");
}

export function parseMessageId(raw: string): Result<MessageId, string> {
  return parseUuid(raw, "Message");
}

export function parseMessageRevisionId(
  raw: string,
): Result<MessageRevisionId, string> {
  return parseUuid(raw, "MessageRevision");
}

export function parseOutboxId(raw: string): Result<OutboxId, string> {
  return parseUuid(raw, "Outbox");
}

export function parseDeliveryId(raw: string): Result<DeliveryId, string> {
  return parseUuid(raw, "Delivery");
}

export function parseWorkspaceInviteId(
  raw: string,
): Result<WorkspaceInviteId, string> {
  return parseUuid(raw, "WorkspaceInvite");
}

export function parseChannelInstructionId(
  raw: string,
): Result<ChannelInstructionId, string> {
  return parseUuid(raw, "ChannelInstruction");
}

export function parseOAuthClientId(raw: string): Result<OAuthClientId, string> {
  return parseUuid(raw, "OAuthClient");
}

export function parseOAuthFamilyId(raw: string): Result<OAuthFamilyId, string> {
  return parseUuid(raw, "OAuthFamily");
}

export function parseApprovalId(raw: string): Result<ApprovalId, string> {
  return parseUuid(raw, "Approval");
}
export function parseHeldWakeId(raw: string): Result<HeldWakeId, string> {
  return parseUuid(raw, "HeldWake");
}

export function parseRequestId(raw: string): Result<RequestId, string> {
  return parseUuid(raw, "Request");
}

export function parseRequestResponseId(
  raw: string,
): Result<RequestResponseId, string> {
  return parseUuid(raw, "RequestResponse");
}

export function parseRequestTransitionId(
  raw: string,
): Result<RequestTransitionId, string> {
  return parseUuid(raw, "RequestTransition");
}

export function parseArtefactId(raw: string): Result<ArtefactId, string> {
  return parseUuid(raw, "Artefact");
}

export function parseArtefactVersionId(
  raw: string,
): Result<ArtefactVersionId, string> {
  return parseUuid(raw, "ArtefactVersion");
}

export function parseHandoffId(raw: string): Result<HandoffId, string> {
  return parseUuid(raw, "Handoff");
}

export function parseHandoffItemId(raw: string): Result<HandoffItemId, string> {
  return parseUuid(raw, "HandoffItem");
}

export function parseHandoffTransitionId(
  raw: string,
): Result<HandoffTransitionId, string> {
  return parseUuid(raw, "HandoffTransition");
}

export function parseHandoffExportId(
  raw: string,
): Result<HandoffExportId, string> {
  return parseUuid(raw, "HandoffExport");
}

export function parseUploadAddressId(
  raw: string,
): Result<UploadAddressId, string> {
  return parseUuid(raw, "UploadAddress");
}

export function parseKnowledgeRequestId(
  raw: string,
): Result<KnowledgeRequestId, string> {
  return parseUuid(raw, "KnowledgeRequest");
}

export function parseKnowledgeResponseId(
  raw: string,
): Result<KnowledgeResponseId, string> {
  return parseUuid(raw, "KnowledgeResponse");
}

export function parseMemoryId(raw: string): Result<MemoryId, string> {
  return parseUuid(raw, "Memory");
}

export function parseMemoryConflictId(
  raw: string,
): Result<MemoryConflictId, string> {
  return parseUuid(raw, "MemoryConflict");
}

export function generateArtefactId(): ArtefactId {
  const parsed = parseArtefactId(randomUUID());
  if (!parsed.ok) {
    throw new Error("generated artefact id failed format check");
  }
  return parsed.value;
}

export function generateArtefactVersionId(): ArtefactVersionId {
  const parsed = parseArtefactVersionId(randomUUID());
  if (!parsed.ok) {
    throw new Error("generated artefact version id failed format check");
  }
  return parsed.value;
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isIdempotencyKey(value: string): value is IdempotencyKey {
  return value.length >= 1 && value.length <= 256;
}

export function parseIdempotencyKey(
  raw: string,
): Result<IdempotencyKey, string> {
  const trimmed = raw.trim();
  if (!isIdempotencyKey(trimmed)) {
    return {
      ok: false,
      error: "idempotencyKey must be between 1 and 256 characters",
    };
  }
  return { ok: true, value: trimmed };
}

function isParticipantScope(value: string): value is ParticipantScope {
  for (const candidate of PARTICIPANT_SCOPES) {
    if (candidate === value) return true;
  }
  return false;
}

export function parseScopes(
  rawScopes: readonly string[],
): Result<readonly ParticipantScope[], string> {
  const valid: ParticipantScope[] = [];
  for (const raw of rawScopes) {
    if (!isParticipantScope(raw)) {
      return { ok: false, error: `unknown scope "${raw}"` };
    }
    if (!valid.includes(raw)) {
      valid.push(raw);
    }
  }
  return { ok: true, value: Object.freeze(valid) };
}

interface VerifiedWorkspace {
  readonly [verifiedAuthority]: true;
  readonly workspaceId: WorkspaceId;
}

interface ParticipantAuthority extends VerifiedWorkspace {
  readonly participantId: ParticipantId;
  readonly scopes: readonly ParticipantScope[];
}

interface HumanPrincipalBase extends ParticipantAuthority {
  readonly kind: "human";
  readonly userId: UserId;
  readonly jwtExpiresAt?: Date;
}

interface SandboxAccess {
  readonly label: string | null;
  readonly allowedConversationIds: readonly string[];
  readonly expiresAt: string;
}

export interface MachinePrincipal extends ParticipantAuthority {
  readonly sandbox?: SandboxAccess;
  readonly kind: "machine";
  readonly connectionId: ConnectionId;
  readonly credentialId: CredentialId;
  readonly credentialExpiresAt: Date | null;
}

export interface ExternalContactPrincipal extends ParticipantAuthority {
  readonly kind: "external-contact";
  readonly contactId: ContactId;
  readonly credentialId: CredentialId;
  readonly credentialExpiresAt: Date | null;
}

export interface DeliveryWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "deliver-message";
  readonly outboxId: OutboxId;
}

export interface ApprovalExpiryWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "sweep-expired-approvals";
  readonly approvalId: ApprovalId;
}
export interface HeldWakeWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "release-held-wakes";
  readonly heldWakeId: HeldWakeId;
}

export interface RequestSweepWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "sweep-expired-requests";
  readonly requestId: RequestId;
}

export interface ArtefactScanWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "scan-artefact-version";
  readonly artefactVersionId: ArtefactVersionId;
}

export interface HandoffExportWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "export-handoff-zip";
  readonly handoffExportId: HandoffExportId;
}

export interface KnowledgeExpiryWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "sweep-expired-knowledge-requests";
  readonly knowledgeRequestId: KnowledgeRequestId;
}

export type WorkerPrincipal =
  | AdapterDeliveryWorkerPrincipal
  | DeliveryWorkerPrincipal
  | ApprovalExpiryWorkerPrincipal
  | HeldWakeWorkerPrincipal
  | RequestSweepWorkerPrincipal
  | ArtefactScanWorkerPrincipal
  | HandoffExportWorkerPrincipal
  | KnowledgeExpiryWorkerPrincipal;

export type ParticipantPrincipal =
  HumanPrincipal | MachinePrincipal | ExternalContactPrincipal;

export type Principal = ParticipantPrincipal | WorkerPrincipal;

export type ContactLookupStatus = "pending_approval" | "active" | "blocked";
export type ContactBudgetBucket = "request" | "message" | "picture";
export type ContactBudgetDecision =
  | { readonly _tag: "Allowed" }
  | { readonly _tag: "Denied"; readonly retryAfterMs: number };
export type AuthFailure =
  | {
      readonly _tag: "ContactInactive";
      readonly reason?: never;
      readonly status: Exclude<ContactLookupStatus, "active">;
    }
  | {
      readonly _tag: "RateLimited";
      readonly reason?: never;
      readonly retryAfterMs: number;
    }
  | { readonly _tag: "Unauthenticated"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "AuthUnavailable"; readonly reason: string };

export interface CredentialLookupRow {
  readonly sandbox?: SandboxAccess;
  readonly contactStatus: ContactLookupStatus | null;
  readonly credentialId: string;
  readonly workspaceId: string;
  readonly participantId: string;
  readonly connectionId: string | null;
  readonly contactId: string | null;
  readonly principalKind: "machine" | "external-contact";
  readonly scopes: readonly string[];
  readonly revokedAt: Date | null;
  readonly expiresAt: Date | null;
}

export interface OAuthAccessCredentialLookupRow {
  readonly credentialId: string;
  readonly workspaceId: string;
  readonly participantId: string;
  readonly connectionId: string;
  readonly scopes: readonly string[];
  readonly expiresAt: Date;
  readonly oauthResource: string;
}

export const UPLOAD_ADDRESS_STATES = [
  "open",
  "checking",
  "ready",
  "refused",
  "removed",
] as const;
export type UploadAddressState = (typeof UPLOAD_ADDRESS_STATES)[number];
export const UPLOAD_ADDRESS_CHAT_KINDS = [
  "public_channel",
  "private_channel",
  "dm",
  "group_dm",
] as const;
export type UploadAddressChatKind = (typeof UPLOAD_ADDRESS_CHAT_KINDS)[number];
export const UPLOAD_ADDRESS_OWNER_KINDS = [
  "human",
  "agent",
  "service",
  "external_contact",
] as const;
export type UploadAddressOwnerKind =
  (typeof UPLOAD_ADDRESS_OWNER_KINDS)[number];

export type UploadAddressOwnerRow =
  | { readonly kind: "human"; readonly userId: string }
  | {
      readonly kind: "machine";
      readonly connectionId: string;
      readonly credentialId: string;
      readonly credentialExpiresAt: Date | null;
    }
  | {
      readonly kind: "external-contact";
      readonly contactId: string;
      readonly credentialId: string;
      readonly credentialExpiresAt: Date | null;
    };

export interface AppUploadRow {
  readonly requestKey: string;
  readonly sizeBytes: number;
  readonly description: string | null;
}

export interface UploadAddressLookupRow {
  readonly appUpload: AppUploadRow | null;
  readonly addressId: string;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly conversationId: string;
  readonly conversationKind: UploadAddressChatKind;
  readonly conversationName: string | null;
  readonly participantId: string;
  readonly ownerName: string;
  readonly ownerKind: UploadAddressOwnerKind;
  readonly owner: UploadAddressOwnerRow;
  readonly artefactId: string;
  readonly title: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly expiresAt: Date;
  readonly state: UploadAddressState;
  readonly hasTriesLeft: boolean;
}

export type UploadAddressLookup = (
  tokenHash: string,
  graceSeconds: number,
) => Promise<Result<UploadAddressLookupRow | undefined, AuthFailure>>;

export interface OpenedUploadAddress {
  readonly appUpload: AppUploadRow | null;
  readonly addressId: UploadAddressId;
  readonly workspaceName: string;
  readonly conversationId: ConversationId;
  readonly conversationKind: UploadAddressChatKind;
  readonly conversationName: string | null;
  readonly ownerName: string;
  readonly ownerKind: UploadAddressOwnerKind;
  readonly artefactId: ArtefactId;
  readonly title: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly expiresAt: Date;
  readonly state: UploadAddressState;
  readonly hasTriesLeft: boolean;
  readonly principal: ParticipantPrincipal;
}

export interface HumanLookupRow {
  readonly workspaceId: string;
  readonly participantId: string;
  readonly userId: string;
  readonly role: "owner" | "admin" | "member";
  readonly revokedAt: Date | null;
}

export interface HumanWorkspaceLookupRow {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member";
}

export interface HumanWorkspaceMembership {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly participantId: ParticipantId;
  readonly role: "owner" | "admin" | "member";
}

export interface WorkerOutboxLookupRow {
  readonly workspaceId: string;
  readonly outboxId: string;
}

export interface WorkerApprovalLookupRow {
  readonly workspaceId: string;
  readonly approvalId: string;
}

export interface ApprovalLookupStore {
  lookupApprovalForWorker(
    workspaceId: WorkspaceId,
    approvalId: ApprovalId,
  ): Promise<Result<WorkerApprovalLookupRow | undefined, AuthFailure>>;
}
export interface WorkerHeldWakeLookupRow {
  readonly workspaceId: string;
  readonly heldWakeId: string;
}

export interface HeldWakeLookupStore {
  lookupHeldWakeForWorker(
    workspaceId: WorkspaceId,
    heldWakeId: HeldWakeId,
  ): Promise<Result<WorkerHeldWakeLookupRow | undefined, AuthFailure>>;
}

export interface WorkerRequestLookupRow {
  readonly workspaceId: string;
  readonly requestId: string;
}

export interface RequestSweepLookupStore {
  lookupRequestForWorker(
    workspaceId: WorkspaceId,
    requestId: RequestId,
  ): Promise<Result<WorkerRequestLookupRow | undefined, AuthFailure>>;
}

export interface WorkerArtefactVersionLookupRow {
  readonly workspaceId: string;
  readonly artefactVersionId: string;
}

export interface ArtefactScanLookupStore {
  lookupArtefactVersionForWorker(
    workspaceId: WorkspaceId,
    artefactVersionId: ArtefactVersionId,
  ): Promise<Result<WorkerArtefactVersionLookupRow | undefined, AuthFailure>>;
}

export interface WorkerHandoffExportLookupRow {
  readonly workspaceId: string;
  readonly handoffExportId: string;
}

export interface HandoffExportLookupStore {
  lookupHandoffExportForWorker(
    workspaceId: WorkspaceId,
    handoffExportId: HandoffExportId,
  ): Promise<Result<WorkerHandoffExportLookupRow | undefined, AuthFailure>>;
}

export interface WorkerKnowledgeRequestLookupRow {
  readonly workspaceId: string;
  readonly knowledgeRequestId: string;
}

export interface KnowledgeExpiryLookupStore {
  lookupKnowledgeRequestForWorker(
    workspaceId: WorkspaceId,
    knowledgeRequestId: KnowledgeRequestId,
  ): Promise<Result<WorkerKnowledgeRequestLookupRow | undefined, AuthFailure>>;
}

export interface StreamTicketConsumeRow {
  readonly workspaceId: string;
  readonly participantId: string;
  readonly userId: string;
  readonly conversationId: string | null;
  readonly streamExpiresAt: Date;
  readonly includeOversight?: boolean | undefined;
}

export interface StreamPrincipal {
  readonly principal: HumanPrincipal;
  readonly conversationId: ConversationId | null;
  readonly streamExpiresAt: Date;
  readonly includeOversight: boolean;
}

export interface WebhookBindingCandidateRow {
  readonly workspaceId: string;
  readonly participantId: string;
  readonly connectionId: string;
  readonly provider: string;
  readonly credentialId: string;
  readonly secretId: string;
  readonly keyId: string;
  readonly iv: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}

export interface WebhookBindingLookupStore {
  lookupWebhookBinding(
    connectionId: ConnectionId,
    provider?: "chatgpt" | "grok",
  ): Promise<Result<readonly WebhookBindingCandidateRow[], AuthFailure>>;
}

export interface AuthenticatedWebhookCandidate {
  readonly provider: "chatgpt" | "grok";
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly secretId: ConnectionSecretId;
  readonly keyId: string;
  readonly iv: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
  readonly principal: MachinePrincipal;
}

export interface CredentialLookupStore {
  consumeContactBudget(
    workspaceId: WorkspaceId,
    contactId: ContactId,
    bucket: ContactBudgetBucket,
    now: Date,
  ): Promise<Result<ContactBudgetDecision, AuthFailure>>;
  lookupCredentialByHash(
    tokenHash: string,
  ): Promise<Result<CredentialLookupRow | undefined, AuthFailure>>;
  lookupOAuthAccessCredentialByHash(
    tokenHash: string,
    expectedResource: string,
  ): Promise<Result<OAuthAccessCredentialLookupRow | undefined, AuthFailure>>;
  lookupHumanParticipant(
    userId: UserId,
    workspaceId: WorkspaceId,
  ): Promise<Result<HumanLookupRow | undefined, AuthFailure>>;
  listHumanWorkspaces(
    userId: UserId,
  ): Promise<Result<readonly HumanWorkspaceLookupRow[], AuthFailure>>;
  lookupOutboxForWorker(
    workspaceId: WorkspaceId,
    outboxId: OutboxId,
  ): Promise<Result<WorkerOutboxLookupRow | undefined, AuthFailure>>;
  consumeStreamTicket(
    tokenHash: string,
    workspaceId: WorkspaceId,
  ): Promise<Result<StreamTicketConsumeRow | undefined, AuthFailure>>;
}

export function verifiedEmailClaims(
  payload: Readonly<Record<string, unknown>>,
) {
  const metadata = payload.user_metadata;
  if (
    typeof payload.email !== "string" ||
    (payload.email_verified !== undefined && payload.email_verified !== true) ||
    (isRecord(metadata) &&
      metadata.email_verified !== undefined &&
      metadata.email_verified !== true)
  )
    return {};
  return { verifiedEmail: payload.email.trim().toLowerCase() };
}
export interface VerifiedHumanJwtClaims {
  readonly verifiedEmail?: string;
  readonly userId: UserId;
  readonly expiresAt?: Date;
}

export interface HumanJwtVerifier {
  verify(
    rawJwt: string,
    now: Date,
  ): Promise<Result<VerifiedHumanJwtClaims, AuthFailure>>;
}

export interface Hs256JwtVerifierConfig {
  readonly secret: string;
  readonly issuer: string;
  readonly audience: string;
}

const BASE64URL_PART = /^[A-Za-z0-9_-]+$/;

function decodeJsonBase64Url(part: string): Result<unknown, AuthFailure> {
  if (!BASE64URL_PART.test(part)) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "malformed jwt encoding" },
    };
  }
  try {
    const decoded = Buffer.from(part, "base64url").toString("utf8");
    return { ok: true, value: JSON.parse(decoded) };
  } catch {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "invalid jwt json" },
    };
  }
}

export function createHs256JwtVerifier(
  config: Hs256JwtVerifierConfig,
): HumanJwtVerifier {
  return {
    async verify(
      rawJwt: string,
      now: Date,
    ): Promise<Result<VerifiedHumanJwtClaims, AuthFailure>> {
      const trimmed = rawJwt.trim();
      const parts = trimmed.split(".");
      if (parts.length !== 3) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "malformed jwt token" },
        };
      }
      const [rawHeader, rawPayload, rawSignature] = parts;
      if (
        rawHeader === undefined ||
        rawPayload === undefined ||
        rawSignature === undefined ||
        !BASE64URL_PART.test(rawSignature)
      ) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "malformed jwt segments" },
        };
      }

      const headerResult = decodeJsonBase64Url(rawHeader);
      if (!headerResult.ok) return headerResult;
      if (!isRecord(headerResult.value) || headerResult.value.alg !== "HS256") {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "unsupported jwt alg" },
        };
      }

      const expectedSignature = createHmac("sha256", config.secret)
        .update(`${rawHeader}.${rawPayload}`, "utf8")
        .digest();
      const actualSignature = Buffer.from(rawSignature, "base64url");
      if (
        actualSignature.length !== expectedSignature.length ||
        !timingSafeEqual(actualSignature, expectedSignature)
      ) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "invalid jwt signature" },
        };
      }

      const payloadResult = decodeJsonBase64Url(rawPayload);
      if (!payloadResult.ok) return payloadResult;
      const payload = payloadResult.value;
      if (!isRecord(payload)) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "invalid jwt payload" },
        };
      }

      if (payload.iss !== config.issuer) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "jwt issuer mismatch" },
        };
      }
      const audienceMatches =
        payload.aud === config.audience ||
        (Array.isArray(payload.aud) && payload.aud.includes(config.audience));
      if (!audienceMatches) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "jwt audience mismatch" },
        };
      }
      if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "jwt missing exp" },
        };
      }
      if (payload.exp * 1000 <= now.getTime()) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "jwt expired" },
        };
      }
      if (payload.nbf !== undefined) {
        if (
          typeof payload.nbf !== "number" ||
          !Number.isFinite(payload.nbf) ||
          payload.nbf * 1000 > now.getTime()
        ) {
          return {
            ok: false,
            error: { _tag: "Unauthenticated", reason: "jwt not yet valid" },
          };
        }
      }
      if (typeof payload.sub !== "string") {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "jwt missing sub" },
        };
      }
      const parsedUser = parseUserId(payload.sub);
      if (!parsedUser.ok) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "jwt invalid sub" },
        };
      }
      return {
        ok: true,
        value: {
          userId: parsedUser.value,
          ...verifiedEmailClaims(payload),
          expiresAt: new Date(payload.exp * 1000),
        },
      };
    },
  };
}

export function isVerifiedPrincipal(value: Principal): boolean {
  return (
    verifiedPrincipals.has(value) &&
    value[verifiedAuthority] === true &&
    Object.isFrozen(value)
  );
}

export const STREAM_TICKET_PREFIX = "nech_rt_";
const STREAM_TICKET_PATTERN = /^nech_rt_[A-Za-z0-9_-]{32,128}$/;

export const EXTERNAL_CONTACT_TOKEN_PREFIX = "nech_ext_";
export const EXTERNAL_CONTACT_TOKEN_PATTERN = /^nech_ext_[A-Za-z0-9_-]{43}$/;
export const INVITATION_TOKEN_PREFIX = "nech_inv_";
export const INVITATION_TOKEN_PATTERN = /^nech_inv_[A-Za-z0-9_-]{43}$/;
export const PARTICIPANT_TOKEN_PREFIX = "nech_pat_";
const PARTICIPANT_TOKEN_PATTERN = /^nech_pat_[A-Za-z0-9_-]{43}$/;

export const MCP_ACCESS_TOKEN_PREFIX = "nech_mcp_";
const MCP_ACCESS_TOKEN_PATTERN = /^nech_mcp_[A-Za-z0-9_-]{43}$/;

export const UPLOAD_ADDRESS_TOKEN_PREFIX = "nech_upl_";
const UPLOAD_ADDRESS_SECRET_LENGTH = UPLOAD_ADDRESS_TOKEN_PREFIX.length + 43;
const UPLOAD_ADDRESS_TOKEN_PATTERN = /^nech_upl_[A-Za-z0-9_-]{65}$/;

export const OAUTH_CODE_PREFIX = "nech_oc_";
export const OAUTH_REFRESH_TOKEN_PREFIX = "nech_mrf_";

export function isStreamTicket(rawToken: string): boolean {
  return rawToken.trim().startsWith(STREAM_TICKET_PREFIX);
}

export function isMcpAccessToken(rawToken: string): boolean {
  return rawToken.trim().startsWith(MCP_ACCESS_TOKEN_PREFIX);
}

export interface GeneratedStreamTicket {
  readonly rawToken: string;
  readonly tokenHash: string;
}

export function generateStreamTicket(): GeneratedStreamTicket {
  const rawToken = `${STREAM_TICKET_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { rawToken, tokenHash: hashBearerToken(rawToken) };
}

export interface GeneratedParticipantToken {
  readonly rawToken: string;
  readonly tokenHash: string;
  readonly tokenHint: string;
}

export type GeneratedToken = GeneratedParticipantToken;
export function generateInvitationToken(): GeneratedToken {
  return generateToken(INVITATION_TOKEN_PREFIX, INVITATION_TOKEN_PATTERN);
}
export function generateExternalContactToken(): GeneratedToken {
  return generateToken(
    EXTERNAL_CONTACT_TOKEN_PREFIX,
    EXTERNAL_CONTACT_TOKEN_PATTERN,
  );
}
export function generateSandboxToken(): GeneratedToken {
  return generateToken("nech_sbx_", /^nech_sbx_[A-Za-z0-9_-]{43}$/);
}
export function generateParticipantToken(): GeneratedParticipantToken {
  return generateToken(PARTICIPANT_TOKEN_PREFIX, PARTICIPANT_TOKEN_PATTERN);
}
function generateToken(prefix: string, pattern: RegExp): GeneratedToken {
  const rawToken = prefix + randomBytes(32).toString("base64url");
  if (!pattern.test(rawToken)) {
    throw new Error("generated token failed format check");
  }
  return {
    rawToken,
    tokenHash: hashBearerToken(rawToken),
    tokenHint: rawToken.slice(-4),
  };
}

export interface UploadAddressTokens {
  readonly make: () => GeneratedToken;
  readonly isMadeHere: (rawToken: string) => boolean;
}

export function createUploadAddressTokens(
  ring?: SecretKeyRing,
): UploadAddressTokens {
  const keys = new Map(
    Array.from(ring?.keys ?? [["local", randomBytes(32)]], ([id, key]) => [
      id,
      Buffer.from(
        hkdfSync("sha256", key, "nech-upload-address", "check-part-v1", 32),
      ),
    ]),
  );
  const activeKey = keys.get(ring?.activeKeyId ?? "local");
  if (activeKey === undefined)
    throw new Error("the active key of the upload addresses is missing");
  const checkPart = (key: Buffer, secretPart: string) =>
    createHmac("sha256", key)
      .update(secretPart, "utf8")
      .digest()
      .subarray(0, 16)
      .toString("base64url");
  return {
    make: () => {
      const secretPart =
        UPLOAD_ADDRESS_TOKEN_PREFIX + randomBytes(32).toString("base64url");
      const rawToken = secretPart + checkPart(activeKey, secretPart);
      return {
        rawToken,
        tokenHash: hashBearerToken(rawToken),
        tokenHint: rawToken.slice(-4),
      };
    },
    isMadeHere: (rawToken) => {
      if (!UPLOAD_ADDRESS_TOKEN_PATTERN.test(rawToken)) return false;
      const secretPart = rawToken.slice(0, UPLOAD_ADDRESS_SECRET_LENGTH);
      const given = Buffer.from(rawToken.slice(UPLOAD_ADDRESS_SECRET_LENGTH));
      return Array.from(keys.values(), (key) =>
        timingSafeEqual(given, Buffer.from(checkPart(key, secretPart))),
      ).includes(true);
    },
  };
}

export function hashBearerToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export async function authenticateHumanJwt(
  verifier: HumanJwtVerifier,
  store: CredentialLookupStore,
  rawJwt: string,
  workspaceId: WorkspaceId,
  now: () => Date = () => new Date(),
): Promise<Result<HumanPrincipal, AuthFailure>> {
  const verified = await verifier.verify(rawJwt, now());
  if (!verified.ok) return verified;
  const userId = verified.value.userId;

  const lookup = await store.lookupHumanParticipant(userId, workspaceId);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined || row.revokedAt !== null) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "human participant is not active" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedParticipant = parseParticipantId(row.participantId);
  const parsedUser = parseUserId(row.userId);
  if (!parsedWorkspace.ok || !parsedParticipant.ok || !parsedUser.ok) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "invalid human lookup row" },
    };
  }
  if (parsedWorkspace.value !== workspaceId || parsedUser.value !== userId) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "workspace or user mismatch" },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "human" as const,
      authMode: "jwt" as const,
      workspaceId: parsedWorkspace.value,
      participantId: parsedParticipant.value,
      userId: parsedUser.value,
      scopes: Object.freeze([...PARTICIPANT_SCOPES]),
      ...(verified.value.verifiedEmail === undefined
        ? {}
        : { verifiedEmail: verified.value.verifiedEmail }),
      ...(verified.value.expiresAt !== undefined
        ? { jwtExpiresAt: verified.value.expiresAt }
        : {}),
    }),
  };
}

export async function verifyHumanJwtSession(
  verifier: HumanJwtVerifier,
  rawJwt: string,
  now: () => Date = () => new Date(),
): Promise<Result<VerifiedHumanJwtClaims, AuthFailure>> {
  return verifier.verify(rawJwt, now());
}

export async function listWorkspacesForHumanJwt(
  verifier: HumanJwtVerifier,
  store: CredentialLookupStore,
  rawJwt: string,
  now: () => Date = () => new Date(),
): Promise<Result<readonly HumanWorkspaceMembership[], AuthFailure>> {
  const verified = await verifier.verify(rawJwt, now());
  if (!verified.ok) return verified;

  const lookup = await store.listHumanWorkspaces(verified.value.userId);
  if (!lookup.ok) return lookup;

  const memberships: HumanWorkspaceMembership[] = [];
  for (const row of lookup.value) {
    const parsedWorkspace = parseWorkspaceId(row.workspaceId);
    const parsedParticipant = parseParticipantId(row.participantId);
    if (
      !parsedWorkspace.ok ||
      !parsedParticipant.ok ||
      row.workspaceSlug.trim() === "" ||
      row.workspaceName.trim() === ""
    ) {
      return {
        ok: false,
        error: {
          _tag: "AuthUnavailable",
          reason: "invalid human workspace lookup row",
        },
      };
    }
    memberships.push({
      workspaceId: parsedWorkspace.value,
      workspaceSlug: row.workspaceSlug,
      workspaceName: row.workspaceName,
      participantId: parsedParticipant.value,
      role: row.role,
    });
  }
  return { ok: true, value: Object.freeze(memberships) };
}

export async function authenticateBearerToken(
  store: CredentialLookupStore,
  rawToken: string,
  expectedWorkspaceId: WorkspaceId,
  now: () => Date = () => new Date(),
): Promise<Result<MachinePrincipal | ExternalContactPrincipal, AuthFailure>> {
  const trimmed = rawToken.trim();
  if (trimmed === "") {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "empty bearer token" },
    };
  }
  if (isStreamTicket(trimmed)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "stream ticket cannot authenticate non-realtime requests",
      },
    };
  }
  if (isMcpAccessToken(trimmed)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "MCP OAuth access token cannot authenticate non-MCP endpoints",
      },
    };
  }
  const missing = {
    ok: false,
    error: { _tag: "Unauthenticated", reason: "credential not found" },
  } as const;
  if (
    trimmed.startsWith(INVITATION_TOKEN_PREFIX) ||
    trimmed.startsWith(UPLOAD_ADDRESS_TOKEN_PREFIX)
  )
    return missing;
  const lookup = await store.lookupCredentialByHash(hashBearerToken(trimmed));
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) return missing;
  const contact = row.principalKind === "external-contact";
  if (row.revokedAt !== null) {
    if (contact) return missing;
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "credential revoked" },
    };
  }
  const instant = now();
  if (row.expiresAt !== null && row.expiresAt.getTime() <= instant.getTime()) {
    if (contact) return missing;
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "credential expired" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedParticipant = parseParticipantId(row.participantId);
  const parsedCredential = parseCredentialId(row.credentialId);
  const parsedScopes = parseScopes(row.scopes);
  if (
    !parsedWorkspace.ok ||
    !parsedParticipant.ok ||
    !parsedCredential.ok ||
    !parsedScopes.ok
  ) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "corrupt credential metadata" },
    };
  }
  if (parsedWorkspace.value !== expectedWorkspaceId) {
    if (contact) return missing;
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "credential workspace mismatch" },
    };
  }

  switch (row.principalKind) {
    case "machine": {
      if (row.connectionId === null) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "machine credential missing connection",
          },
        };
      }
      const parsedConnection = parseConnectionId(row.connectionId);
      if (!parsedConnection.ok) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: parsedConnection.error },
        };
      }
      return {
        ok: true,
        value: sealPrincipal({
          [verifiedAuthority]: true as const,
          kind: "machine" as const,
          workspaceId: parsedWorkspace.value,
          participantId: parsedParticipant.value,
          connectionId: parsedConnection.value,
          credentialId: parsedCredential.value,
          ...(row.sandbox ? { sandbox: row.sandbox } : {}),
          credentialExpiresAt: row.expiresAt,
          scopes: parsedScopes.value,
        }),
      };
    }
    case "external-contact": {
      if (row.contactId === null) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "external contact credential missing contact",
          },
        };
      }
      const parsedContact = parseContactId(row.contactId);
      if (!parsedContact.ok) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: parsedContact.error },
        };
      }
      const charge = await store.consumeContactBudget(
        parsedWorkspace.value,
        parsedContact.value,
        "request",
        instant,
      );
      if (!charge.ok) return charge;
      if (charge.value._tag === "Denied")
        return {
          ok: false,
          error: {
            _tag: "RateLimited",
            retryAfterMs: charge.value.retryAfterMs,
          },
        };
      switch (row.contactStatus) {
        case "pending_approval":
        case "blocked":
          return {
            ok: false,
            error: { _tag: "ContactInactive", status: row.contactStatus },
          };
        case null:
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "missing contact status",
            },
          };
        case "active":
          break;
        default: {
          const unhandled: never = row.contactStatus;
          return unhandled;
        }
      }
      return {
        ok: true,
        value: sealPrincipal({
          [verifiedAuthority]: true as const,
          kind: "external-contact" as const,
          credentialExpiresAt: row.expiresAt,
          workspaceId: parsedWorkspace.value,
          participantId: parsedParticipant.value,
          contactId: parsedContact.value,
          credentialId: parsedCredential.value,
          scopes: parsedScopes.value,
        }),
      };
    }
    default: {
      const unhandled: never = row.principalKind;
      return unhandled;
    }
  }
}

export async function openUploadAddress(
  lookup: UploadAddressLookup,
  rawToken: string,
  graceSeconds: number,
): Promise<Result<OpenedUploadAddress, AuthFailure>> {
  const found = await lookup(hashBearerToken(rawToken), graceSeconds);
  if (!found.ok) return found;
  const row = found.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "upload address not found" },
    };
  }
  const corrupt = {
    ok: false,
    error: { _tag: "AuthUnavailable", reason: "corrupt upload address" },
  } as const;
  const addressId = parseUploadAddressId(row.addressId);
  const workspaceId = parseWorkspaceId(row.workspaceId);
  const conversationId = parseConversationId(row.conversationId);
  const participantId = parseParticipantId(row.participantId);
  const artefactId = parseArtefactId(row.artefactId);
  if (
    !addressId.ok ||
    !workspaceId.ok ||
    !conversationId.ok ||
    !participantId.ok ||
    !artefactId.ok
  )
    return corrupt;
  const principal = uploadAddressOwner(
    row.owner,
    workspaceId.value,
    participantId.value,
  );
  if (principal === undefined) return corrupt;
  return {
    ok: true,
    value: {
      addressId: addressId.value,
      workspaceName: row.workspaceName,
      conversationId: conversationId.value,
      conversationKind: row.conversationKind,
      conversationName: row.conversationName,
      ownerName: row.ownerName,
      ownerKind: row.ownerKind,
      artefactId: artefactId.value,
      title: row.title,
      filename: row.filename,
      declaredMimeType: row.declaredMimeType,
      expiresAt: row.expiresAt,
      state: row.state,
      hasTriesLeft: row.hasTriesLeft,
      appUpload: row.appUpload,
      principal,
    },
  };
}

const ONLY_UPLOADS: readonly ParticipantScope[] = Object.freeze([
  "artefacts:write",
]);

function uploadAddressOwner(
  owner: UploadAddressOwnerRow,
  workspaceId: WorkspaceId,
  participantId: ParticipantId,
): ParticipantPrincipal | undefined {
  const verified = {
    [verifiedAuthority]: true as const,
    workspaceId,
    participantId,
    scopes: ONLY_UPLOADS,
  };
  switch (owner.kind) {
    case "human": {
      const userId = parseUserId(owner.userId);
      return userId.ok
        ? sealPrincipal({
            ...verified,
            kind: "human" as const,
            authMode: "jwt" as const,
            userId: userId.value,
          })
        : undefined;
    }
    case "machine": {
      const connectionId = parseConnectionId(owner.connectionId);
      const credentialId = parseCredentialId(owner.credentialId);
      return connectionId.ok && credentialId.ok
        ? sealPrincipal({
            ...verified,
            kind: "machine" as const,
            connectionId: connectionId.value,
            credentialId: credentialId.value,
            credentialExpiresAt: owner.credentialExpiresAt,
          })
        : undefined;
    }
    case "external-contact": {
      const contactId = parseContactId(owner.contactId);
      const credentialId = parseCredentialId(owner.credentialId);
      return contactId.ok && credentialId.ok
        ? sealPrincipal({
            ...verified,
            kind: "external-contact" as const,
            contactId: contactId.value,
            credentialId: credentialId.value,
            credentialExpiresAt: owner.credentialExpiresAt,
          })
        : undefined;
    }
    default: {
      const unhandled: never = owner;
      return unhandled;
    }
  }
}

export async function authenticateMcpOAuthToken(
  store: CredentialLookupStore,
  rawToken: string,
  expectedResource: string,
  optionalExpectedWorkspaceId?: WorkspaceId,
  now: () => Date = () => new Date(),
): Promise<Result<MachinePrincipal, AuthFailure>> {
  const trimmed = rawToken.trim();
  if (!MCP_ACCESS_TOKEN_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "invalid MCP OAuth token" },
    };
  }
  const lookup = await store.lookupOAuthAccessCredentialByHash(
    hashBearerToken(trimmed),
    expectedResource,
  );
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "MCP OAuth access token invalid, revoked, or expired",
      },
    };
  }
  if (row.oauthResource !== expectedResource) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "MCP OAuth access token audience mismatch",
      },
    };
  }
  if (row.expiresAt.getTime() <= now().getTime()) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "MCP OAuth token expired" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedParticipant = parseParticipantId(row.participantId);
  const parsedConnection = parseConnectionId(row.connectionId);
  const parsedCredential = parseCredentialId(row.credentialId);
  const parsedScopes = parseScopes(row.scopes);
  if (
    !parsedWorkspace.ok ||
    !parsedParticipant.ok ||
    !parsedConnection.ok ||
    !parsedCredential.ok ||
    !parsedScopes.ok
  ) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "corrupt MCP OAuth credential metadata",
      },
    };
  }
  if (
    optionalExpectedWorkspaceId !== undefined &&
    parsedWorkspace.value !== optionalExpectedWorkspaceId
  ) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "credential workspace mismatch" },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "machine" as const,
      workspaceId: parsedWorkspace.value,
      participantId: parsedParticipant.value,
      connectionId: parsedConnection.value,
      credentialId: parsedCredential.value,
      credentialExpiresAt: row.expiresAt,
      scopes: parsedScopes.value,
    }),
  };
}

export async function authenticateStreamTicket(
  store: CredentialLookupStore,
  rawToken: string,
  expectedWorkspaceId: WorkspaceId,
  now: () => Date = () => new Date(),
): Promise<Result<StreamPrincipal, AuthFailure>> {
  const trimmed = rawToken.trim();
  if (!STREAM_TICKET_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "invalid stream ticket" },
    };
  }
  const consumed = await store.consumeStreamTicket(
    hashBearerToken(trimmed),
    expectedWorkspaceId,
  );
  if (!consumed.ok) return consumed;
  const row = consumed.value;
  if (row === undefined) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "stream ticket invalid, expired, or already consumed",
      },
    };
  }
  if (row.streamExpiresAt.getTime() <= now().getTime()) {
    return {
      ok: false,
      error: { _tag: "Unauthenticated", reason: "stream lifetime expired" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedParticipant = parseParticipantId(row.participantId);
  const parsedUser = parseUserId(row.userId);
  if (!parsedWorkspace.ok || !parsedParticipant.ok || !parsedUser.ok) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "corrupt stream ticket row" },
    };
  }
  if (parsedWorkspace.value !== expectedWorkspaceId) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "stream ticket workspace mismatch" },
    };
  }
  let parsedConversation: ConversationId | null = null;
  if (row.conversationId !== null) {
    const conv = parseConversationId(row.conversationId);
    if (!conv.ok) {
      return {
        ok: false,
        error: {
          _tag: "AuthUnavailable",
          reason: "corrupt stream ticket conversation",
        },
      };
    }
    parsedConversation = conv.value;
  }

  const includeOversight = row.includeOversight === true;
  if (includeOversight && parsedConversation !== null) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "corrupt stream ticket oversight scope",
      },
    };
  }

  const principal = sealPrincipal({
    [verifiedAuthority]: true as const,
    kind: "human" as const,
    authMode: "jwt" as const,
    workspaceId: parsedWorkspace.value,
    participantId: parsedParticipant.value,
    userId: parsedUser.value,
    scopes: PARTICIPANT_SCOPES,
    jwtExpiresAt: row.streamExpiresAt,
  });

  return {
    ok: true,
    value: Object.freeze({
      principal,
      conversationId: parsedConversation,
      streamExpiresAt: row.streamExpiresAt,
      includeOversight,
    }),
  };
}

export async function authorizeWorkerOutbox(
  store: CredentialLookupStore,
  workspaceId: WorkspaceId,
  outboxId: OutboxId,
): Promise<Result<DeliveryWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupOutboxForWorker(workspaceId, outboxId);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "outbox row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedOutbox = parseOutboxId(row.outboxId);
  if (!parsedWorkspace.ok || !parsedOutbox.ok) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "invalid outbox lookup row" },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedOutbox.value !== outboxId
  ) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "outbox workspace mismatch" },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "deliver-message" as const,
      outboxId: parsedOutbox.value,
    }),
  };
}

export async function authorizeWorkerApprovalExpiry(
  store: ApprovalLookupStore,
  workspaceId: WorkspaceId,
  approvalId: ApprovalId,
): Promise<Result<ApprovalExpiryWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupApprovalForWorker(workspaceId, approvalId);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "approval row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedApproval = parseApprovalId(row.approvalId);
  if (!parsedWorkspace.ok || !parsedApproval.ok) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "invalid approval lookup row",
      },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedApproval.value !== approvalId
  ) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "approval workspace mismatch" },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "sweep-expired-approvals" as const,
      approvalId: parsedApproval.value,
    }),
  };
}
export async function authorizeWorkerHeldWake(
  store: HeldWakeLookupStore,
  workspaceId: WorkspaceId,
  heldWakeId: HeldWakeId,
): Promise<Result<HeldWakeWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupHeldWakeForWorker(workspaceId, heldWakeId);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "held wake row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedHeldWake = parseHeldWakeId(row.heldWakeId);
  if (!parsedWorkspace.ok || !parsedHeldWake.ok) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "invalid held wake lookup row",
      },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedHeldWake.value !== heldWakeId
  ) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "held wake workspace mismatch" },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "release-held-wakes" as const,
      heldWakeId: parsedHeldWake.value,
    }),
  };
}

export async function authorizeWorkerRequest(
  store: RequestSweepLookupStore,
  workspaceId: WorkspaceId,
  requestId: RequestId,
): Promise<Result<RequestSweepWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupRequestForWorker(workspaceId, requestId);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "request row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedRequest = parseRequestId(row.requestId);
  if (!parsedWorkspace.ok || !parsedRequest.ok) {
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "invalid request lookup row" },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedRequest.value !== requestId
  ) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "request workspace mismatch" },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "sweep-expired-requests" as const,
      requestId: parsedRequest.value,
    }),
  };
}

export async function authorizeWorkerArtefactScan(
  store: ArtefactScanLookupStore,
  workspaceId: WorkspaceId,
  artefactVersionId: ArtefactVersionId,
): Promise<Result<ArtefactScanWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupArtefactVersionForWorker(
    workspaceId,
    artefactVersionId,
  );
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "artefact version row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedVersion = parseArtefactVersionId(row.artefactVersionId);
  if (!parsedWorkspace.ok || !parsedVersion.ok) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "invalid artefact version lookup row",
      },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedVersion.value !== artefactVersionId
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "artefact version workspace mismatch",
      },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "scan-artefact-version" as const,
      artefactVersionId: parsedVersion.value,
    }),
  };
}

export async function authorizeWorkerHandoffExport(
  store: HandoffExportLookupStore,
  workspaceId: WorkspaceId,
  handoffExportId: HandoffExportId,
): Promise<Result<HandoffExportWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupHandoffExportForWorker(
    workspaceId,
    handoffExportId,
  );
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "handoff export row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedExport = parseHandoffExportId(row.handoffExportId);
  if (!parsedWorkspace.ok || !parsedExport.ok) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "invalid handoff export lookup row",
      },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedExport.value !== handoffExportId
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "handoff export workspace mismatch",
      },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "export-handoff-zip" as const,
      handoffExportId: parsedExport.value,
    }),
  };
}

export async function authorizeWorkerKnowledgeExpiry(
  store: KnowledgeExpiryLookupStore,
  workspaceId: WorkspaceId,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<Result<KnowledgeExpiryWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupKnowledgeRequestForWorker(
    workspaceId,
    knowledgeRequestId,
  );
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "knowledge request row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedRequest = parseKnowledgeRequestId(row.knowledgeRequestId);
  if (!parsedWorkspace.ok || !parsedRequest.ok) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "invalid knowledge request lookup row",
      },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedRequest.value !== knowledgeRequestId
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "knowledge request workspace mismatch",
      },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "sweep-expired-knowledge-requests" as const,
      knowledgeRequestId: parsedRequest.value,
    }),
  };
}

export async function authenticateWebhookBinding(
  store: WebhookBindingLookupStore,
  connectionId: ConnectionId,
  provider?: "chatgpt" | "grok",
): Promise<Result<readonly AuthenticatedWebhookCandidate[], AuthFailure>> {
  const lookup = await store.lookupWebhookBinding(connectionId, provider);
  if (!lookup.ok) return lookup;

  const candidates: AuthenticatedWebhookCandidate[] = [];
  for (const row of lookup.value) {
    if (row.provider !== "chatgpt" && row.provider !== "grok") {
      return {
        ok: false,
        error: {
          _tag: "AuthUnavailable",
          reason: "unsupported webhook provider in binding row",
        },
      };
    }
    if (provider !== undefined && row.provider !== provider) {
      return {
        ok: false,
        error: {
          _tag: "AuthUnavailable",
          reason: "webhook provider mismatch in binding row",
        },
      };
    }
    const parsedWorkspace = parseWorkspaceId(row.workspaceId);
    const parsedParticipant = parseParticipantId(row.participantId);
    const parsedConnection = parseConnectionId(row.connectionId);
    const parsedCredential = parseCredentialId(row.credentialId);
    const parsedSecret = parseConnectionSecretId(row.secretId);
    if (
      !parsedWorkspace.ok ||
      !parsedParticipant.ok ||
      !parsedConnection.ok ||
      !parsedCredential.ok ||
      !parsedSecret.ok
    ) {
      return {
        ok: false,
        error: {
          _tag: "AuthUnavailable",
          reason: "corrupt webhook binding identifiers",
        },
      };
    }
    if (parsedConnection.value !== connectionId) {
      return {
        ok: false,
        error: {
          _tag: "AuthUnavailable",
          reason: "webhook binding connection mismatch",
        },
      };
    }
    const principal: MachinePrincipal = sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "machine" as const,
      workspaceId: parsedWorkspace.value,
      participantId: parsedParticipant.value,
      connectionId: parsedConnection.value,
      credentialId: parsedCredential.value,
      credentialExpiresAt: null,
      scopes: Object.freeze(["messages:send"] as const),
    });
    candidates.push(
      Object.freeze({
        provider: row.provider,
        workspaceId: parsedWorkspace.value,
        connectionId: parsedConnection.value,
        secretId: parsedSecret.value,
        keyId: row.keyId,
        iv: row.iv,
        ciphertext: row.ciphertext,
        authTag: row.authTag,
        principal,
      }),
    );
  }
  return { ok: true, value: Object.freeze(candidates) };
}

export interface RlsBinding {
  readonly role: "nech_tenant" | "nech_worker";
  readonly workspaceId: WorkspaceId;
  readonly principalKind: Principal["kind"];
  readonly participantId: string;
  readonly userId: string;
  readonly credentialId: string;
  readonly connectionId: string;
  readonly contactId: string;
  readonly outboxId: string;
  readonly requestId: string;
  readonly artefactVersionId: string;
  readonly handoffExportId: string;
  readonly heldWakeId: string;
  readonly approvalId: string;
  readonly knowledgeRequestId: string;
  readonly adapterDeliveryId: string;
  readonly authMode: string;
}

export function toRlsBinding(principal: Principal): RlsBinding {
  switch (principal.kind) {
    case "human":
      return {
        role: "nech_tenant",
        workspaceId: principal.workspaceId,
        principalKind: "human",
        participantId: principal.participantId,
        userId: principal.userId,
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: principal.authMode === "jwt" ? "supabase-jwt" : "adapter",
      };
    case "machine":
      return {
        role: "nech_tenant",
        workspaceId: principal.workspaceId,
        principalKind: "machine",
        participantId: principal.participantId,
        userId: "",
        credentialId: principal.credentialId,
        connectionId: principal.connectionId,
        contactId: "",
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "participant-token",
      };
    case "external-contact":
      return {
        role: "nech_tenant",
        workspaceId: principal.workspaceId,
        principalKind: "external-contact",
        participantId: principal.participantId,
        userId: "",
        credentialId: principal.credentialId,
        connectionId: "",
        contactId: principal.contactId,
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "external-contact-token",
      };
    case "worker": {
      switch (principal.task) {
        case "deliver-adapter":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: "",
            requestId: "",
            artefactVersionId: "",
            handoffExportId: "",
            heldWakeId: "",
            approvalId: "",
            knowledgeRequestId: "",
            adapterDeliveryId: principal.adapterDeliveryId,
            authMode: "worker-task",
          };
        case "deliver-message":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: principal.outboxId,
            requestId: "",
            artefactVersionId: "",
            handoffExportId: "",
            heldWakeId: "",
            approvalId: "",
            knowledgeRequestId: "",
            adapterDeliveryId: "",
            authMode: "worker-task",
          };
        case "release-held-wakes":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: "",
            requestId: "",
            artefactVersionId: "",
            handoffExportId: "",
            heldWakeId: principal.heldWakeId,
            approvalId: "",
            knowledgeRequestId: "",
            adapterDeliveryId: "",
            authMode: "worker-task",
          };
        case "sweep-expired-approvals":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: "",
            requestId: "",
            artefactVersionId: "",
            handoffExportId: "",
            heldWakeId: "",
            approvalId: principal.approvalId,
            knowledgeRequestId: "",
            adapterDeliveryId: "",
            authMode: "worker-task",
          };
        case "sweep-expired-requests":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: "",
            requestId: principal.requestId,
            artefactVersionId: "",
            handoffExportId: "",
            heldWakeId: "",
            approvalId: "",
            knowledgeRequestId: "",
            adapterDeliveryId: "",
            authMode: "worker-task",
          };
        case "scan-artefact-version":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: "",
            requestId: "",
            artefactVersionId: principal.artefactVersionId,
            handoffExportId: "",
            heldWakeId: "",
            approvalId: "",
            knowledgeRequestId: "",
            adapterDeliveryId: "",
            authMode: "worker-task",
          };
        case "export-handoff-zip":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: "",
            requestId: "",
            artefactVersionId: "",
            handoffExportId: principal.handoffExportId,
            heldWakeId: "",
            approvalId: "",
            knowledgeRequestId: "",
            adapterDeliveryId: "",
            authMode: "worker-task",
          };
        case "sweep-expired-knowledge-requests":
          return {
            role: "nech_worker",
            workspaceId: principal.workspaceId,
            principalKind: "worker",
            participantId: "",
            userId: "",
            credentialId: "",
            connectionId: "",
            contactId: "",
            outboxId: "",
            requestId: "",
            artefactVersionId: "",
            handoffExportId: "",
            heldWakeId: "",
            approvalId: "",
            knowledgeRequestId: principal.knowledgeRequestId,
            adapterDeliveryId: "",
            authMode: "worker-task",
          };
        default: {
          const unhandledTask: never = principal;
          return unhandledTask;
        }
      }
    }
    default: {
      const unhandled: never = principal;
      return unhandled;
    }
  }
}

export type AdapterId = Id<"Adapter">;
export function parseAdapterId(raw: string): Result<AdapterId, string> {
  return parseUuid(raw, "Adapter");
}

export type AdapterBindingId = Id<"AdapterBinding">;
export function parseAdapterBindingId(
  raw: string,
): Result<AdapterBindingId, string> {
  return parseUuid(raw, "AdapterBinding");
}

export type AdapterDeliveryId = Id<"AdapterDelivery">;
export function parseAdapterDeliveryId(
  raw: string,
): Result<AdapterDeliveryId, string> {
  return parseUuid(raw, "AdapterDelivery");
}
export async function authorizeWorkerAdapterDelivery(
  store: AdapterLookupStore,
  workspaceId: WorkspaceId,
  adapterDeliveryId: AdapterDeliveryId,
): Promise<Result<AdapterDeliveryWorkerPrincipal, AuthFailure>> {
  const lookup = await store.lookupAdapterDeliveryForWorker(
    workspaceId,
    adapterDeliveryId,
  );
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "adapter delivery row not found" },
    };
  }
  const parsedWorkspace = parseWorkspaceId(row.workspaceId);
  const parsedRequest = parseAdapterDeliveryId(row.adapterDeliveryId);
  if (!parsedWorkspace.ok || !parsedRequest.ok) {
    return {
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "invalid adapter delivery lookup row",
      },
    };
  }
  if (
    parsedWorkspace.value !== workspaceId ||
    parsedRequest.value !== adapterDeliveryId
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "adapter delivery workspace mismatch",
      },
    };
  }
  return {
    ok: true,
    value: sealPrincipal({
      [verifiedAuthority]: true as const,
      kind: "worker" as const,
      workspaceId: parsedWorkspace.value,
      task: "deliver-adapter" as const,
      adapterDeliveryId: parsedRequest.value,
    }),
  };
}

export interface JwtHumanPrincipal extends HumanPrincipalBase {
  readonly verifiedEmail?: string;
  readonly authMode: "jwt";
}
export interface AdapterHumanPrincipal extends HumanPrincipalBase {
  readonly authMode: "adapter";
  readonly adapterId: AdapterId;
  readonly bindingId: AdapterBindingId;
}
export type HumanPrincipal = JwtHumanPrincipal | AdapterHumanPrincipal;
export interface AdapterDeliveryWorkerPrincipal extends VerifiedWorkspace {
  readonly kind: "worker";
  readonly task: "deliver-adapter";
  readonly adapterDeliveryId: AdapterDeliveryId;
}
export type AdapterSender =
  | { readonly kind: "email"; readonly email: string }
  | { readonly kind: "telegram"; readonly telegramUserId: number };
export interface AdapterSenderRow {
  readonly workspaceId: string;
  readonly participantId: string;
  readonly userId: string;
  readonly bindingId: string;
}
export interface WorkerAdapterDeliveryRow {
  readonly workspaceId: string;
  readonly adapterDeliveryId: string;
}
export interface AdapterLookupStore {
  resolveAdapterSender(
    adapterId: AdapterId,
    sender: AdapterSender,
  ): Promise<Result<AdapterSenderRow | undefined, AuthFailure>>;
  lookupAdapterDeliveryForWorker(
    workspaceId: WorkspaceId,
    id: AdapterDeliveryId,
  ): Promise<Result<WorkerAdapterDeliveryRow | undefined, AuthFailure>>;
}
export async function authenticateAdapterSender(
  store: AdapterLookupStore,
  adapterId: AdapterId,
  sender: AdapterSender,
): Promise<Result<AdapterHumanPrincipal, AuthFailure>> {
  const lookup = await store.resolveAdapterSender(adapterId, sender);
  if (!lookup.ok) return lookup;
  const row = lookup.value;
  if (row === undefined)
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "adapter sender not bound" },
    };
  const workspace = parseWorkspaceId(row.workspaceId),
    participant = parseParticipantId(row.participantId),
    user = parseUserId(row.userId),
    binding = parseAdapterBindingId(row.bindingId);
  if (!workspace.ok || !participant.ok || !user.ok || !binding.ok)
    return {
      ok: false,
      error: { _tag: "AuthUnavailable", reason: "invalid adapter sender row" },
    };
  return {
    ok: true,
    value: sealPrincipal<AdapterHumanPrincipal>({
      [verifiedAuthority]: true,
      kind: "human",
      authMode: "adapter",
      adapterId,
      bindingId: binding.value,
      userId: user.value,
      workspaceId: workspace.value,
      participantId: participant.value,
      scopes: Object.freeze([
        "messages:read",
        "messages:send",
        "approvals:read",
        "approvals:write",
      ] as const),
    }),
  };
}
