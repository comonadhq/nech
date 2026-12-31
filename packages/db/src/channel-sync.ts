import { randomUUID } from "node:crypto";
import {
  parseWorkspaceId,
  parseAdapterId,
  type Result,
  type SecretCipher,
  type WorkspaceId,
} from "@nech/auth";
import {
  isSyncDeliveryList,
  isSyncReceipt,
  isSyncList,
  type ChannelSyncListInput,
  type ChannelSyncListResponse,
  type ChannelSyncListDeliveriesInput,
  type ChannelSyncListDeliveriesResponse,
  type ChannelSyncReceipt,
  type ChannelSyncWrite,
} from "@nech/domain";
import { sql } from "drizzle-orm";
import {
  getInternalRlsClient,
  type RlsDb,
  isRecord,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import type { MessageMutationFailure } from "./messaging";

type SyncResult<T> = Promise<
  Result<T, MessageMutationFailure | StorageFailure>
>;
const unavailable = {
  ok: false,
  error: { _tag: "StorageUnavailable", reason: "Channel sync is unavailable." },
} as const;

export async function listChannelSyncsInTx(
  tx: RlsTx,
  input: ChannelSyncListInput,
): SyncResult<ChannelSyncListResponse> {
  const items = await tx.execute(
    sql`select id,conversation_id as "conversationId",provider,display_name as "displayName",target_ref as "targetRef",team,direction,ai_sync_mode as "aiSyncMode",status from public.channel_syncs where status<>'disabled' and (${input.conversationId ?? null}::uuid is null or conversation_id=${input.conversationId ?? null}::uuid) order by created_at,id`,
  );
  const value = { items: [...items] };
  return isSyncList(value) ? { ok: true, value } : unavailable;
}
export async function listChannelSyncDeliveriesInTx(
  tx: RlsTx,
  input: ChannelSyncListDeliveriesInput,
): SyncResult<ChannelSyncListDeliveriesResponse> {
  const [row] = await tx.execute(
    sql`select private.list_channel_sync_deliveries_in_tx(${JSON.stringify(input)}::jsonb) as items`,
  );
  const value = { items: row?.items };
  return isSyncDeliveryList(value) ? { ok: true, value } : unavailable;
}
export async function writeChannelSyncInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  command: ChannelSyncWrite,
  cipher?: SecretCipher,
): SyncResult<ChannelSyncReceipt> {
  let statement;
  switch (command.op) {
    case "approveDelivery":
      statement = sql`private.approve_channel_sync_delivery_in_tx(${command.input.deliveryId}::uuid)`;
      break;
    case "rejectDelivery":
      statement = sql`private.reject_channel_sync_delivery_in_tx(${command.input.deliveryId}::uuid)`;
      break;
    case "setCredentials": {
      const { syncId, credentialKind: kind, secret } = command.input;
      const adapter = parseAdapterId(syncId);
      if (!adapter.ok || !cipher) return unavailable;
      const id = randomUUID();
      const result = cipher.sealAdapter(Buffer.from(secret), {
        workspaceId,
        adapterId: adapter.value,
        purpose: kind,
        secretId: id,
      });
      if (!result.ok) return unavailable;
      const { iv, ciphertext, authTag, keyId } = result.value;
      const data = {
        syncId,
        sealed: [
          {
            id,
            kind,
            keyId,
            iv: iv.toString("hex"),
            ciphertext: ciphertext.toString("hex"),
            authTag: authTag.toString("hex"),
          },
        ],
      };
      statement = sql`private.configure_channel_sync_in_tx('setCredentials',${JSON.stringify(data)}::jsonb)`;
      break;
    }
    case "create":
    case "update":
      statement = sql`private.configure_channel_sync_in_tx(${command.op}::text,${JSON.stringify(command.input)}::jsonb)`;
      break;
  }
  const [row] = await tx.execute(sql`select ${statement} as result`);
  if (!isRecord(row?.result)) return unavailable;
  const value = { id: row.result.id };
  switch (row.result.outcome) {
    case "ok":
      return isSyncReceipt(value) ? { ok: true, value } : unavailable;
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "You cannot change this sync or decide this delivery.",
        },
      };
    case "conflict":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "Check the current sync and delivery before you try again.",
        },
      };
    case "invalid":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "Check the provider and its target.",
        },
      };
    default:
      return unavailable;
  }
}

function client(db: RlsDb) {
  const connection = getInternalRlsClient(db);
  if (!connection) throw Error("Missing sync database");
  return connection;
}
function openTarget(
  syncId: string,
  workspaceId: string,
  record: unknown,
  cipher: SecretCipher,
  purpose: "webhook_secret" | "api_token",
) {
  if (!isRecord(record) || !isRecord(record.envelope)) return;
  const { provider, targetRef, team, envelope } = record;
  const { iv, ciphertext, keyId, id, authTag } = envelope;
  const adapter = parseAdapterId(syncId),
    workspace = parseWorkspaceId(workspaceId);
  if (
    (provider !== "github" && provider !== "slack" && provider !== "linear") ||
    typeof targetRef !== "string" ||
    typeof team !== "boolean" ||
    !adapter.ok ||
    !workspace.ok ||
    typeof id !== "string" ||
    typeof keyId !== "string" ||
    typeof iv !== "string" ||
    typeof ciphertext !== "string" ||
    typeof authTag !== "string"
  )
    return;
  const secret = cipher.openAdapter(
    {
      keyId,
      iv: Buffer.from(iv, "hex"),
      ciphertext: Buffer.from(ciphertext, "hex"),
      authTag: Buffer.from(authTag, "hex"),
    },
    {
      adapterId: adapter.value,
      workspaceId: workspace.value,
      purpose,
      secretId: id,
    },
  );
  if (!secret.ok) return;
  return { provider, targetRef, team, key: id, secret: secret.value } as const;
}
export async function channelSyncIntake(
  db: RlsDb,
  syncId: string,
  cipher: SecretCipher,
) {
  const [row] = await client(db)<
    { config: unknown }[]
  >`select private.channel_sync_intake(${syncId}::uuid) as config`;
  if (!isRecord(row?.config) || typeof row.config.workspaceId !== "string")
    return;
  return openTarget(
    syncId,
    row.config.workspaceId,
    row.config,
    cipher,
    "webhook_secret",
  );
}
export async function applyChannelSyncEvent(
  db: RlsDb,
  syncId: string,
  keyId: string,
  event: {
    eventId: string;
    digest: string;
    text: string;
    thread: string;
    linkedOnly?: boolean;
  },
) {
  const [row] = await client(db)<
    { outcome: unknown }[]
  >`select private.apply_channel_sync_event(${syncId}::uuid,${keyId}::uuid,${JSON.stringify(event)}::jsonb) as outcome`;
  switch (row?.outcome) {
    case "inactive":
    case "conversation_archived":
    case "ignored":
    case "duplicate":
    case "posted":
      return row.outcome;
    default:
      throw Error("Unexpected channel sync outcome");
  }
}
export interface SyncJob {
  workspaceId: string;
  deliveryId: string;
}
type SyncVerdict =
  | { id: string; thread?: string | undefined }
  | { code: "unavailable" | "empty" | "rejected"; retry: false }
  | { code: "waiting" | "transport" | "missing_key"; retry: true }
  | { code: "temporary"; retry: true; retryAfterSeconds?: number };
export async function dueChannelSyncDeliveries(db: RlsDb) {
  return client(db)<
    SyncJob[]
  >`select workspace_id as "workspaceId",delivery_id as "deliveryId" from private.due_channel_sync_deliveries()`;
}
export async function deliverChannelSync(
  db: RlsDb,
  cipher: SecretCipher,
  { workspaceId, deliveryId }: SyncJob,
  send: (
    target: NonNullable<ReturnType<typeof openTarget>>,
    text: string,
    thread: string | undefined,
  ) => Promise<SyncVerdict>,
) {
  const pg = client(db);
  const [lease] = await pg<
    { token: string | null }[]
  >`select private.lease_channel_sync_delivery(${workspaceId}::uuid,${deliveryId}::uuid) as token`;
  if (!lease?.token) return;
  const token = lease.token;
  await pg.begin(async (tx) => {
    const [row] = await tx<
      { payload: unknown }[]
    >`select private.read_channel_sync_delivery(${workspaceId}::uuid,${deliveryId}::uuid,${token}::uuid) as payload`;
    const payload = row?.payload;
    async function decide(): Promise<SyncVerdict> {
      if (!isRecord(payload)) return { code: "unavailable", retry: false };
      if (payload.waiting === true) return { code: "waiting", retry: true };
      if (typeof payload.text !== "string" || !payload.text.trim())
        return { code: "empty", retry: false };
      const target =
        typeof payload.syncId === "string" &&
        openTarget(payload.syncId, workspaceId, payload, cipher, "api_token");
      if (!target) return { code: "missing_key", retry: true };
      try {
        return await send(
          target,
          payload.text,
          typeof payload.thread === "string" ? payload.thread : undefined,
        );
      } catch {
        return { code: "transport", retry: true };
      }
    }
    const result = await decide();
    await tx`select private.finish_channel_sync_delivery(${workspaceId}::uuid,${deliveryId}::uuid,${token}::uuid,${JSON.stringify(result)}::jsonb)`;
  });
}
