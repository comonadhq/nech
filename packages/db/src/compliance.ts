import { drizzle } from "drizzle-orm/postgres-js";
import { publicSchema } from "./schema/workspaces";
import type { Result } from "@nech/auth";
import { sql, type SQL } from "drizzle-orm";
import {
  getInternalRlsClient,
  type RlsDb,
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  type RlsTx,
  type StorageFailure,
} from "./rls";

async function readRows<T>(
  tx: RlsTx,
  query: SQL,
  parse: (row: Record<string, unknown>) => T,
): Promise<Result<readonly T[], StorageFailure>> {
  try {
    const rows = await tx.execute(query);
    return {
      ok: true,
      value: rows.map((row) => {
        if (!isRecord(row)) throw new Error("invalid compliance row");
        return parse(row);
      }),
    };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: readPgErrorCode(error) ?? "invalid compliance result",
      },
    };
  }
}
async function readOne<T>(
  tx: RlsTx,
  query: SQL,
  parse: (row: Record<string, unknown>) => T,
): Promise<Result<T, StorageFailure>> {
  const result = await readRows(tx, query, parse);
  if (!result.ok) return result;
  const [row] = result.value;
  if (row === undefined || result.value.length !== 1)
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "expected one compliance row",
      },
    };
  return { ok: true, value: row };
}
function choice<const T extends string>(value: unknown, ...allowed: T[]): T {
  const matched = allowed.find((entry) => entry === value);
  if (matched === undefined) throw new Error("invalid compliance outcome");
  return matched;
}
function textValue(value: unknown) {
  if (value === null || typeof value === "string") return value;
  throw new Error("invalid text");
}
function amount(value: unknown) {
  if (value === null) return null;
  if (
    typeof value === "number" ||
    (typeof value === "string" && /^\d+$/.test(value))
  ) {
    const n = Number(value);
    if (Number.isSafeInteger(n)) return n;
  }
  throw new Error("invalid count");
}
function flag(value: unknown) {
  if (value === null || typeof value === "boolean") return value;
  throw new Error("invalid boolean");
}
function date(value: unknown) {
  const result = parseOptionalDate(value);
  if (result.ok) return result.value;
  throw new Error(result.error);
}
function object(value: unknown) {
  if (value === null || isRecord(value)) return value;
  throw new Error("invalid json object");
}

export function listAuditEventsInTx(
  tx: RlsTx,
  input: {
    readonly eventType: string | null;
    readonly entityType: string | null;
    readonly entityId: string | null;
    readonly actorParticipantId: string | null;
    readonly conversationId: string | null;
    readonly from: string | null;
    readonly to: string | null;
    readonly afterOccurredAt: string | null;
    readonly afterId: string | null;
    readonly limit: number | null;
  },
) {
  return readRows(
    tx,
    sql`select *, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at_utc from private.list_audit_events_in_tx(${input.eventType}::text, ${input.entityType}::text, ${input.entityId}::uuid, ${input.actorParticipantId}::uuid, ${input.conversationId}::uuid, ${input.from}::timestamptz, ${input.to}::timestamptz, ${input.afterOccurredAt}::timestamptz, ${input.afterId}::uuid, ${input.limit}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "forbidden", "invalid_input", "ok"),
      auditEventId: textValue(row.audit_event_id),
      occurredAt: textValue(row.occurred_at_utc),
      eventType: textValue(row.event_type),
      entityType: textValue(row.entity_type),
      entityId: textValue(row.entity_id),
      actorKind: textValue(row.actor_kind),
      actorParticipantId: textValue(row.actor_participant_id),
      metadata: object(row.metadata),
    }),
  );
}

export function getAuditEventInTx(
  tx: RlsTx,
  input: { readonly auditEventId: string | null },
) {
  return readOne(
    tx,
    sql`select *, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at_utc from private.get_audit_event_in_tx(${input.auditEventId}::uuid)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "forbidden",
        "invalid_input",
        "not_found",
        "ok",
      ),
      auditEventId: textValue(row.audit_event_id),
      occurredAt: textValue(row.occurred_at_utc),
      eventType: textValue(row.event_type),
      entityType: textValue(row.entity_type),
      entityId: textValue(row.entity_id),
      actorKind: textValue(row.actor_kind),
      actorParticipantId: textValue(row.actor_participant_id),
      metadata: object(row.metadata),
    }),
  );
}

export function getComplianceSettingsInTx(tx: RlsTx) {
  return readOne(
    tx,
    sql`select * from private.get_compliance_settings_in_tx()`,
    (row) => ({
      outcome: choice(row.outcome, "forbidden", "ok"),
      plan: textValue(row.plan),
      revokedBlobRetentionDays: amount(row.revoked_blob_retention_days),
      deletedMessageRetentionDays: amount(row.deleted_message_retention_days),
      aiUsageRetentionDays: amount(row.ai_usage_retention_days),
      auditRetentionDays: amount(row.audit_retention_days),
      bounds: object(row.bounds),
      deletionScheduledAt: date(row.deletion_scheduled_at),
      deletionDueAt: date(row.deletion_due_at),
      viewerIsOwner: flag(row.viewer_is_owner),
    }),
  );
}

export function updateRetentionSettingsInTx(
  tx: RlsTx,
  input: {
    readonly revokedBlobDays: number | null;
    readonly deletedMessageDays: number | null;
    readonly aiUsageDays: number | null;
    readonly auditDays: number | null;
  },
) {
  return readOne(
    tx,
    sql`select * from private.update_retention_settings_in_tx(${input.revokedBlobDays}::integer, ${input.deletedMessageDays}::integer, ${input.aiUsageDays}::integer, ${input.auditDays}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "forbidden", "out_of_bounds", "updated"),
      plan: textValue(row.plan),
      revokedBlobRetentionDays: amount(row.revoked_blob_retention_days),
      deletedMessageRetentionDays: amount(row.deleted_message_retention_days),
      aiUsageRetentionDays: amount(row.ai_usage_retention_days),
      auditRetentionDays: amount(row.audit_retention_days),
    }),
  );
}

export function redactCorrelatedMessageInTx(
  tx: RlsTx,
  input: {
    readonly messageId: string | null;
    readonly reasonCode: string | null;
  },
) {
  return readOne(
    tx,
    sql`select * from private.redact_correlated_message_in_tx(${input.messageId}::uuid, ${input.reasonCode}::text)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_redacted",
        "forbidden",
        "invalid_input",
        "not_correlated",
        "not_found",
        "redacted",
      ),
      messageId: textValue(row.message_id),
      kind: textValue(row.kind),
      entityType: textValue(row.entity_type),
      entityId: textValue(row.entity_id),
      redactedMessageCount: amount(row.redacted_message_count),
      redactedAt: date(row.redacted_at),
    }),
  );
}

export function requestWorkspaceDeletionInTx(tx: RlsTx) {
  return readOne(
    tx,
    sql`select * from private.request_workspace_deletion_in_tx()`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_scheduled",
        "forbidden",
        "scheduled",
      ),
      deletionScheduledAt: date(row.deletion_scheduled_at),
      deletionDueAt: date(row.deletion_due_at),
    }),
  );
}

export function cancelWorkspaceDeletionInTx(tx: RlsTx) {
  return readOne(
    tx,
    sql`select * from private.cancel_workspace_deletion_in_tx()`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "canceled",
        "forbidden",
        "not_scheduled",
        "too_late",
      ),
      deletionScheduledAt: date(row.deletion_scheduled_at),
      deletionDueAt: date(row.deletion_due_at),
    }),
  );
}

export function listDueWorkspaceDeletionsInTx(
  tx: RlsTx,
  input: { readonly limit: number | null },
) {
  return readRows(
    tx,
    sql`select * from private.list_due_workspace_deletions_in_tx(${input.limit}::integer)`,
    (row) => ({
      workspaceId: textValue(row.workspace_id),
      deletionDueAt: date(row.deletion_due_at),
      storagePurged: flag(row.storage_purged),
    }),
  );
}

export function markWorkspaceStoragePurgedInTx(
  tx: RlsTx,
  input: { readonly workspaceId: string | null },
) {
  return readOne(
    tx,
    sql`select * from private.mark_workspace_storage_purged_in_tx(${input.workspaceId}::uuid)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_marked",
        "busy",
        "marked",
        "not_due",
        "not_found",
      ),
      storagePurgedAt: date(row.storage_purged_at),
    }),
  );
}

export function finalizeWorkspaceDeletionInTx(
  tx: RlsTx,
  input: { readonly workspaceId: string | null },
) {
  return readOne(
    tx,
    sql`select * from private.finalize_workspace_deletion_in_tx(${input.workspaceId}::uuid)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_deleted",
        "busy",
        "finalized",
        "not_due",
        "not_found",
        "not_scheduled",
        "storage_pending",
      ),
      deletedRows: amount(row.deleted_rows),
      finalizedAt: date(row.finalized_at),
    }),
  );
}

export function createWorkspaceExportInTx(
  tx: RlsTx,
  input: { readonly idempotencyKey: string | null },
) {
  return readOne(
    tx,
    sql`select * from private.create_workspace_export_in_tx(${input.idempotencyKey}::text)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "busy",
        "created",
        "deletion_due",
        "forbidden",
        "invalid_input",
        "replayed",
      ),
      exportId: textValue(row.export_id),
      status: textValue(row.status),
      createdAt: date(row.created_at),
      expiresAt: date(row.expires_at),
    }),
  );
}

export function listWorkspaceExportsInTx(
  tx: RlsTx,
  input: { readonly exportId: string | null; readonly limit: number | null },
) {
  return readRows(
    tx,
    sql`select * from private.list_workspace_exports_in_tx(${input.exportId}::uuid, ${input.limit}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "forbidden", "ok"),
      exportId: textValue(row.export_id),
      status: textValue(row.status),
      requestedByParticipantId: textValue(row.requested_by_participant_id),
      sizeBytes: amount(row.size_bytes),
      sha256: textValue(row.sha256),
      binaryBytes: amount(row.binary_bytes),
      binariesTruncated: flag(row.binaries_truncated),
      errorCode: textValue(row.error_code),
      createdAt: date(row.created_at),
      completedAt: date(row.completed_at),
      expiresAt: date(row.expires_at),
    }),
  );
}

export function claimWorkspaceExportInTx(
  tx: RlsTx,
  input: { readonly leaseSeconds: number | null },
) {
  return readOne(
    tx,
    sql`select * from private.claim_workspace_export_in_tx(${input.leaseSeconds}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "claimed", "failed", "idle"),
      exportId: textValue(row.export_id),
      workspaceId: textValue(row.workspace_id),
      leaseToken: amount(row.lease_token),
      requestedByParticipantId: textValue(row.requested_by_participant_id),
      storageBucket: textValue(row.storage_bucket),
      storageObjectKey: textValue(row.storage_object_key),
    }),
  );
}

export function renewWorkspaceExportLeaseInTx(
  tx: RlsTx,
  input: {
    readonly exportId: string | null;
    readonly leaseToken: number | null;
    readonly leaseSeconds: number | null;
  },
) {
  return readOne(
    tx,
    sql`select * from private.renew_workspace_export_lease_in_tx(${input.exportId}::uuid, ${input.leaseToken}::integer, ${input.leaseSeconds}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "renewed", "stale"),
      leaseExpiresAt: date(row.lease_expires_at),
    }),
  );
}

export function readWorkspaceExportRowsInTx(
  tx: RlsTx,
  input: {
    readonly exportId: string | null;
    readonly leaseToken: number | null;
    readonly entity: string | null;
    readonly afterKey: string | null;
    readonly limit: number | null;
  },
) {
  return readRows(
    tx,
    sql`select * from private.read_workspace_export_rows_in_tx(${input.exportId}::uuid, ${input.leaseToken}::integer, ${input.entity}::text, ${input.afterKey}::text, ${input.limit}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "invalid_input", "ok", "stale"),
      rowKey: textValue(row.row_key),
      rowJson: object(row.row_json),
    }),
  );
}

export function listWorkspaceExportArtefactsInTx(
  tx: RlsTx,
  input: {
    readonly exportId: string | null;
    readonly leaseToken: number | null;
    readonly afterId: string | null;
    readonly limit: number | null;
  },
) {
  return readRows(
    tx,
    sql`select * from private.list_workspace_export_artefacts_in_tx(${input.exportId}::uuid, ${input.leaseToken}::integer, ${input.afterId}::uuid, ${input.limit}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "ok", "stale"),
      artefactVersionId: textValue(row.artefact_version_id),
      artefactId: textValue(row.artefact_id),
      filename: textValue(row.filename),
      detectedMimeType: textValue(row.detected_mime_type),
      sizeBytes: amount(row.size_bytes),
      sha256: textValue(row.sha256),
      storageBucket: textValue(row.storage_bucket),
      storageObjectKey: textValue(row.storage_object_key),
    }),
  );
}

export function completeWorkspaceExportInTx(
  tx: RlsTx,
  input: {
    readonly exportId: string | null;
    readonly leaseToken: number | null;
    readonly sizeBytes: number | null;
    readonly sha256: string | null;
    readonly manifestSha256: string | null;
    readonly binaryBytes: number | null;
    readonly binariesTruncated: boolean | null;
  },
) {
  return readOne(
    tx,
    sql`select * from private.complete_workspace_export_in_tx(${input.exportId}::uuid, ${input.leaseToken}::integer, ${input.sizeBytes}::bigint, ${input.sha256}::text, ${input.manifestSha256}::text, ${input.binaryBytes}::bigint, ${input.binariesTruncated}::boolean)`,
    (row) => ({
      outcome: choice(row.outcome, "already_published", "ready", "stale"),
      status: textValue(row.status),
      expiresAt: date(row.expires_at),
      storageObjectKey: textValue(row.storage_object_key),
    }),
  );
}

export function failWorkspaceExportInTx(
  tx: RlsTx,
  input: {
    readonly exportId: string | null;
    readonly leaseToken: number | null;
    readonly errorCode: string | null;
  },
) {
  return readOne(
    tx,
    sql`select * from private.fail_workspace_export_in_tx(${input.exportId}::uuid, ${input.leaseToken}::integer, ${input.errorCode}::text)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_published",
        "failed",
        "invalid_input",
        "stale",
      ),
      status: textValue(row.status),
    }),
  );
}

export function listExpiredWorkspaceExportsInTx(
  tx: RlsTx,
  input: { readonly limit: number | null },
) {
  return readRows(
    tx,
    sql`select * from private.list_expired_workspace_exports_in_tx(${input.limit}::integer)`,
    (row) => ({
      exportId: textValue(row.export_id),
      workspaceId: textValue(row.workspace_id),
      status: textValue(row.status),
      storageBucket: textValue(row.storage_bucket),
      storagePrefix: textValue(row.storage_prefix),
    }),
  );
}

export function markWorkspaceExportExpiredInTx(
  tx: RlsTx,
  input: { readonly exportId: string | null },
) {
  return readOne(
    tx,
    sql`select * from private.mark_workspace_export_expired_in_tx(${input.exportId}::uuid)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_expired",
        "busy",
        "expired",
        "not_due",
        "swept",
      ),
    }),
  );
}

export function resolveWorkspaceExportDownloadInTx(
  tx: RlsTx,
  input: { readonly exportId: string | null },
) {
  return readOne(
    tx,
    sql`select * from private.resolve_workspace_export_download_in_tx(${input.exportId}::uuid)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "expired",
        "forbidden",
        "not_found",
        "not_ready",
        "ready",
      ),
      storageBucket: textValue(row.storage_bucket),
      storageObjectKey: textValue(row.storage_object_key),
      sizeBytes: amount(row.size_bytes),
      sha256: textValue(row.sha256),
      filename: textValue(row.filename),
    }),
  );
}

export function listDueRetentionWorkInTx(
  tx: RlsTx,
  input: { readonly limit: number | null },
) {
  return readRows(
    tx,
    sql`select * from private.list_due_retention_work_in_tx(${input.limit}::integer)`,
    (row) => ({
      workKind: choice(row.work_kind, "blob", "messages", "ai_usage"),
      workspaceId: textValue(row.workspace_id),
      targetId: textValue(row.target_id),
    }),
  );
}

export function claimRetainedBlobPurgeInTx(
  tx: RlsTx,
  input: { readonly artefactVersionId: string | null },
) {
  return readOne(
    tx,
    sql`select * from private.claim_retained_blob_purge_in_tx(${input.artefactVersionId}::uuid)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_deleted",
        "busy",
        "claimed",
        "not_due",
        "not_found",
      ),
      storageBucket: textValue(row.storage_bucket),
      storageObjectKey: textValue(row.storage_object_key),
      purgeClaimedAt: date(row.purge_claimed_at),
    }),
  );
}

export function markRetainedBlobPurgedInTx(
  tx: RlsTx,
  input: { readonly artefactVersionId: string | null },
) {
  return readOne(
    tx,
    sql`select * from private.mark_retained_blob_purged_in_tx(${input.artefactVersionId}::uuid)`,
    (row) => ({
      outcome: choice(
        row.outcome,
        "already_deleted",
        "busy",
        "marked",
        "not_claimed",
        "not_found",
      ),
      storageDeletedAt: date(row.storage_deleted_at),
    }),
  );
}

export function purgeDeletedMessageMetadataInTx(
  tx: RlsTx,
  input: { readonly workspaceId: string | null; readonly limit: number | null },
) {
  return readOne(
    tx,
    sql`select * from private.purge_deleted_message_metadata_in_tx(${input.workspaceId}::uuid, ${input.limit}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "idle", "purged"),
      purgedMessages: amount(row.purged_messages),
      purgedRevisions: amount(row.purged_revisions),
    }),
  );
}

export function purgeAiUsageEventsInTx(
  tx: RlsTx,
  input: { readonly workspaceId: string | null; readonly limit: number | null },
) {
  return readOne(
    tx,
    sql`select * from private.purge_ai_usage_events_in_tx(${input.workspaceId}::uuid, ${input.limit}::integer)`,
    (row) => ({
      outcome: choice(row.outcome, "idle", "purged"),
      purgedRows: amount(row.purged_rows),
    }),
  );
}

export function createComplianceWorkerTransaction(db: RlsDb) {
  const client = getInternalRlsClient(db);
  if (client === undefined) throw new Error("missing worker database");
  const database = drizzle(client, { schema: publicSchema });
  return <T>(run: (tx: RlsTx) => Promise<Result<T, StorageFailure>>) =>
    database.transaction(async (tx) => {
      await tx.execute(sql`set local role nech_worker`);
      const result = await run(tx);
      if (!result.ok) throw new Error(result.error.reason);
      return result.value;
    });
}
