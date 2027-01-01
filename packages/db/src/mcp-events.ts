import {
  parseConversationId,
  parseMessageId,
  parseOutboxId,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type DeliveryWorkerPrincipal,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type ParticipantPrincipal,
  type ParticipantScope,
  type Result,
  type SecretCipher,
  type SecretEnvelope,
  type WorkspaceId,
} from "@nech/auth";
import { isMcpEventName, type McpEventName } from "@nech/domain";
import { sql } from "drizzle-orm";
import type { DbFailure } from "./billing";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export type McpEventNameDb = McpEventName;

export type McpEventPayloadModeDb = "full" | "pointer";

export interface UpsertMcpEventSubscriptionInput {
  readonly id: string;
  readonly eventName: McpEventNameDb;
  readonly conversationId: ConversationId | null;
  readonly threadRootMessageId?: MessageId | null;
  readonly rootsOnly?: boolean;
  readonly canonicalArgumentsJson: string;
  readonly callbackUrl: string;
  readonly callbackHost: string;
  readonly secretBytes: Uint8Array;
  readonly secretSha256: string;
  readonly boundScopes: readonly ParticipantScope[];
  readonly refreshBefore: Date;
  readonly expiresAt: Date;
  readonly nowMs: number;
}

export type UpsertMcpEventSubscriptionOutcome =
  | {
      readonly kind: "ok";
      readonly id: string;
      readonly generation: number;
      readonly refreshBefore: Date;
      readonly expiresAt: Date;
      readonly rotatedOverlap: boolean;
    }
  | {
      readonly kind:
        | "forbidden"
        | "workspace_read_only"
        | "conversation_unavailable"
        | "cap_reached";
    };

export type CallerPayloadModeOutcome =
  | { readonly kind: "ok"; readonly payloadMode: McpEventPayloadModeDb }
  | { readonly kind: "forbidden" };

export type UnsubscribeMcpEventOutcome =
  | { readonly kind: "ok"; readonly revoked: boolean }
  | { readonly kind: "forbidden" };

export interface UnexpandedMcpOutboxTarget {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
}

export interface DueMcpEventDeliveryTarget {
  readonly workspaceId: WorkspaceId;
  readonly outboxEventId: OutboxId;
  readonly deliveryId: string;
}

export type ExpandMcpEventsOutcome =
  | { readonly kind: "expanded"; readonly insertedCount: number }
  | {
      readonly kind:
        | "already_expanded"
        | "skipped_override"
        | "skipped_tombstone"
        | "workspace_deleting"
        | "busy"
        | "not_found"
        | "forbidden";
    };

export interface ClaimedMcpEventDelivery {
  readonly deliveryId: string;
  readonly eventId: string;
  readonly subscriptionId: string;
  readonly subscriptionGeneration: number;
  readonly leaseToken: bigint;
  readonly attemptCount: number;
  readonly expiresAt: Date;
  readonly eventName: McpEventNameDb;
  readonly payloadMode: McpEventPayloadModeDb;
  readonly callbackUrl: string;
  readonly secretEnvelope: SecretEnvelope;
  readonly prevSecretEnvelope: SecretEnvelope | null;
  readonly prevOverlapUntil: Date | null;
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
  readonly messageSequence: string;
  readonly threadRootMessageId: MessageId | null;
  readonly senderParticipantId: ParticipantId;
  readonly messagePostedAt: Date;
  readonly messageBlocks: unknown;
  readonly requestId: string | null;
  readonly handoffId: string | null;
  readonly knowledgeRequestId: string | null;
  readonly approvalId: string | null;
}

export type ClaimMcpEventDeliveryOutcome =
  | { readonly kind: "claimed"; readonly delivery: ClaimedMcpEventDelivery }
  | {
      readonly kind: "dead_lettered";
      readonly deliveryId: string;
      readonly reason: string;
    }
  | { readonly kind: "unavailable" | "not_due" | "forbidden" };

export interface CompleteMcpEventDeliveryInput {
  readonly deliveryId: string;
  readonly leaseToken: bigint;
  readonly result: "sent" | "retry" | "dead_letter";
  readonly error: string | null;
  readonly nextAttemptAt: Date | null;
  readonly revokeSubscription: boolean;
  readonly expectedGeneration: number;
}

export type CompleteMcpEventDeliveryOutcome =
  | { readonly kind: "ok"; readonly subscriptionRevoked: boolean }
  | { readonly kind: "stale_lease" | "forbidden" };

export type ReclaimMcpEventLeaseOutcome = {
  readonly kind: "reclaimed" | "not_expired" | "forbidden";
};

const OVERLAP_MS = 5 * 60 * 1000;

function storageError(reason: string): Result<never, StorageFailure> {
  return { ok: false, error: { _tag: "StorageUnavailable", reason } };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toBuffer(value: unknown): Buffer | null {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) {
    return Buffer.from(value.slice(2), "hex");
  }
  return null;
}

function toPgByteaHex(buf: Buffer | Uint8Array): string {
  return `\\x${Buffer.from(buf).toString("hex")}`;
}

function isPayloadModeDb(value: unknown): value is McpEventPayloadModeDb {
  return value === "full" || value === "pointer";
}

function parseRequiredDateField(
  value: unknown,
  label: string,
): Result<Date, StorageFailure> {
  const parsed = parseOptionalDate(value);
  if (!parsed.ok || parsed.value === null) {
    return storageError(`corrupt ${label} timestamp`);
  }
  return { ok: true, value: parsed.value };
}

function parseIntField(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function parseBigIntField(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    return BigInt(value);
  }
  return null;
}

export function ownerKeyForMcpPrincipal(
  principal: ParticipantPrincipal,
): string {
  switch (principal.kind) {
    case "machine":
      return `connection:${principal.connectionId}`;
    case "external-contact":
      return `contact:${principal.contactId}`;
    case "human":
      return `human:${principal.participantId}`;
    default: {
      const unhandled: never = principal;
      return unhandled;
    }
  }
}

export async function getCallerMcpEventPayloadModeInTx(
  tx: RlsTx,
): Promise<Result<CallerPayloadModeOutcome, StorageFailure>> {
  const rows = await tx.execute(
    sql`select outcome, payload_mode from private.get_caller_mcp_event_payload_mode_in_tx()`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("get_caller_mcp_event_payload_mode_in_tx failed");
  }
  if (first.outcome === "forbidden") {
    return { ok: true, value: { kind: "forbidden" } };
  }
  if (first.outcome === "ok" && isPayloadModeDb(first.payload_mode)) {
    return { ok: true, value: { kind: "ok", payloadMode: first.payload_mode } };
  }
  return storageError("corrupt payload_mode outcome");
}

export async function getCallerMcpEventPayloadMode(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
): Promise<Result<CallerPayloadModeOutcome, DbFailure>> {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) => getCallerMcpEventPayloadModeInTx(tx),
    { accessMode: "read only" },
  );
}

export type PreflightMcpEventSubscriptionOutcome = {
  readonly kind:
    | "ok"
    | "forbidden"
    | "workspace_read_only"
    | "conversation_unavailable"
    | "cap_reached";
};

export async function preflightMcpEventSubscription(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: {
    readonly id: string;
    readonly eventName: McpEventNameDb;
    readonly conversationId: ConversationId | null;
    readonly threadRootMessageId?: MessageId | null;
    readonly rootsOnly?: boolean;
    readonly boundScopes: readonly ParticipantScope[];
  },
): Promise<Result<PreflightMcpEventSubscriptionOutcome, DbFailure>> {
  return withRlsTransaction(
    rlsDb,
    principal,
    async (
      tx,
    ): Promise<
      Result<PreflightMcpEventSubscriptionOutcome, StorageFailure>
    > => {
      const ownerKey = ownerKeyForMcpPrincipal(principal);
      const scopeLiteral = `{${input.boundScopes.join(",")}}`;
      const rows = await tx.execute(
        sql`select outcome
            from private.prepare_mcp_event_subscription_in_tx_v2(
              ${input.id}::text,
              ${ownerKey}::text,
              ${input.eventName}::text,
              ${input.conversationId}::uuid,
              ${scopeLiteral}::text[],
              ${input.threadRootMessageId ?? null}::uuid,
              ${input.rootsOnly ?? false}::boolean
            )`,
      );
      const first = rows[0];
      if (!isRecord(first) || typeof first.outcome !== "string") {
        return storageError(
          "prepare_mcp_event_subscription_in_tx_v2 returned no row",
        );
      }
      if (
        first.outcome === "ok" ||
        first.outcome === "forbidden" ||
        first.outcome === "workspace_read_only" ||
        first.outcome === "conversation_unavailable" ||
        first.outcome === "cap_reached"
      ) {
        return { ok: true, value: { kind: first.outcome } };
      }
      return storageError(
        "corrupt prepare_mcp_event_subscription_in_tx_v2 outcome",
      );
    },
  );
}

export async function upsertMcpEventSubscriptionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: UpsertMcpEventSubscriptionInput,
): Promise<Result<UpsertMcpEventSubscriptionOutcome, StorageFailure>> {
  const ownerKey = ownerKeyForMcpPrincipal(principal);
  const scopeLiteral = `{${input.boundScopes.join(",")}}`;
  const prepRows = await tx.execute(
    sql`select
          outcome,
          resolved_payload_mode,
          existing_secret_sha256,
          existing_secret_key_id,
          existing_secret_iv,
          existing_secret_ciphertext,
          existing_secret_auth_tag
        from private.prepare_mcp_event_subscription_in_tx_v2(
          ${input.id}::text,
          ${ownerKey}::text,
          ${input.eventName}::text,
          ${input.conversationId}::uuid,
          ${scopeLiteral}::text[],
          ${input.threadRootMessageId ?? null}::uuid,
          ${input.rootsOnly ?? false}::boolean
        )`,
  );
  const prep = prepRows[0];
  if (!isRecord(prep) || typeof prep.outcome !== "string") {
    return storageError(
      "prepare_mcp_event_subscription_in_tx_v2 returned no row",
    );
  }
  if (
    prep.outcome === "forbidden" ||
    prep.outcome === "workspace_read_only" ||
    prep.outcome === "conversation_unavailable" ||
    prep.outcome === "cap_reached"
  ) {
    return { ok: true, value: { kind: prep.outcome } };
  }
  if (prep.outcome !== "ok" || !isPayloadModeDb(prep.resolved_payload_mode)) {
    return storageError(
      "corrupt prepare_mcp_event_subscription_in_tx_v2 result",
    );
  }

  const sealedCurrent = cipher.sealMcpEventSecret(input.secretBytes, {
    workspaceId: principal.workspaceId,
    subscriptionId: input.id,
    slot: "current",
  });
  if (!sealedCurrent.ok) {
    return storageError(sealedCurrent.error.reason);
  }

  const existingSha =
    typeof prep.existing_secret_sha256 === "string"
      ? prep.existing_secret_sha256
      : null;

  let preservePrev = false;
  let rotatedOverlap = false;
  let prevSha: string | null = null;
  let prevEnvelope: SecretEnvelope | null = null;
  let prevOverlapUntil: Date | null = null;

  if (existingSha !== null) {
    if (existingSha === input.secretSha256) {
      preservePrev = true;
    } else {
      const exKeyId =
        typeof prep.existing_secret_key_id === "string"
          ? prep.existing_secret_key_id
          : null;
      const exIv = toBuffer(prep.existing_secret_iv);
      const exCiphertext = toBuffer(prep.existing_secret_ciphertext);
      const exTag = toBuffer(prep.existing_secret_auth_tag);
      if (
        exKeyId !== null &&
        exIv !== null &&
        exCiphertext !== null &&
        exTag !== null
      ) {
        const opened = cipher.openMcpEventSecret(
          {
            keyId: exKeyId,
            iv: exIv,
            ciphertext: exCiphertext,
            authTag: exTag,
          },
          {
            workspaceId: principal.workspaceId,
            subscriptionId: input.id,
            slot: "current",
          },
        );
        if (opened.ok) {
          try {
            const resealed = cipher.sealMcpEventSecret(opened.value, {
              workspaceId: principal.workspaceId,
              subscriptionId: input.id,
              slot: "previous",
            });
            if (resealed.ok) {
              prevSha = existingSha;
              prevEnvelope = resealed.value;
              prevOverlapUntil = new Date(input.nowMs + OVERLAP_MS);
              rotatedOverlap = true;
            }
          } finally {
            opened.value.fill(0);
          }
        }
      }
    }
  }

  const commitRows = await tx.execute(
    sql`select outcome, subscription_id, generation, refresh_before, expires_at
        from private.commit_mcp_event_subscription_in_tx_v2(
          ${input.id}::text,
          ${ownerKey}::text,
          ${scopeLiteral}::text[],
          ${prep.resolved_payload_mode}::text,
          ${input.eventName}::text,
          ${input.conversationId}::uuid,
          ${input.canonicalArgumentsJson}::text,
          ${input.callbackUrl}::text,
          ${input.callbackHost}::text,
          ${input.secretSha256}::text,
          ${sealedCurrent.value.keyId}::text,
          ${toPgByteaHex(sealedCurrent.value.iv)}::bytea,
          ${toPgByteaHex(sealedCurrent.value.ciphertext)}::bytea,
          ${toPgByteaHex(sealedCurrent.value.authTag)}::bytea,
          ${preservePrev}::boolean,
          ${prevSha}::text,
          ${prevEnvelope?.keyId ?? null}::text,
          ${prevEnvelope ? toPgByteaHex(prevEnvelope.iv) : null}::bytea,
          ${prevEnvelope ? toPgByteaHex(prevEnvelope.ciphertext) : null}::bytea,
          ${prevEnvelope ? toPgByteaHex(prevEnvelope.authTag) : null}::bytea,
          ${prevOverlapUntil?.toISOString() ?? null}::timestamptz,
          ${input.refreshBefore.toISOString()}::timestamptz,
          ${input.expiresAt.toISOString()}::timestamptz,
          ${input.threadRootMessageId ?? null}::uuid,
          ${input.rootsOnly ?? false}::boolean
        )`,
  );
  const committed = commitRows[0];
  if (!isRecord(committed) || typeof committed.outcome !== "string") {
    return storageError(
      "commit_mcp_event_subscription_in_tx_v2 returned no row",
    );
  }
  if (
    committed.outcome === "forbidden" ||
    committed.outcome === "workspace_read_only" ||
    committed.outcome === "conversation_unavailable" ||
    committed.outcome === "cap_reached"
  ) {
    return { ok: true, value: { kind: committed.outcome } };
  }
  const gen = parseIntField(committed.generation);
  const refreshBefore = parseRequiredDateField(
    committed.refresh_before,
    "refresh_before",
  );
  const expiresAt = parseRequiredDateField(committed.expires_at, "expires_at");
  if (
    committed.outcome !== "ok" ||
    typeof committed.subscription_id !== "string" ||
    gen === null ||
    !refreshBefore.ok ||
    !expiresAt.ok
  ) {
    return storageError(
      "corrupt commit_mcp_event_subscription_in_tx_v2 payload",
    );
  }
  return {
    ok: true,
    value: {
      kind: "ok",
      id: committed.subscription_id,
      generation: gen,
      refreshBefore: refreshBefore.value,
      expiresAt: expiresAt.value,
      rotatedOverlap,
    },
  };
}

export async function upsertMcpEventSubscription(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: UpsertMcpEventSubscriptionInput,
): Promise<Result<UpsertMcpEventSubscriptionOutcome, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    upsertMcpEventSubscriptionInTx(tx, principal, cipher, input),
  );
}

export async function unsubscribeMcpEventInTx(
  tx: RlsTx,
  subscriptionId: string,
  ownerKey: string,
): Promise<Result<UnsubscribeMcpEventOutcome, StorageFailure>> {
  const rows = await tx.execute(
    sql`select outcome, revoked
        from private.unsubscribe_mcp_event_in_tx(${subscriptionId}::text, ${ownerKey}::text)`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("unsubscribe_mcp_event_in_tx returned no row");
  }
  if (first.outcome === "forbidden") {
    return { ok: true, value: { kind: "forbidden" } };
  }
  if (first.outcome === "ok" && typeof first.revoked === "boolean") {
    return { ok: true, value: { kind: "ok", revoked: first.revoked } };
  }
  return storageError("corrupt unsubscribe_mcp_event_in_tx payload");
}

export async function unsubscribeMcpEvent(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  subscriptionId: string,
): Promise<Result<UnsubscribeMcpEventOutcome, DbFailure>> {
  const ownerKey = ownerKeyForMcpPrincipal(principal);
  return withRlsTransaction(rlsDb, principal, (tx) =>
    unsubscribeMcpEventInTx(tx, subscriptionId, ownerKey),
  );
}

export async function listUnexpandedMcpOutboxForWorker(
  rlsDb: RlsDb,
  limit = 100,
): Promise<Result<readonly UnexpandedMcpOutboxTarget[], StorageFailure>> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    return storageError(
      "unexpanded mcp outbox limit must be between 1 and 500",
    );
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
        from private.list_unexpanded_mcp_outbox_for_worker(${limit}::integer)`;
    });
    const out: UnexpandedMcpOutboxTarget[] = [];
    for (const row of rows) {
      if (
        !isRecord(row) ||
        typeof row.workspace_id !== "string" ||
        typeof row.outbox_id !== "string"
      ) {
        return storageError("malformed unexpanded mcp outbox row");
      }
      const ws = parseWorkspaceId(row.workspace_id);
      const outbox = parseOutboxId(row.outbox_id);
      if (!ws.ok || !outbox.ok) {
        return storageError("corrupt unexpanded mcp outbox identifiers");
      }
      out.push({ workspaceId: ws.value, outboxId: outbox.value });
    }
    return { ok: true, value: Object.freeze(out) };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function listDueMcpEventDeliveriesForWorker(
  rlsDb: RlsDb,
  limit = 100,
): Promise<Result<readonly DueMcpEventDeliveryTarget[], StorageFailure>> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    return storageError("due mcp delivery limit must be between 1 and 500");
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
        select workspace_id, outbox_event_id, delivery_id
        from private.list_due_mcp_event_deliveries_for_worker(${limit}::integer)`;
    });
    const out: DueMcpEventDeliveryTarget[] = [];
    for (const row of rows) {
      if (
        !isRecord(row) ||
        typeof row.workspace_id !== "string" ||
        typeof row.outbox_event_id !== "string" ||
        typeof row.delivery_id !== "string"
      ) {
        return storageError("malformed due mcp delivery row");
      }
      const ws = parseWorkspaceId(row.workspace_id);
      const outbox = parseOutboxId(row.outbox_event_id);
      if (!ws.ok || !outbox.ok) {
        return storageError("corrupt due mcp delivery identifiers");
      }
      out.push({
        workspaceId: ws.value,
        outboxEventId: outbox.value,
        deliveryId: row.delivery_id,
      });
    }
    return { ok: true, value: Object.freeze(out) };
  } catch (error) {
    return storageError(errorMessage(error));
  }
}

export async function expandMcpEventsOutboxInTx(
  tx: RlsTx,
  outboxId: OutboxId,
): Promise<Result<ExpandMcpEventsOutcome, StorageFailure>> {
  const rows = await tx.execute(
    sql`select outcome, inserted_count
        from private.expand_mcp_events_outbox_in_tx(${outboxId}::uuid)`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("expand_mcp_events_outbox_in_tx returned no row");
  }
  if (first.outcome === "expanded") {
    const insertedCount = parseIntField(first.inserted_count);
    if (insertedCount === null) {
      return storageError("corrupt expand_mcp_events_outbox_in_tx count");
    }
    return { ok: true, value: { kind: "expanded", insertedCount } };
  }
  if (
    first.outcome === "already_expanded" ||
    first.outcome === "skipped_override" ||
    first.outcome === "skipped_tombstone" ||
    first.outcome === "workspace_deleting" ||
    first.outcome === "busy" ||
    first.outcome === "not_found" ||
    first.outcome === "forbidden"
  ) {
    return { ok: true, value: { kind: first.outcome } };
  }
  return storageError(`unexpected expand outcome ${first.outcome}`);
}

export async function listDueMcpEventDeliveriesForOutbox(
  workerDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
): Promise<Result<readonly string[], DbFailure>> {
  return withRlsTransaction(
    workerDb,
    principal,
    async (tx): Promise<Result<readonly string[], StorageFailure>> => {
      const rows = await tx.execute(
        sql`select delivery_id from private.list_due_mcp_event_deliveries_for_outbox_in_tx()`,
      );
      const ids: string[] = [];
      for (const row of rows) {
        if (!isRecord(row) || typeof row.delivery_id !== "string") {
          return storageError(
            "corrupt list_due_mcp_event_deliveries_for_outbox_in_tx row",
          );
        }
        ids.push(row.delivery_id);
      }
      return { ok: true, value: ids };
    },
  );
}

export async function expandMcpEventsOutbox(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  outboxId: OutboxId,
): Promise<Result<ExpandMcpEventsOutcome, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    expandMcpEventsOutboxInTx(tx, outboxId),
  );
}

export async function claimMcpEventDeliveryInTx(
  tx: RlsTx,
  deliveryId: string,
  leaseSeconds = 60,
): Promise<Result<ClaimMcpEventDeliveryOutcome, StorageFailure>> {
  const rows = await tx.execute(
    sql`select * from private.claim_mcp_event_delivery_in_tx_v2(${deliveryId}::uuid, ${leaseSeconds}::integer, true)`,
  );
  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageError("claim_mcp_event_delivery_in_tx_v2 returned no row");
  }
  if (
    row.outcome === "unavailable" ||
    row.outcome === "not_due" ||
    row.outcome === "forbidden"
  ) {
    return { ok: true, value: { kind: row.outcome } };
  }
  if (row.outcome === "dead_lettered") {
    return {
      ok: true,
      value: {
        kind: "dead_lettered",
        deliveryId:
          typeof row.delivery_id === "string" ? row.delivery_id : deliveryId,
        reason:
          typeof row.dead_letter_reason === "string"
            ? row.dead_letter_reason
            : "dead_lettered",
      },
    };
  }
  if (row.outcome !== "claimed") {
    return storageError(`unexpected claim outcome ${row.outcome}`);
  }

  const leaseToken = parseBigIntField(row.lease_token);
  const subGen = parseIntField(row.subscription_generation);
  const attemptCount = parseIntField(row.attempt_count);
  const expiresAt = parseRequiredDateField(row.expires_at, "expires_at");
  const messagePostedAt = parseRequiredDateField(
    row.message_posted_at,
    "message_posted_at",
  );
  const conv =
    typeof row.conversation_id === "string"
      ? parseConversationId(row.conversation_id)
      : null;
  const msg =
    typeof row.message_id === "string" ? parseMessageId(row.message_id) : null;
  const sender =
    typeof row.sender_participant_id === "string"
      ? parseParticipantId(row.sender_participant_id)
      : null;
  const threadRoot =
    row.thread_root_message_id === null
      ? { ok: true as const, value: null }
      : typeof row.thread_root_message_id === "string"
        ? parseMessageId(row.thread_root_message_id)
        : null;
  const secIv = toBuffer(row.secret_iv);
  const secCipher = toBuffer(row.secret_ciphertext);
  const secTag = toBuffer(row.secret_auth_tag);

  if (
    typeof row.delivery_id !== "string" ||
    typeof row.event_id !== "string" ||
    typeof row.subscription_id !== "string" ||
    typeof row.event_name !== "string" ||
    !isMcpEventName(row.event_name) ||
    ((row.event_name === "knowledge_request.received" ||
      row.event_name === "knowledge_request.answered") &&
      typeof row.knowledge_request_id !== "string") ||
    (row.event_name === "approval.decided" &&
      typeof row.approval_id !== "string") ||
    !isPayloadModeDb(row.payload_mode) ||
    typeof row.callback_url !== "string" ||
    typeof row.secret_key_id !== "string" ||
    leaseToken === null ||
    subGen === null ||
    attemptCount === null ||
    !expiresAt.ok ||
    !messagePostedAt.ok ||
    conv === null ||
    !conv.ok ||
    msg === null ||
    !msg.ok ||
    sender === null ||
    !sender.ok ||
    threadRoot === null ||
    !threadRoot.ok ||
    secIv === null ||
    secCipher === null ||
    secTag === null
  ) {
    return storageError("corrupt claimed mcp event delivery row");
  }

  let prevSecretEnvelope: SecretEnvelope | null = null;
  if (typeof row.prev_secret_key_id === "string") {
    const pIv = toBuffer(row.prev_secret_iv);
    const pCipher = toBuffer(row.prev_secret_ciphertext);
    const pTag = toBuffer(row.prev_secret_auth_tag);
    if (pIv !== null && pCipher !== null && pTag !== null) {
      prevSecretEnvelope = {
        keyId: row.prev_secret_key_id,
        iv: pIv,
        ciphertext: pCipher,
        authTag: pTag,
      };
    }
  }
  const prevOverlap = parseOptionalDate(row.prev_overlap_until);
  if (!prevOverlap.ok) {
    return storageError("corrupt prev_overlap_until timestamp");
  }

  const messageSequence =
    typeof row.message_sequence === "string" ||
    typeof row.message_sequence === "number" ||
    typeof row.message_sequence === "bigint"
      ? String(row.message_sequence)
      : null;
  if (messageSequence === null) {
    return storageError("corrupt message_sequence");
  }

  return {
    ok: true,
    value: {
      kind: "claimed",
      delivery: {
        deliveryId: row.delivery_id,
        eventId: row.event_id,
        subscriptionId: row.subscription_id,
        subscriptionGeneration: subGen,
        leaseToken,
        attemptCount,
        expiresAt: expiresAt.value,
        eventName: row.event_name,
        payloadMode: row.payload_mode,
        callbackUrl: row.callback_url,
        secretEnvelope: {
          keyId: row.secret_key_id,
          iv: secIv,
          ciphertext: secCipher,
          authTag: secTag,
        },
        prevSecretEnvelope,
        prevOverlapUntil: prevOverlap.value,
        conversationId: conv.value,
        messageId: msg.value,
        messageSequence,
        threadRootMessageId: threadRoot.value,
        senderParticipantId: sender.value,
        messagePostedAt: messagePostedAt.value,
        messageBlocks: row.message_blocks,
        requestId: typeof row.request_id === "string" ? row.request_id : null,
        handoffId: typeof row.handoff_id === "string" ? row.handoff_id : null,
        knowledgeRequestId:
          typeof row.knowledge_request_id === "string"
            ? row.knowledge_request_id
            : null,
        approvalId:
          typeof row.approval_id === "string" ? row.approval_id : null,
      },
    },
  };
}

export async function claimMcpEventDelivery(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  deliveryId: string,
  leaseSeconds = 60,
): Promise<Result<ClaimMcpEventDeliveryOutcome, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    claimMcpEventDeliveryInTx(tx, deliveryId, leaseSeconds),
  );
}

export async function completeMcpEventDeliveryInTx(
  tx: RlsTx,
  input: CompleteMcpEventDeliveryInput,
): Promise<Result<CompleteMcpEventDeliveryOutcome, StorageFailure>> {
  const rows = await tx.execute(
    sql`select outcome, subscription_revoked
        from private.complete_mcp_event_delivery_in_tx(
          ${input.deliveryId}::uuid,
          ${input.leaseToken.toString()}::bigint,
          ${input.result}::text,
          ${input.error}::text,
          ${input.nextAttemptAt?.toISOString() ?? null}::timestamptz,
          ${input.revokeSubscription}::boolean,
          ${input.expectedGeneration}::integer
        )`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError("complete_mcp_event_delivery_in_tx returned no row");
  }
  if (first.outcome === "stale_lease" || first.outcome === "forbidden") {
    return { ok: true, value: { kind: first.outcome } };
  }
  if (
    first.outcome === "ok" &&
    typeof first.subscription_revoked === "boolean"
  ) {
    return {
      ok: true,
      value: {
        kind: "ok",
        subscriptionRevoked: first.subscription_revoked,
      },
    };
  }
  return storageError("corrupt complete_mcp_event_delivery_in_tx payload");
}

export async function completeMcpEventDelivery(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  input: CompleteMcpEventDeliveryInput,
): Promise<Result<CompleteMcpEventDeliveryOutcome, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    completeMcpEventDeliveryInTx(tx, input),
  );
}

export async function reclaimExpiredMcpEventDeliveryLeaseInTx(
  tx: RlsTx,
  deliveryId: string,
): Promise<Result<ReclaimMcpEventLeaseOutcome, StorageFailure>> {
  const rows = await tx.execute(
    sql`select outcome from private.reclaim_expired_mcp_event_delivery_lease_in_tx(${deliveryId}::uuid)`,
  );
  const first = rows[0];
  if (!isRecord(first) || typeof first.outcome !== "string") {
    return storageError(
      "reclaim_expired_mcp_event_delivery_lease_in_tx failed",
    );
  }
  if (
    first.outcome === "reclaimed" ||
    first.outcome === "not_expired" ||
    first.outcome === "forbidden"
  ) {
    return { ok: true, value: { kind: first.outcome } };
  }
  return storageError(`unexpected reclaim outcome ${first.outcome}`);
}

export async function reclaimExpiredMcpEventDeliveryLease(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  deliveryId: string,
): Promise<Result<ReclaimMcpEventLeaseOutcome, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    reclaimExpiredMcpEventDeliveryLeaseInTx(tx, deliveryId),
  );
}
