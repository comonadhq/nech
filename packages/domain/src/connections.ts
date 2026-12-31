import type { QuotaExceeded } from "./billing";
import {
  PARTICIPANT_SCOPES,
  parseConnectionId,
  parseConnectionSecretId,
  parseConversationId,
  parseCredentialId,
  parseInboundSigningSecret,
  parseParticipantId,
  parseScopes,
  type ContactId,
  type ConnectionId,
  type ConnectionSecretId,
  type ConversationId,
  type CredentialId,
  type ParticipantId,
  type ParticipantScope,
  type SecretPurpose,
  type WorkspaceId,
} from "@nech/auth";
import {
  DeliveryPayloadModeSchema,
  type DeliveryPayloadMode,
} from "./delivery";
import { Data, Effect, Schema } from "effect";
import {
  DestinationRejected,
  MAX_DESTINATION_URL_LENGTH,
  parseDestinationUrl,
  type CanonicalDestinationUrl,
  type DestinationPolicyOptions,
} from "./egress";
import {
  MAX_AGENT_ENROLLMENT_CHANNELS,
  resolveDefaultJoinGeneral,
} from "./member-onboarding";
import { parseStandardWebhookSecret } from "./mcp-events";
import {
  Conflict,
  Forbidden,
  InvalidInput,
  IsoUtcTimestampSchema,
  OutputEncodingFailure,
  RateLimited,
  StorageUnavailable,
  Unauthenticated,
  UuidStringSchema,
} from "./messaging";
import { NonBlankNameSchema } from "./workspaces";

export const DEFAULT_CREDENTIAL_OVERLAP_SECONDS = 86_400;
export const MAX_CREDENTIAL_OVERLAP_SECONDS = 604_800;

export class ConnectionUnavailable extends Data.TaggedError(
  "ConnectionUnavailable",
)<{
  readonly reason: string;
}> {}

export class CredentialUnavailable extends Data.TaggedError(
  "CredentialUnavailable",
)<{
  readonly reason: string;
}> {}

export class SecretUnavailable extends Data.TaggedError("SecretUnavailable")<{
  readonly reason: string;
}> {}

export const ConnectionTransportSchema = Schema.Literals([
  "mcp",
  "webhook",
  "rest",
  "a2a",
]);
export const ConnectionStatusSchema = Schema.Literals(["active", "revoked"]);
export const ConnectionParticipantKindSchema = Schema.Literals([
  "agent",
  "service",
]);
export const ConnectionSummaryParticipantKindSchema = Schema.Literals([
  "external_contact",
  "agent",
  "service",
]);
export const SecretPurposeSchema = Schema.Literals([
  "inbound_verify",
  "outbound_sign",
]);
export const ParticipantScopeSchema = Schema.Literals([...PARTICIPANT_SCOPES]);

export const ProviderSlugSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(64),
  Schema.isPattern(/^\s*[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\s*$/, {
    toJsonSchema: () => ({
      pattern: "^\\s*[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\\s*$",
    }),
  }),
);

const DestinationUrlInputSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_DESTINATION_URL_LENGTH),
);

const RevokeReasonSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(240),
  Schema.isPattern(/^\s*\S[\s\S]*$/, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const OverlapSecondsSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_CREDENTIAL_OVERLAP_SECONDS),
);

const InboundSecretInputSchema = Schema.String.check(
  Schema.isMinLength(16),
  Schema.isMaxLength(1024),
);

const AgentChannelIdsInputSchema = Schema.Array(UuidStringSchema).check(
  Schema.isMaxLength(MAX_AGENT_ENROLLMENT_CHANNELS * 4),
  Schema.makeFilter(
    (ids: readonly string[]) =>
      new Set(ids.map((id) => id.toLowerCase())).size <=
      MAX_AGENT_ENROLLMENT_CHANNELS,
    {
      description: `at most ${MAX_AGENT_ENROLLMENT_CHANNELS} deduplicated channelIds`,
      toJsonSchema: () => ({}),
    },
  ),
);

export const CreateConnectionInputSchema = Schema.Struct({
  participantId: Schema.optionalKey(UuidStringSchema),
  displayName: Schema.optionalKey(NonBlankNameSchema),
  participantKind: Schema.optionalKey(ConnectionParticipantKindSchema),
  deliveryPayloadMode: Schema.optionalKey(DeliveryPayloadModeSchema),
  transport: ConnectionTransportSchema,
  provider: ProviderSlugSchema,
  destinationUrl: Schema.optionalKey(Schema.NullOr(DestinationUrlInputSchema)),
  joinGeneral: Schema.optionalKey(Schema.Boolean),
  channelIds: Schema.optionalKey(AgentChannelIdsInputSchema),
});

export const CreateConnectionResponseSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  participantId: UuidStringSchema,
  participantDisplayName: NonBlankNameSchema,
  participantKind: ConnectionSummaryParticipantKindSchema,
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  contactId: Schema.optionalKey(Schema.NullOr(UuidStringSchema)),
  payloadMode: Schema.optionalKey(DeliveryPayloadModeSchema),
  transport: ConnectionTransportSchema,
  provider: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  status: ConnectionStatusSchema,
  destinationUrl: Schema.NullOr(DestinationUrlInputSchema),
  enrolledChannelIds: Schema.optionalKey(Schema.Array(UuidStringSchema)),
  createdAt: IsoUtcTimestampSchema,
});

export const ListConnectionsInputSchema = Schema.Struct({});

export const ConnectionSummaryWireSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  participantId: UuidStringSchema,
  participantDisplayName: NonBlankNameSchema,
  participantKind: ConnectionSummaryParticipantKindSchema,
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  contactId: Schema.optionalKey(Schema.NullOr(UuidStringSchema)),
  payloadMode: Schema.optionalKey(DeliveryPayloadModeSchema),
  transport: ConnectionTransportSchema,
  provider: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  status: ConnectionStatusSchema,
  destinationUrl: Schema.NullOr(DestinationUrlInputSchema),
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokeReason: Schema.NullOr(Schema.String.check(Schema.isMaxLength(240))),
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  activeInboundSecretCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  activeOutboundSecretCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const ListConnectionsResponseSchema = Schema.Struct({
  connections: Schema.Array(ConnectionSummaryWireSchema),
});

export const UpdateConnectionInputSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  deliveryPayloadMode: Schema.optionalKey(DeliveryPayloadModeSchema),
  destinationUrl: Schema.optionalKey(Schema.NullOr(DestinationUrlInputSchema)),
  provider: Schema.optionalKey(ProviderSlugSchema),
});

export const UpdateConnectionResponseSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  provider: Schema.optionalKey(ProviderSlugSchema),
  destinationUrl: Schema.NullOr(DestinationUrlInputSchema),
  updatedAt: IsoUtcTimestampSchema,
});

export const RevokeConnectionInputSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  reason: Schema.optionalKey(RevokeReasonSchema),
});

export const RevokeConnectionResponseSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  revokedAt: IsoUtcTimestampSchema,
});

export const SANDBOX_ALLOWED_SCOPES = [
  "messages:read",
  "messages:send",
  "requests:read",
  "requests:write",
  "artefacts:read",
  "artefacts:write",
  "knowledge:read",
  "knowledge:write",
  "memory:read",
  "memory:write",
] as const satisfies readonly ParticipantScope[];

const sandboxLabel = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(80),
);
const sandboxFields = {
  credentialId: UuidStringSchema,
  connectionId: UuidStringSchema,
  participantId: UuidStringSchema,
  label: Schema.NullOr(sandboxLabel),
  scopes: Schema.Array(Schema.String),
  allowedConversationIds: Schema.Array(UuidStringSchema),
  expiresAt: IsoUtcTimestampSchema,
  createdAt: IsoUtcTimestampSchema,
};
export const CreateSandboxTokenInputSchema = Schema.Struct({
  connectionId: Schema.optionalKey(UuidStringSchema),
  allowedConversationIds: Schema.Array(UuidStringSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(20),
  ),
  scopes: Schema.Array(Schema.Literals(SANDBOX_ALLOWED_SCOPES)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10),
  ),
  ttlSeconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(300),
      Schema.isLessThanOrEqualTo(86400),
    ),
  ),
  label: Schema.optionalKey(sandboxLabel),
});
export const CreateSandboxTokenResponseSchema = Schema.Struct({
  ...sandboxFields,
  token: Schema.String,
  tokenPrefix: Schema.Literal("nech_sbx_"),
});
export const ListSandboxTokensInputSchema = Schema.Struct({
  connectionId: Schema.optionalKey(UuidStringSchema),
  includeInactive: Schema.optionalKey(Schema.Boolean),
});
export const ListSandboxTokensResponseSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      ...sandboxFields,
      revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
      active: Schema.Boolean,
    }),
  ),
});
export const RevokeSandboxTokenInputSchema = Schema.Struct({
  credentialId: UuidStringSchema,
});
export const RevokeSandboxTokenResponseSchema = Schema.Struct({
  credentialId: UuidStringSchema,
});
export const IssueCredentialInputSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  scopes: Schema.NonEmptyArray(ParticipantScopeSchema).check(
    Schema.isMaxLength(PARTICIPANT_SCOPES.length),
  ),
  expiresAt: Schema.optionalKey(Schema.NullOr(IsoUtcTimestampSchema)),
});

export const IssueCredentialResponseSchema = Schema.Struct({
  credentialId: UuidStringSchema,
  connectionId: UuidStringSchema,
  participantId: UuidStringSchema,
  tokenPrefix: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(32),
  ),
  tokenHint: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  rawToken: Schema.String.check(
    Schema.isMinLength(16),
    Schema.isMaxLength(128),
  ),
  scopes: Schema.Array(ParticipantScopeSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(PARTICIPANT_SCOPES.length),
  ),
  expiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
});

export const ListConnectionCredentialsInputSchema = Schema.Struct({
  connectionId: UuidStringSchema,
});

export const CredentialSummaryWireSchema = Schema.Struct({
  credentialId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  connectionId: UuidStringSchema,
  participantId: UuidStringSchema,
  tokenPrefix: Schema.NullOr(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  ),
  tokenHint: Schema.NullOr(
    Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  ),
  scopes: Schema.Array(ParticipantScopeSchema).check(
    Schema.isMaxLength(PARTICIPANT_SCOPES.length),
  ),
  rotatedFromCredentialId: Schema.NullOr(UuidStringSchema),
  rotatedAt: Schema.NullOr(IsoUtcTimestampSchema),
  expiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokeReason: Schema.NullOr(Schema.String.check(Schema.isMaxLength(240))),
  createdAt: IsoUtcTimestampSchema,
});

export const ListConnectionCredentialsResponseSchema = Schema.Struct({
  credentials: Schema.Array(CredentialSummaryWireSchema),
});

export const ListConnectionApprovalsInputSchema = Schema.Struct({});

export const ConnectionApprovalWireSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  participantId: UuidStringSchema,
  participantDisplayName: NonBlankNameSchema,
  provider: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  clientName: Schema.String.check(Schema.isMinLength(1)),
  clientIdUri: Schema.NullOr(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
  ),
  redirectUri: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(2048),
  ),
  scopes: Schema.Array(ParticipantScopeSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(PARTICIPANT_SCOPES.length),
  ),
  approvedAt: IsoUtcTimestampSchema,
  signedInAt: Schema.NullOr(IsoUtcTimestampSchema),
  codeExpiresAt: IsoUtcTimestampSchema,
});

export const ListConnectionApprovalsResponseSchema = Schema.Struct({
  approvals: Schema.Array(ConnectionApprovalWireSchema),
  observedAt: IsoUtcTimestampSchema,
});

export const RotateCredentialInputSchema = Schema.Struct({
  credentialId: UuidStringSchema,
  overlapSeconds: Schema.optionalKey(OverlapSecondsSchema),
});

export const RotateCredentialResponseSchema = Schema.Struct({
  newCredentialId: UuidStringSchema,
  oldCredentialId: UuidStringSchema,
  connectionId: UuidStringSchema,
  participantId: UuidStringSchema,
  tokenPrefix: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(32),
  ),
  tokenHint: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  rawToken: Schema.String.check(
    Schema.isMinLength(16),
    Schema.isMaxLength(128),
  ),
  scopes: Schema.Array(ParticipantScopeSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(PARTICIPANT_SCOPES.length),
  ),
  oldExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  oldRevokedAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
});

export const RevokeCredentialInputSchema = Schema.Struct({
  credentialId: UuidStringSchema,
  reason: Schema.optionalKey(RevokeReasonSchema),
});

export const RevokeCredentialResponseSchema = Schema.Struct({
  credentialId: UuidStringSchema,
  revokedAt: IsoUtcTimestampSchema,
});

export const SetSigningSecretInputSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  purpose: SecretPurposeSchema,
  secret: Schema.optionalKey(InboundSecretInputSchema),
  overlapSeconds: Schema.optionalKey(OverlapSecondsSchema),
});

export const SetSigningSecretResponseSchema = Schema.Struct({
  secretId: UuidStringSchema,
  connectionId: UuidStringSchema,
  purpose: SecretPurposeSchema,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  keyId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  previousSecretId: Schema.NullOr(UuidStringSchema),
  previousNotAfter: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
  signingSecret: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(1024)),
  ),
});

export const RevokeSigningSecretInputSchema = Schema.Struct({
  secretId: UuidStringSchema,
});

export const RevokeSigningSecretResponseSchema = Schema.Struct({
  secretId: UuidStringSchema,
  revokedAt: IsoUtcTimestampSchema,
});

export const SigningSecretStatusSchema = Schema.Literals([
  "active",
  "overlapping",
  "expired",
  "revoked",
]);

export const ListSigningSecretsInputSchema = Schema.Struct({
  connectionId: UuidStringSchema,
});

export const SigningSecretMetadataWireSchema = Schema.Struct({
  secretId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  connectionId: UuidStringSchema,
  purpose: SecretPurposeSchema,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  status: SigningSecretStatusSchema,
  expiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
});

export const ListSigningSecretsResponseSchema = Schema.Struct({
  secrets: Schema.Array(SigningSecretMetadataWireSchema),
});

export type CreateConnectionInput = Schema.Schema.Type<
  typeof CreateConnectionInputSchema
>;
export type CreateConnectionResponse = Schema.Schema.Type<
  typeof CreateConnectionResponseSchema
>;
export type ListConnectionsInput = Schema.Schema.Type<
  typeof ListConnectionsInputSchema
>;
export type ListConnectionsResponse = Schema.Schema.Type<
  typeof ListConnectionsResponseSchema
>;
export type UpdateConnectionInput = Schema.Schema.Type<
  typeof UpdateConnectionInputSchema
>;
export type UpdateConnectionResponse = Schema.Schema.Type<
  typeof UpdateConnectionResponseSchema
>;
export type RevokeConnectionInput = Schema.Schema.Type<
  typeof RevokeConnectionInputSchema
>;
export type RevokeConnectionResponse = Schema.Schema.Type<
  typeof RevokeConnectionResponseSchema
>;
export type IssueCredentialInput = Schema.Schema.Type<
  typeof IssueCredentialInputSchema
>;
export type IssueCredentialResponse = Schema.Schema.Type<
  typeof IssueCredentialResponseSchema
>;
export type ListConnectionCredentialsInput = Schema.Schema.Type<
  typeof ListConnectionCredentialsInputSchema
>;
export type ListConnectionCredentialsResponse = Schema.Schema.Type<
  typeof ListConnectionCredentialsResponseSchema
>;
export type ListConnectionApprovalsInput = Schema.Schema.Type<
  typeof ListConnectionApprovalsInputSchema
>;
export type ListConnectionApprovalsResponse = Schema.Schema.Type<
  typeof ListConnectionApprovalsResponseSchema
>;
export type RotateCredentialInput = Schema.Schema.Type<
  typeof RotateCredentialInputSchema
>;
export type RotateCredentialResponse = Schema.Schema.Type<
  typeof RotateCredentialResponseSchema
>;
export type RevokeCredentialInput = Schema.Schema.Type<
  typeof RevokeCredentialInputSchema
>;
export type RevokeCredentialResponse = Schema.Schema.Type<
  typeof RevokeCredentialResponseSchema
>;
export type SetSigningSecretInput = Schema.Schema.Type<
  typeof SetSigningSecretInputSchema
>;
export type SetSigningSecretResponse = Schema.Schema.Type<
  typeof SetSigningSecretResponseSchema
>;
export type RevokeSigningSecretInput = Schema.Schema.Type<
  typeof RevokeSigningSecretInputSchema
>;
export type RevokeSigningSecretResponse = Schema.Schema.Type<
  typeof RevokeSigningSecretResponseSchema
>;
export type SigningSecretStatus = Schema.Schema.Type<
  typeof SigningSecretStatusSchema
>;
export type ListSigningSecretsInput = Schema.Schema.Type<
  typeof ListSigningSecretsInputSchema
>;
export type SigningSecretMetadataWire = Schema.Schema.Type<
  typeof SigningSecretMetadataWireSchema
>;
export type ListSigningSecretsResponse = Schema.Schema.Type<
  typeof ListSigningSecretsResponseSchema
>;

export interface ListSigningSecretsCommand {
  readonly connectionId: ConnectionId;
}

export interface SigningSecretMetadataSnapshot {
  readonly secretId: ConnectionSecretId;
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly purpose: SecretPurpose;
  readonly version: number;
  readonly status: SigningSecretStatus;
  readonly expiresAt: Date | null;
  readonly createdAt: Date;
  readonly revokedAt: Date | null;
}

export type ConnectionTransport = "mcp" | "webhook" | "rest" | "a2a";
export type ConnectionStatus = "active" | "revoked";
export type ConnectionSummaryParticipantKind = Schema.Schema.Type<
  typeof ConnectionSummaryParticipantKindSchema
>;
export type ConnectionParticipantKind = Schema.Schema.Type<
  typeof ConnectionParticipantKindSchema
>;

export type CreateConnectionCommandParticipant =
  | {
      readonly mode: "create";
      readonly displayName: string;
      readonly participantKind: ConnectionParticipantKind;
    }
  | {
      readonly mode: "existing";
      readonly participantId: ParticipantId;
    };

export interface CreateConnectionCommand {
  readonly deliveryPayloadMode?: DeliveryPayloadMode | undefined;
  readonly participant: CreateConnectionCommandParticipant;
  readonly transport: ConnectionTransport;
  readonly provider: string;
  readonly destination: CanonicalDestinationUrl | null;
  readonly joinGeneral: boolean;
  readonly channelIds: readonly ConversationId[];
}

export interface SetPayloadModeCommand {
  readonly connectionId: ConnectionId;
  readonly payloadMode: DeliveryPayloadMode;
}
export interface UpdateConnectionProviderCommand {
  readonly connectionId: ConnectionId;
  readonly provider: string;
}
export interface UpdateConnectionCommand {
  readonly connectionId: ConnectionId;
  readonly deliveryPayloadMode?: DeliveryPayloadMode | undefined;
  readonly destination: CanonicalDestinationUrl | null | undefined;
  readonly provider?: string | undefined;
}

export interface RevokeConnectionCommand {
  readonly connectionId: ConnectionId;
  readonly reason?: string | undefined;
}

export interface IssueCredentialCommand {
  readonly connectionId: ConnectionId;
  readonly scopes: readonly [ParticipantScope, ...ParticipantScope[]];
  readonly expiresAt: Date | null;
}

export interface ListConnectionCredentialsCommand {
  readonly connectionId: ConnectionId;
}

export interface RotateCredentialCommand {
  readonly credentialId: CredentialId;
  readonly overlapSeconds: number;
}

export interface RevokeCredentialCommand {
  readonly credentialId: CredentialId;
  readonly reason?: string | undefined;
}

export type SetSigningSecretCommand =
  | {
      readonly connectionId: ConnectionId;
      readonly purpose: "inbound_verify";
      readonly secret: string;
      readonly overlapSeconds: number;
    }
  | {
      readonly connectionId: ConnectionId;
      readonly purpose: "outbound_sign";
      readonly secret?: string | undefined;
      readonly overlapSeconds: number;
    };

export interface RevokeSigningSecretCommand {
  readonly secretId: ConnectionSecretId;
}

export interface CreatedConnectionSnapshot {
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly participantId: ParticipantId;
  readonly participantDisplayName: string;
  readonly participantKind: ConnectionSummaryParticipantKind;
  readonly ownerParticipantId: ParticipantId | null;
  readonly contactId: ContactId | null;
  readonly payloadMode: DeliveryPayloadMode;
  readonly transport: ConnectionTransport;
  readonly provider: string;
  readonly status: ConnectionStatus;
  readonly destinationUrl: string | null;
  readonly enrolledChannelIds?: readonly ConversationId[] | undefined;
  readonly createdAt: Date;
}

export interface ConnectionSummarySnapshot {
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly participantId: ParticipantId;
  readonly participantDisplayName: string;
  readonly participantKind: ConnectionSummaryParticipantKind;
  readonly ownerParticipantId: ParticipantId | null;
  readonly contactId: ContactId | null;
  readonly payloadMode: DeliveryPayloadMode;
  readonly transport: ConnectionTransport;
  readonly provider: string;
  readonly status: ConnectionStatus;
  readonly destinationUrl: string | null;
  readonly revokedAt: Date | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly activeInboundSecretCount: number;
  readonly activeOutboundSecretCount: number;
}

export interface UpdatedConnectionSnapshot {
  readonly connectionId: ConnectionId;
  readonly provider?: string | undefined;
  readonly destinationUrl: string | null;
  readonly updatedAt: Date;
}

export interface RevokedConnectionSnapshot {
  readonly connectionId: ConnectionId;
  readonly revokedAt: Date;
}

export interface IssuedCredentialSnapshot {
  readonly credentialId: CredentialId;
  readonly connectionId: ConnectionId;
  readonly participantId: ParticipantId;
  readonly tokenPrefix: string;
  readonly tokenHint: string;
  readonly rawToken: string;
  readonly scopes: readonly ParticipantScope[];
  readonly expiresAt: Date | null;
  readonly createdAt: Date;
}

export interface CredentialSummarySnapshot {
  readonly credentialId: CredentialId;
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly participantId: ParticipantId;
  readonly tokenPrefix: string | null;
  readonly tokenHint: string | null;
  readonly scopes: readonly ParticipantScope[];
  readonly rotatedFromCredentialId: CredentialId | null;
  readonly rotatedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
}

export interface ConnectionApprovalSnapshot {
  readonly connectionId: ConnectionId;
  readonly participantId: ParticipantId;
  readonly participantDisplayName: string;
  readonly provider: string;
  readonly clientName: string;
  readonly clientIdUri: string | null;
  readonly redirectUri: string;
  readonly scopes: readonly ParticipantScope[];
  readonly approvedAt: Date;
  readonly signedInAt: Date | null;
  readonly codeExpiresAt: Date;
}

export interface ConnectionApprovalsSnapshot {
  readonly approvals: readonly ConnectionApprovalSnapshot[];
  readonly observedAt: Date;
}

export interface RotatedCredentialSnapshot {
  readonly newCredentialId: CredentialId;
  readonly oldCredentialId: CredentialId;
  readonly connectionId: ConnectionId;
  readonly participantId: ParticipantId;
  readonly tokenPrefix: string;
  readonly tokenHint: string;
  readonly rawToken: string;
  readonly scopes: readonly ParticipantScope[];
  readonly oldExpiresAt: Date | null;
  readonly oldRevokedAt: Date | null;
  readonly createdAt: Date;
}

export interface RevokedCredentialSnapshot {
  readonly credentialId: CredentialId;
  readonly revokedAt: Date;
}

export interface SetSigningSecretSnapshot {
  readonly secretId: ConnectionSecretId;
  readonly connectionId: ConnectionId;
  readonly purpose: SecretPurpose;
  readonly version: number;
  readonly keyId: string;
  readonly previousSecretId: ConnectionSecretId | null;
  readonly previousNotAfter: Date | null;
  readonly createdAt: Date;
  readonly signingSecret?: string;
}

export interface RevokedSigningSecretSnapshot {
  readonly secretId: ConnectionSecretId;
  readonly revokedAt: Date;
}

export class ContactWebhookManagedByContact extends Data.TaggedError(
  "ContactWebhookManagedByContact",
)<{ readonly reason: string }> {}
export type ConnectionAdminDomainFailure =
  | QuotaExceeded
  | ContactWebhookManagedByContact
  | Unauthenticated
  | Forbidden
  | InvalidInput
  | DestinationRejected
  | ConnectionUnavailable
  | CredentialUnavailable
  | SecretUnavailable
  | Conflict
  | RateLimited
  | StorageUnavailable
  | OutputEncodingFailure;

export function parseCreateConnectionCommand(
  input: CreateConnectionInput,
  options?: DestinationPolicyOptions,
): Effect.Effect<CreateConnectionCommand, InvalidInput | DestinationRejected> {
  return Effect.suspend<
    CreateConnectionCommand,
    InvalidInput | DestinationRejected,
    never
  >(() => {
    let participant: CreateConnectionCommandParticipant;
    if (input.participantId !== undefined) {
      if (
        input.displayName !== undefined ||
        input.participantKind !== undefined
      ) {
        return Effect.fail(
          new InvalidInput({
            reason:
              "provide either participantId or displayName plus participantKind, not both",
            issues: [
              "participantId cannot be combined with displayName or participantKind",
            ],
          }),
        );
      }
      const parsedParticipant = parseParticipantId(input.participantId);
      if (!parsedParticipant.ok) {
        return Effect.fail(
          new InvalidInput({
            reason: parsedParticipant.error,
            issues: [parsedParticipant.error],
          }),
        );
      }
      participant = {
        mode: "existing",
        participantId: parsedParticipant.value,
      };
    } else {
      const displayName = input.displayName?.trim();
      const participantKind = input.participantKind;
      if (
        displayName === undefined ||
        displayName.length === 0 ||
        participantKind === undefined
      ) {
        return Effect.fail(
          new InvalidInput({
            reason:
              "displayName and participantKind are required when participantId is omitted",
            issues: ["missing displayName or participantKind"],
          }),
        );
      }
      participant = {
        mode: "create",
        displayName,
        participantKind,
      };
    }

    let destination: CanonicalDestinationUrl | null = null;
    if (input.destinationUrl !== undefined && input.destinationUrl !== null) {
      const parsedDest = parseDestinationUrl(input.destinationUrl, options);
      if (!parsedDest.ok) {
        return Effect.fail(parsedDest.error);
      }
      destination = parsedDest.value;
    }

    const dedupChannels: ConversationId[] = [];
    const seenChannels = new Set<string>();
    for (const rawChannelId of input.channelIds ?? []) {
      const parsedChannel = parseConversationId(rawChannelId);
      if (!parsedChannel.ok) {
        return Effect.fail(
          new InvalidInput({
            reason: parsedChannel.error,
            issues: [parsedChannel.error],
          }),
        );
      }
      const key = parsedChannel.value.toLowerCase();
      if (!seenChannels.has(key)) {
        seenChannels.add(key);
        dedupChannels.push(parsedChannel.value);
      }
    }
    if (dedupChannels.length > MAX_AGENT_ENROLLMENT_CHANNELS) {
      return Effect.fail(
        new InvalidInput({
          reason: `channelIds must contain at most ${MAX_AGENT_ENROLLMENT_CHANNELS} deduplicated channels`,
          issues: ["channelIds limit exceeded"],
        }),
      );
    }

    const joinGeneral = resolveDefaultJoinGeneral(
      participant.mode,
      participant.mode === "create" ? participant.participantKind : "agent",
      input.joinGeneral,
    );

    return Effect.succeed({
      participant,
      deliveryPayloadMode: input.deliveryPayloadMode,
      transport: input.transport,
      provider: input.provider.trim().toLowerCase(),
      destination,
      joinGeneral,
      channelIds: dedupChannels,
    });
  });
}

export function parseUpdateConnectionCommand(
  input: UpdateConnectionInput,
  options?: DestinationPolicyOptions,
): Effect.Effect<UpdateConnectionCommand, InvalidInput | DestinationRejected> {
  return Effect.suspend<
    UpdateConnectionCommand,
    InvalidInput | DestinationRejected,
    never
  >(() => {
    const parsedConn = parseConnectionId(input.connectionId);
    if (!parsedConn.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedConn.error,
          issues: [parsedConn.error],
        }),
      );
    }
    let provider: string | undefined;
    if (input.provider !== undefined) {
      const normalized = input.provider.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(normalized)) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid connection provider slug",
            issues: ["invalid provider slug"],
          }),
        );
      }
      provider = normalized;
    }

    if (input.destinationUrl === undefined) {
      if (input.deliveryPayloadMode === undefined && provider === undefined) {
        return Effect.fail(
          new InvalidInput({
            reason: "no connection changes",
            issues: ["provide a destination, payload mode, or provider"],
          }),
        );
      }
      return Effect.succeed({
        connectionId: parsedConn.value,
        destination: undefined,
        deliveryPayloadMode: input.deliveryPayloadMode,
        provider,
      });
    }
    let destination: CanonicalDestinationUrl | null = null;
    if (input.destinationUrl !== null) {
      const parsedDest = parseDestinationUrl(input.destinationUrl, options);
      if (!parsedDest.ok) {
        return Effect.fail(parsedDest.error);
      }
      destination = parsedDest.value;
    }
    return Effect.succeed({
      connectionId: parsedConn.value,
      deliveryPayloadMode: input.deliveryPayloadMode,
      destination,
      provider,
    });
  });
}

export function parseRevokeConnectionCommand(
  input: RevokeConnectionInput,
): Effect.Effect<RevokeConnectionCommand, InvalidInput> {
  return Effect.suspend(() => {
    const parsedConn = parseConnectionId(input.connectionId);
    if (!parsedConn.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedConn.error,
          issues: [parsedConn.error],
        }),
      );
    }
    const trimmedReason = input.reason?.trim();
    return Effect.succeed({
      connectionId: parsedConn.value,
      ...(trimmedReason !== undefined && trimmedReason.length > 0
        ? { reason: trimmedReason }
        : {}),
    });
  });
}

export function parseIssueCredentialCommand(
  input: IssueCredentialInput,
): Effect.Effect<IssueCredentialCommand, InvalidInput> {
  return Effect.suspend(() => {
    const parsedConn = parseConnectionId(input.connectionId);
    if (!parsedConn.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedConn.error,
          issues: [parsedConn.error],
        }),
      );
    }
    const parsedScopes = parseScopes(input.scopes);
    if (
      !parsedScopes.ok ||
      parsedScopes.value.length === 0 ||
      parsedScopes.value.length !== input.scopes.length
    ) {
      return Effect.fail(
        new InvalidInput({
          reason: `scopes must contain 1 to ${PARTICIPANT_SCOPES.length} unique participant scopes`,
          issues: ["invalid or duplicate scopes"],
        }),
      );
    }
    const [firstScope, ...restScopes] = parsedScopes.value;
    if (firstScope === undefined) {
      return Effect.fail(
        new InvalidInput({
          reason: "at least one scope is required",
          issues: ["scopes must not be empty"],
        }),
      );
    }
    let expiresAt: Date | null = null;
    if (input.expiresAt !== undefined && input.expiresAt !== null) {
      const parsedDate = new Date(input.expiresAt);
      if (Number.isNaN(parsedDate.getTime())) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid expiresAt timestamp",
            issues: ["invalid expiresAt timestamp"],
          }),
        );
      }
      expiresAt = parsedDate;
    }
    return Effect.succeed({
      connectionId: parsedConn.value,
      scopes: [firstScope, ...restScopes],
      expiresAt,
    });
  });
}

export function parseListConnectionCredentialsCommand(
  input: ListConnectionCredentialsInput,
): Effect.Effect<ListConnectionCredentialsCommand, InvalidInput> {
  return Effect.suspend(() => {
    const parsedConn = parseConnectionId(input.connectionId);
    if (!parsedConn.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedConn.error,
          issues: [parsedConn.error],
        }),
      );
    }
    return Effect.succeed({ connectionId: parsedConn.value });
  });
}

export function parseRotateCredentialCommand(
  input: RotateCredentialInput,
): Effect.Effect<RotateCredentialCommand, InvalidInput> {
  return Effect.suspend(() => {
    const parsedCred = parseCredentialId(input.credentialId);
    if (!parsedCred.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedCred.error,
          issues: [parsedCred.error],
        }),
      );
    }
    const overlapSeconds =
      input.overlapSeconds ?? DEFAULT_CREDENTIAL_OVERLAP_SECONDS;
    if (
      !Number.isInteger(overlapSeconds) ||
      overlapSeconds < 0 ||
      overlapSeconds > MAX_CREDENTIAL_OVERLAP_SECONDS
    ) {
      return Effect.fail(
        new InvalidInput({
          reason: `overlapSeconds must be between 0 and ${MAX_CREDENTIAL_OVERLAP_SECONDS}`,
          issues: ["overlapSeconds out of bounds"],
        }),
      );
    }
    return Effect.succeed({
      credentialId: parsedCred.value,
      overlapSeconds,
    });
  });
}

export function parseRevokeCredentialCommand(
  input: RevokeCredentialInput,
): Effect.Effect<RevokeCredentialCommand, InvalidInput> {
  return Effect.suspend(() => {
    const parsedCred = parseCredentialId(input.credentialId);
    if (!parsedCred.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedCred.error,
          issues: [parsedCred.error],
        }),
      );
    }
    const trimmedReason = input.reason?.trim();
    return Effect.succeed({
      credentialId: parsedCred.value,
      ...(trimmedReason !== undefined && trimmedReason.length > 0
        ? { reason: trimmedReason }
        : {}),
    });
  });
}

export function parseSetSigningSecretCommand(
  input: SetSigningSecretInput,
): Effect.Effect<SetSigningSecretCommand, InvalidInput> {
  return Effect.suspend<SetSigningSecretCommand, InvalidInput, never>(() => {
    const parsedConn = parseConnectionId(input.connectionId);
    if (!parsedConn.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedConn.error,
          issues: [parsedConn.error],
        }),
      );
    }
    const overlapSeconds =
      input.overlapSeconds ?? DEFAULT_CREDENTIAL_OVERLAP_SECONDS;
    if (
      !Number.isInteger(overlapSeconds) ||
      overlapSeconds < 0 ||
      overlapSeconds > MAX_CREDENTIAL_OVERLAP_SECONDS
    ) {
      return Effect.fail(
        new InvalidInput({
          reason: `overlapSeconds must be between 0 and ${MAX_CREDENTIAL_OVERLAP_SECONDS}`,
          issues: ["overlapSeconds out of bounds"],
        }),
      );
    }
    switch (input.purpose) {
      case "inbound_verify": {
        if (input.secret === undefined) {
          return Effect.fail(
            new InvalidInput({
              reason: "secret is required when purpose is inbound_verify",
              issues: ["missing secret for inbound_verify"],
            }),
          );
        }
        const checked = parseInboundSigningSecret(input.secret);
        if (!checked.ok) {
          return Effect.fail(
            new InvalidInput({
              reason: checked.error,
              issues: [checked.error],
            }),
          );
        }
        return Effect.succeed({
          connectionId: parsedConn.value,
          purpose: "inbound_verify" as const,
          secret: input.secret,
          overlapSeconds,
        });
      }
      case "outbound_sign": {
        if (input.secret !== undefined) {
          const checked = parseStandardWebhookSecret(input.secret);
          if (!checked.ok) {
            return Effect.fail(
              new InvalidInput({
                reason: checked.error,
                issues: [checked.error],
              }),
            );
          }
          return Effect.succeed({
            connectionId: parsedConn.value,
            purpose: "outbound_sign" as const,
            secret: input.secret,
            overlapSeconds,
          });
        }
        return Effect.succeed({
          connectionId: parsedConn.value,
          purpose: "outbound_sign" as const,
          overlapSeconds,
        });
      }
      default: {
        const unhandled: never = input.purpose;
        return unhandled;
      }
    }
  });
}

export function parseRevokeSigningSecretCommand(
  input: RevokeSigningSecretInput,
): Effect.Effect<RevokeSigningSecretCommand, InvalidInput> {
  return Effect.suspend(() => {
    const parsedSecret = parseConnectionSecretId(input.secretId);
    if (!parsedSecret.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: parsedSecret.error,
          issues: [parsedSecret.error],
        }),
      );
    }
    return Effect.succeed({ secretId: parsedSecret.value });
  });
}

export function toCreatedConnectionWireRecord(
  snapshot: CreatedConnectionSnapshot,
): CreateConnectionResponse {
  return {
    connectionId: snapshot.connectionId,
    workspaceId: snapshot.workspaceId,
    participantId: snapshot.participantId,
    participantDisplayName: snapshot.participantDisplayName,
    participantKind: snapshot.participantKind,
    ownerParticipantId: snapshot.ownerParticipantId,
    contactId: snapshot.contactId,
    payloadMode: snapshot.payloadMode,
    transport: snapshot.transport,
    provider: snapshot.provider,
    status: snapshot.status,
    destinationUrl: snapshot.destinationUrl,
    ...(snapshot.enrolledChannelIds !== undefined
      ? { enrolledChannelIds: [...snapshot.enrolledChannelIds] }
      : {}),
    createdAt: snapshot.createdAt.toISOString(),
  };
}

export function toListConnectionsWireRecord(
  snapshots: readonly ConnectionSummarySnapshot[],
): ListConnectionsResponse {
  return {
    connections: snapshots.map((item) => ({
      connectionId: item.connectionId,
      workspaceId: item.workspaceId,
      participantId: item.participantId,
      participantDisplayName: item.participantDisplayName,
      participantKind: item.participantKind,
      ownerParticipantId: item.ownerParticipantId,
      contactId: item.contactId,
      payloadMode: item.payloadMode,
      transport: item.transport,
      provider: item.provider,
      status: item.status,
      destinationUrl: item.destinationUrl,
      revokedAt: item.revokedAt === null ? null : item.revokedAt.toISOString(),
      revokeReason: item.revokeReason,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      activeInboundSecretCount: item.activeInboundSecretCount,
      activeOutboundSecretCount: item.activeOutboundSecretCount,
    })),
  };
}

export function toUpdatedConnectionWireRecord(
  snapshot: UpdatedConnectionSnapshot,
): UpdateConnectionResponse {
  return {
    connectionId: snapshot.connectionId,
    ...(snapshot.provider !== undefined ? { provider: snapshot.provider } : {}),
    destinationUrl: snapshot.destinationUrl,
    updatedAt: snapshot.updatedAt.toISOString(),
  };
}

export function toRevokedConnectionWireRecord(
  snapshot: RevokedConnectionSnapshot,
): RevokeConnectionResponse {
  return {
    connectionId: snapshot.connectionId,
    revokedAt: snapshot.revokedAt.toISOString(),
  };
}

export function toIssuedCredentialWireRecord(
  snapshot: IssuedCredentialSnapshot,
): IssueCredentialResponse {
  return {
    credentialId: snapshot.credentialId,
    connectionId: snapshot.connectionId,
    participantId: snapshot.participantId,
    tokenPrefix: snapshot.tokenPrefix,
    tokenHint: snapshot.tokenHint,
    rawToken: snapshot.rawToken,
    scopes: [...snapshot.scopes],
    expiresAt:
      snapshot.expiresAt === null ? null : snapshot.expiresAt.toISOString(),
    createdAt: snapshot.createdAt.toISOString(),
  };
}

export function toListConnectionCredentialsWireRecord(
  snapshots: readonly CredentialSummarySnapshot[],
): ListConnectionCredentialsResponse {
  return {
    credentials: snapshots.map((item) => ({
      credentialId: item.credentialId,
      workspaceId: item.workspaceId,
      connectionId: item.connectionId,
      participantId: item.participantId,
      tokenPrefix: item.tokenPrefix,
      tokenHint: item.tokenHint,
      scopes: [...item.scopes],
      rotatedFromCredentialId: item.rotatedFromCredentialId,
      rotatedAt: item.rotatedAt === null ? null : item.rotatedAt.toISOString(),
      expiresAt: item.expiresAt === null ? null : item.expiresAt.toISOString(),
      revokedAt: item.revokedAt === null ? null : item.revokedAt.toISOString(),
      revokeReason: item.revokeReason,
      createdAt: item.createdAt.toISOString(),
    })),
  };
}

export function toListConnectionApprovalsWireRecord(
  snapshot: ConnectionApprovalsSnapshot,
): ListConnectionApprovalsResponse {
  return {
    approvals: snapshot.approvals.map((item) => ({
      connectionId: item.connectionId,
      participantId: item.participantId,
      participantDisplayName: item.participantDisplayName,
      provider: item.provider,
      clientName: item.clientName,
      clientIdUri: item.clientIdUri,
      redirectUri: item.redirectUri,
      scopes: [...item.scopes],
      approvedAt: item.approvedAt.toISOString(),
      signedInAt:
        item.signedInAt === null ? null : item.signedInAt.toISOString(),
      codeExpiresAt: item.codeExpiresAt.toISOString(),
    })),
    observedAt: snapshot.observedAt.toISOString(),
  };
}

export function toRotatedCredentialWireRecord(
  snapshot: RotatedCredentialSnapshot,
): RotateCredentialResponse {
  return {
    newCredentialId: snapshot.newCredentialId,
    oldCredentialId: snapshot.oldCredentialId,
    connectionId: snapshot.connectionId,
    participantId: snapshot.participantId,
    tokenPrefix: snapshot.tokenPrefix,
    tokenHint: snapshot.tokenHint,
    rawToken: snapshot.rawToken,
    scopes: [...snapshot.scopes],
    oldExpiresAt:
      snapshot.oldExpiresAt === null
        ? null
        : snapshot.oldExpiresAt.toISOString(),
    oldRevokedAt:
      snapshot.oldRevokedAt === null
        ? null
        : snapshot.oldRevokedAt.toISOString(),
    createdAt: snapshot.createdAt.toISOString(),
  };
}

export function toRevokedCredentialWireRecord(
  snapshot: RevokedCredentialSnapshot,
): RevokeCredentialResponse {
  return {
    credentialId: snapshot.credentialId,
    revokedAt: snapshot.revokedAt.toISOString(),
  };
}

export function toSetSigningSecretWireRecord(
  snapshot: SetSigningSecretSnapshot,
): SetSigningSecretResponse {
  return {
    secretId: snapshot.secretId,
    connectionId: snapshot.connectionId,
    purpose: snapshot.purpose,
    version: snapshot.version,
    keyId: snapshot.keyId,
    previousSecretId: snapshot.previousSecretId,
    previousNotAfter:
      snapshot.previousNotAfter === null
        ? null
        : snapshot.previousNotAfter.toISOString(),
    createdAt: snapshot.createdAt.toISOString(),
    ...(snapshot.signingSecret !== undefined
      ? { signingSecret: snapshot.signingSecret }
      : {}),
  };
}

export function toRevokedSigningSecretWireRecord(
  snapshot: RevokedSigningSecretSnapshot,
): RevokeSigningSecretResponse {
  return {
    secretId: snapshot.secretId,
    revokedAt: snapshot.revokedAt.toISOString(),
  };
}

export function parseListSigningSecretsCommand(
  input: ListSigningSecretsInput,
): Effect.Effect<ListSigningSecretsCommand, InvalidInput> {
  return Effect.suspend(() => {
    const connectionId = parseConnectionId(input.connectionId);
    if (!connectionId.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: connectionId.error,
          issues: [connectionId.error],
        }),
      );
    }
    return Effect.succeed({ connectionId: connectionId.value });
  });
}

export function toListSigningSecretsWireRecord(
  snapshots: readonly SigningSecretMetadataSnapshot[],
): ListSigningSecretsResponse {
  return {
    secrets: snapshots.map((item) => ({
      secretId: item.secretId,
      workspaceId: item.workspaceId,
      connectionId: item.connectionId,
      purpose: item.purpose,
      version: item.version,
      status: item.status,
      expiresAt: item.expiresAt === null ? null : item.expiresAt.toISOString(),
      createdAt: item.createdAt.toISOString(),
      revokedAt: item.revokedAt === null ? null : item.revokedAt.toISOString(),
    })),
  };
}

export type CreateSandboxTokenInput = Schema.Schema.Type<
  typeof CreateSandboxTokenInputSchema
>;
export type CreateSandboxTokenResponse = Schema.Schema.Type<
  typeof CreateSandboxTokenResponseSchema
>;
export type ListSandboxTokensInput = Schema.Schema.Type<
  typeof ListSandboxTokensInputSchema
>;
export type ListSandboxTokensResponse = Schema.Schema.Type<
  typeof ListSandboxTokensResponseSchema
>;
export type RevokeSandboxTokenInput = Schema.Schema.Type<
  typeof RevokeSandboxTokenInputSchema
>;
export type RevokeSandboxTokenResponse = Schema.Schema.Type<
  typeof RevokeSandboxTokenResponseSchema
>;
