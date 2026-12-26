import type { DbFailure } from "./billing";
import { finishAdapterEvent, type AdapterEvent } from "./adapters";
import {
  parseApprovalId,
  parseOutboxId,
  parseWorkspaceId,
  type ApprovalId,
  type ApprovalLookupStore,
  type OutboxId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import { mapWriteRefusal } from "./answer-waits";
import type { PolicyBudgetDbFailure } from "./governance";
import {
  getInternalRlsClient,
  isRecord,
  readPgErrorCode,
  withRlsTransaction,
  type RlsTx,
  type RlsDb,
  type StorageFailure,
} from "./rls";

export type ApprovalDbFailure =
  | {
      readonly _tag: "IdempotencyConflict";
      readonly reason: "duplicate";
      readonly replayed: true;
    }
  | DbFailure
  | PolicyBudgetDbFailure
  | {
      readonly _tag:
        | "ApprovalStale"
        | "ApprovalUnavailable"
        | "Forbidden"
        | "InvalidInput"
        | "IdempotencyConflict"
        | "InvalidTransition";
      readonly reason: string;
    };
type DbResult<T> = Result<T, ApprovalDbFailure>;
function corrupt(reason: string): { ok: false; error: StorageFailure } {
  return { ok: false, error: { _tag: "StorageUnavailable", reason } };
}
export async function withApprovalTransaction<T>(
  db: RlsDb,
  actor: ParticipantPrincipal,
  operation: (tx: RlsTx) => Promise<DbResult<T>>,
): Promise<DbResult<T>> {
  const result = await withRlsTransaction<DbResult<T>, ApprovalDbFailure>(
    db,
    actor,
    async (tx) => {
      const outcome = await operation(tx);
      if (
        outcome.ok ||
        (outcome.error._tag === "ApprovalStale" &&
          outcome.error.reason === "expired")
      )
        return { ok: true, value: outcome };
      return outcome;
    },
  );
  return result.ok ? result.value : result;
}

const rejectionCodes = [
  "approval_unavailable",
  "forbidden",
  "invalid_input",
  "idempotency_conflict",
  "approval_stale",
] as const;
type RejectionCode = (typeof rejectionCodes)[number];
function rejection(row: unknown): DbResult<never> {
  if (isRecord(row) === false) return corrupt("missing approval outcome");
  const outcome = rejectionCodes.find((code) => code === row.outcome);
  if (outcome === undefined) return corrupt("unknown approval outcome");
  return rejected(outcome, row.reason);
}
function rejected(outcome: RejectionCode, reason: unknown): DbResult<never> {
  switch (outcome) {
    case "approval_unavailable":
      return {
        ok: false,
        error: { _tag: "ApprovalUnavailable", reason: "approval unavailable" },
      };
    case "forbidden":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "approval operation denied" },
      };
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid approval input" },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "approval key already used with different input",
        },
      };
    case "approval_stale":
      if (typeof reason !== "string") return corrupt("missing stale reason");
      if (reason === "approved")
        return {
          ok: false,
          error: {
            _tag: "InvalidTransition",
            reason: "approval already approved",
          },
        };
      return { ok: false, error: { _tag: "ApprovalStale", reason } };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

interface BoundAction {
  readonly action: string;
  readonly parametersSha256: string;
  readonly artefactVersionId?: string;
  readonly artefactSha256?: string;
  readonly idempotencyKey: string;
}
interface RequestInput extends BoundAction {
  readonly conversationId: string;
  readonly requiredApproverParticipantId: string;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly requestId?: string;
  readonly handoffId?: string;
  readonly reason: string;
  readonly consequences: string;
  readonly expiresInSeconds: number | null;
}
interface Receipt {
  readonly approvalId: string;
  readonly status: string;
  readonly messageId: string;
  readonly replayed: boolean;
  readonly outboxId: OutboxId | null;
}
function receipt(row: unknown, approvalId: unknown): DbResult<Receipt> {
  if (isRecord(row) === false || row.outcome !== "ok") return rejection(row);
  if (
    typeof approvalId !== "string" ||
    typeof row.status !== "string" ||
    typeof row.message_id !== "string" ||
    typeof row.replayed !== "boolean"
  )
    return corrupt("invalid approval receipt");
  const value = {
    approvalId,
    status: row.status,
    messageId: row.message_id,
    replayed: row.replayed,
  };
  if (row.replayed && row.outbox_id === null)
    return { ok: true, value: { ...value, outboxId: null } };
  if (row.replayed === false && typeof row.outbox_id === "string") {
    const id = parseOutboxId(row.outbox_id);
    if (id.ok) return { ok: true, value: { ...value, outboxId: id.value } };
  }
  return corrupt("invalid approval outbox");
}
export async function requestApprovalInTx(
  tx: RlsTx,
  input: RequestInput,
): Promise<
  DbResult<
    Receipt & { readonly expiresAt: string; readonly parametersSha256: string }
  >
> {
  try {
    const [row] =
      await tx.execute(sql`select outcome,approval_id,status,message_id,outbox_id,replayed,
 to_char(expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as expires_at
 from private.request_approval_in_tx(${input.conversationId}::uuid,${input.requiredApproverParticipantId}::uuid,
 ${input.action}::text,${JSON.stringify(input.parameters)}::jsonb,${input.parametersSha256}::text,${input.reason}::text,
 ${input.consequences}::text,${input.idempotencyKey}::text,${input.artefactVersionId ?? null}::uuid,${input.artefactSha256 ?? null}::text,
 ${input.requestId ?? null}::uuid,${input.handoffId ?? null}::uuid,${input.expiresInSeconds}::integer)`);
    const result = receipt(row, row?.approval_id);
    if (result.ok === false) return result;
    if (typeof row?.expires_at !== "string")
      return corrupt("invalid approval expiry");
    return {
      ok: true,
      value: {
        ...result.value,
        expiresAt: row.expires_at,
        parametersSha256: input.parametersSha256,
      },
    };
  } catch (error) {
    const budget = mapWriteRefusal(error, "step");
    if (budget === undefined) throw error;
    return { ok: false, error: budget };
  }
}
export async function decideApprovalInTx(
  tx: RlsTx,
  input: {
    readonly approvalId: string;
    readonly adapterEvent?: AdapterEvent;
    readonly decision: string;
    readonly note?: string;
    readonly idempotencyKey: string;
  },
): Promise<DbResult<Receipt>> {
  const [row] =
    await tx.execute(sql`select outcome,reason,status,message_id,outbox_id,replayed from private.decide_approval_in_tx(
 ${input.approvalId}::uuid,${input.decision}::text,${input.note ?? null}::text,${input.idempotencyKey}::text)`);
  if (
    isRecord(row) &&
    row.outcome === "approval_stale" &&
    typeof row.reason === "string" &&
    row.reason !== "expired"
  )
    return {
      ok: false,
      error: {
        _tag: "InvalidTransition",
        reason: `approval cannot transition from ${row.reason}`,
      },
    };
  const result = receipt(row, input.approvalId);
  if (
    input.adapterEvent &&
    (result.ok ||
      (result.error._tag === "ApprovalStale" &&
        result.error.reason === "expired"))
  ) {
    const denied = await finishAdapterEvent(tx, input.adapterEvent);
    if (denied) return denied;
  }
  return result;
}
export async function consumeApprovalInTx(
  tx: RlsTx,
  input: BoundAction & { readonly approvalId: string },
): Promise<
  DbResult<{ readonly approvalId: string; readonly status: "consumed" }>
> {
  const [row] =
    await tx.execute(sql`select outcome,reason from private.consume_approval_in_tx(${input.approvalId}::uuid,
 ${input.action}::text,${input.parametersSha256}::text,${input.artefactVersionId ?? null}::uuid,${input.artefactSha256 ?? null}::text,${input.idempotencyKey}::text)`);
  return row?.outcome === "consumed"
    ? { ok: true, value: { approvalId: input.approvalId, status: "consumed" } }
    : rejection(row);
}
export async function cancelApprovalInTx(
  tx: RlsTx,
  { approvalId }: { readonly approvalId: string },
): Promise<
  DbResult<{ readonly approvalId: string; readonly status: "cancelled" }>
> {
  const [row] = await tx.execute(
    sql`select outcome,reason from private.cancel_approval_in_tx(${approvalId}::uuid)`,
  );
  return row?.outcome === "cancelled"
    ? { ok: true, value: { approvalId, status: "cancelled" } }
    : rejection(row);
}

const approvalsWithReader = sql`public.approvals cross join lateral (
 select private.current_principal_kind() is distinct from 'external-contact'
  or private.is_version_visible_to_principal(workspace_id,conversation_id,artefact_version_id) as reads_file) as reader`;
const approvalColumns = sql`id as "approvalId",status,action,parameters,parameters_sha256 as "parametersSha256",
 conversation_id as "conversationId",requester_participant_id as "requesterParticipantId",required_approver_participant_id as "requiredApproverParticipantId",
 case when reads_file then artefact_version_id end as "artefactVersionId",
 case when reads_file then artefact_sha256 end as "artefactSha256",request_id as "requestId",handoff_id as "handoffId",reason,consequences,
 to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
 to_char(expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "expiresAt",
 to_char(decided_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "decidedAt",
 to_char(consumed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "consumedAt",
 to_char(terminal_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "terminalAt"`;
export async function getApprovalInTx(
  tx: RlsTx,
  { approvalId }: { readonly approvalId: string },
): Promise<DbResult<unknown>> {
  const [row] = await tx.execute(
    sql`select ${approvalColumns} from ${approvalsWithReader} where id=${approvalId}::uuid`,
  );
  return row === undefined
    ? rejected("approval_unavailable", null)
    : { ok: true, value: row };
}
export async function listApprovalsInTx(
  tx: RlsTx,
  {
    conversationId,
    status,
    cursor,
    limit = 50,
  }: {
    readonly conversationId?: string;
    readonly status?: string;
    readonly cursor?: string;
    readonly limit?: number;
  },
): Promise<DbResult<unknown>> {
  const rows =
    await tx.execute(sql`select ${approvalColumns} from ${approvalsWithReader}
 where (${conversationId ?? null}::uuid is null or conversation_id=${conversationId ?? null}::uuid)
 and (${status ?? null}::text is null or status=${status ?? null}::text)
 and (${cursor ?? null}::uuid is null or id>${cursor ?? null}::uuid)
 order by id limit ${limit + 1}`);
  const items = Array.from(rows).slice(0, limit);
  return {
    ok: true,
    value: {
      items,
      nextCursor: rows.length > limit ? items.at(-1)?.approvalId : null,
    },
  };
}

export type ApprovalExpiryOutcome = "expired" | "not_due" | "busy" | "missing";

export async function expireApprovalInTx(
  tx: RlsTx,
  approvalId: ApprovalId,
): Promise<
  Result<
    ApprovalExpiryOutcome,
    StorageFailure | { readonly _tag: "Forbidden"; readonly reason: string }
  >
> {
  const [row] = await tx.execute(
    sql`select outcome from private.expire_approval_in_tx(${approvalId}::uuid)`,
  );
  if (isRecord(row) === false || typeof row.outcome !== "string")
    return corrupt("missing approval expiry outcome");
  switch (row.outcome) {
    case "expired":
    case "not_due":
    case "busy":
    case "missing":
      return { ok: true, value: row.outcome };
    case "forbidden":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "approval expiry denied" },
      };
    default:
      return corrupt("unknown approval expiry outcome");
  }
}

export function createPgApprovalLookupStore(db: RlsDb): ApprovalLookupStore {
  return {
    async lookupApprovalForWorker(ws, id) {
      const client = getInternalRlsClient(db);
      if (client === undefined)
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: "unknown worker database" },
        };
      try {
        const [row] =
          await client`select workspace_id,approval_id from private.lookup_approval_for_worker(${ws}::uuid,${id}::uuid)`;
        if (row === undefined) return { ok: true, value: undefined };
        if (
          typeof row.workspace_id !== "string" ||
          typeof row.approval_id !== "string"
        )
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "invalid approval lookup",
            },
          };
        return {
          ok: true,
          value: {
            workspaceId: row.workspace_id,
            approvalId: row.approval_id,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason:
              "approval lookup failed " + (readPgErrorCode(error) ?? "unknown"),
          },
        };
      }
    },
  };
}

export interface DueApproval {
  readonly workspaceId: WorkspaceId;
  readonly id: ApprovalId;
  readonly expiresAtCursor: string;
}

export async function listDueApprovals(
  db: RlsDb,
  input: {
    readonly afterExpiresAt?: string | undefined;
    readonly afterId?: ApprovalId | undefined;
    readonly limit: number;
  },
): Promise<Result<readonly DueApproval[], StorageFailure>> {
  const client = getInternalRlsClient(db);
  if (client === undefined) return corrupt("unknown worker database");
  try {
    const rows =
      await client`select workspace_id,approval_id,expires_at::text as cursor from private.list_due_approvals_for_worker(${input.afterExpiresAt ?? null}::timestamptz,${input.afterId ?? null}::uuid,${input.limit}::integer)`;
    const page: DueApproval[] = [];
    for (const row of rows) {
      if (
        typeof row.workspace_id !== "string" ||
        typeof row.approval_id !== "string" ||
        typeof row.cursor !== "string"
      )
        return corrupt("invalid approval sweep target");
      const workspace = parseWorkspaceId(row.workspace_id);
      const approval = parseApprovalId(row.approval_id);
      if (
        workspace.ok === false ||
        approval.ok === false ||
        Number.isFinite(Date.parse(row.cursor)) === false
      )
        return corrupt("invalid approval sweep cursor");
      page.push({
        workspaceId: workspace.value,
        id: approval.value,
        expiresAtCursor: row.cursor,
      });
    }
    return { ok: true, value: page };
  } catch (error) {
    return corrupt(
      "approval sweep failed " + (readPgErrorCode(error) ?? "unknown"),
    );
  }
}
