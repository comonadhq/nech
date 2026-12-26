import type { Result, WorkspaceId } from "@nech/auth";
import type { UploadLimit } from "@nech/domain";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { isWorkspaceAdminInTx } from "./connections";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  billingSubscriptions,
  participants,
  workspaces,
} from "./schema/workspaces";

export const QUOTA_SQLSTATE = "NB402";
type Dimension =
  | "contacts"
  | "live_invitations"
  | "storage"
  | "monthly_messages"
  | "active_agents"
  | "ai_tokens";
export interface QuotaDbFailure {
  readonly _tag: "QuotaExceeded";
  readonly reason: string;
  readonly refusal:
    | {
        readonly kind: "read_only";
        readonly status: "expired" | "canceled" | "deletion_scheduled";
      }
    | {
        readonly kind: "dimension";
        readonly dimension: Dimension;
        readonly used: number;
        readonly limit: number;
      }
    | { readonly kind: "uploads"; readonly limit: UploadLimit };
}
export type DbFailure = StorageFailure | QuotaDbFailure;

export function mapQuotaError(error: unknown): QuotaDbFailure | undefined {
  if (readPgErrorCode(error) !== QUOTA_SQLSTATE || !isRecord(error))
    return undefined;
  const pg = error.code === QUOTA_SQLSTATE ? error : error.cause;
  if (!isRecord(pg)) return undefined;
  const reason = pg.message;
  if (typeof reason !== "string") return undefined;
  const status =
    /^workspace_read_only:(expired|canceled|deletion_scheduled)$/.exec(
      reason,
    )?.[1];
  if (
    status === "expired" ||
    status === "canceled" ||
    status === "deletion_scheduled"
  )
    return {
      _tag: "QuotaExceeded",
      reason,
      refusal: { kind: "read_only", status },
    };
  const match = /^quota_exceeded:([a-z_]+):(\d+):(\d+)$/.exec(reason);
  if (match === null) return undefined;
  const dimension = match[1],
    used = Number(match[2]),
    limit = Number(match[3]);
  if (!Number.isSafeInteger(used) || !Number.isSafeInteger(limit))
    return undefined;
  if (
    dimension === "contacts" ||
    dimension === "live_invitations" ||
    dimension === "storage" ||
    dimension === "monthly_messages" ||
    dimension === "active_agents" ||
    dimension === "ai_tokens"
  )
    return {
      _tag: "QuotaExceeded",
      reason,
      refusal: { kind: "dimension", dimension, used, limit },
    };
  return undefined;
}

async function billingResult<T>(
  read: () => Promise<T>,
): Promise<Result<T, StorageFailure>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: readPgErrorCode(error) ?? "invalid billing result",
      },
    };
  }
}
function billingValue<const T extends string>(
  value: unknown,
  ...allowed: T[]
): T {
  const result = allowed.find((candidate) => candidate === value);
  if (result === undefined) throw new Error("invalid billing value");
  return result;
}
function outcome<const T extends string>(row: unknown, ...allowed: T[]): T {
  return billingValue(isRecord(row) ? row.outcome : undefined, ...allowed);
}
function subscriptionStatus(value: unknown) {
  return billingValue(
    value,
    "beta_active",
    "trialing",
    "active",
    "past_due",
    "expired",
    "canceled",
  );
}
function amount(value: unknown) {
  if (
    typeof value === "number" ||
    (typeof value === "string" && /^\d+$/.test(value))
  ) {
    const n = Number(value);
    if (Number.isSafeInteger(n) && n >= 0) return n;
  }
  throw new Error("invalid billing amount");
}
function optionalDate(value: unknown) {
  const parsed = parseOptionalDate(value);
  if (parsed.ok) return parsed.value;
  throw new Error("invalid billing date");
}
export function getBillingSummaryInTx(tx: RlsTx) {
  return billingResult(async () => {
    const [row] = await tx.execute(
      sql`select * from private.get_billing_summary_in_tx()`,
    );
    const result = outcome(row, "ok", "forbidden");
    if (result === "forbidden") return { outcome: result };
    if (
      !isRecord(row) ||
      typeof row.writable !== "boolean" ||
      typeof row.has_customer !== "boolean" ||
      typeof row.has_live_subscription !== "boolean" ||
      typeof row.period_start !== "string"
    )
      throw new Error("invalid billing summary");
    return {
      outcome: result,
      plan: billingValue(row.plan, "beta", "personal", "team", "business"),
      status: subscriptionStatus(row.status),
      effectiveStatus: subscriptionStatus(row.effective_status),
      writable: row.writable,
      seats: amount(row.seats),
      trialEndsAt: optionalDate(row.trial_ends_at),
      graceEndsAt: optionalDate(row.grace_ends_at),
      currentPeriodEnd: optionalDate(row.current_period_end),
      hasCustomer: row.has_customer,
      hasLiveSubscription: row.has_live_subscription,
      periodStart: row.period_start,
      limits: {
        contacts: amount(row.max_contacts),
        live_invitations: amount(row.max_live_invitations),
        storage: amount(row.max_storage_bytes),
        monthly_messages: amount(row.max_monthly_messages),
        active_agents: amount(row.max_active_agents),
        ai_tokens: amount(row.max_monthly_ai_tokens),
      },
      usage: {
        contacts: amount(row.contacts),
        live_invitations: amount(row.live_invitations),
        storage: amount(row.storage_bytes),
        monthly_messages: amount(row.monthly_messages),
        active_agents: amount(row.active_agents),
        ai_tokens: amount(row.monthly_ai_tokens),
      },
    };
  });
}
export function attachBillingCustomerInTx(tx: RlsTx, customerId: string) {
  return billingResult(async () =>
    outcome(
      (
        await tx.execute(
          sql`select * from private.attach_billing_customer_in_tx(${customerId})`,
        )
      )[0],
      "forbidden",
      "invalid_input",
      "unchanged",
      "conflict",
      "attached",
    ),
  );
}
export async function getCheckoutContextInTx(tx: RlsTx): Promise<
  Result<
    {
      customerId: string | null;
      subscriptionId: string | null;
      status: ReturnType<typeof subscriptionStatus>;
      trialEndsAt: Date | null;
      slug: string;
      humanCount: number;
    },
    StorageFailure | { _tag: "Forbidden" }
  >
> {
  const admin = await isWorkspaceAdminInTx(tx);
  if (!admin.ok) return admin;
  if (!admin.value) return { ok: false, error: { _tag: "Forbidden" } };
  return billingResult(async () => {
    const [context] = await tx
      .select({
        customerId: billingSubscriptions.stripeCustomerId,
        subscriptionId: billingSubscriptions.stripeSubscriptionId,
        status: billingSubscriptions.status,
        trialEndsAt: billingSubscriptions.trialEndsAt,
        slug: workspaces.slug,
        humanCount: count(participants.id),
      })
      .from(billingSubscriptions)
      .innerJoin(
        workspaces,
        eq(workspaces.id, billingSubscriptions.workspaceId),
      )
      .innerJoin(participants, eq(participants.workspaceId, workspaces.id))
      .where(
        and(
          eq(workspaces.id, sql`private.current_workspace_id()`),
          eq(participants.kind, "human"),
          isNull(participants.revokedAt),
        ),
      )
      .groupBy(workspaces.id, billingSubscriptions.workspaceId);
    if (context === undefined) throw new Error("missing billing context");
    return { ...context, status: subscriptionStatus(context.status) };
  });
}
export type BillingWebhookInput = {
  readonly eventId: string;
  readonly eventType: string;
  readonly eventCreated: Date;
  readonly payloadSha256: string;
  readonly workspaceId: WorkspaceId | null;
  readonly customerId: string | null;
  readonly subscriptionId: string;
  readonly subscriptionCreated: Date;
  readonly trialEndsAt: Date | null;
  readonly currentPeriodEnd: Date | null;
} & (
  | {
      readonly kind: "subscription";
      readonly plan: "personal" | "team" | "business";
      readonly status:
        "trialing" | "active" | "past_due" | "expired" | "canceled";
      readonly seats: number;
    }
  | {
      readonly kind: "deletion";
      readonly plan: null;
      readonly status: "canceled";
      readonly seats: null;
    }
);
export function applyBillingWebhookEvent(
  db: RlsDb,
  event: BillingWebhookInput,
) {
  return billingResult(async () => {
    const client = getInternalRlsClient(db);
    if (client === undefined) throw new Error("missing billing client");
    const [row] =
      await client`select * from private.apply_billing_webhook_event_in_tx(${event.eventId},${event.eventType},${event.eventCreated.toISOString()},${event.payloadSha256},${event.kind},${event.workspaceId},${event.customerId},${event.subscriptionId},${event.subscriptionCreated.toISOString()},${event.plan},${event.status},${event.seats},${event.trialEndsAt?.toISOString() ?? null},${event.currentPeriodEnd?.toISOString() ?? null})`;
    return outcome(
      row,
      "invalid_input",
      "duplicate",
      "conflict",
      "unknown_workspace",
      "customer_mismatch",
      "ignored",
      "stale",
      "applied",
    );
  });
}

export function sweepBillingSubscriptions(db: RlsDb, limit: number) {
  return billingResult(async () => {
    const client = getInternalRlsClient(db);
    if (client === undefined) throw new Error("missing worker client");
    return client.begin(async (tx) => {
      await tx`set local role nech_worker`;
      const [row] =
        await tx`select * from private.sweep_billing_subscriptions_in_tx(${limit})`;
      const result = outcome(row, "swept", "invalid_input");
      return result === "invalid_input"
        ? { outcome: result }
        : { outcome: result, expiredCount: amount(row?.expired_count) };
    });
  });
}
export function reconcileUsageCounters(
  db: RlsDb,
  workspaceId: WorkspaceId,
  monthStart: string,
) {
  return billingResult(async () => {
    const client = getInternalRlsClient(db);
    if (client === undefined) throw new Error("missing worker client");
    return client.begin(async (tx) => {
      await tx`set local role nech_worker`;
      const [row] =
        await tx`select * from private.reconcile_workspace_usage_counters(${workspaceId},${monthStart})`;
      const result = outcome(row, "reconciled", "invalid_input");
      return result === "invalid_input"
        ? { outcome: result }
        : {
            outcome: result,
            messagesCount: amount(row?.messages_count),
            aiTokens: amount(row?.ai_tokens),
          };
    });
  });
}

export function reconcileStorageUsage(db: RlsDb, workspaceId: WorkspaceId) {
  return billingResult(async () => {
    const client = getInternalRlsClient(db);
    if (client === undefined) throw new Error("missing worker client");
    return client.begin(async (tx) => {
      await tx`set local role nech_worker`;
      const [row] =
        await tx`select * from private.reconcile_storage_usage_in_tx(${workspaceId})`;
      const result = outcome(row, "reconciled", "invalid_input");
      return result === "invalid_input"
        ? { outcome: result }
        : { outcome: result, usedBytes: amount(row?.used_bytes) };
    });
  });
}
