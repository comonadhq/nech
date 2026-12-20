import {
  parseHeldWakeId,
  parseOutboxId,
  parseWorkspaceId,
  type HeldWakeId,
  type HeldWakeLookupStore,
  type OutboxId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import {
  getInternalRlsClient,
  type RlsTx,
  type RlsDb,
  type StorageFailure,
} from "./rls";
import { isRecord, readPgErrorCode } from "./rls";
export const POLICY_BUDGET_SQLSTATE = "NB409";
export interface PolicyBudgetDbFailure {
  readonly _tag: "PolicyBudgetExceeded";
  readonly cap: "hop_depth" | "workflow_budget" | "burst";
  readonly value: number;
  readonly limit: number;
  readonly reason: string;
}
export function mapPolicyBudgetError(
  error: unknown,
): PolicyBudgetDbFailure | undefined {
  if (readPgErrorCode(error) !== POLICY_BUDGET_SQLSTATE || !isRecord(error))
    return undefined;
  const pg = error.code === POLICY_BUDGET_SQLSTATE ? error : error.cause;
  if (!isRecord(pg) || typeof pg.message !== "string") return undefined;
  const match = /^policy_budget_exceeded:(\w+):(\d+):(\d+)$/.exec(pg.message);
  if (match === null) return undefined;
  const [, cap, rawValue, rawLimit] = match;
  if (cap !== "hop_depth" && cap !== "workflow_budget" && cap !== "burst")
    return undefined;
  const value = Number(rawValue),
    limit = Number(rawLimit);
  if (
    !Number.isSafeInteger(value) ||
    !Number.isSafeInteger(limit) ||
    value <= limit
  )
    return undefined;
  return {
    _tag: "PolicyBudgetExceeded",
    cap,
    value,
    limit,
    reason: `${cap} ${value} is above the limit ${limit}`,
  };
}

export type GovernanceDbFailure =
  | StorageFailure
  | {
      readonly _tag:
        "InvalidInput" | "Conflict" | "Forbidden" | "ConversationUnavailable";
      readonly reason: string;
    };
type DbResult<T> = Result<T, GovernanceDbFailure>;
function corrupt(reason: string): { ok: false; error: StorageFailure } {
  return { ok: false, error: { _tag: "StorageUnavailable", reason } };
}

interface PolicyWrite {
  readonly target: {
    readonly scope: string;
    readonly conversationId?: string;
    readonly participantId?: string;
    readonly requestId?: string;
  };
  readonly expectedVersion: number;
  readonly rules: Readonly<Record<string, unknown>>;
}
export async function setPolicyInTx(
  tx: RlsTx,
  { target, rules, expectedVersion }: PolicyWrite,
): Promise<DbResult<unknown>> {
  const [row] =
    await tx.execute(sql`select outcome,policy_id,version from private.set_policy_in_tx(
 ${target.scope}::text,${target.conversationId ?? null}::uuid,${target.participantId ?? null}::uuid,${target.requestId ?? null}::uuid,${expectedVersion}::integer,${JSON.stringify(rules)}::jsonb)`);
  if (!isRecord(row)) return corrupt("missing policy outcome");
  switch (row.outcome) {
    case "ok":
      return {
        ok: true,
        value: { policyId: row.policy_id, version: row.version, target, rules },
      };
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "policy management requires an administrator or channel manager",
        },
      };
    case "not_found":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "policy target unavailable",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid policy" },
      };
    case "conflict":
      return {
        ok: false,
        error: { _tag: "Conflict", reason: "policy version changed" },
      };
    default:
      return corrupt("unknown policy outcome");
  }
}

interface PageInput {
  readonly cursor?: string;
  readonly limit?: number;
}
export async function listPoliciesInTx(
  tx: RlsTx,
  {
    scope,
    conversationId,
    cursor,
    limit = 50,
  }: PageInput & { readonly scope?: string; readonly conversationId?: string },
): Promise<DbResult<unknown>> {
  const rows = await tx.execute(sql`select id as "policyId",version,
 jsonb_strip_nulls(jsonb_build_object('scope',scope,'conversationId',conversation_id,'participantId',participant_id,'requestId',request_id)) target,
 jsonb_strip_nulls(jsonb_build_object('wakeMode',wake_mode,'maxHopDepth',max_hop_depth,
 'maxWorkflowMessages',max_workflow_messages,'burstPerMinute',burst_per_minute,'wakeRatePerMinute',wake_rate_per_minute,
 'paused',paused,'quietWindows',case when quiet_start_minute is null then '[]'::jsonb else
 jsonb_build_array(jsonb_build_object('startMinute',quiet_start_minute,'endMinute',quiet_end_minute)) end,
 'blockedActions',blocked_actions,'approvalRequiredActions',approval_required_actions,'maxApprovalTtlSeconds',max_approval_ttl_seconds)) rules
 from private.list_policies_in_tx(${scope ?? null}::text,${conversationId ?? null}::uuid,${cursor ?? null}::uuid,${limit + 1}::integer) order by id`);
  const items = Array.from(rows).slice(0, limit);
  const last = items.at(-1)?.policyId;
  const more =
    rows.length > limit ||
    (limit === 200 &&
      rows.length === limit &&
      (
        await tx.execute(
          sql`select id from private.list_policies_in_tx(${scope ?? null}::text,${conversationId ?? null}::uuid,${last}::uuid,1)`,
        )
      ).length > 0);
  return { ok: true, value: { items, nextCursor: more ? last : null } };
}
export async function getEffectivePolicyInTx(
  tx: RlsTx,
  input: { readonly conversationId: string; readonly requestId?: string },
): Promise<DbResult<unknown>> {
  const [row] =
    await tx.execute(sql`select wake_mode as "wakeMode",max_hop_depth as "maxHopDepth",max_workflow_messages as "maxWorkflowMessages",
 burst_per_minute as "burstPerMinute",wake_rate_per_minute as "wakeRatePerMinute",quiet_windows as "quietWindows",paused,
 blocked_actions as "blockedActions",approval_required_actions as "approvalRequiredActions",max_approval_ttl_seconds as "maxApprovalTtlSeconds",versions
 from private.get_effective_policy_in_tx(${input.conversationId}::uuid,${input.requestId ?? null}::uuid)`);
  if (row === undefined)
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "policy target unavailable",
      },
    };
  const { versions, ...rules } = row;
  return { ok: true, value: { rules, versions } };
}
export async function listHeldWakesInTx(
  tx: RlsTx,
  {
    connectionId,
    cursor,
    limit = 50,
  }: PageInput & { readonly connectionId?: string },
): Promise<DbResult<unknown>> {
  const rows =
    await tx.execute(sql`select outcome,id as "heldWakeId",connection_id as "connectionId",conversation_id as "conversationId",latest_message_id as "latestMessageId",
 latest_sequence::text as "latestSequence",held_count as "heldCount",hold_reason as "holdReason",
 to_char(first_held_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "firstHeldAt",
 to_char(last_held_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "lastHeldAt",
 to_char(release_after at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "releaseAfter"
 from private.list_held_wakes_in_tx(${connectionId ?? null}::uuid,${cursor ?? null}::uuid,${limit + 1}::integer) order by id`);
  const list = Array.from(rows);
  const firstRow = list[0];
  if (firstRow !== undefined) {
    if (!isRecord(firstRow) || typeof firstRow.outcome !== "string") {
      return corrupt("missing held wake list outcome");
    }
    if (firstRow.outcome === "forbidden") {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "held wake access denied" },
      };
    }
    if (firstRow.outcome !== "ok") {
      return corrupt("unknown held wake list outcome");
    }
  }
  const items = list.slice(0, limit).map((row) => {
    const { outcome: _outcome, ...rest } = row;
    return rest;
  });
  const last = items.at(-1)?.heldWakeId;
  const more =
    list.length > limit ||
    (limit === 200 &&
      list.length === limit &&
      (
        await tx.execute(
          sql`select id from private.list_held_wakes_in_tx(${connectionId ?? null}::uuid,${last}::uuid,1) where outcome = 'ok'`,
        )
      ).length > 0);
  return { ok: true, value: { items, nextCursor: more ? last : null } };
}
export type HeldWakeRelease =
  | { readonly outcome: "released"; readonly outboxId: OutboxId }
  | {
      readonly outcome: "busy" | "dropped" | "missing" | "held";
      readonly outboxId: null;
    };
function releaseResult(row: unknown): DbResult<HeldWakeRelease> {
  if (!isRecord(row)) return corrupt("missing release outcome");
  const { outcome, outbox_id: id } = row;
  if (outcome === "forbidden")
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "held wake release denied" },
    };
  if (outcome === "released" && typeof id === "string") {
    const parsed = parseOutboxId(id);
    if (parsed.ok)
      return { ok: true, value: { outcome, outboxId: parsed.value } };
  }
  if (
    id === null &&
    (outcome === "busy" ||
      outcome === "dropped" ||
      outcome === "missing" ||
      outcome === "held")
  )
    return { ok: true, value: { outcome, outboxId: null } };
  return corrupt("invalid release outcome");
}
export async function releaseHeldWakeAdminInTx(
  tx: RlsTx,
  input: { readonly connectionId: string; readonly conversationId: string },
) {
  const [row] = await tx.execute(
    sql`select outcome,outbox_id from private.release_held_wake_admin_in_tx(${input.connectionId}::uuid,${input.conversationId}::uuid)`,
  );
  return releaseResult(row);
}
export async function releaseHeldWakeInTx(tx: RlsTx, id: HeldWakeId) {
  const [row] = await tx.execute(
    sql`select outcome,outbox_id from private.release_held_wake_in_tx(${id}::uuid)`,
  );
  return releaseResult(row);
}
export function createPgHeldWakeLookupStore(db: RlsDb): HeldWakeLookupStore {
  return {
    async lookupHeldWakeForWorker(ws, id) {
      const client = getInternalRlsClient(db);
      if (client === undefined)
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: "unknown worker database" },
        };
      try {
        const [row] =
          await client`select workspace_id,held_wake_id from private.lookup_held_wake_for_worker(${ws}::uuid,${id}::uuid)`;
        if (row === undefined) return { ok: true, value: undefined };
        if (
          typeof row.workspace_id !== "string" ||
          typeof row.held_wake_id !== "string"
        )
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "invalid held wake lookup",
            },
          };
        return {
          ok: true,
          value: {
            workspaceId: row.workspace_id,
            heldWakeId: row.held_wake_id,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason:
              "held wake lookup failed " +
              (readPgErrorCode(error) ?? "unknown"),
          },
        };
      }
    },
  };
}
export interface DueHeldWake {
  readonly workspaceId: WorkspaceId;
  readonly id: HeldWakeId;
  readonly expiresAtCursor: string;
}
export async function listDueHeldWakes(
  db: RlsDb,
  input: {
    readonly afterExpiresAt?: string | undefined;
    readonly afterId?: HeldWakeId | undefined;
    readonly limit: number;
  },
): Promise<Result<readonly DueHeldWake[], StorageFailure>> {
  const client = getInternalRlsClient(db);
  if (client === undefined) return corrupt("unknown worker database");
  try {
    const rows =
      await client`select workspace_id,held_wake_id,release_after::text as cursor from private.list_due_held_wakes_for_worker(${input.afterExpiresAt ?? null}::timestamptz,${input.afterId ?? null}::uuid,${input.limit}::integer)`;
    const page: DueHeldWake[] = [];
    for (const row of rows) {
      if (
        typeof row.workspace_id !== "string" ||
        typeof row.held_wake_id !== "string" ||
        typeof row.cursor !== "string"
      )
        return corrupt("invalid held wake target");
      const workspace = parseWorkspaceId(row.workspace_id),
        held = parseHeldWakeId(row.held_wake_id);
      if (!workspace.ok || !held.ok || !Number.isFinite(Date.parse(row.cursor)))
        return corrupt("invalid held wake cursor");
      page.push({
        workspaceId: workspace.value,
        id: held.value,
        expiresAtCursor: row.cursor,
      });
    }
    return { ok: true, value: page };
  } catch (error) {
    return corrupt(
      "held wake sweep failed " + (readPgErrorCode(error) ?? "unknown"),
    );
  }
}
