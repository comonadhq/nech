import type { DbFailure } from "./billing";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  generateOutboundSigningSecret,
  generateParticipantToken,
  parseContactId,
  type ContactId,
  parseConnectionId,
  parseConnectionSecretId,
  parseConversationId,
  parseCredentialId,
  parseInboundSigningSecret,
  parseOutboundSigningSecret,
  parseParticipantId,
  parseScopes,
  parseWorkspaceId,
  PARTICIPANT_SCOPES,
  type ConnectionId,
  type ConnectionSecretId,
  type ConversationId,
  type CredentialId,
  type ParticipantId,
  type ParticipantPrincipal,
  type ParticipantScope,
  type Result,
  type SecretCipher,
  type SecretPurpose,
  type WorkspaceId,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import { describeAccessRefusal } from "./access-refusal";
import {
  isRecord,
  parseBytea,
  parseOptionalDate,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export const DEFAULT_OVERLAP_SECONDS = 86_400;
export const MAX_OVERLAP_SECONDS = 604_800;

export type ConnectionTransport = "mcp" | "webhook" | "rest" | "a2a";
export type ConnectionStatus = "active" | "revoked";
export type ConnectionParticipantKind =
  "agent" | "service" | "external_contact";
type PayloadMode = "full" | "pointer";
export type SigningSecretStatus =
  "active" | "overlapping" | "expired" | "revoked";

export interface SigningSecretMetadata {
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

export type ConnectionAdminFailure =
  | {
      readonly _tag: "ContactWebhookManagedByContact";
      readonly reason: "contact_webhook_managed_by_contact";
    }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "ParticipantUnavailable"; readonly reason: string }
  | { readonly _tag: "ConnectionUnavailable"; readonly reason: string }
  | { readonly _tag: "CredentialUnavailable"; readonly reason: string }
  | { readonly _tag: "SecretUnavailable"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | { readonly _tag: "SecretCipherUnavailable"; readonly reason: string };

export type CreateConnectionParticipantInput =
  | {
      readonly mode: "create";
      readonly displayName: string;
      readonly participantKind: Exclude<
        ConnectionParticipantKind,
        "external_contact"
      >;
    }
  | {
      readonly mode: "existing";
      readonly participantId: ParticipantId;
    };

export interface CreateConnectionInput {
  readonly participant: CreateConnectionParticipantInput;
  readonly transport: ConnectionTransport;
  readonly provider: string;
  readonly destinationUrl?: string | null;
  readonly destinationHost?: string | null;
  readonly deliveryPayloadMode?: PayloadMode | undefined;
  readonly joinGeneral?: boolean | undefined;
  readonly channelIds?: readonly ConversationId[] | undefined;
}

export interface EnrollOwnedAgentChannelsInput {
  readonly participantId: ParticipantId;
  readonly joinGeneral: boolean;
  readonly channelIds: readonly ConversationId[];
}

export interface CreatedConnection {
  readonly contactId: ContactId | null;
  readonly payloadMode: PayloadMode;
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly participantId: ParticipantId;
  readonly participantDisplayName: string;
  readonly participantKind: ConnectionParticipantKind;
  readonly ownerParticipantId: ParticipantId | null;
  readonly transport: ConnectionTransport;
  readonly provider: string;
  readonly status: ConnectionStatus;
  readonly destinationUrl: string | null;
  readonly createdAt: Date;
  readonly enrolledChannelIds: readonly ConversationId[];
}

export interface ConnectionSummary {
  readonly contactId: ContactId | null;
  readonly payloadMode: PayloadMode;
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly participantId: ParticipantId;
  readonly participantDisplayName: string;
  readonly participantKind: ConnectionParticipantKind;
  readonly ownerParticipantId: ParticipantId | null;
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

export interface UpdateConnectionDestinationInput {
  readonly connectionId: ConnectionId;
  readonly destinationUrl: string | null;
  readonly destinationHost: string | null;
}

export interface UpdatedConnectionDestination {
  readonly connectionId: ConnectionId;
  readonly destinationUrl: string | null;
  readonly updatedAt: Date;
}

export interface UpdateConnectionProviderInput {
  readonly connectionId: ConnectionId;
  readonly provider: string;
}

export interface UpdatedConnectionProvider {
  readonly connectionId: ConnectionId;
  readonly provider: string;
  readonly destinationUrl: string | null;
  readonly updatedAt: Date;
}

export interface RevokeConnectionInput {
  readonly connectionId: ConnectionId;
  readonly reason?: string | undefined;
}

export interface RevokedConnection {
  readonly connectionId: ConnectionId;
  readonly revokedAt: Date;
}

export interface IssueCredentialInput {
  readonly connectionId: ConnectionId;
  readonly scopes: readonly ParticipantScope[];
  readonly expiresAt?: Date | null | undefined;
}

export interface IssuedCredential {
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

export interface CredentialSummary {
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

export interface ConnectionApproval {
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

export interface RotateCredentialInput {
  readonly credentialId: CredentialId;
  readonly overlapSeconds?: number | undefined;
}

export interface RotatedCredential {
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

export interface RevokeCredentialInput {
  readonly credentialId: CredentialId;
  readonly reason?: string | undefined;
}

export interface RevokedCredential {
  readonly credentialId: CredentialId;
  readonly revokedAt: Date;
}

export type SetConnectionSecretInput =
  | {
      readonly connectionId: ConnectionId;
      readonly purpose: "inbound_verify";
      readonly secret: string;
      readonly overlapSeconds?: number | undefined;
    }
  | {
      readonly connectionId: ConnectionId;
      readonly purpose: "outbound_sign";
      readonly secret?: string | undefined;
      readonly overlapSeconds?: number | undefined;
    };

export interface ConnectionSecretSummary {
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

export interface RevokeConnectionSecretInput {
  readonly secretId: ConnectionSecretId;
}

export interface RevokedConnectionSecret {
  readonly secretId: ConnectionSecretId;
  readonly revokedAt: Date;
}

export interface ResealConnectionSecretInput {
  readonly secretId: ConnectionSecretId;
  readonly targetKeyId?: string | undefined;
}

export interface ResealedConnectionSecret {
  readonly secretId: ConnectionSecretId;
  readonly keyId: string;
  readonly updatedAt: Date;
}

function isConnectionTransport(value: unknown): value is ConnectionTransport {
  return (
    value === "mcp" ||
    value === "webhook" ||
    value === "rest" ||
    value === "a2a"
  );
}

function isConnectionStatus(value: unknown): value is ConnectionStatus {
  return value === "active" || value === "revoked";
}

function isConnectionParticipantKind(
  value: unknown,
): value is ConnectionParticipantKind {
  return (
    value === "agent" || value === "service" || value === "external_contact"
  );
}

function isSecretPurpose(value: unknown): value is SecretPurpose {
  return value === "inbound_verify" || value === "outbound_sign";
}

function parseNonNegativeInteger(value: unknown): Result<number, string> {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return { ok: true, value };
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return { ok: true, value: parsed };
    }
  }
  return { ok: false, error: "expected non-negative integer" };
}

function parseStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    result.push(item);
  }
  return result;
}

function parseOverlapSeconds(
  raw: number | undefined,
): Result<number, ConnectionAdminFailure> {
  const value = raw ?? DEFAULT_OVERLAP_SECONDS;
  if (!Number.isInteger(value) || value < 0 || value > MAX_OVERLAP_SECONDS) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `overlapSeconds must be an integer between 0 and ${MAX_OVERLAP_SECONDS}`,
      },
    };
  }
  return { ok: true, value };
}

function requireHumanPrincipal(
  principal: ParticipantPrincipal,
  action: string,
): Result<void, ConnectionAdminFailure> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: `only workspace human owners or admins can ${action}`,
      },
    };
  }
  return { ok: true, value: undefined };
}

export async function isWorkspaceAdminInTx(
  tx: RlsTx,
): Promise<Result<boolean, StorageFailure>> {
  try {
    const rows = await tx.execute(
      sql`select private.is_workspace_admin() as is_admin`,
    );
    const first = rows[0];
    return {
      ok: true,
      value: isRecord(first) && first.is_admin === true,
    };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

async function readAccessTargetInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  participantId: ParticipantId,
): Promise<
  | {
      readonly mayActAs: boolean;
      readonly revoked: boolean;
      readonly human: boolean;
    }
  | undefined
> {
  const [target] = await tx.execute(
    sql`select
      private.may_act_as_participant(caller.id, caller.role, target.kind, target.owner_participant_id) as may_act_as,
      target.revoked_at is not null as revoked,
      target.kind = 'human' as human
      from public.participants target
      join public.participants caller
        on caller.workspace_id = target.workspace_id
       and caller.id = ${principal.participantId}::uuid
     where target.workspace_id = ${principal.workspaceId}::uuid
       and target.id = ${participantId}::uuid`,
  );
  return isRecord(target)
    ? {
        mayActAs: target.may_act_as === true,
        revoked: target.revoked === true,
        human: target.human === true,
      }
    : undefined;
}

export async function assertCanCreateConnectionTargetInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  participant: CreateConnectionParticipantInput,
): Promise<Result<void, ConnectionAdminFailure | StorageFailure>> {
  const humanCheck = requireHumanPrincipal(principal, "create connections");
  if (!humanCheck.ok) return humanCheck;

  const statusRows = await tx.execute(
    sql`select
      private.is_active_principal() as active,
      private.current_auth_mode() as auth_mode,
      private.is_workspace_admin() as is_admin`,
  );
  const status = statusRows[0];
  if (
    !isRecord(status) ||
    status.active !== true ||
    status.auth_mode !== "jwt"
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "active human JWT authority required to create connections",
      },
    };
  }

  const isAdmin = status.is_admin === true;
  if (participant.mode === "create") {
    if (!isAdmin && participant.participantKind !== "agent") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "workspace admin authority required to create service connections",
        },
      };
    }
    return { ok: true, value: undefined };
  }

  const target = await readAccessTargetInTx(
    tx,
    principal,
    participant.participantId,
  );
  if (target === undefined || (isAdmin && (target.revoked || target.human))) {
    return {
      ok: false,
      error: {
        _tag: "ParticipantUnavailable",
        reason: "target agent participant is unavailable",
      },
    };
  }
  if (!target.mayActAs || target.revoked) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: describeAccessRefusal("add a Connection to it"),
      },
    };
  }
  return { ok: true, value: undefined };
}

export async function assertCanManageConnectionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  connectionId: ConnectionId,
): Promise<Result<void, ConnectionAdminFailure | StorageFailure>> {
  const existing = await getWorkspaceConnectionInTx(
    tx,
    principal,
    connectionId,
  );
  if (!existing.ok) {
    return existing.error._tag === "Forbidden"
      ? {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: describeAccessRefusal("change its webhook address"),
          },
        }
      : existing;
  }
  if (existing.value.status !== "active" || existing.value.revokedAt !== null) {
    return {
      ok: false,
      error: {
        _tag: "ConnectionUnavailable",
        reason: "connection is unavailable or revoked",
      },
    };
  }
  if (existing.value.contactId !== null) {
    return {
      ok: false,
      error: {
        _tag: "ContactWebhookManagedByContact",
        reason: "contact_webhook_managed_by_contact",
      },
    };
  }
  const target = await readAccessTargetInTx(
    tx,
    principal,
    existing.value.participantId,
  );
  if (target?.mayActAs !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: describeAccessRefusal("change its webhook address"),
      },
    };
  }
  return { ok: true, value: undefined };
}

export async function enrollOwnedAgentChannelsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: EnrollOwnedAgentChannelsInput,
): Promise<
  Result<readonly ConversationId[], ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(
    principal,
    "enroll agent into channels",
  );
  if (!humanCheck.ok) return humanCheck;

  const channelIdsLiteral = `{${input.channelIds.join(",")}}`;
  const rows = await tx.execute(
    sql`select outcome, enrolled_channel_ids
      from private.enroll_owned_agent_channels_in_tx(
        ${input.participantId}::uuid,
        ${input.joinGeneral}::boolean,
        ${channelIdsLiteral}::uuid[]
      )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "enroll_owned_agent_channels_in_tx returned empty result",
      },
    };
  }

  const outcome = (
    [
      "ok",
      "forbidden",
      "invalid_input",
      "participant_unavailable",
      "channel_not_found",
      "not_a_channel",
      "channel_archived",
      "admin_removed",
    ] as const
  ).find((value) => value === row.outcome);
  if (outcome === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: `unexpected enroll_owned_agent_channels_in_tx outcome "${row.outcome}"`,
      },
    };
  }

  switch (outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "caller is not authorized to enroll this agent into the requested channel",
        },
      };
    case "admin_removed":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "agent was removed from this channel by an administrator",
        },
      };
    case "channel_archived":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "target channel is archived",
        },
      };
    case "participant_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ParticipantUnavailable",
          reason: "target agent participant is unavailable",
        },
      };
    case "channel_not_found":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "requested channel was not found in this workspace",
        },
      };
    case "not_a_channel":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "target conversation is not a channel",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid channel enrollment parameters",
        },
      };
    case "ok": {
      const rawIds = parseStringArray(row.enrolled_channel_ids);
      if (rawIds === undefined) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt enrolled_channel_ids array",
          },
        };
      }
      const enrolledChannelIds: ConversationId[] = [];
      for (const rawId of rawIds) {
        const parsed = parseConversationId(rawId);
        if (!parsed.ok) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "corrupt enrolled channel identifier",
            },
          };
        }
        enrolledChannelIds.push(parsed.value);
      }
      return { ok: true, value: Object.freeze(enrolledChannelIds) };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function parseConnectionSummaryRow(
  row: unknown,
): Result<ConnectionSummary, StorageFailure> {
  if (!isRecord(row)) {
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: "corrupt connection row" },
    };
  }
  if (
    typeof row.connection_id !== "string" ||
    typeof row.workspace_id !== "string" ||
    (row.contact_id !== null && typeof row.contact_id !== "string") ||
    (row.delivery_payload_mode !== "full" &&
      row.delivery_payload_mode !== "pointer") ||
    (row.contact_id !== null && row.delivery_payload_mode !== "pointer") ||
    typeof row.participant_id !== "string" ||
    typeof row.participant_display_name !== "string" ||
    !isConnectionParticipantKind(row.participant_kind) ||
    !isConnectionTransport(row.transport) ||
    typeof row.provider !== "string" ||
    !isConnectionStatus(row.status) ||
    (row.destination_url !== null && typeof row.destination_url !== "string") ||
    (row.revoke_reason !== null && typeof row.revoke_reason !== "string")
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unexpected connection summary column types",
      },
    };
  }
  const contact =
    row.contact_id === null ? null : parseContactId(row.contact_id);
  const owner =
    row.owner_participant_id === null || row.owner_participant_id === undefined
      ? null
      : typeof row.owner_participant_id === "string"
        ? parseParticipantId(row.owner_participant_id)
        : ({ ok: false, error: "invalid owner_participant_id" } as const);
  const connectionId = parseConnectionId(row.connection_id);
  const workspaceId = parseWorkspaceId(row.workspace_id);
  const participantId = parseParticipantId(row.participant_id);
  const revokedAt = parseOptionalDate(row.revoked_at);
  const createdAt = parseOptionalDate(row.created_at);
  const updatedAt = parseOptionalDate(row.updated_at);
  const inboundCount = parseNonNegativeInteger(row.active_inbound_secret_count);
  const outboundCount = parseNonNegativeInteger(
    row.active_outbound_secret_count,
  );
  if (
    (contact !== null && !contact.ok) ||
    (owner !== null && !owner.ok) ||
    !connectionId.ok ||
    !workspaceId.ok ||
    !participantId.ok ||
    !revokedAt.ok ||
    !createdAt.ok ||
    createdAt.value === null ||
    !updatedAt.ok ||
    updatedAt.value === null ||
    !inboundCount.ok ||
    !outboundCount.ok
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt connection summary identifiers or timestamps",
      },
    };
  }
  return {
    ok: true,
    value: {
      contactId: contact?.value ?? null,
      payloadMode: row.delivery_payload_mode,
      connectionId: connectionId.value,
      workspaceId: workspaceId.value,
      participantId: participantId.value,
      participantDisplayName: row.participant_display_name,
      participantKind: row.participant_kind,
      ownerParticipantId: owner?.value ?? null,
      transport: row.transport,
      provider: row.provider,
      status: row.status,
      destinationUrl: row.destination_url,
      revokedAt: revokedAt.value,
      revokeReason: row.revoke_reason,
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
      activeInboundSecretCount: inboundCount.value,
      activeOutboundSecretCount: outboundCount.value,
    },
  };
}

export async function createConnectionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: CreateConnectionInput,
): Promise<Result<CreatedConnection, ConnectionAdminFailure | StorageFailure>> {
  const humanCheck = requireHumanPrincipal(principal, "create connections");
  if (!humanCheck.ok) return humanCheck;

  const participantId =
    input.participant.mode === "existing"
      ? input.participant.participantId
      : null;
  const displayName =
    input.participant.mode === "create" ? input.participant.displayName : null;
  const participantKind =
    input.participant.mode === "create"
      ? input.participant.participantKind
      : null;

  const rows = await tx.execute(
    sql`select
      outcome,
      connection_id,
      participant_id,
      participant_display_name,
      participant_kind,
      owner_participant_id,
      transport,
      provider,
      status,
      destination_url,
      created_at
    from private.create_connection_in_tx(
      ${participantId}::uuid,
      ${displayName},
      ${participantKind},
      ${input.transport},
      ${input.provider},
      ${input.destinationUrl ?? null},
      ${input.destinationHost ?? null}${input.deliveryPayloadMode === undefined ? sql`` : sql`, ${input.deliveryPayloadMode}`}
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "create_connection_in_tx returned empty result",
      },
    };
  }

  const outcome = (
    [
      "forbidden",
      "invalid_input",
      "destination_required",
      "participant_unavailable",
      "ok",
    ] as const
  ).find((value) => value === row.outcome);
  if (outcome === undefined)
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: `unexpected create_connection_in_tx outcome "${row.outcome}"`,
      },
    };
  switch (outcome) {
    case "destination_required":
      return { ok: false, error: { _tag: "InvalidInput", reason: outcome } };
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("add a Connection to it"),
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid connection parameters",
        },
      };
    case "participant_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ParticipantUnavailable",
          reason: "target agent or service participant is unavailable",
        },
      };
    case "ok": {
      if (
        typeof row.connection_id !== "string" ||
        typeof row.participant_id !== "string" ||
        typeof row.participant_display_name !== "string" ||
        !isConnectionParticipantKind(row.participant_kind) ||
        !isConnectionTransport(row.transport) ||
        typeof row.provider !== "string" ||
        !isConnectionStatus(row.status) ||
        (row.destination_url !== null &&
          typeof row.destination_url !== "string")
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt create_connection_in_tx row",
          },
        };
      }
      const parsedConn = parseConnectionId(row.connection_id);
      const parsedPart = parseParticipantId(row.participant_id);
      const parsedOwner =
        row.owner_participant_id === null ||
        row.owner_participant_id === undefined
          ? null
          : typeof row.owner_participant_id === "string"
            ? parseParticipantId(row.owner_participant_id)
            : ({ ok: false, error: "invalid owner_participant_id" } as const);
      const parsedCreatedAt = parseOptionalDate(row.created_at);
      if (
        !parsedConn.ok ||
        !parsedPart.ok ||
        (parsedOwner !== null && !parsedOwner.ok) ||
        !parsedCreatedAt.ok ||
        parsedCreatedAt.value === null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt created connection identifiers",
          },
        };
      }
      if (row.participant_kind === "external_contact") {
        const summary = await getWorkspaceConnectionInTx(
          tx,
          principal,
          parsedConn.value,
        );
        if (!summary.ok) return summary;
        return {
          ok: true,
          value: {
            ...summary.value,
            enrolledChannelIds: [],
          },
        };
      }
      const shouldJoinGeneral =
        input.joinGeneral ??
        (input.participant.mode === "create" &&
          input.participant.participantKind === "agent");
      const extraChannelIds = input.channelIds ?? [];
      let enrolledChannelIds: readonly ConversationId[] = [];
      if (shouldJoinGeneral || extraChannelIds.length > 0) {
        const enrolled = await enrollOwnedAgentChannelsInTx(tx, principal, {
          participantId: parsedPart.value,
          joinGeneral: shouldJoinGeneral,
          channelIds: extraChannelIds,
        });
        if (!enrolled.ok) return enrolled;
        enrolledChannelIds = enrolled.value;
      }
      return {
        ok: true,
        value: {
          contactId: null,
          payloadMode: input.deliveryPayloadMode ?? "full",
          connectionId: parsedConn.value,
          workspaceId: principal.workspaceId,
          participantId: parsedPart.value,
          participantDisplayName: row.participant_display_name,
          participantKind: row.participant_kind,
          ownerParticipantId: parsedOwner?.value ?? null,
          transport: row.transport,
          provider: row.provider,
          status: row.status,
          destinationUrl: row.destination_url,
          createdAt: parsedCreatedAt.value,
          enrolledChannelIds,
        },
      };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export async function listWorkspaceConnectionsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<
  Result<readonly ConnectionSummary[], ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(principal, "list connections");
  if (!humanCheck.ok) return humanCheck;

  const statusRows = await tx.execute(
    sql`select
      private.is_active_principal() as active,
      private.current_auth_mode() as auth_mode`,
  );
  const status = statusRows[0];
  if (
    !isRecord(status) ||
    status.active !== true ||
    status.auth_mode !== "jwt"
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "active human JWT authority required to list connections",
      },
    };
  }

  const rows = await tx.execute(
    sql`select
      connection_id,
      workspace_id,
      participant_id,
      participant_display_name,
      participant_kind,
      owner_participant_id,
      transport,
      provider,
      status,
      destination_url,
      revoked_at,
      revoke_reason,
      created_at,
      updated_at,
      active_inbound_secret_count,
      active_outbound_secret_count,contact_id,delivery_payload_mode
    from private.list_workspace_connections()`,
  );
  const summaries: ConnectionSummary[] = [];
  for (const row of rows) {
    const parsed = parseConnectionSummaryRow(row);
    if (!parsed.ok) return parsed;
    summaries.push(parsed.value);
  }
  return { ok: true, value: summaries };
}

export async function getWorkspaceConnectionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  connectionId: ConnectionId,
): Promise<Result<ConnectionSummary, ConnectionAdminFailure | StorageFailure>> {
  const humanCheck = requireHumanPrincipal(
    principal,
    "read connection details",
  );
  if (!humanCheck.ok) return humanCheck;

  const rows = await tx.execute(
    sql`select
      outcome,
      connection_id,
      workspace_id,
      participant_id,
      participant_display_name,
      participant_kind,
      owner_participant_id,
      transport,
      provider,
      status,
      destination_url,
      revoked_at,
      revoke_reason,
      created_at,
      updated_at,
      active_inbound_secret_count,
      active_outbound_secret_count,contact_id,delivery_payload_mode
    from private.get_workspace_connection(${connectionId}::uuid)`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "get_workspace_connection returned empty result",
      },
    };
  }
  switch (first.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "caller is not authorized to read this connection",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection is unavailable in this workspace",
        },
      };
    case "ok":
      return parseConnectionSummaryRow(first);
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected get_workspace_connection outcome "${first.outcome}"`,
        },
      };
  }
}

export async function updateConnectionDestinationInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: UpdateConnectionDestinationInput,
): Promise<
  Result<UpdatedConnectionDestination, ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(principal, "update connections");
  if (!humanCheck.ok) return humanCheck;

  const rows = await tx.execute(
    sql`select
      outcome,
      connection_id,
      destination_url,
      updated_at
    from private.update_connection_destination_in_tx(
      ${input.connectionId}::uuid,
      ${input.destinationUrl},
      ${input.destinationHost}
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "update_connection_destination_in_tx returned empty result",
      },
    };
  }

  const outcome = (
    [
      "forbidden",
      "invalid_input",
      "contact_webhook_managed_by_contact",
      "connection_unavailable",
      "ok",
    ] as const
  ).find((value) => value === row.outcome);
  if (outcome === undefined)
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: `unexpected update_connection_destination_in_tx outcome "${row.outcome}"`,
      },
    };
  switch (outcome) {
    case "contact_webhook_managed_by_contact":
      return {
        ok: false,
        error: { _tag: "ContactWebhookManagedByContact", reason: outcome },
      };
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("change its webhook address"),
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid connection destination update",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection is unavailable or revoked",
        },
      };
    case "ok": {
      if (
        typeof row.connection_id !== "string" ||
        (row.destination_url !== null &&
          typeof row.destination_url !== "string")
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt updated connection row",
          },
        };
      }
      const parsedConn = parseConnectionId(row.connection_id);
      const parsedUpdatedAt = parseOptionalDate(row.updated_at);
      if (
        !parsedConn.ok ||
        !parsedUpdatedAt.ok ||
        parsedUpdatedAt.value === null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt updated connection timestamp",
          },
        };
      }
      return {
        ok: true,
        value: {
          connectionId: parsedConn.value,
          destinationUrl: row.destination_url,
          updatedAt: parsedUpdatedAt.value,
        },
      };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export async function updateConnectionProviderInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: UpdateConnectionProviderInput,
): Promise<
  Result<UpdatedConnectionProvider, ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(principal, "update connections");
  if (!humanCheck.ok) return humanCheck;

  const rows = await tx.execute(
    sql`select
      outcome,
      connection_id,
      provider,
      destination_url,
      updated_at
    from private.update_connection_provider_in_tx(
      ${input.connectionId}::uuid,
      ${input.provider}::text
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "update_connection_provider_in_tx returned empty result",
      },
    };
  }

  const outcome = (
    [
      "forbidden",
      "invalid_input",
      "contact_webhook_managed_by_contact",
      "connection_unavailable",
      "provider_locked_by_inbound_secret",
      "ok",
    ] as const
  ).find((value) => value === row.outcome);
  if (outcome === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: `unexpected update_connection_provider_in_tx outcome "${row.outcome}"`,
      },
    };
  }

  switch (outcome) {
    case "contact_webhook_managed_by_contact":
      return {
        ok: false,
        error: { _tag: "ContactWebhookManagedByContact", reason: outcome },
      };
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("change its provider"),
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid connection provider update",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection is unavailable or revoked",
        },
      };
    case "provider_locked_by_inbound_secret":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "provider_locked_by_inbound_secret",
        },
      };
    case "ok": {
      if (
        typeof row.connection_id !== "string" ||
        typeof row.provider !== "string" ||
        (row.destination_url !== null &&
          typeof row.destination_url !== "string")
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt updated connection provider row",
          },
        };
      }
      const parsedConn = parseConnectionId(row.connection_id);
      const parsedUpdatedAt = parseOptionalDate(row.updated_at);
      if (
        !parsedConn.ok ||
        !parsedUpdatedAt.ok ||
        parsedUpdatedAt.value === null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt updated connection provider timestamp",
          },
        };
      }
      return {
        ok: true,
        value: {
          connectionId: parsedConn.value,
          provider: row.provider,
          destinationUrl: row.destination_url,
          updatedAt: parsedUpdatedAt.value,
        },
      };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export interface SetConnectionPayloadModeInput {
  readonly connectionId: ConnectionId;
  readonly payloadMode: PayloadMode;
}
export async function setConnectionPayloadModeInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: SetConnectionPayloadModeInput,
): Promise<Result<"updated", ConnectionAdminFailure | StorageFailure>> {
  const human = requireHumanPrincipal(
    principal,
    "change connection payload mode",
  );
  if (!human.ok) return human;
  const [row] = await tx.execute(
    sql`select outcome from private.set_connection_payload_mode_in_tx(${input.connectionId}::uuid,${input.payloadMode})`,
  );
  const outcome = (
    [
      "updated",
      "forbidden",
      "not_found",
      "contact_webhook_pointer_only",
    ] as const
  ).find((value) => value === row?.outcome);
  switch (outcome) {
    case "updated":
      return { ok: true, value: outcome };
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("change its payload mode"),
        },
      };
    case "not_found":
      return {
        ok: false,
        error: { _tag: "ConnectionUnavailable", reason: outcome },
      };
    case "contact_webhook_pointer_only":
      return { ok: false, error: { _tag: "Conflict", reason: outcome } };
    case undefined:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "unexpected payload mode outcome",
        },
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export async function revokeConnectionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RevokeConnectionInput,
): Promise<Result<RevokedConnection, ConnectionAdminFailure | StorageFailure>> {
  const humanCheck = requireHumanPrincipal(principal, "revoke connections");
  if (!humanCheck.ok) return humanCheck;

  const rows = await tx.execute(
    sql`select
      outcome,
      connection_id,
      revoked_at
    from private.revoke_connection_in_tx(
      ${input.connectionId}::uuid,
      ${input.reason ?? null}
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "revoke_connection_in_tx returned empty result",
      },
    };
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "workspace admin or agent owner authority required to revoke connections",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid connection revocation input",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection is unavailable in this workspace",
        },
      };
    case "ok": {
      if (typeof row.connection_id !== "string") {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt revoked connection row",
          },
        };
      }
      const parsedConn = parseConnectionId(row.connection_id);
      const parsedRevokedAt = parseOptionalDate(row.revoked_at);
      if (
        !parsedConn.ok ||
        !parsedRevokedAt.ok ||
        parsedRevokedAt.value === null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt revoked connection timestamp",
          },
        };
      }
      return {
        ok: true,
        value: {
          connectionId: parsedConn.value,
          revokedAt: parsedRevokedAt.value,
        },
      };
    }
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected revoke_connection_in_tx outcome "${row.outcome}"`,
        },
      };
  }
}

export async function issueCredentialInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: IssueCredentialInput,
): Promise<Result<IssuedCredential, ConnectionAdminFailure | StorageFailure>> {
  const humanCheck = requireHumanPrincipal(principal, "issue credentials");
  if (!humanCheck.ok) return humanCheck;

  const parsedScopes = parseScopes(input.scopes);
  if (!parsedScopes.ok || parsedScopes.value.length === 0) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `scopes must contain 1 to ${PARTICIPANT_SCOPES.length} unique valid participant scopes`,
      },
    };
  }
  if (parsedScopes.value.length !== input.scopes.length) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "duplicate scopes are not allowed",
      },
    };
  }

  const generated = generateParticipantToken();
  const scopeLiteral = `{${parsedScopes.value.join(",")}}`;
  const expiresAtIso =
    input.expiresAt === undefined || input.expiresAt === null
      ? null
      : input.expiresAt.toISOString();

  const rows = await tx.execute(
    sql`select
      outcome,
      credential_id,
      connection_id,
      participant_id,
      token_prefix,
      token_hint,
      scopes,
      expires_at,
      created_at
    from private.issue_credential_in_tx(
      ${input.connectionId}::uuid,
      ${generated.tokenHash},
      ${generated.tokenHint},
      ${scopeLiteral}::text[],
      ${expiresAtIso}::timestamptz
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "issue_credential_in_tx returned empty result",
      },
    };
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("make a token for it"),
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid credential scopes or expiry",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection or agent participant is unavailable or revoked",
        },
      };
    case "ok": {
      const rawScopes = parseStringArray(row.scopes);
      if (
        typeof row.credential_id !== "string" ||
        typeof row.connection_id !== "string" ||
        typeof row.participant_id !== "string" ||
        typeof row.token_prefix !== "string" ||
        typeof row.token_hint !== "string" ||
        rawScopes === undefined
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt issued credential row",
          },
        };
      }
      const credId = parseCredentialId(row.credential_id);
      const connId = parseConnectionId(row.connection_id);
      const partId = parseParticipantId(row.participant_id);
      const checkedScopes = parseScopes(rawScopes);
      const expiresAt = parseOptionalDate(row.expires_at);
      const createdAt = parseOptionalDate(row.created_at);
      if (
        !credId.ok ||
        !connId.ok ||
        !partId.ok ||
        !checkedScopes.ok ||
        !expiresAt.ok ||
        !createdAt.ok ||
        createdAt.value === null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt issued credential metadata",
          },
        };
      }
      return {
        ok: true,
        value: {
          credentialId: credId.value,
          connectionId: connId.value,
          participantId: partId.value,
          tokenPrefix: row.token_prefix,
          tokenHint: row.token_hint,
          rawToken: generated.rawToken,
          scopes: checkedScopes.value,
          expiresAt: expiresAt.value,
          createdAt: createdAt.value,
        },
      };
    }
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected issue_credential_in_tx outcome "${row.outcome}"`,
        },
      };
  }
}

export async function listConnectionCredentialsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  connectionId: ConnectionId,
): Promise<
  Result<readonly CredentialSummary[], ConnectionAdminFailure | StorageFailure>
> {
  const existingConn = await getWorkspaceConnectionInTx(
    tx,
    principal,
    connectionId,
  );
  if (!existingConn.ok) return existingConn;

  const rows = await tx.execute(
    sql`select
      credential_id,
      workspace_id,
      connection_id,
      participant_id,
      token_prefix,
      token_hint,
      scopes,
      rotated_from_credential_id,
      rotated_at,
      expires_at,
      revoked_at,
      revoke_reason,
      created_at
    from private.list_connection_credentials(${connectionId}::uuid)`,
  );

  const credentials: CredentialSummary[] = [];
  for (const row of rows) {
    if (!isRecord(row)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt credential list row",
        },
      };
    }
    const rawScopes = parseStringArray(row.scopes);
    if (
      typeof row.credential_id !== "string" ||
      typeof row.workspace_id !== "string" ||
      typeof row.connection_id !== "string" ||
      typeof row.participant_id !== "string" ||
      (row.token_prefix !== null && typeof row.token_prefix !== "string") ||
      (row.token_hint !== null && typeof row.token_hint !== "string") ||
      rawScopes === undefined ||
      (row.rotated_from_credential_id !== null &&
        typeof row.rotated_from_credential_id !== "string") ||
      (row.revoke_reason !== null && typeof row.revoke_reason !== "string")
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "unexpected credential list column types",
        },
      };
    }
    const credId = parseCredentialId(row.credential_id);
    const wsId = parseWorkspaceId(row.workspace_id);
    const connId = parseConnectionId(row.connection_id);
    const partId = parseParticipantId(row.participant_id);
    const checkedScopes = parseScopes(rawScopes);
    const rotatedAt = parseOptionalDate(row.rotated_at);
    const expiresAt = parseOptionalDate(row.expires_at);
    const revokedAt = parseOptionalDate(row.revoked_at);
    const createdAt = parseOptionalDate(row.created_at);
    let rotatedFrom: CredentialId | null = null;
    if (row.rotated_from_credential_id !== null) {
      const parsedRotatedFrom = parseCredentialId(
        row.rotated_from_credential_id,
      );
      if (!parsedRotatedFrom.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt rotated_from_credential_id",
          },
        };
      }
      rotatedFrom = parsedRotatedFrom.value;
    }
    if (
      !credId.ok ||
      !wsId.ok ||
      !connId.ok ||
      !partId.ok ||
      !checkedScopes.ok ||
      !rotatedAt.ok ||
      !expiresAt.ok ||
      !revokedAt.ok ||
      !createdAt.ok ||
      createdAt.value === null
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt credential list identifiers or timestamps",
        },
      };
    }
    credentials.push({
      credentialId: credId.value,
      workspaceId: wsId.value,
      connectionId: connId.value,
      participantId: partId.value,
      tokenPrefix: row.token_prefix,
      tokenHint: row.token_hint,
      scopes: checkedScopes.value,
      rotatedFromCredentialId: rotatedFrom,
      rotatedAt: rotatedAt.value,
      expiresAt: expiresAt.value,
      revokedAt: revokedAt.value,
      revokeReason: row.revoke_reason,
      createdAt: createdAt.value,
    });
  }

  return { ok: true, value: credentials };
}

export async function listConnectionApprovalsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<
  Result<readonly ConnectionApproval[], ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(principal, "list client approvals");
  if (!humanCheck.ok) return humanCheck;

  const rows = await tx.execute(
    sql`select
      connection_id,
      participant_id,
      participant_display_name,
      provider,
      client_name,
      client_id_uri,
      redirect_uri,
      scopes,
      approved_at,
      signed_in_at,
      code_expires_at
    from private.list_own_client_approvals_in_tx()`,
  );

  const approvals: ConnectionApproval[] = [];
  for (const row of rows) {
    if (!isRecord(row)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt client approval row",
        },
      };
    }
    const rawScopes = parseStringArray(row.scopes);
    if (
      typeof row.connection_id !== "string" ||
      typeof row.participant_id !== "string" ||
      typeof row.participant_display_name !== "string" ||
      typeof row.provider !== "string" ||
      typeof row.client_name !== "string" ||
      (row.client_id_uri !== null && typeof row.client_id_uri !== "string") ||
      typeof row.redirect_uri !== "string" ||
      rawScopes === undefined
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "unexpected client approval column types",
        },
      };
    }
    const connId = parseConnectionId(row.connection_id);
    const partId = parseParticipantId(row.participant_id);
    const checkedScopes = parseScopes(rawScopes);
    const approvedAt = parseOptionalDate(row.approved_at);
    const signedInAt = parseOptionalDate(row.signed_in_at);
    const codeExpiresAt = parseOptionalDate(row.code_expires_at);
    if (
      !connId.ok ||
      !partId.ok ||
      !checkedScopes.ok ||
      !approvedAt.ok ||
      approvedAt.value === null ||
      !signedInAt.ok ||
      !codeExpiresAt.ok ||
      codeExpiresAt.value === null
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt client approval identifiers or timestamps",
        },
      };
    }
    approvals.push({
      connectionId: connId.value,
      participantId: partId.value,
      participantDisplayName: row.participant_display_name,
      provider: row.provider,
      clientName: row.client_name,
      clientIdUri: row.client_id_uri,
      redirectUri: row.redirect_uri,
      scopes: checkedScopes.value,
      approvedAt: approvedAt.value,
      signedInAt: signedInAt.value,
      codeExpiresAt: codeExpiresAt.value,
    });
  }

  return { ok: true, value: approvals };
}

export async function rotateCredentialInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RotateCredentialInput,
): Promise<Result<RotatedCredential, ConnectionAdminFailure | StorageFailure>> {
  const humanCheck = requireHumanPrincipal(principal, "rotate credentials");
  if (!humanCheck.ok) return humanCheck;

  const overlap = parseOverlapSeconds(input.overlapSeconds);
  if (!overlap.ok) return overlap;

  const generated = generateParticipantToken();
  const rows = await tx.execute(
    sql`select
      outcome,
      new_credential_id,
      old_credential_id,
      connection_id,
      participant_id,
      token_prefix,
      token_hint,
      scopes,
      old_expires_at,
      old_revoked_at,
      created_at
    from private.rotate_credential_in_tx(
      ${input.credentialId}::uuid,
      ${generated.tokenHash},
      ${generated.tokenHint},
      ${overlap.value}::integer
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "rotate_credential_in_tx returned empty result",
      },
    };
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("replace its token"),
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "credential cannot be rotated or overlap is invalid",
        },
      };
    case "credential_unavailable":
      return {
        ok: false,
        error: {
          _tag: "CredentialUnavailable",
          reason: "credential is unavailable, revoked, or expired",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection or agent participant is unavailable or revoked",
        },
      };
    case "already_rotated":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "credential already has a rotated successor",
        },
      };
    case "ok": {
      const rawScopes = parseStringArray(row.scopes);
      if (
        typeof row.new_credential_id !== "string" ||
        typeof row.old_credential_id !== "string" ||
        typeof row.connection_id !== "string" ||
        typeof row.participant_id !== "string" ||
        typeof row.token_prefix !== "string" ||
        typeof row.token_hint !== "string" ||
        rawScopes === undefined
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt rotated credential row",
          },
        };
      }
      const newCredId = parseCredentialId(row.new_credential_id);
      const oldCredId = parseCredentialId(row.old_credential_id);
      const connId = parseConnectionId(row.connection_id);
      const partId = parseParticipantId(row.participant_id);
      const checkedScopes = parseScopes(rawScopes);
      const oldExpiresAt = parseOptionalDate(row.old_expires_at);
      const oldRevokedAt = parseOptionalDate(row.old_revoked_at);
      const createdAt = parseOptionalDate(row.created_at);
      if (
        !newCredId.ok ||
        !oldCredId.ok ||
        !connId.ok ||
        !partId.ok ||
        !checkedScopes.ok ||
        !oldExpiresAt.ok ||
        !oldRevokedAt.ok ||
        !createdAt.ok ||
        createdAt.value === null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt rotated credential metadata",
          },
        };
      }
      return {
        ok: true,
        value: {
          newCredentialId: newCredId.value,
          oldCredentialId: oldCredId.value,
          connectionId: connId.value,
          participantId: partId.value,
          tokenPrefix: row.token_prefix,
          tokenHint: row.token_hint,
          rawToken: generated.rawToken,
          scopes: checkedScopes.value,
          oldExpiresAt: oldExpiresAt.value,
          oldRevokedAt: oldRevokedAt.value,
          createdAt: createdAt.value,
        },
      };
    }
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected rotate_credential_in_tx outcome "${row.outcome}"`,
        },
      };
  }
}

export async function revokeCredentialInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RevokeCredentialInput,
): Promise<Result<RevokedCredential, ConnectionAdminFailure | StorageFailure>> {
  const humanCheck = requireHumanPrincipal(principal, "revoke credentials");
  if (!humanCheck.ok) return humanCheck;

  const oauthRows = await tx.execute(
    sql`select
      outcome,
      family_id,
      revoked_at
    from private.revoke_oauth_family_for_credential_in_tx(
      ${input.credentialId}::uuid,
      ${input.reason ?? null}
    )`,
  );
  const oauthRow = oauthRows[0];
  if (!isRecord(oauthRow) || typeof oauthRow.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason:
          "revoke_oauth_family_for_credential_in_tx returned empty result",
      },
    };
  }
  switch (oauthRow.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "workspace admin or agent owner authority required to revoke credentials",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid credential revocation input",
        },
      };
    case "not_oauth":
    case "revoked":
      break;
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected revoke_oauth_family_for_credential_in_tx outcome "${oauthRow.outcome}"`,
        },
      };
  }

  const rows = await tx.execute(
    sql`select
      outcome,
      credential_id,
      revoked_at
    from private.revoke_credential_in_tx(
      ${input.credentialId}::uuid,
      ${input.reason ?? null}
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "revoke_credential_in_tx returned empty result",
      },
    };
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "workspace admin or agent owner authority required to revoke credentials",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid credential revocation input",
        },
      };
    case "credential_unavailable":
      return {
        ok: false,
        error: {
          _tag: "CredentialUnavailable",
          reason: "credential is unavailable in this workspace",
        },
      };
    case "ok": {
      if (typeof row.credential_id !== "string") {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt revoked credential row",
          },
        };
      }
      const credId = parseCredentialId(row.credential_id);
      const revokedAt = parseOptionalDate(row.revoked_at);
      if (!credId.ok || !revokedAt.ok || revokedAt.value === null) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt revoked credential timestamp",
          },
        };
      }
      return {
        ok: true,
        value: {
          credentialId: credId.value,
          revokedAt: revokedAt.value,
        },
      };
    }
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected revoke_credential_in_tx outcome "${row.outcome}"`,
        },
      };
  }
}

export async function setConnectionSecretInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: SetConnectionSecretInput,
): Promise<
  Result<ConnectionSecretSummary, ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(
    principal,
    "configure connection signing secrets",
  );
  if (!humanCheck.ok) return humanCheck;

  const overlap = parseOverlapSeconds(input.overlapSeconds);
  if (!overlap.ok) return overlap;

  let plaintextBytes: Buffer;
  let returnedSigningSecret: string | undefined;
  let bindingTokenHash: string | null = null;

  switch (input.purpose) {
    case "inbound_verify": {
      const parsed = parseInboundSigningSecret(input.secret);
      if (!parsed.ok) {
        return {
          ok: false,
          error: { _tag: "InvalidInput", reason: parsed.error },
        };
      }
      plaintextBytes = parsed.value;
      bindingTokenHash = createHash("sha256")
        .update(randomBytes(32))
        .digest("hex");
      break;
    }
    case "outbound_sign": {
      if (input.secret !== undefined) {
        const parsed = parseOutboundSigningSecret(input.secret);
        if (!parsed.ok) {
          return {
            ok: false,
            error: { _tag: "InvalidInput", reason: parsed.error },
          };
        }
        plaintextBytes = parsed.value;
        returnedSigningSecret = undefined;
      } else {
        const generated = generateOutboundSigningSecret();
        plaintextBytes = generated.keyBytes;
        returnedSigningSecret = generated.rawSecret;
      }
      break;
    }
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }

  const parsedSecretId = parseConnectionSecretId(randomUUID());
  if (!parsedSecretId.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "failed to generate secret identifier",
      },
    };
  }

  const sealed = cipher.seal(plaintextBytes, {
    workspaceId: principal.workspaceId,
    connectionId: input.connectionId,
    purpose: input.purpose,
    secretId: parsedSecretId.value,
  });
  if (!sealed.ok) {
    return {
      ok: false,
      error: {
        _tag: "SecretCipherUnavailable",
        reason: sealed.error.reason,
      },
    };
  }

  const rows = await tx.execute(
    sql`select
      outcome,
      secret_id,
      connection_id,
      purpose,
      version,
      key_id,
      previous_secret_id,
      previous_not_after,
      created_at
    from private.set_connection_secret_in_tx(
      ${input.connectionId}::uuid,
      ${input.purpose},
      ${parsedSecretId.value}::uuid,
      ${sealed.value.keyId},
      decode(${sealed.value.iv.toString("hex")}, 'hex'),
      decode(${sealed.value.ciphertext.toString("hex")}, 'hex'),
      decode(${sealed.value.authTag.toString("hex")}, 'hex'),
      ${overlap.value}::integer,
      ${bindingTokenHash}
    )`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "set_connection_secret_in_tx returned empty result",
      },
    };
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("set its signing secret"),
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid signing secret parameters",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection or agent participant is unavailable or revoked",
        },
      };
    case "ok": {
      if (
        typeof row.secret_id !== "string" ||
        typeof row.connection_id !== "string" ||
        !isSecretPurpose(row.purpose) ||
        typeof row.key_id !== "string" ||
        (row.previous_secret_id !== null &&
          typeof row.previous_secret_id !== "string")
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt set_connection_secret_in_tx row",
          },
        };
      }
      const secretId = parseConnectionSecretId(row.secret_id);
      const connId = parseConnectionId(row.connection_id);
      const version = parseNonNegativeInteger(row.version);
      const prevNotAfter = parseOptionalDate(row.previous_not_after);
      const createdAt = parseOptionalDate(row.created_at);
      let previousSecretId: ConnectionSecretId | null = null;
      if (row.previous_secret_id !== null) {
        const parsedPrev = parseConnectionSecretId(row.previous_secret_id);
        if (!parsedPrev.ok) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "corrupt previous_secret_id",
            },
          };
        }
        previousSecretId = parsedPrev.value;
      }
      if (
        !secretId.ok ||
        !connId.ok ||
        !version.ok ||
        version.value < 1 ||
        !prevNotAfter.ok ||
        !createdAt.ok ||
        createdAt.value === null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt connection secret metadata",
          },
        };
      }
      return {
        ok: true,
        value: {
          secretId: secretId.value,
          connectionId: connId.value,
          purpose: row.purpose,
          version: version.value,
          keyId: row.key_id,
          previousSecretId,
          previousNotAfter: prevNotAfter.value,
          createdAt: createdAt.value,
          ...(returnedSigningSecret !== undefined
            ? { signingSecret: returnedSigningSecret }
            : {}),
        },
      };
    }
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected set_connection_secret_in_tx outcome "${row.outcome}"`,
        },
      };
  }
}

export async function revokeConnectionSecretInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RevokeConnectionSecretInput,
): Promise<
  Result<RevokedConnectionSecret, ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(
    principal,
    "revoke connection signing secrets",
  );
  if (!humanCheck.ok) return humanCheck;

  const rows = await tx.execute(
    sql`select
      outcome,
      secret_id,
      revoked_at
    from private.revoke_connection_secret_in_tx(${input.secretId}::uuid)`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "revoke_connection_secret_in_tx returned empty result",
      },
    };
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "workspace admin or agent owner authority required to revoke signing secrets",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid signing secret identifier",
        },
      };
    case "secret_unavailable":
      return {
        ok: false,
        error: {
          _tag: "SecretUnavailable",
          reason: "signing secret is unavailable in this workspace",
        },
      };
    case "ok": {
      if (typeof row.secret_id !== "string") {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt revoked secret row",
          },
        };
      }
      const secretId = parseConnectionSecretId(row.secret_id);
      const revokedAt = parseOptionalDate(row.revoked_at);
      if (!secretId.ok || !revokedAt.ok || revokedAt.value === null) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt revoked secret timestamp",
          },
        };
      }
      return {
        ok: true,
        value: {
          secretId: secretId.value,
          revokedAt: revokedAt.value,
        },
      };
    }
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected revoke_connection_secret_in_tx outcome "${row.outcome}"`,
        },
      };
  }
}

export async function resealConnectionSecretInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: ResealConnectionSecretInput,
): Promise<
  Result<ResealedConnectionSecret, ConnectionAdminFailure | StorageFailure>
> {
  const humanCheck = requireHumanPrincipal(
    principal,
    "reseal connection signing secrets",
  );
  if (!humanCheck.ok) return humanCheck;

  const targetKeyId = input.targetKeyId ?? cipher.activeKeyId;

  const readRows = await tx.execute(
    sql`select
      outcome,
      secret_id,
      workspace_id,
      connection_id,
      purpose,
      version,
      key_id,
      iv,
      ciphertext,
      auth_tag
    from private.read_connection_secret_for_reseal(${input.secretId}::uuid)`,
  );
  const existing = readRows[0];
  if (!isRecord(existing) || typeof existing.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "read_connection_secret_for_reseal returned empty result",
      },
    };
  }

  switch (existing.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "workspace admin authority required to reseal signing secrets",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid signing secret identifier",
        },
      };
    case "secret_unavailable":
      return {
        ok: false,
        error: {
          _tag: "SecretUnavailable",
          reason: "signing secret is unavailable, revoked, or expired",
        },
      };
    case "ok":
      break;
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected read_connection_secret_for_reseal outcome "${existing.outcome}"`,
        },
      };
  }

  if (
    typeof existing.secret_id !== "string" ||
    typeof existing.workspace_id !== "string" ||
    typeof existing.connection_id !== "string" ||
    !isSecretPurpose(existing.purpose) ||
    typeof existing.key_id !== "string"
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt connection secret row for reseal",
      },
    };
  }
  const secretId = parseConnectionSecretId(existing.secret_id);
  const workspaceId = parseWorkspaceId(existing.workspace_id);
  const connectionId = parseConnectionId(existing.connection_id);
  const iv = parseBytea(existing.iv);
  const ciphertext = parseBytea(existing.ciphertext);
  const authTag = parseBytea(existing.auth_tag);
  if (
    !secretId.ok ||
    !workspaceId.ok ||
    !connectionId.ok ||
    !iv.ok ||
    !ciphertext.ok ||
    !authTag.ok
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt connection secret envelope columns",
      },
    };
  }

  if (existing.key_id === targetKeyId) {
    return {
      ok: false,
      error: {
        _tag: "Conflict",
        reason: `secret is already sealed under key "${targetKeyId}"`,
      },
    };
  }

  const opened = cipher.open(
    {
      keyId: existing.key_id,
      iv: iv.value,
      ciphertext: ciphertext.value,
      authTag: authTag.value,
    },
    {
      workspaceId: workspaceId.value,
      connectionId: connectionId.value,
      purpose: existing.purpose,
      secretId: secretId.value,
    },
  );
  if (!opened.ok) {
    return {
      ok: false,
      error: {
        _tag: "SecretCipherUnavailable",
        reason: `failed to open secret under key "${opened.error.keyId}"`,
      },
    };
  }

  const resealed = cipher.seal(opened.value, {
    workspaceId: workspaceId.value,
    connectionId: connectionId.value,
    purpose: existing.purpose,
    secretId: secretId.value,
    keyId: targetKeyId,
  });
  if (!resealed.ok) {
    return {
      ok: false,
      error: {
        _tag: "SecretCipherUnavailable",
        reason: resealed.error.reason,
      },
    };
  }

  const updateRows = await tx.execute(
    sql`select
      outcome,
      secret_id,
      key_id,
      updated_at
    from private.reseal_connection_secret_in_tx(
      ${secretId.value}::uuid,
      ${existing.key_id},
      ${resealed.value.keyId},
      decode(${resealed.value.iv.toString("hex")}, 'hex'),
      decode(${resealed.value.ciphertext.toString("hex")}, 'hex'),
      decode(${resealed.value.authTag.toString("hex")}, 'hex')
    )`,
  );
  const updated = updateRows[0];
  if (!isRecord(updated) || typeof updated.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "reseal_connection_secret_in_tx returned empty result",
      },
    };
  }

  switch (updated.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "workspace admin authority required to reseal signing secrets",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid reseal parameters" },
      };
    case "secret_unavailable":
      return {
        ok: false,
        error: {
          _tag: "SecretUnavailable",
          reason: "signing secret is unavailable, revoked, or expired",
        },
      };
    case "conflict":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "signing secret key id changed concurrently",
        },
      };
    case "ok": {
      if (
        typeof updated.secret_id !== "string" ||
        typeof updated.key_id !== "string"
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt resealed secret row",
          },
        };
      }
      const updatedSecretId = parseConnectionSecretId(updated.secret_id);
      const updatedAt = parseOptionalDate(updated.updated_at);
      if (!updatedSecretId.ok || !updatedAt.ok || updatedAt.value === null) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt resealed secret timestamp",
          },
        };
      }
      return {
        ok: true,
        value: {
          secretId: updatedSecretId.value,
          keyId: updated.key_id,
          updatedAt: updatedAt.value,
        },
      };
    }
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected reseal_connection_secret_in_tx outcome "${updated.outcome}"`,
        },
      };
  }
}

export async function createConnection(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: CreateConnectionInput,
): Promise<Result<CreatedConnection, ConnectionAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    createConnectionInTx(tx, principal, input),
  );
}

export async function listWorkspaceConnections(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
): Promise<
  Result<readonly ConnectionSummary[], ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listWorkspaceConnectionsInTx(tx, principal),
  );
}

export async function getWorkspaceConnection(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  connectionId: ConnectionId,
): Promise<Result<ConnectionSummary, ConnectionAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getWorkspaceConnectionInTx(tx, principal, connectionId),
  );
}

export async function updateConnectionDestination(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: UpdateConnectionDestinationInput,
): Promise<
  Result<UpdatedConnectionDestination, ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    updateConnectionDestinationInTx(tx, principal, input),
  );
}

export async function updateConnectionProvider(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: UpdateConnectionProviderInput,
): Promise<
  Result<UpdatedConnectionProvider, ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    updateConnectionProviderInTx(tx, principal, input),
  );
}

export async function revokeConnection(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RevokeConnectionInput,
): Promise<Result<RevokedConnection, ConnectionAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    revokeConnectionInTx(tx, principal, input),
  );
}

export async function issueCredential(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: IssueCredentialInput,
): Promise<Result<IssuedCredential, ConnectionAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    issueCredentialInTx(tx, principal, input),
  );
}

export async function listConnectionCredentials(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  connectionId: ConnectionId,
): Promise<
  Result<readonly CredentialSummary[], ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listConnectionCredentialsInTx(tx, principal, connectionId),
  );
}

export async function listConnectionApprovals(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
): Promise<
  Result<readonly ConnectionApproval[], ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listConnectionApprovalsInTx(tx, principal),
  );
}

export async function rotateCredential(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RotateCredentialInput,
): Promise<Result<RotatedCredential, ConnectionAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    rotateCredentialInTx(tx, principal, input),
  );
}

export async function revokeCredential(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RevokeCredentialInput,
): Promise<Result<RevokedCredential, ConnectionAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    revokeCredentialInTx(tx, principal, input),
  );
}

export async function setConnectionSecret(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: SetConnectionSecretInput,
): Promise<
  Result<ConnectionSecretSummary, ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    setConnectionSecretInTx(tx, principal, cipher, input),
  );
}

export async function revokeConnectionSecret(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RevokeConnectionSecretInput,
): Promise<
  Result<RevokedConnectionSecret, ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    revokeConnectionSecretInTx(tx, principal, input),
  );
}

export async function listConnectionSigningSecretsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  connectionId: ConnectionId,
): Promise<
  Result<
    readonly SigningSecretMetadata[],
    ConnectionAdminFailure | StorageFailure
  >
> {
  const existingConn = await getWorkspaceConnectionInTx(
    tx,
    principal,
    connectionId,
  );
  if (!existingConn.ok) return existingConn;

  const rows = await tx.execute(
    sql`select
      secret_id,
      workspace_id,
      connection_id,
      purpose,
      version,
      status,
      expires_at,
      created_at,
      revoked_at
    from private.list_connection_signing_secrets(${connectionId}::uuid)`,
  );

  const secrets: SigningSecretMetadata[] = [];
  for (const row of rows) {
    if (!isRecord(row)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt signing secret metadata row",
        },
      };
    }
    if (
      typeof row.secret_id !== "string" ||
      typeof row.workspace_id !== "string" ||
      typeof row.connection_id !== "string" ||
      (row.purpose !== "inbound_verify" && row.purpose !== "outbound_sign") ||
      typeof row.version !== "number" ||
      !Number.isSafeInteger(row.version) ||
      (row.status !== "active" &&
        row.status !== "overlapping" &&
        row.status !== "expired" &&
        row.status !== "revoked")
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "unexpected signing secret metadata column types",
        },
      };
    }
    const secretId = parseConnectionSecretId(row.secret_id);
    const wsId = parseWorkspaceId(row.workspace_id);
    const connId = parseConnectionId(row.connection_id);
    const expiresAt = parseOptionalDate(row.expires_at);
    const createdAt = parseOptionalDate(row.created_at);
    const revokedAt = parseOptionalDate(row.revoked_at);
    if (
      !secretId.ok ||
      !wsId.ok ||
      !connId.ok ||
      !expiresAt.ok ||
      !createdAt.ok ||
      createdAt.value === null ||
      !revokedAt.ok
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt signing secret metadata identifiers or timestamps",
        },
      };
    }
    secrets.push({
      secretId: secretId.value,
      workspaceId: wsId.value,
      connectionId: connId.value,
      purpose: row.purpose,
      version: row.version,
      status: row.status,
      expiresAt: expiresAt.value,
      createdAt: createdAt.value,
      revokedAt: revokedAt.value,
    });
  }

  return { ok: true, value: secrets };
}

export async function listSigningSecrets(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  connectionId: ConnectionId,
): Promise<
  Result<readonly SigningSecretMetadata[], ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listConnectionSigningSecretsInTx(tx, principal, connectionId),
  );
}

export async function resealConnectionSecret(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: ResealConnectionSecretInput,
): Promise<
  Result<ResealedConnectionSecret, ConnectionAdminFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    resealConnectionSecretInTx(tx, principal, cipher, input),
  );
}
