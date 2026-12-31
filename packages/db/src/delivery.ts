import { describeAccessRefusal } from "./access-refusal";
import type { DbFailure } from "./billing";
import type { ConnectionTransport } from "./connections";
import type { PointerWakeRow } from "@nech/domain";
import {
  parseConnectionId,
  parseConnectionSecretId,
  parseConversationId,
  parseDeliveryId,
  parseMessageId,
  parseOutboxId,
  parseParticipantId,
  parseWorkspaceId,
  type ConnectionId,
  type ConnectionSecretId,
  type ConversationId,
  type DeliveryId,
  type DeliveryWorkerPrincipal,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import {
  parseBigIntString,
  type RawStoredMessageRow,
  type SearchConversationKind,
} from "./messaging";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export const DEFAULT_DELIVERY_LIST_LIMIT = 50;
export const MAX_DELIVERY_LIST_LIMIT = 100;
export const MAX_DELIVERY_REDRIVE_BATCH_LIMIT = 50;
export const DEFAULT_DUE_OUTBOX_LIMIT = 100;
export const MAX_DUE_OUTBOX_LIMIT = 500;

export const DELIVERY_STATUS_VALUES = [
  "pending",
  "leased",
  "sent",
  "dead_letter",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUS_VALUES)[number];

export const OUTBOX_STATUS_VALUES = [
  "pending",
  "processing",
  "delivered",
  "dead_letter",
] as const;
export type OutboxStatus = (typeof OUTBOX_STATUS_VALUES)[number];

export const DELIVERY_TRANSIENT_CODES = [
  "HTTP_408",
  "HTTP_429",
  "HTTP_5XX",
  "DNS_FAILURE",
  "TIMEOUT",
  "TRANSPORT_ERROR",
] as const;
export type DeliveryTransientCode = (typeof DELIVERY_TRANSIENT_CODES)[number];

export const DELIVERY_TERMINAL_CODES = [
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
] as const;
export type DeliveryTerminalCode = (typeof DELIVERY_TERMINAL_CODES)[number];

export type DeliveryCompletionTerminalCode = Exclude<
  DeliveryTerminalCode,
  "MAX_ATTEMPTS" | "TTL_EXPIRED"
>;

export const DELIVERY_FAILURE_CODE_VALUES = [
  ...DELIVERY_TRANSIENT_CODES,
  ...DELIVERY_TERMINAL_CODES,
  "LEASE_EXPIRED",
] as const;
export type DeliveryFailureCode = (typeof DELIVERY_FAILURE_CODE_VALUES)[number];

export interface DueOutboxTarget {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
}

export type ExpandOutboxResult =
  | {
      readonly kind: "expanded";
      readonly targetCount: number;
      readonly outboxStatus: OutboxStatus;
    }
  | {
      readonly kind: "already_expanded";
      readonly targetCount: number;
      readonly outboxStatus: OutboxStatus;
    }
  | { readonly kind: "busy" }
  | { readonly kind: "not_found" }
  | { readonly kind: "forbidden" };

export interface ClaimedDelivery {
  readonly deliveryId: DeliveryId;
  readonly leaseToken: bigint;
  readonly attempt: number;
  readonly connectionId: ConnectionId;
  readonly destinationUrl: string;
  readonly recipientParticipantId: ParticipantId;
  readonly expiresAt: Date;
}

export type ClaimDeliveryResult =
  | {
      readonly kind: "claimed";
      readonly delivery: ClaimedDelivery;
      readonly outboxStatus: OutboxStatus;
    }
  | {
      readonly kind: "dead_lettered";
      readonly deliveryId: DeliveryId;
      readonly leaseToken: bigint;
      readonly attempt: number;
      readonly connectionId: ConnectionId;
      readonly recipientParticipantId: ParticipantId;
      readonly deadLetterReason: DeliveryTerminalCode;
      readonly outboxStatus: OutboxStatus;
    }
  | {
      readonly kind: "none";
      readonly nextDueAt: Date | null;
      readonly outboxStatus: OutboxStatus;
    }
  | { readonly kind: "busy" }
  | { readonly kind: "not_found" }
  | { readonly kind: "forbidden" };

export interface OutboundSignEnvelopeRecord {
  readonly secretId: ConnectionSecretId;
  readonly version: number;
  readonly keyId: string;
  readonly iv: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}

export interface RawDeliveryMention {
  readonly participantId: ParticipantId;
  readonly displayName: string | null;
  readonly handle: string | null;
  readonly source: "explicit" | "inline";
}

interface DeliveryRoute {
  readonly transport: ConnectionTransport;
  readonly provider: string;
}
export interface DeliveryPayloadRecord {
  readonly deliveryId: DeliveryId;
  readonly connectionId: ConnectionId;
  readonly recipientParticipantId: ParticipantId;
  readonly destinationUrl: string | null;
  readonly targetActive: boolean;
  readonly conversationId: ConversationId;
  readonly conversationKind: SearchConversationKind;
  readonly channelSlug: string | null;
  readonly channelName: string | null;
  readonly rawMessage: RawStoredMessageRow;
  readonly replyCount: number;
  readonly latestReplyAt: Date | null;
  readonly mentions: readonly RawDeliveryMention[];
  readonly envelopes: readonly OutboundSignEnvelopeRecord[];
}

export type CompleteDeliveryVerdict =
  | {
      readonly verdict: "sent";
      readonly httpStatus: number;
    }
  | {
      readonly verdict: "transient";
      readonly failureCode: DeliveryTransientCode;
      readonly httpStatus: number | null;
      readonly retryDelayMs: number;
    }
  | {
      readonly verdict: "terminal";
      readonly failureCode: DeliveryCompletionTerminalCode;
      readonly httpStatus: number | null;
    };

export type InactiveDeliveryTarget = Pick<
  DeliveryPayloadRecord,
  "deliveryId" | "connectionId" | "recipientParticipantId" | "conversationId"
>;
export interface PointerDeliveryPayloadRecord extends InactiveDeliveryTarget {
  readonly destinationUrl: string | null;
  readonly targetActive: true;
  readonly envelopes: readonly OutboundSignEnvelopeRecord[];
  readonly pointer: PointerWakeRow;
}
export type LoadedDeliveryPayload<
  Route extends Partial<DeliveryRoute> = Partial<DeliveryRoute>,
> =
  | { readonly mode: "full"; readonly record: DeliveryPayloadRecord & Route }
  | {
      readonly mode: "pointer";
      readonly record: PointerDeliveryPayloadRecord & Route;
    }
  | { readonly mode: "inactive"; readonly record: InactiveDeliveryTarget };

export interface CompleteDeliveryInput {
  readonly deliveryId: DeliveryId;
  readonly leaseToken: bigint;
  readonly outcome: CompleteDeliveryVerdict;
  readonly startedAt: Date;
}

export type CompleteDeliveryResult =
  | {
      readonly kind: "ok";
      readonly status: DeliveryStatus;
      readonly outboxStatus: OutboxStatus;
      readonly nextAttemptAt: Date | null;
      readonly deadLetterReason: DeliveryTerminalCode | null;
    }
  | { readonly kind: "stale_lease" }
  | { readonly kind: "forbidden" };

export interface DeliverySummary {
  readonly id: DeliveryId;
  readonly connectionId: ConnectionId;
  readonly recipientParticipantId: ParticipantId;
  readonly outboxId: OutboxId;
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly redriveGeneration: number;
  readonly nextAttemptAt: Date;
  readonly expiresAt: Date;
  readonly lastFailureCode: DeliveryFailureCode | null;
  readonly deadLetterReason: DeliveryTerminalCode | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ListDeliveriesInput {
  readonly status?: DeliveryStatus | undefined;
  readonly connectionId?: ConnectionId | undefined;
  readonly beforeDeliveryId?: DeliveryId | undefined;
  readonly limit: number;
}

export interface ListDeliveriesResult {
  readonly items: readonly DeliverySummary[];
  readonly hasMore: boolean;
  readonly nextBeforeDeliveryId: DeliveryId | null;
}

export type RedriveDeliveriesInput =
  | {
      readonly mode: "single";
      readonly deliveryId: DeliveryId;
    }
  | {
      readonly mode: "batch";
      readonly connectionId: ConnectionId;
      readonly limit: number;
    };

export interface RedrivenDeliveryItem {
  readonly deliveryId: DeliveryId;
  readonly outboxId: OutboxId;
  readonly expiresAt: Date;
  readonly redriveGeneration: number;
}

export interface RedriveDeliveriesResult {
  readonly connectionId: ConnectionId;
  readonly redriven: readonly RedrivenDeliveryItem[];
  readonly skippedInactive: number;
  readonly hasMore: boolean;
}

export type DeliveryAdminFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "DeliveryUnavailable"; readonly reason: string }
  | { readonly _tag: "ConnectionUnavailable"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string };

const HEX_PATTERN = /^(?:[0-9a-f]{2})+$/i;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return (
    value === "pending" ||
    value === "leased" ||
    value === "sent" ||
    value === "dead_letter"
  );
}

function isOutboxStatus(value: unknown): value is OutboxStatus {
  return (
    value === "pending" ||
    value === "processing" ||
    value === "delivered" ||
    value === "dead_letter"
  );
}

function isDeliveryTerminalCode(value: unknown): value is DeliveryTerminalCode {
  if (typeof value !== "string") return false;
  for (const candidate of DELIVERY_TERMINAL_CODES) {
    if (candidate === value) return true;
  }
  return false;
}

function isDeliveryFailureCode(value: unknown): value is DeliveryFailureCode {
  if (typeof value !== "string") return false;
  for (const candidate of DELIVERY_FAILURE_CODE_VALUES) {
    if (candidate === value) return true;
  }
  return false;
}

function isConversationKind(value: unknown): value is SearchConversationKind {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function parseNonNegativeInt(value: unknown): Result<number, string> {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return { ok: true, value };
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return { ok: true, value: parsed };
    }
  }
  return { ok: false, error: "invalid non-negative integer" };
}

function parseNonNegativeBigInt(value: unknown): Result<bigint, string> {
  if (typeof value === "bigint" && value >= 0n) {
    return { ok: true, value };
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return { ok: true, value: BigInt(value) };
  }
  if (typeof value === "string") {
    return parseBigIntString(value);
  }
  return { ok: false, error: "invalid non-negative bigint" };
}

function parseRequiredDate(
  value: unknown,
  label: string,
): Result<Date, string> {
  const parsed = parseOptionalDate(value);
  if (!parsed.ok || parsed.value === null) {
    return { ok: false, error: `missing or invalid ${label}` };
  }
  return { ok: true, value: parsed.value };
}

function parseHexBuffer(
  value: unknown,
  label: string,
  expectedLength?: number,
): Result<Buffer, string> {
  if (typeof value !== "string" || !HEX_PATTERN.test(value)) {
    return { ok: false, error: `invalid hex ${label}` };
  }
  const buf = Buffer.from(value, "hex");
  if (expectedLength !== undefined && buf.length !== expectedLength) {
    return {
      ok: false,
      error: `invalid ${label} length ${String(buf.length)}`,
    };
  }
  if (buf.length === 0) {
    return { ok: false, error: `empty ${label}` };
  }
  return { ok: true, value: buf };
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function storageError(reason: string): {
  readonly ok: false;
  readonly error: StorageFailure;
} {
  return {
    ok: false,
    error: { _tag: "StorageUnavailable", reason },
  };
}

export async function listDueOutboxForWorker(
  rlsDb: RlsDb,
  limit = DEFAULT_DUE_OUTBOX_LIMIT,
): Promise<Result<readonly DueOutboxTarget[], StorageFailure>> {
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_DUE_OUTBOX_LIMIT
  ) {
    return storageError("due outbox limit must be between 1 and 500");
  }
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageError("unrecognized database handle rejected at boundary");
  }
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select workspace_id, outbox_id
        from private.list_due_outbox_for_worker(${limit}::integer)`;
    });
    const targets: DueOutboxTarget[] = [];
    for (const row of rows) {
      if (!isRecord(row)) {
        return storageError("malformed due outbox row");
      }
      if (
        typeof row.workspace_id !== "string" ||
        typeof row.outbox_id !== "string"
      ) {
        return storageError("unexpected due outbox identifier types");
      }
      const ws = parseWorkspaceId(row.workspace_id);
      const outbox = parseOutboxId(row.outbox_id);
      if (!ws.ok || !outbox.ok) {
        return storageError("corrupt due outbox identifiers");
      }
      targets.push({ workspaceId: ws.value, outboxId: outbox.value });
    }
    return { ok: true, value: Object.freeze(targets) };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function expandOutboxInTx(
  tx: RlsTx,
  outboxId: OutboxId,
): Promise<Result<ExpandOutboxResult, StorageFailure>> {
  const rows = await tx.execute(
    sql`select outcome, target_count, outbox_status
        from private.expand_outbox_in_tx(${outboxId}::uuid)`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("expand_outbox_in_tx returned no outcome");
  }
  if (
    first.outcome === "busy" ||
    first.outcome === "not_found" ||
    first.outcome === "forbidden"
  ) {
    return { ok: true, value: { kind: first.outcome } };
  }
  if (first.outcome === "expanded" || first.outcome === "already_expanded") {
    const count = parseNonNegativeInt(first.target_count);
    if (!count.ok || !isOutboxStatus(first.outbox_status)) {
      return storageError("corrupt expand_outbox_in_tx payload");
    }
    return {
      ok: true,
      value: {
        kind: first.outcome,
        targetCount: count.value,
        outboxStatus: first.outbox_status,
      },
    };
  }
  return storageError(
    `unexpected expand_outbox_in_tx outcome ${first.outcome}`,
  );
}

export async function expandOutbox(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  outboxId: OutboxId,
): Promise<Result<ExpandOutboxResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    expandOutboxInTx(tx, outboxId),
  );
}

export async function claimDeliveryInTx(
  tx: RlsTx,
  outboxId: OutboxId,
): Promise<Result<ClaimDeliveryResult, StorageFailure>> {
  const rows = await tx.execute(
    sql`select
          outcome,
          delivery_id,
          lease_token,
          attempt,
          connection_id,
          destination_url,
          recipient_participant_id,
          expires_at,
          next_due_at,
          dead_letter_reason,
          outbox_status
        from private.claim_delivery_in_tx(${outboxId}::uuid)`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("claim_delivery_in_tx returned no outcome");
  }
  if (
    first.outcome === "busy" ||
    first.outcome === "not_found" ||
    first.outcome === "forbidden"
  ) {
    return { ok: true, value: { kind: first.outcome } };
  }
  if (first.outcome === "none") {
    const nextDue = parseOptionalDate(first.next_due_at);
    if (!nextDue.ok || !isOutboxStatus(first.outbox_status)) {
      return storageError("corrupt claim_delivery_in_tx none payload");
    }
    return {
      ok: true,
      value: {
        kind: "none",
        nextDueAt: nextDue.value,
        outboxStatus: first.outbox_status,
      },
    };
  }

  if (
    typeof first.delivery_id !== "string" ||
    typeof first.connection_id !== "string" ||
    typeof first.recipient_participant_id !== "string" ||
    !isOutboxStatus(first.outbox_status)
  ) {
    return storageError("corrupt claim_delivery_in_tx identifiers");
  }
  const deliveryId = parseDeliveryId(first.delivery_id);
  const connectionId = parseConnectionId(first.connection_id);
  const recipientId = parseParticipantId(first.recipient_participant_id);
  const leaseToken = parseNonNegativeBigInt(first.lease_token);
  const attempt = parseNonNegativeInt(first.attempt);
  if (
    !deliveryId.ok ||
    !connectionId.ok ||
    !recipientId.ok ||
    !leaseToken.ok ||
    !attempt.ok
  ) {
    return storageError("corrupt claim_delivery_in_tx scalars");
  }

  if (first.outcome === "dead_lettered") {
    if (!isDeliveryTerminalCode(first.dead_letter_reason)) {
      return storageError("corrupt claim_delivery_in_tx dead_letter_reason");
    }
    return {
      ok: true,
      value: {
        kind: "dead_lettered",
        deliveryId: deliveryId.value,
        leaseToken: leaseToken.value,
        attempt: attempt.value,
        connectionId: connectionId.value,
        recipientParticipantId: recipientId.value,
        deadLetterReason: first.dead_letter_reason,
        outboxStatus: first.outbox_status,
      },
    };
  }

  if (first.outcome === "claimed") {
    const expiresAt = parseRequiredDate(first.expires_at, "expires_at");
    if (!expiresAt.ok || typeof first.destination_url !== "string") {
      return storageError("corrupt claim_delivery_in_tx claimed payload");
    }
    return {
      ok: true,
      value: {
        kind: "claimed",
        delivery: {
          deliveryId: deliveryId.value,
          leaseToken: leaseToken.value,
          attempt: attempt.value,
          connectionId: connectionId.value,
          destinationUrl: first.destination_url,
          recipientParticipantId: recipientId.value,
          expiresAt: expiresAt.value,
        },
        outboxStatus: first.outbox_status,
      },
    };
  }

  return storageError(
    `unexpected claim_delivery_in_tx outcome ${first.outcome}`,
  );
}

export async function claimDelivery(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  outboxId: OutboxId,
): Promise<Result<ClaimDeliveryResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    claimDeliveryInTx(tx, outboxId),
  );
}

export async function loadDeliveryPayloadInTx(
  tx: RlsTx,
  deliveryId: DeliveryId,
  leaseToken: bigint,
): Promise<
  Result<LoadedDeliveryPayload<DeliveryRoute> | null, StorageFailure>
> {
  const rows = await tx.execute(
    sql`select
          delivery_id,
          connection_id,
          recipient_participant_id,
          destination_url,
          target_active,
          conversation_id,
          conversation_kind,
          channel_slug,
          channel_name,
          message_json,
          reply_count,
          latest_reply_at,
          mentions_json,
          envelopes_json,payload_mode,pointer_json,transport,provider
        from private.load_delivery_payload_in_tx(
          ${deliveryId}::uuid,
          ${leaseToken.toString()}::bigint
        )`,
  );
  const first = rows[0];
  if (first === undefined) {
    return { ok: true, value: null };
  }
  if (!isRecord(first)) {
    return storageError("malformed load_delivery_payload_in_tx row");
  }

  if (
    typeof first.delivery_id !== "string" ||
    typeof first.connection_id !== "string" ||
    typeof first.recipient_participant_id !== "string" ||
    typeof first.conversation_id !== "string" ||
    typeof first.target_active !== "boolean" ||
    (first.transport !== "mcp" &&
      first.transport !== "rest" &&
      first.transport !== "webhook" &&
      first.transport !== "a2a") ||
    typeof first.provider !== "string" ||
    (first.payload_mode !== "pointer" && first.payload_mode !== "full") ||
    (first.destination_url !== null &&
      typeof first.destination_url !== "string") ||
    (first.channel_slug !== null && typeof first.channel_slug !== "string") ||
    (first.channel_name !== null && typeof first.channel_name !== "string")
  ) {
    return storageError("corrupt load_delivery_payload_in_tx metadata");
  }

  const parsedDelivery = parseDeliveryId(first.delivery_id);
  const parsedConnection = parseConnectionId(first.connection_id);
  const parsedRecipient = parseParticipantId(first.recipient_participant_id);
  const parsedConversation = parseConversationId(first.conversation_id);
  if (
    !parsedDelivery.ok ||
    !parsedConnection.ok ||
    !parsedRecipient.ok ||
    !parsedConversation.ok ||
    parsedDelivery.value !== deliveryId
  )
    return storageError("corrupt load_delivery_payload_in_tx identifiers");
  const ids: InactiveDeliveryTarget = {
    deliveryId: parsedDelivery.value,
    connectionId: parsedConnection.value,
    recipientParticipantId: parsedRecipient.value,
    conversationId: parsedConversation.value,
  };
  if (first.payload_mode === "pointer" && !first.target_active)
    return { ok: true, value: { mode: "inactive", record: ids } };
  const rawEnvelopes = parseJsonValue(first.envelopes_json);
  if (!Array.isArray(rawEnvelopes)) {
    return storageError("corrupt delivery payload envelopes_json");
  }
  const envelopes: OutboundSignEnvelopeRecord[] = [];
  for (const item of rawEnvelopes) {
    if (
      !isRecord(item) ||
      typeof item.secretId !== "string" ||
      typeof item.keyId !== "string"
    ) {
      return storageError("corrupt delivery payload envelope entry");
    }
    const secretId = parseConnectionSecretId(item.secretId);
    const version = parseNonNegativeInt(item.version);
    const iv = parseHexBuffer(item.ivHex, "iv", 12);
    const ciphertext = parseHexBuffer(item.ciphertextHex, "ciphertext");
    const authTag = parseHexBuffer(item.authTagHex, "authTag", 16);
    if (
      !secretId.ok ||
      !version.ok ||
      !iv.ok ||
      !ciphertext.ok ||
      !authTag.ok
    ) {
      return storageError("corrupt delivery payload envelope bytes");
    }
    envelopes.push({
      secretId: secretId.value,
      version: version.value,
      keyId: item.keyId,
      iv: iv.value,
      ciphertext: ciphertext.value,
      authTag: authTag.value,
    });
  }

  const route: DeliveryRoute = {
    transport: first.transport,
    provider: first.provider,
  };
  const shared = {
    ...route,
    ...ids,
    destinationUrl: first.destination_url,
    envelopes: Object.freeze(envelopes),
  };
  switch (first.payload_mode) {
    case "pointer": {
      const raw = parseJsonValue(first.pointer_json);
      if (
        !isRecord(raw) ||
        Object.keys(raw).length !== 6 ||
        typeof raw.workspaceId !== "string" ||
        typeof raw.messageId !== "string" ||
        typeof raw.conversationId !== "string" ||
        (raw.threadRootMessageId !== null &&
          typeof raw.threadRootMessageId !== "string")
      )
        return storageError("corrupt pointer projection");
      const workspace = parseWorkspaceId(raw.workspaceId);
      const conversation = parseConversationId(raw.conversationId);
      const message = parseMessageId(raw.messageId);
      const root =
        raw.threadRootMessageId === null
          ? null
          : parseMessageId(raw.threadRootMessageId);
      const sequence = parseNonNegativeBigInt(raw.sequence);
      const postedAt = parseRequiredDate(raw.postedAt, "postedAt");
      if (
        !workspace.ok ||
        !conversation.ok ||
        conversation.value !== ids.conversationId ||
        !message.ok ||
        (root !== null && !root.ok) ||
        !sequence.ok ||
        sequence.value === 0n ||
        !postedAt.ok
      )
        return storageError("invalid pointer fields");
      const pointer: PointerWakeRow = {
        deliveryId,
        workspaceId: workspace.value,
        conversationId: conversation.value,
        messageId: message.value,
        threadRootMessageId: root?.value ?? null,
        sequence: sequence.value,
        postedAt: postedAt.value,
      };
      return {
        ok: true,
        value: {
          mode: "pointer",
          record: { ...shared, targetActive: true, pointer },
        },
      };
    }
    case "full":
      break;
    default: {
      const unhandled: never = first.payload_mode;
      return unhandled;
    }
  }
  const replyCount = parseNonNegativeInt(first.reply_count);
  const latestReplyAt = parseOptionalDate(first.latest_reply_at);
  if (
    !isConversationKind(first.conversation_kind) ||
    !replyCount.ok ||
    !latestReplyAt.ok
  )
    return storageError("invalid full delivery fields");
  const rawMsg = parseJsonValue(first.message_json);
  if (!isRecord(rawMsg)) {
    return storageError("corrupt delivery payload message_json");
  }
  const msgSequence = parseNonNegativeBigInt(rawMsg.sequence);
  const msgPostedAt = parseRequiredDate(rawMsg.postedAt, "postedAt");
  const msgEditedAt = parseOptionalDate(rawMsg.editedAt);
  const redactedAt = parseOptionalDate(rawMsg.redactedAt ?? null);
  const msgDeletedAt = parseOptionalDate(rawMsg.deletedAt);
  const msgRevisionCount = parseNonNegativeInt(rawMsg.revisionCount);
  if (
    typeof rawMsg.id !== "string" ||
    typeof rawMsg.conversationId !== "string" ||
    typeof rawMsg.senderParticipantId !== "string" ||
    (rawMsg.senderDisplayName !== null &&
      typeof rawMsg.senderDisplayName !== "string") ||
    typeof rawMsg.kind !== "string" ||
    (rawMsg.requestId !== null && typeof rawMsg.requestId !== "string") ||
    (rawMsg.handoffId !== undefined &&
      rawMsg.handoffId !== null &&
      typeof rawMsg.handoffId !== "string") ||
    (rawMsg.knowledgeRequestId !== undefined &&
      rawMsg.knowledgeRequestId !== null &&
      typeof rawMsg.knowledgeRequestId !== "string") ||
    (rawMsg.correlationId !== null &&
      typeof rawMsg.correlationId !== "string") ||
    (rawMsg.causationId !== null && typeof rawMsg.causationId !== "string") ||
    (rawMsg.threadRootMessageId !== null &&
      typeof rawMsg.threadRootMessageId !== "string") ||
    typeof rawMsg.broadcastToChannel !== "boolean" ||
    !msgSequence.ok ||
    !msgPostedAt.ok ||
    !msgEditedAt.ok ||
    !redactedAt.ok ||
    (rawMsg.redactedByParticipantId != null &&
      typeof rawMsg.redactedByParticipantId !== "string") ||
    !msgDeletedAt.ok ||
    !msgRevisionCount.ok
  ) {
    return storageError("corrupt delivery payload message fields");
  }

  const rawMessage: RawStoredMessageRow = {
    id: rawMsg.id,
    conversationId: rawMsg.conversationId,
    senderParticipantId: rawMsg.senderParticipantId,
    senderDisplayName: rawMsg.senderDisplayName,
    sequence: msgSequence.value,
    kind: rawMsg.kind,
    requestId: rawMsg.requestId,
    handoffId: typeof rawMsg.handoffId === "string" ? rawMsg.handoffId : null,
    knowledgeRequestId:
      typeof rawMsg.knowledgeRequestId === "string"
        ? rawMsg.knowledgeRequestId
        : null,
    correlationId: rawMsg.correlationId,
    causationId: rawMsg.causationId,
    postedAt: msgPostedAt.value,
    threadRootMessageId: rawMsg.threadRootMessageId,
    syncExternal: rawMsg.syncExternal !== false,
    broadcastToChannel: rawMsg.broadcastToChannel,
    revisionCount: msgRevisionCount.value,
    editedAt: msgEditedAt.value,
    deletedAt: msgDeletedAt.value,
    ...(rawMsg.redactedAt !== undefined
      ? { redactedAt: redactedAt.value }
      : {}),
    redactedByParticipantId: rawMsg.redactedByParticipantId ?? null,
    blocks: rawMsg.blocks,
  };

  const rawMentions = parseJsonValue(first.mentions_json);
  if (!Array.isArray(rawMentions)) {
    return storageError("corrupt delivery payload mentions_json");
  }
  const mentions: RawDeliveryMention[] = [];
  for (const item of rawMentions) {
    if (
      !isRecord(item) ||
      typeof item.participantId !== "string" ||
      (item.displayName !== null && typeof item.displayName !== "string") ||
      (item.handle !== undefined &&
        item.handle !== null &&
        typeof item.handle !== "string") ||
      (item.source !== "explicit" && item.source !== "inline")
    ) {
      return storageError("corrupt delivery payload mention entry");
    }
    const parsedMentionPid = parseParticipantId(item.participantId);
    if (!parsedMentionPid.ok) {
      return storageError("corrupt delivery payload mention participant id");
    }
    mentions.push({
      participantId: parsedMentionPid.value,
      displayName: item.displayName,
      handle: typeof item.handle === "string" ? item.handle : null,
      source: item.source,
    });
  }

  return {
    ok: true,
    value: {
      mode: "full",
      record: {
        ...shared,
        targetActive: first.target_active,
        conversationKind: first.conversation_kind,
        channelSlug: first.channel_slug,
        channelName: first.channel_name,
        rawMessage,
        replyCount: replyCount.value,
        latestReplyAt: latestReplyAt.value,
        mentions: Object.freeze(mentions),
      },
    },
  };
}

export async function loadDeliveryPayload(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  deliveryId: DeliveryId,
  leaseToken: bigint,
): Promise<Result<LoadedDeliveryPayload<DeliveryRoute> | null, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    loadDeliveryPayloadInTx(tx, deliveryId, leaseToken),
  );
}

export async function completeDeliveryInTx(
  tx: RlsTx,
  input: CompleteDeliveryInput,
): Promise<Result<CompleteDeliveryResult, StorageFailure>> {
  let verdict: "sent" | "transient" | "terminal";
  let failureCode: string | null;
  let httpStatus: number | null;
  let retryDelayMs: number | null;

  switch (input.outcome.verdict) {
    case "sent":
      verdict = "sent";
      failureCode = null;
      httpStatus = input.outcome.httpStatus;
      retryDelayMs = null;
      break;
    case "transient":
      verdict = "transient";
      failureCode = input.outcome.failureCode;
      httpStatus = input.outcome.httpStatus;
      retryDelayMs = input.outcome.retryDelayMs;
      break;
    case "terminal":
      verdict = "terminal";
      failureCode = input.outcome.failureCode;
      httpStatus = input.outcome.httpStatus;
      retryDelayMs = null;
      break;
    default: {
      const unhandled: never = input.outcome;
      return unhandled;
    }
  }

  const rows = await tx.execute(
    sql`select
          outcome,
          status,
          outbox_status,
          next_attempt_at,
          dead_letter_reason
        from private.complete_delivery_in_tx(
          ${input.deliveryId}::uuid,
          ${input.leaseToken.toString()}::bigint,
          ${verdict}::text,
          ${failureCode}::text,
          ${httpStatus}::integer,
          ${retryDelayMs}::integer,
          ${input.startedAt.toISOString()}::timestamptz
        )`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("complete_delivery_in_tx returned no outcome");
  }
  if (first.outcome === "stale_lease" || first.outcome === "forbidden") {
    return { ok: true, value: { kind: first.outcome } };
  }
  if (first.outcome === "ok") {
    const nextAttemptAt = parseOptionalDate(first.next_attempt_at);
    if (
      !isDeliveryStatus(first.status) ||
      !isOutboxStatus(first.outbox_status) ||
      !nextAttemptAt.ok ||
      (first.dead_letter_reason !== null &&
        !isDeliveryTerminalCode(first.dead_letter_reason))
    ) {
      return storageError("corrupt complete_delivery_in_tx ok payload");
    }
    return {
      ok: true,
      value: {
        kind: "ok",
        status: first.status,
        outboxStatus: first.outbox_status,
        nextAttemptAt: nextAttemptAt.value,
        deadLetterReason: first.dead_letter_reason,
      },
    };
  }
  return storageError(
    `unexpected complete_delivery_in_tx outcome ${first.outcome}`,
  );
}

export async function completeDelivery(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  input: CompleteDeliveryInput,
): Promise<Result<CompleteDeliveryResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    completeDeliveryInTx(tx, input),
  );
}

export async function listDeliveriesInTx(
  tx: RlsTx,
  input: ListDeliveriesInput,
): Promise<
  Result<ListDeliveriesResult, DeliveryAdminFailure | StorageFailure>
> {
  if (
    !Number.isSafeInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > MAX_DELIVERY_LIST_LIMIT
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `limit must be between 1 and ${String(MAX_DELIVERY_LIST_LIMIT)}`,
      },
    };
  }

  const rows = await tx.execute(
    sql`select
          outcome,
          id,
          connection_id,
          recipient_participant_id,
          outbox_id,
          message_id,
          conversation_id,
          status,
          attempt,
          redrive_generation,
          next_attempt_at,
          expires_at,
          last_failure_code,
          dead_letter_reason,
          created_at,
          updated_at
        from private.list_deliveries_in_tx(
          ${input.status ?? null}::text,
          ${input.connectionId ?? null}::uuid,
          ${input.beforeDeliveryId ?? null}::uuid,
          ${input.limit}::integer
        )`,
  );

  if (rows.length === 0) {
    return {
      ok: true,
      value: { items: [], hasMore: false, nextBeforeDeliveryId: null },
    };
  }

  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("malformed list_deliveries_in_tx response");
  }
  if (first.outcome === "forbidden") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason:
          "workspace admin or agent owner authority is required to list deliveries",
      },
    };
  }
  if (first.outcome === "invalid_input") {
    return {
      ok: false,
      error: { _tag: "InvalidInput", reason: "invalid delivery list query" },
    };
  }
  if (first.outcome === "not_found") {
    return {
      ok: false,
      error: {
        _tag: "DeliveryUnavailable",
        reason: "delivery cursor anchor was not found",
      },
    };
  }
  if (first.outcome !== "ok") {
    return storageError(
      `unexpected list_deliveries_in_tx outcome ${first.outcome}`,
    );
  }

  const hasMore = rows.length > input.limit;
  const sliced = hasMore ? rows.slice(0, input.limit) : rows;
  const items: DeliverySummary[] = [];

  for (const row of sliced) {
    if (!isRecord(row) || row.outcome !== "ok") {
      return storageError("malformed delivery summary row");
    }
    if (
      typeof row.id !== "string" ||
      typeof row.connection_id !== "string" ||
      typeof row.recipient_participant_id !== "string" ||
      typeof row.outbox_id !== "string" ||
      typeof row.message_id !== "string" ||
      typeof row.conversation_id !== "string" ||
      !isDeliveryStatus(row.status) ||
      (row.last_failure_code !== null &&
        !isDeliveryFailureCode(row.last_failure_code)) ||
      (row.dead_letter_reason !== null &&
        !isDeliveryTerminalCode(row.dead_letter_reason))
    ) {
      return storageError("corrupt delivery summary fields");
    }
    const id = parseDeliveryId(row.id);
    const connectionId = parseConnectionId(row.connection_id);
    const recipientParticipantId = parseParticipantId(
      row.recipient_participant_id,
    );
    const outboxId = parseOutboxId(row.outbox_id);
    const messageId = parseMessageId(row.message_id);
    const conversationId = parseConversationId(row.conversation_id);
    const attempts = parseNonNegativeInt(row.attempt);
    const redriveGeneration = parseNonNegativeInt(row.redrive_generation);
    const nextAttemptAt = parseRequiredDate(
      row.next_attempt_at,
      "next_attempt_at",
    );
    const expiresAt = parseRequiredDate(row.expires_at, "expires_at");
    const createdAt = parseRequiredDate(row.created_at, "created_at");
    const updatedAt = parseRequiredDate(row.updated_at, "updated_at");
    if (
      !id.ok ||
      !connectionId.ok ||
      !recipientParticipantId.ok ||
      !outboxId.ok ||
      !messageId.ok ||
      !conversationId.ok ||
      !attempts.ok ||
      !redriveGeneration.ok ||
      !nextAttemptAt.ok ||
      !expiresAt.ok ||
      !createdAt.ok ||
      !updatedAt.ok
    ) {
      return storageError("corrupt delivery summary scalars");
    }
    items.push({
      id: id.value,
      connectionId: connectionId.value,
      recipientParticipantId: recipientParticipantId.value,
      outboxId: outboxId.value,
      messageId: messageId.value,
      conversationId: conversationId.value,
      status: row.status,
      attempts: attempts.value,
      redriveGeneration: redriveGeneration.value,
      nextAttemptAt: nextAttemptAt.value,
      expiresAt: expiresAt.value,
      lastFailureCode: row.last_failure_code,
      deadLetterReason: row.dead_letter_reason,
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
    });
  }

  const last = items[items.length - 1];
  return {
    ok: true,
    value: {
      items: Object.freeze(items),
      hasMore,
      nextBeforeDeliveryId: hasMore && last !== undefined ? last.id : null,
    },
  };
}

export async function listDeliveries(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: ListDeliveriesInput,
): Promise<Result<ListDeliveriesResult, DeliveryAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listDeliveriesInTx(tx, input),
  );
}

export async function redriveDeliveriesInTx(
  tx: RlsTx,
  input: RedriveDeliveriesInput,
): Promise<
  Result<RedriveDeliveriesResult, DeliveryAdminFailure | StorageFailure>
> {
  let deliveryIdParam: string | null;
  let connectionIdParam: string | null;
  let limitParam: number | null;

  switch (input.mode) {
    case "single":
      deliveryIdParam = input.deliveryId;
      connectionIdParam = null;
      limitParam = null;
      break;
    case "batch":
      if (
        !Number.isSafeInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > MAX_DELIVERY_REDRIVE_BATCH_LIMIT
      ) {
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason: `limit must be between 1 and ${String(MAX_DELIVERY_REDRIVE_BATCH_LIMIT)}`,
          },
        };
      }
      deliveryIdParam = null;
      connectionIdParam = input.connectionId;
      limitParam = input.limit;
      break;
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }

  const rows = await tx.execute(
    sql`select
          outcome,
          connection_id,
          redriven,
          skipped_inactive,
          has_more
        from private.redrive_deliveries_in_tx(
          ${deliveryIdParam}::uuid,
          ${connectionIdParam}::uuid,
          ${limitParam}::integer
        )`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("redrive_deliveries_in_tx returned no outcome");
  }

  switch (first.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: describeAccessRefusal("send its failed deliveries again"),
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid redrive parameters" },
      };
    case "not_found":
      return {
        ok: false,
        error: {
          _tag: "DeliveryUnavailable",
          reason: "delivery was not found",
        },
      };
    case "connection_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConnectionUnavailable",
          reason: "connection was not found",
        },
      };
    case "not_dead_letter":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "delivery is not in dead_letter status",
        },
      };
    case "target_inactive":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "delivery target connection, participant, destination, or membership is inactive",
        },
      };
    case "ok": {
      if (
        typeof first.connection_id !== "string" ||
        typeof first.has_more !== "boolean"
      ) {
        return storageError("corrupt redrive_deliveries_in_tx metadata");
      }
      const connectionId = parseConnectionId(first.connection_id);
      const skippedInactive = parseNonNegativeInt(first.skipped_inactive);
      if (!connectionId.ok || !skippedInactive.ok) {
        return storageError("corrupt redrive_deliveries_in_tx scalars");
      }
      const rawRedriven = parseJsonValue(first.redriven);
      if (!Array.isArray(rawRedriven)) {
        return storageError("corrupt redrive_deliveries_in_tx redriven array");
      }
      const redriven: RedrivenDeliveryItem[] = [];
      for (const item of rawRedriven) {
        if (
          !isRecord(item) ||
          typeof item.deliveryId !== "string" ||
          typeof item.outboxId !== "string"
        ) {
          return storageError("corrupt redriven item entry");
        }
        const delId = parseDeliveryId(item.deliveryId);
        const outboxId = parseOutboxId(item.outboxId);
        const expiresAt = parseRequiredDate(item.expiresAt, "expiresAt");
        const gen = parseNonNegativeInt(item.redriveGeneration);
        if (!delId.ok || !outboxId.ok || !expiresAt.ok || !gen.ok) {
          return storageError("corrupt redriven item scalars");
        }
        redriven.push({
          deliveryId: delId.value,
          outboxId: outboxId.value,
          expiresAt: expiresAt.value,
          redriveGeneration: gen.value,
        });
      }
      return {
        ok: true,
        value: {
          connectionId: connectionId.value,
          redriven: Object.freeze(redriven),
          skippedInactive: skippedInactive.value,
          hasMore: first.has_more,
        },
      };
    }
    default:
      return storageError(
        `unexpected redrive_deliveries_in_tx outcome ${first.outcome}`,
      );
  }
}

export async function redriveDeliveries(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RedriveDeliveriesInput,
): Promise<Result<RedriveDeliveriesResult, DeliveryAdminFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    redriveDeliveriesInTx(tx, input),
  );
}
