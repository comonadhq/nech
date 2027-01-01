import {
  parseAdapterId,
  parseCredentialId,
  type ParticipantPrincipal,
  type SecretCipher,
  type Result,
} from "@nech/auth";
import type {
  AdapterBindingId,
  AdapterId,
  AdapterSecretPurpose,
  SecretEnvelope,
  DeliveryWorkerPrincipal,
} from "@nech/auth";
import { sql, eq, and } from "drizzle-orm";
import { adapters, adapterBindings } from "./schema/workspaces";
import {
  getInternalRlsClient,
  parseBytea,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
} from "./rls";

export interface AdapterEvent {
  readonly adapterId: AdapterId;
  readonly bindingId: AdapterBindingId;
  readonly eventId: string;
}
export async function claimAdapterReplayInTx(
  tx: RlsTx,
  { adapterId, bindingId, eventId }: AdapterEvent,
) {
  const [row] = await tx.execute(
    sql`select private.claim_adapter_replay_in_tx(${adapterId},${bindingId},${eventId}) as outcome`,
  );
  const outcome = row?.outcome;
  if (
    outcome === "claimed" ||
    outcome === "duplicate" ||
    outcome === "forbidden"
  )
    return outcome;
  throw Error("Invalid replay outcome");
}
export async function finishAdapterEvent(tx: RlsTx, event: AdapterEvent) {
  const outcome = await claimAdapterReplayInTx(tx, event);
  if (outcome === "claimed") return;
  if (outcome === "duplicate")
    return {
      ok: false,
      error: {
        _tag: "IdempotencyConflict",
        reason: "duplicate",
        replayed: true,
      },
    } as const;
  return {
    ok: false,
    error: { _tag: "Forbidden", reason: "adapter binding unavailable" },
  } as const;
}

export function listAdapters(tx: RlsTx) {
  return tx
    .select({
      adapterId: adapters.id,
      kind: adapters.kind,
      status: adapters.status,
      displayName: adapters.displayName,
      version: adapters.version,
      emailFrom: adapters.emailFrom,
      emailReplyDomain: adapters.emailReplyDomain,
      telegramBotUsername: adapters.telegramBotUsername,
    })
    .from(adapters)
    .orderBy(adapters.id);
}
export function listAvailableAdapters(tx: RlsTx) {
  return tx
    .select({
      adapterId: adapters.id,
      kind: adapters.kind,
      displayName: adapters.displayName,
      emailReplyDomain: adapters.emailReplyDomain,
      telegramBotUsername: adapters.telegramBotUsername,
    })
    .from(adapters)
    .where(eq(adapters.status, "active"))
    .orderBy(adapters.id);
}

const bindingFields = {
  bindingId: adapterBindings.id,
  adapterId: adapterBindings.adapterId,
  participantId: adapterBindings.participantId,
  kind: adapterBindings.kind,
  status: adapterBindings.status,
  emailAddress: adapterBindings.emailAddress,
  telegramUserId: adapterBindings.telegramUserId,
  verifiedAt: adapterBindings.verifiedAt,
  revokedAt: adapterBindings.revokedAt,
};

export function toBindingSummary(
  row: Awaited<ReturnType<typeof listAdapterBindings>>[number],
) {
  const telegramUserId =
    row.telegramUserId === null ? null : Number(row.telegramUserId);
  if (telegramUserId !== null && Number.isSafeInteger(telegramUserId) === false)
    return undefined;
  return {
    ...row,
    telegramUserId,
    verifiedAt: row.verifiedAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}
export function listAdapterBindings(tx: RlsTx, id: string) {
  return tx
    .select(bindingFields)
    .from(adapterBindings)
    .where(eq(adapterBindings.adapterId, id))
    .orderBy(adapterBindings.id);
}
export function listMyAdapterBindings(tx: RlsTx, id: string) {
  return tx
    .select(bindingFields)
    .from(adapterBindings)
    .where(eq(adapterBindings.participantId, id))
    .orderBy(adapterBindings.id);
}
function text(value: unknown) {
  if (typeof value !== "string") throw Error("Invalid adapter field");
  return value;
}
function integer(value: unknown) {
  if (typeof value === "string" && /^-?\d+$/.test(value)) value = Number(value);
  if (typeof value !== "number" || Number.isSafeInteger(value) === false)
    throw Error("Invalid adapter integer");
  return value;
}
export async function setAdapter(
  tx: RlsTx,
  input: {
    adapterId: string | null;
    kind: string;
    expectedVersion: number;
    settings: object;
  },
) {
  const [row] = await tx.execute(
    sql`select * from private.set_adapter_in_tx(${input.adapterId},${input.kind},${input.expectedVersion},${JSON.stringify(input.settings)}::jsonb)`,
  );
  const outcome = text(row?.outcome);
  if (outcome === "ok")
    return {
      outcome,
      adapterId: text(row?.adapter_id),
      version: integer(row?.version),
    };
  if (outcome !== "conflict" || row?.adapter_id === null) return { outcome };
  return { outcome: row?.version === null ? "kind_active" : "account_kept" };
}
export async function setAdapterCredential(
  tx: RlsTx,
  id: string,
  purpose: AdapterSecretPurpose,
  secretId: string,
  e: SecretEnvelope,
) {
  const [row] = await tx.execute(
    sql`select private.set_adapter_credential_in_tx(${id},${purpose},${secretId},${e.keyId},${e.iv},${e.ciphertext},${e.authTag}) as outcome`,
  );
  return { outcome: accountOutcome(row?.outcome) };
}
function accountOutcome(value: unknown) {
  const outcome = text(value);
  return outcome === "conflict" ? "account_kept" : outcome;
}
interface SealedAdapterSecret {
  readonly secretId: string;
  readonly envelope: SecretEnvelope;
}
export async function readTelegramBotInTx(tx: RlsTx, id: string) {
  const [row] = await tx.execute(
    sql`select * from private.read_telegram_bot_in_tx(${id})`,
  );
  const outcome = text(row?.outcome);
  if (outcome !== "ok" || row?.secret_id === null)
    return { outcome, present: null };
  const iv = parseBytea(row?.iv),
    ciphertext = parseBytea(row?.ciphertext),
    authTag = parseBytea(row?.auth_tag);
  if (!iv.ok || !ciphertext.ok || !authTag.ok)
    throw Error("Invalid bot credential");
  const present: SealedAdapterSecret & { readonly account: string | null } = {
    secretId: text(row?.secret_id),
    account:
      row?.provider_account === null ? null : text(row?.provider_account),
    envelope: {
      keyId: text(row?.key_id),
      iv: iv.value,
      ciphertext: ciphertext.value,
      authTag: authTag.value,
    },
  };
  return { outcome, present };
}
export async function setTelegramBotInTx(
  tx: RlsTx,
  id: string,
  bot: {
    readonly account: string;
    readonly username: string;
    readonly compared: {
      readonly secretId: string;
      readonly account: string | null;
    } | null;
    readonly token: SealedAdapterSecret;
    readonly webhookToken: SealedAdapterSecret;
  },
) {
  const { token, webhookToken: webhook } = bot;
  const [row] = await tx.execute(
    sql`select private.set_telegram_bot_in_tx(${id},${bot.account},${bot.username},${bot.compared?.secretId ?? null},${bot.compared?.account ?? null},${token.secretId},${token.envelope.keyId},${token.envelope.iv},${token.envelope.ciphertext},${token.envelope.authTag},${webhook.secretId},${webhook.envelope.keyId},${webhook.envelope.iv},${webhook.envelope.ciphertext},${webhook.envelope.authTag}) as outcome`,
  );
  return accountOutcome(row?.outcome);
}
type ResealFailure = {
  readonly _tag:
    | "Forbidden"
    | "InvalidInput"
    | "SecretUnavailable"
    | "Conflict"
    | "SecretCipherUnavailable"
    | "StorageUnavailable";
  readonly reason: string;
};
interface ResealAdapterInput {
  readonly secretId: string;
}
function resealFailure(outcome: unknown): ResealFailure {
  switch (outcome) {
    case "forbidden":
      return { _tag: "Forbidden", reason: "Workspace administrator required" };
    case "invalid_input":
      return { _tag: "InvalidInput", reason: "Invalid adapter credential" };
    case "secret_unavailable":
      return {
        _tag: "SecretUnavailable",
        reason: "Adapter credential unavailable",
      };
    case "conflict":
      return { _tag: "Conflict", reason: "Adapter credential key changed" };
    default:
      return {
        _tag: "StorageUnavailable",
        reason: "Unexpected adapter credential result",
      };
  }
}
export async function resealAdapterCredentialInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: ResealAdapterInput,
): Promise<
  Result<{ readonly secretId: string; readonly keyId: string }, ResealFailure>
> {
  const secretId = parseCredentialId(input.secretId);
  if (!secretId.ok) return { ok: false, error: resealFailure("invalid_input") };
  const [row] = await tx.execute(
    sql`select * from private.read_adapter_credential_for_reseal(${secretId.value})`,
  );
  if (row?.outcome !== "ok")
    return { ok: false, error: resealFailure(row?.outcome) };
  const adapterId = parseAdapterId(text(row.adapter_id));
  const iv = parseBytea(row.iv),
    ciphertext = parseBytea(row.ciphertext),
    authTag = parseBytea(row.auth_tag);
  if (
    row.workspace_id !== principal.workspaceId ||
    row.secret_id !== secretId.value ||
    !adapterId.ok ||
    !iv.ok ||
    !ciphertext.ok ||
    !authTag.ok
  )
    return { ok: false, error: resealFailure("invalid_row") };
  const keyId = text(row.key_id);
  if (keyId === cipher.activeKeyId)
    return { ok: false, error: resealFailure("conflict") };
  const resealed = cipher.resealAdapter(
    {
      keyId,
      iv: iv.value,
      ciphertext: ciphertext.value,
      authTag: authTag.value,
    },
    {
      workspaceId: principal.workspaceId,
      adapterId: adapterId.value,
      secretId: secretId.value,
      purpose: purpose(row.purpose),
    },
  );
  if (!resealed.ok)
    return {
      ok: false,
      error: { _tag: "SecretCipherUnavailable", reason: resealed.error.reason },
    };
  const next = resealed.value;
  const [updated] = await tx.execute(
    sql`select * from private.reseal_adapter_credential_in_tx(${secretId.value},${keyId},${next.keyId},${next.iv},${next.ciphertext},${next.authTag})`,
  );
  if (
    updated?.outcome !== "ok" ||
    updated.secret_id !== secretId.value ||
    updated.key_id !== next.keyId
  )
    return { ok: false, error: resealFailure(updated?.outcome) };
  return { ok: true, value: { secretId: secretId.value, keyId: next.keyId } };
}
export function resealAdapterCredential(
  db: RlsDb,
  principal: ParticipantPrincipal,
  cipher: SecretCipher,
  input: ResealAdapterInput,
) {
  return withRlsTransaction(db, principal, (tx) =>
    resealAdapterCredentialInTx(tx, principal, cipher, input),
  );
}
export async function revokeAdapterBinding(tx: RlsTx, id: string) {
  const [row] = await tx.execute(
    sql`select private.revoke_adapter_binding_in_tx(${id}) as outcome`,
  );
  return { outcome: text(row?.outcome) };
}
export async function revokeMyAdapterBinding(
  tx: RlsTx,
  id: string,
  participantId: string,
) {
  const [mine] = await tx
    .select({ id: adapterBindings.id })
    .from(adapterBindings)
    .where(
      and(
        eq(adapterBindings.id, id),
        eq(adapterBindings.participantId, participantId),
      ),
    );
  return mine ? revokeAdapterBinding(tx, id) : { outcome: "not_found" };
}
export async function bindMyEmailAdapter(tx: RlsTx, id: string, email: string) {
  const [row] = await tx.execute(
    sql`select * from private.bind_adapter_email_in_tx(${id},${email})`,
  );
  return {
    outcome: text(row?.outcome),
    bindingId: row?.binding_id === null ? null : text(row?.binding_id),
  };
}
export async function createMyAdapterLinkCode(
  tx: RlsTx,
  id: string,
  hash: string,
) {
  const [row] = await tx.execute(
    sql`select outcome,expires_at::text from private.create_adapter_link_code_in_tx(${id},${hash},600)`,
  );
  return {
    outcome: text(row?.outcome),
    expiresAt:
      row?.expires_at === null
        ? null
        : new Date(text(row?.expires_at)).toISOString(),
  };
}
function client(db: RlsDb) {
  const pg = getInternalRlsClient(db);
  if (pg === undefined) throw Error("Adapter storage unavailable");
  return pg;
}
export async function consumeAdapterLinkCode(
  db: RlsDb,
  id: string,
  hash: string,
  userId: number,
  chatId: number,
  eventId: string,
) {
  const [row] = await client(
    db,
  )`select * from private.consume_adapter_link_code(${id},${hash},${userId},${chatId},${eventId})`;
  return {
    outcome: text(row?.outcome),
    bindingId: row?.binding_id === null ? null : text(row?.binding_id),
  };
}
function bytes(value: unknown) {
  if (Buffer.isBuffer(value)) return value;
  throw Error("Invalid credential");
}
function purpose(value: unknown): AdapterSecretPurpose {
  if (
    value === "reply_token_key" ||
    value === "resend_webhook_secret" ||
    value === "resend_api_key" ||
    value === "telegram_secret_token" ||
    value === "telegram_bot_token"
  )
    return value;
  throw Error("Invalid credential purpose");
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export interface AdapterEnvelopeRow {
  readonly secretId: string;
  readonly purpose: AdapterSecretPurpose;
  readonly envelope: SecretEnvelope;
}
function parseEnvelopes(raw: unknown): readonly AdapterEnvelopeRow[] {
  const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!Array.isArray(parsed)) throw Error("Invalid adapter envelopes");
  return parsed.map((entry) => {
    if (!isRecord(entry)) throw Error("Invalid adapter envelope");
    return {
      secretId: text(entry.secretId),
      purpose: purpose(entry.purpose),
      envelope: {
        keyId: text(entry.keyId),
        iv: Buffer.from(text(entry.iv), "base64"),
        ciphertext: Buffer.from(text(entry.ciphertext), "base64"),
        authTag: Buffer.from(text(entry.authTag), "base64"),
      },
    };
  });
}
export async function loadAdapterIntakeConfig(
  db: RlsDb,
  id: string,
  kind: string,
) {
  const rows = await client(
    db,
  )`select * from private.lookup_adapter_intake(${id},${kind})`;
  return rows.map((row) => ({
    workspaceId: text(row.workspace_id),
    emailReplyDomain:
      row.email_reply_domain === null ? null : text(row.email_reply_domain),
    purpose: purpose(row.purpose),
    secretId: text(row.secret_id),
    envelope: {
      keyId: text(row.key_id),
      iv: bytes(row.iv),
      ciphertext: bytes(row.ciphertext),
      authTag: bytes(row.auth_tag),
    },
  }));
}
async function replyTarget(
  db: RlsDb,
  id: string,
  delivery: string | null,
  chat: number | null,
  message: string | null,
) {
  const [row] = await client(
    db,
  )`select * from private.lookup_adapter_reply_target(${id},${delivery},${chat},${message})`;
  if (row === undefined) return;
  return {
    workspaceId: text(row.workspace_id),
    deliveryId: text(row.delivery_id),
    bindingId: text(row.binding_id),
    participantId: text(row.participant_id),
    conversationId: text(row.conversation_id),
    threadRootMessageId: text(row.thread_root_message_id),
    approvalId: row.approval_id === null ? null : text(row.approval_id),
    purpose: text(row.purpose),
    expiresAt: new Date(String(row.expires_at)),
  };
}
export function lookupAdapterDeliveryForIntake(
  db: RlsDb,
  id: string,
  delivery: string,
) {
  return replyTarget(db, id, delivery, null, null);
}
export function lookupAdapterDeliveryByTelegramMessage(
  db: RlsDb,
  id: string,
  chat: number,
  message: string,
) {
  return replyTarget(db, id, null, chat, message);
}
export async function expandAdapterOutboxInTx(tx: RlsTx, id: string) {
  const [row] = await tx.execute(
    sql`select outcome,to_json(adapter_delivery_ids) ids from private.expand_adapter_outbox_in_tx(${id})`,
  );
  if (row?.outcome === "skipped") return [];
  if (
    Array.isArray(row?.ids) === false ||
    row?.outcome === "forbidden" ||
    row?.outcome === "not_found"
  )
    throw Error("Adapter expansion failed");
  return row.ids.map(text);
}
export function expandAdapterOutbox(
  db: RlsDb,
  principal: DeliveryWorkerPrincipal,
) {
  return withRlsTransaction(db, principal, async (tx) => ({
    ok: true,
    value: await expandAdapterOutboxInTx(tx, principal.outboxId),
  }));
}
export async function sweepDueAdapterDeliveriesInTx(
  db: RlsDb,
  options:
    | number
    | {
        readonly afterDueAt?: Date | string | null;
        readonly afterId?: string | null;
        readonly limit?: number;
      } = 100,
) {
  const limit = typeof options === "number" ? options : (options.limit ?? 100);
  const afterDueAt =
    typeof options === "number" ? null : (options.afterDueAt ?? null);
  const afterId =
    typeof options === "number" ? null : (options.afterId ?? null);
  const rows = await client(
    db,
  )`select workspace_id, adapter_delivery_id, due_at::text as due_at from private.list_due_adapter_deliveries_for_worker(${afterDueAt}::timestamptz, ${afterId}::uuid, ${limit})`;
  return rows.map((row) => ({
    workspaceId: text(row.workspace_id),
    adapterDeliveryId: text(row.adapter_delivery_id),
    dueAt: text(row.due_at),
  }));
}
export async function claimAdapterDeliveryInTx(tx: RlsTx, id: string) {
  const [row] = await tx.execute(
    sql`select * from private.claim_adapter_delivery_in_tx(${id})`,
  );
  if (row?.outcome !== "claimed")
    return { kind: "skipped", outcome: text(row?.outcome) } as const;
  const kind = row.adapter_kind;
  if (kind !== "email" && kind !== "telegram")
    throw Error("Invalid adapter kind");
  return {
    kind,
    adapterId: text(row.adapter_id),
    leaseToken: integer(row.lease_token),
    attempt: integer(row.attempt),
    email: row.email_address === null ? null : text(row.email_address),
    chatId:
      row.telegram_chat_id === null ? null : integer(row.telegram_chat_id),
    message: text(row.message_text ?? row.approval_reason ?? "New message"),
    approval:
      row.purpose === "approval_request"
        ? {
            action: text(row.approval_action),
            reason: text(row.approval_reason),
            consequences: text(row.approval_consequences),
            parameterHash: text(row.approval_parameters_sha256),
            expiresAt: (row.approval_expires_at instanceof Date
              ? row.approval_expires_at
              : new Date(text(row.approval_expires_at))
            ).toISOString(),
          }
        : null,
    emailFrom: row.email_from === null ? null : text(row.email_from),
    emailReplyDomain:
      row.email_reply_domain === null ? null : text(row.email_reply_domain),
    envelopes: parseEnvelopes(row.envelopes_json),
    frozenEmailBody:
      row.frozen_email_body === null || row.frozen_email_body === undefined
        ? null
        : text(row.frozen_email_body),
  } as const;
}
export async function freezeAdapterEmailPayloadInTx(
  tx: RlsTx,
  id: string,
  token: number,
  body: string,
) {
  const [row] = await tx.execute(
    sql`select outcome, frozen_email_body from private.freeze_adapter_email_payload_in_tx(${id},${token},${body})`,
  );
  if (row?.outcome !== "ok" || typeof row.frozen_email_body !== "string")
    return { outcome: text(row?.outcome ?? "stale") } as const;
  return { outcome: "ok", body: row.frozen_email_body } as const;
}
export type AdapterVerdict = { status: number | null } & (
  | { verdict: "sent"; messageId: string; chatId: number | null }
  | { verdict: "terminal"; failure: string }
  | { verdict: "transient"; failure: string; delay: number }
);
export async function completeAdapterDeliveryInTx(
  tx: RlsTx,
  id: string,
  token: number,
  startedAt: Date,
  result: AdapterVerdict,
) {
  const [row] = await tx.execute(
    sql`select * from private.complete_adapter_delivery_in_tx(${id},${token},${result.verdict},${result.verdict === "sent" ? null : result.failure},${result.status},${result.verdict === "transient" ? result.delay : null},${startedAt.toISOString()},${result.verdict === "sent" ? result.messageId : null},${result.verdict === "sent" ? result.chatId : null})`,
  );
  return {
    outcome: text(row?.outcome),
    status: row?.status === null ? null : text(row?.status),
  };
}
export async function hasIdempotentMessageInTx(
  tx: RlsTx,
  conversationId: string,
  idempotencyKey: string,
): Promise<boolean> {
  const [row] = await tx.execute(
    sql`select private.has_idempotent_message_in_tx(${conversationId}, ${idempotencyKey}) as found`,
  );
  return row?.found === true;
}
