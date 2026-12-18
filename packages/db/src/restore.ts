import type { RestoreSnapshot } from "@nech/domain";
import type { Sql } from "postgres";
import { parseOptionalDate } from "./rls";

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid restore text");
  return value;
}

function scanStatus(value: unknown) {
  if (
    value === "pending" ||
    value === "scanning" ||
    value === "clean" ||
    value === "quarantined" ||
    value === "scan_failed"
  )
    return value;
  throw new Error("invalid restore scan status");
}

function timestamp(value: unknown) {
  const date = parseOptionalDate(value);
  if (!date.ok) throw new Error("invalid restore timestamp");
  return date.value?.getTime() ?? null;
}

function requiredTimestamp(value: unknown) {
  const time = timestamp(value);
  if (time === null) throw new Error("missing restore timestamp");
  return time;
}

function count(value: unknown) {
  const amount = Number(text(value));
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new Error("invalid restore count");
  return amount;
}

export async function readRestoreSnapshot(
  admin: Sql,
  scope: RestoreSnapshot["scope"],
  nowMs: number,
  graceMs: number,
): Promise<
  Omit<RestoreSnapshot, "blobs"> & { readonly workspaceIds: readonly string[] }
> {
  const workspace = scope._tag === "workspace" ? scope.workspaceId : null;
  const month = new Date(nowMs).toISOString().slice(0, 7) + "-01";
  return admin.begin(
    "isolation level repeatable read read only",
    async (tx) => {
      const [session] = await tx`select current_user as role`;
      if (session?.role !== "postgres")
        throw new Error("restore snapshot requires the postgres role");
      const versions =
        await tx`select v.id, v.workspace_id, v.storage_object_key, v.scan_status, v.storage_deleted_at,
        v.purge_claimed_at, v.revoked_at, a.revoked_at as artefact_revoked_at,
        w.deletion_due_at, w.deletion_storage_purged_at,
        v.scan_lease_expires_at, v.next_scan_at
      from public.artefact_versions v
      join public.artefacts a on a.workspace_id = v.workspace_id and a.id = v.artefact_id
      join public.workspaces w on w.id = v.workspace_id
      where (${workspace}::uuid is null or v.workspace_id = ${workspace}) order by v.workspace_id, v.id`;
      const exports =
        await tx`select e.id, e.workspace_id, e.status, e.storage_object_key, e.lease_expires_at,
        e.expires_at, e.blob_deleted_at, w.deletion_due_at, w.deletion_storage_purged_at
      from public.workspace_exports e
      join public.workspaces w on w.id = e.workspace_id
      where (${workspace}::uuid is null or e.workspace_id = ${workspace}) order by e.created_at, e.id`;
      const handoffs =
        await tx`select id, workspace_id, status, lease_expires_at from public.handoff_exports
      where status = 'exporting' and (${workspace}::uuid is null or workspace_id = ${workspace}) order by workspace_id, id`;
      const deliveries =
        await tx`select id, workspace_id, outbox_id, status, lease_expires_at from public.deliveries
      where status = 'leased' and (${workspace}::uuid is null or workspace_id = ${workspace}) order by workspace_id, id`;
      const mcpDeliveries =
        await tx`select id, workspace_id, outbox_event_id as outbox_id, status, lease_expires_at from private.mcp_event_deliveries
      where status = 'leased' and (${workspace}::uuid is null or workspace_id = ${workspace}) order by workspace_id, id`;
      const usage = await tx`with period as (select ${month}::date as month)
      select w.id, coalesce(s.used_bytes,0)::text as stored_bytes,
        (select coalesce(sum(v.size_bytes),0) from public.artefact_versions v where v.workspace_id=w.id and v.storage_deleted_at is null)::text as actual_bytes,
        coalesce(u.messages_count,0)::text as stored_messages, coalesce(u.ai_tokens,0)::text as stored_tokens,
        greatest((select count(*) from public.messages m where m.workspace_id=w.id
          and m.posted_at >= p.month::timestamp at time zone 'UTC' and m.posted_at < (p.month + interval '1 month') at time zone 'UTC') - coalesce(u.operator_messages,0),0)::text as actual_messages,
        greatest((select coalesce(sum(e.input_tokens::bigint + e.output_tokens::bigint),0) from private.ai_usage_events e where e.workspace_id=w.id
          and e.created_at >= p.month::timestamp at time zone 'UTC' and e.created_at < (p.month + interval '1 month') at time zone 'UTC') - coalesce(u.operator_ai_tokens,0),0)::text as actual_tokens
      from public.workspaces w cross join period p left join public.usage_storage s on s.workspace_id=w.id
      left join public.usage_counters u on u.workspace_id=w.id and u.period_start=p.month
      where (${workspace}::uuid is null or w.id=${workspace}) order by w.id`;
      const leases: RestoreSnapshot["leases"][number][] = [];
      const leaseRows: ReadonlyArray<
        readonly [
          readonly (typeof handoffs)[number][],
          RestoreSnapshot["leases"][number]["kind"],
        ]
      > = [
        [handoffs, "handoff_export"],
        [deliveries, "delivery"],
        [mcpDeliveries, "delivery"],
        [
          exports.filter((row) => row.status === "exporting"),
          "workspace_export",
        ],
      ];
      for (const [rows, kind] of leaseRows) {
        for (const row of rows) {
          const expires = timestamp(row.lease_expires_at);
          if (expires !== null)
            leases.push({
              kind,
              workspaceId: text(row.workspace_id),
              id: text(row.id),
              leaseExpiresAtMs: expires,
            });
        }
      }
      const counters: RestoreSnapshot["counters"][number][] = [];
      for (const row of usage) {
        const workspaceId = text(row.id);
        counters.push({
          kind: "reconcile_storage",
          workspaceId,
          id: workspaceId,
          stored: count(row.stored_bytes),
          actual: count(row.actual_bytes),
        });
        const messagesMatch = row.stored_messages === row.actual_messages;
        counters.push({
          kind: "reconcile_counters",
          workspaceId,
          id: month,
          stored: count(
            messagesMatch ? row.stored_tokens : row.stored_messages,
          ),
          actual: count(
            messagesMatch ? row.actual_tokens : row.actual_messages,
          ),
        });
      }
      return {
        scope,
        nowMs,
        graceMs,
        workspaceIds: usage.map((row) => text(row.id)),
        counters,
        leases,
        versions: versions.map((row) => {
          const deletionDueAtMs = timestamp(row.deletion_due_at);
          const workspacePurged =
            row.deletion_storage_purged_at !== null ||
            (deletionDueAtMs !== null && deletionDueAtMs <= nowMs);
          return {
            id: text(row.id),
            workspaceId: text(row.workspace_id),
            key: "artefacts/" + text(row.storage_object_key),
            status: scanStatus(row.scan_status),
            deleted:
              row.storage_deleted_at !== null ||
              row.purge_claimed_at !== null ||
              workspacePurged,
            revoked:
              row.revoked_at !== null || row.artefact_revoked_at !== null,
            leaseExpiresAtMs: timestamp(row.scan_lease_expires_at),
            nextScanAtMs: requiredTimestamp(row.next_scan_at),
          };
        }),
        exports: exports
          .filter(
            (row) => row.storage_object_key !== null || row.status === "ready",
          )
          .map((row) => {
            const expiresAtMs = timestamp(row.expires_at);
            const deletionDueAtMs = timestamp(row.deletion_due_at);
            const workspacePurged =
              row.deletion_storage_purged_at !== null ||
              (deletionDueAtMs !== null && deletionDueAtMs <= nowMs);
            return {
              id: text(row.id),
              workspaceId: text(row.workspace_id),
              key:
                row.storage_object_key === null
                  ? ""
                  : "workspace-exports/" + text(row.storage_object_key),
              ready: row.status === "ready",
              expired:
                row.status === "expired" ||
                row.blob_deleted_at !== null ||
                (expiresAtMs !== null && expiresAtMs <= nowMs) ||
                workspacePurged,
            };
          }),
      };
    },
  );
}
