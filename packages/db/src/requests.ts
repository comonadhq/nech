import { mapQuotaError, type DbFailure } from "./billing";
import { mapWriteRefusal, type AnswerWaitsDbFailure } from "./answer-waits";
import { mapPolicyBudgetError, type PolicyBudgetDbFailure } from "./governance";
import {
  parseConversationId,
  parseMessageId,
  parseOutboxId,
  parseParticipantId,
  parseRequestId,
  parseRequestResponseId,
  parseRequestTransitionId,
  parseWorkspaceId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type ParticipantPrincipal,
  type RequestId,
  type RequestResponseId,
  type RequestSweepWorkerPrincipal,
  type RequestTransitionId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  parseBigIntString,
  REQUEST_ACTION_VALUES,
  type StoredRequestAction,
} from "./messaging";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  requestResponses,
  requests,
  requestTransitions,
} from "./schema/workspaces";

export { REQUEST_ACTION_VALUES };
export type RequestAction = StoredRequestAction;

export const DEFAULT_REQUEST_LIST_LIMIT = 50;
export const MAX_REQUEST_LIST_LIMIT = 100;
export const MAX_REQUEST_STATUS_TRANSITIONS = 100;
export const DEFAULT_DUE_REQUESTS_LIMIT = 200;
export const MAX_DUE_REQUESTS_LIMIT = 500;

export const REQUEST_STATUS_VALUES = [
  "requested",
  "accepted",
  "needs_input",
  "submitted",
  "completed",
  "declined",
  "failed",
  "cancelled",
  "expired",
] as const;
export type RequestStatus = (typeof REQUEST_STATUS_VALUES)[number];

export const REQUEST_OPEN_STATUSES = [
  "requested",
  "accepted",
  "needs_input",
  "submitted",
] as const;

export const REQUEST_TERMINAL_STATUSES = [
  "completed",
  "declined",
  "failed",
  "cancelled",
  "expired",
] as const;

export type RequestParticipantTransitionAction =
  | "accept"
  | "decline"
  | "ask_input"
  | "provide_input"
  | "respond"
  | "complete"
  | "return"
  | "fail"
  | "cancel"
  | "claim"
  | "release";

export type RequestAwaiting = "requester" | "assignee";
export type RequestActorKind = "participant" | "system_worker";
export type RequestExpiryTrigger = "lazy" | "sweep";
export type RequestListRole = "assignee" | "requester" | "any" | "claimable";
export type RequestListStatusFilter = RequestStatus | "open" | "terminal";

export interface RequestLeaseRecord {
  readonly token: number;
  readonly expiresAt: Date | null;
}

interface DependencyState {
  readonly dependsOnRequestIds: readonly RequestId[];
  readonly waitingOnRequestIds: readonly RequestId[];
  readonly ready: boolean;
}

export interface RequestSummaryRecord extends DependencyState {
  readonly id: RequestId;
  readonly conversationId: ConversationId;
  readonly requesterParticipantId: ParticipantId;
  readonly assigneeParticipantId: ParticipantId | null;
  readonly claimable: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly lease: RequestLeaseRecord | null;
  readonly title: string;
  readonly status: RequestStatus;
  readonly awaiting: RequestAwaiting | null;
  readonly requiresReview: boolean;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly terminalAt: Date | null;
  readonly correlationId: string;
  readonly transitionCount: number;
}

export interface RequestDetailRecord extends RequestSummaryRecord {
  readonly body: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export interface RequestTransitionRecord {
  readonly id: RequestTransitionId;
  readonly seq: number;
  readonly action: RequestAction;
  readonly fromStatus: RequestStatus | null;
  readonly toStatus: RequestStatus;
  readonly awaitingAfter: RequestAwaiting | null;
  readonly actorKind: RequestActorKind;
  readonly actorParticipantId: ParticipantId | null;
  readonly viaAdmin: boolean;
  readonly expiryTrigger: RequestExpiryTrigger | null;
  readonly leaseToken: number | null;
  readonly messageId: MessageId | null;
  readonly responseId: RequestResponseId | null;
  readonly note: string | null;
  readonly occurredAt: Date;
}

export interface RequestResponseRecord {
  readonly id: RequestResponseId;
  readonly responderParticipantId: ParticipantId;
  readonly attempt: number;
  readonly text: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
}

export interface RequestPlanStepRecord extends CreateRequestInputRecord {
  readonly position: number;
  readonly stepKey: string;
  readonly dependsOnStepKeys: readonly string[];
}

export interface CreateRequestInputRecord {
  readonly dependsOnRequestIds?: readonly RequestId[];
  readonly conversationId: ConversationId;
  readonly assigneeParticipantId: ParticipantId | null;
  readonly claimable?: boolean | undefined;
  readonly requiredCapabilities?: readonly string[] | undefined;
  readonly title: string;
  readonly body: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly requiresReview: boolean;
  readonly expiresInSeconds: number;
  readonly threadRootMessageId: MessageId | null;
  readonly causationMessageId: MessageId | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface CreatedRequestRecord {
  readonly request: RequestSummaryRecord;
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly replayed: boolean;
}

export interface TransitionRequestInputRecord {
  readonly requestId: RequestId;
  readonly action: RequestParticipantTransitionAction;
  readonly idempotencyKey: IdempotencyKey;
  readonly note: string | null;
  readonly responseText: string | null;
  readonly responseData: Readonly<Record<string, unknown>> | null;
  readonly expiresInSeconds: number | null;
  readonly leaseToken?: number | null | undefined;
  readonly leaseSeconds?: number | null | undefined;
}

export interface TransitionedRequestRecord {
  readonly request: RequestSummaryRecord;
  readonly transitionSeq: number;
  readonly messageId: MessageId | null;
  readonly outboxId: OutboxId | null;
  readonly responseId: RequestResponseId | null;
  readonly replayed: boolean;
  readonly claimedLeaseToken: number | null;
  readonly claimedLeaseExpiresAt: Date | null;
}

export type TransitionRequestTxOutcome =
  | {
      readonly _tag: "Transitioned";
      readonly value: TransitionedRequestRecord;
    }
  | {
      readonly _tag: "Expired";
      readonly requestId: RequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: RequestMutationFailure;
    };

export interface RenewRequestLeaseInputRecord {
  readonly requestId: RequestId;
  readonly leaseToken: number;
  readonly leaseSeconds: number | null;
}

export interface RenewedRequestLeaseRecord {
  readonly requestId: RequestId;
  readonly leaseToken: number;
  readonly leaseSeconds: number;
  readonly leaseExpiresAt: Date;
}

export type RenewRequestLeaseTxOutcome =
  | {
      readonly _tag: "Renewed";
      readonly value: RenewedRequestLeaseRecord;
    }
  | {
      readonly _tag: "Expired";
      readonly requestId: RequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: RequestMutationFailure;
    };

export interface AdminCancelRequestInputRecord {
  readonly requestId: RequestId;
  readonly idempotencyKey: IdempotencyKey;
  readonly reason: string | null;
}

export interface AdminCancelledRequestRecord {
  readonly requestId: RequestId;
  readonly status: RequestStatus;
  readonly transitionSeq: number;
  readonly outboxId: OutboxId | null;
  readonly replayed: boolean;
}

export type AdminCancelRequestTxOutcome =
  | {
      readonly _tag: "Cancelled";
      readonly value: AdminCancelledRequestRecord;
    }
  | {
      readonly _tag: "Expired";
      readonly requestId: RequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: RequestMutationFailure;
    };

export interface RequestListCursorRecord {
  readonly createdAt: string;
  readonly id: RequestId;
}

export interface ListRequestsQueryRecord {
  readonly readyOnly?: boolean;
  readonly role: RequestListRole;
  readonly status?: RequestListStatusFilter | undefined;
  readonly conversationId?: ConversationId | undefined;
  readonly matchCapabilities?: boolean | undefined;
  readonly cursor?: RequestListCursorRecord | undefined;
  readonly limit: number;
}

export interface ListRequestsResultRecord {
  readonly requests: readonly RequestSummaryRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: RequestListCursorRecord | null;
}

export interface RequestStatusResultRecord {
  readonly request: RequestDetailRecord;
  readonly transitions: readonly RequestTransitionRecord[];
  readonly responses: readonly RequestResponseRecord[];
  readonly historyTruncated: boolean;
}

export interface DueRequestTarget {
  readonly workspaceId: WorkspaceId;
  readonly requestId: RequestId;
  readonly expiresAt: Date;
  readonly expiresAtCursor: string;
}

export interface ListDueRequestsOptions {
  readonly afterExpiresAt?: Date | string | undefined;
  readonly afterId?: RequestId | undefined;
  readonly limit?: number | undefined;
}

export type ExpireRequestResult =
  | { readonly kind: "expired" }
  | { readonly kind: "lease_released" }
  | { readonly kind: "busy" }
  | { readonly kind: "not_due" }
  | { readonly kind: "already_terminal" }
  | { readonly kind: "forbidden" };

export type RequestMutationFailure =
  | PolicyBudgetDbFailure
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string }
  | { readonly _tag: "RequestUnavailable"; readonly reason: string }
  | {
      readonly _tag: "InvalidTransition";
      readonly reason: string;
      readonly currentStatus?: RequestStatus | undefined;
    }
  | { readonly _tag: "ClaimLeaseStale"; readonly reason: string }
  | { readonly _tag: "ClaimCapabilityMissing"; readonly reason: string }
  | { readonly _tag: "IdempotencyConflict"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string };

export type RequestQueryFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "RequestUnavailable"; readonly reason: string };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mapPgErrorToStorageFailure(error: unknown): StorageFailure {
  const quota = mapQuotaError(error);
  if (quota) return quota;
  const code = readPgErrorCode(error);
  if (code === "55P03") {
    return {
      _tag: "StorageUnavailable",
      reason: "request lock timeout exceeded",
    };
  }
  if (code === "57014") {
    return {
      _tag: "StorageUnavailable",
      reason: "request statement timeout exceeded",
    };
  }
  return { _tag: "StorageUnavailable", reason: errorMessage(error) };
}

function storageFailure(reason: string): {
  readonly ok: false;
  readonly error: StorageFailure;
} {
  return { ok: false, error: { _tag: "StorageUnavailable", reason } };
}

async function applyRequestTxTimeouts(tx: RlsTx): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
}

function isRequestStatus(value: unknown): value is RequestStatus {
  if (typeof value !== "string") return false;
  for (const candidate of REQUEST_STATUS_VALUES) {
    if (candidate === value) return true;
  }
  return false;
}

function isRequestAction(value: unknown): value is RequestAction {
  if (typeof value !== "string") return false;
  for (const candidate of REQUEST_ACTION_VALUES) {
    if (candidate === value) return true;
  }
  return false;
}

function isRequestAwaiting(value: unknown): value is RequestAwaiting {
  return value === "requester" || value === "assignee";
}

function isRequestActorKind(value: unknown): value is RequestActorKind {
  return value === "participant" || value === "system_worker";
}

function isRequestExpiryTrigger(value: unknown): value is RequestExpiryTrigger {
  return value === "lazy" || value === "sweep";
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

function parseOptionalPositiveInt(
  value: unknown,
): Result<number | null, string> {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  const parsed = parseNonNegativeInt(value);
  if (!parsed.ok || parsed.value < 1) {
    return { ok: false, error: "invalid positive integer" };
  }
  return { ok: true, value: parsed.value };
}

function parsePgTextArray(value: unknown): Result<readonly string[], string> {
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        return { ok: false, error: "non-string element in text array" };
      }
      items.push(item);
    }
    return { ok: true, value: items };
  }
  if (
    typeof value === "string" &&
    value.startsWith("{") &&
    value.endsWith("}")
  ) {
    const inner = value.slice(1, -1);
    if (inner.length === 0) return { ok: true, value: [] };
    const items: string[] = [];
    let current = "";
    let inQuotes = false;
    let escaped = false;
    for (let idx = 0; idx < inner.length; idx += 1) {
      const ch = inner[idx];
      if (ch === undefined) break;
      if (escaped) {
        current += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inQuotes = !inQuotes;
        continue;
      }
      if (ch === "," && !inQuotes) {
        items.push(current);
        current = "";
        continue;
      }
      current += ch;
    }
    items.push(current);
    return { ok: true, value: items };
  }
  return { ok: false, error: "invalid text array column" };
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

function parseJsonObject(
  value: unknown,
  label: string,
): Result<Readonly<Record<string, unknown>>, string> {
  let raw: unknown = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, error: `corrupt json ${label}` };
    }
  }
  if (!isRecord(raw)) {
    return { ok: false, error: `non-object json ${label}` };
  }
  return { ok: true, value: raw };
}

function parseOptionalId<T>(
  value: unknown,
  parser: (raw: string) => Result<T, string>,
  label: string,
): Result<T | null, string> {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: `invalid ${label}` };
  }
  return parser(value);
}

function parseRequiredId<T>(
  value: unknown,
  parser: (raw: string) => Result<T, string>,
  label: string,
): Result<T, string> {
  if (typeof value !== "string") {
    return { ok: false, error: `missing ${label}` };
  }
  return parser(value);
}

function parseUuidString(
  value: unknown,
  label: string,
): Result<string, string> {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    return { ok: false, error: `invalid ${label}` };
  }
  return { ok: true, value };
}

type Summary = Omit<RequestSummaryRecord, keyof DependencyState>;

function requestIds(raw: unknown): RequestId[] | undefined {
  const ids = parsePgTextArray(raw);
  if (!ids.ok) return undefined;
  const parsed: RequestId[] = [];
  for (const value of ids.value) {
    const id = parseRequestId(value);
    if (!id.ok) return undefined;
    parsed.push(id.value);
  }
  return parsed;
}

async function withDependencies(
  tx: RlsTx,
  summaries: readonly Summary[],
): Promise<Result<RequestSummaryRecord[], StorageFailure>> {
  if (!summaries.length) return { ok: true, value: [] };
  const states = new Map<RequestId, DependencyState>();
  try {
    const ids = summaries.map((r) => r.id).join(",");
    const rows = await tx.execute(
      sql`select * from private.request_dependency_state(${"{" + ids + "}"}::uuid[])`,
    );
    for (const row of rows) {
      const id = parseRequiredId(row.request_id, parseRequestId, "requestId");
      const dependsOnRequestIds = requestIds(row.prerequisites);
      const waitingOnRequestIds = requestIds(row.waiting);
      if (
        !id.ok ||
        !dependsOnRequestIds ||
        !waitingOnRequestIds ||
        typeof row.ready !== "boolean"
      )
        return storageFailure("invalid request dependencies");
      states.set(id.value, {
        dependsOnRequestIds,
        waitingOnRequestIds,
        ready: row.ready,
      });
    }
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
  const requests: RequestSummaryRecord[] = [];
  for (const summary of summaries) {
    const state = states.get(summary.id);
    if (!state) return storageFailure("request dependencies unavailable");
    requests.push({ ...summary, ...state });
  }
  return { ok: true, value: requests };
}

async function withRequestDependencies(
  tx: RlsTx,
  summary: Summary,
): Promise<Result<RequestSummaryRecord, StorageFailure>> {
  const rows = await withDependencies(tx, [summary]);
  if (!rows.ok) return rows;
  const [item] = rows.value;
  return item ? { ok: true, value: item } : storageFailure("missing request");
}

function parseRequestSummaryFromRow(row: {
  readonly id: unknown;
  readonly conversationId: unknown;
  readonly requesterParticipantId: unknown;
  readonly assigneeParticipantId: unknown;
  readonly claimable: unknown;
  readonly requiredCapabilities: unknown;
  readonly claimLeaseToken: unknown;
  readonly claimLeaseSeconds: unknown;
  readonly claimLeaseExpiresAt: unknown;
  readonly title: unknown;
  readonly status: unknown;
  readonly awaiting: unknown;
  readonly requiresReview: unknown;
  readonly expiresAt: unknown;
  readonly createdAt: unknown;
  readonly updatedAt: unknown;
  readonly terminalAt: unknown;
  readonly correlationId: unknown;
  readonly transitionCount: unknown;
}): Result<Summary, string> {
  const id = parseRequiredId(row.id, parseRequestId, "requestId");
  const conversationId = parseRequiredId(
    row.conversationId,
    parseConversationId,
    "conversationId",
  );
  const requesterParticipantId = parseRequiredId(
    row.requesterParticipantId,
    parseParticipantId,
    "requesterParticipantId",
  );
  const assigneeParticipantId = parseOptionalId(
    row.assigneeParticipantId,
    parseParticipantId,
    "assigneeParticipantId",
  );
  const requiredCapabilities = parsePgTextArray(row.requiredCapabilities);
  const leaseToken = parseNonNegativeInt(row.claimLeaseToken);
  const leaseSeconds = parseNonNegativeInt(row.claimLeaseSeconds);
  const leaseExpiresAt = parseOptionalDate(row.claimLeaseExpiresAt);
  const expiresAt = parseRequiredDate(row.expiresAt, "expiresAt");
  const createdAt = parseRequiredDate(row.createdAt, "createdAt");
  const updatedAt = parseRequiredDate(row.updatedAt, "updatedAt");
  const terminalAt = parseOptionalDate(row.terminalAt);
  const correlationId = parseUuidString(row.correlationId, "correlationId");
  const transitionCount = parseNonNegativeInt(row.transitionCount);

  if (
    !id.ok ||
    !conversationId.ok ||
    !requesterParticipantId.ok ||
    !assigneeParticipantId.ok ||
    typeof row.claimable !== "boolean" ||
    !requiredCapabilities.ok ||
    !leaseToken.ok ||
    !leaseSeconds.ok ||
    !leaseExpiresAt.ok ||
    typeof row.title !== "string" ||
    !isRequestStatus(row.status) ||
    (row.awaiting !== null && !isRequestAwaiting(row.awaiting)) ||
    typeof row.requiresReview !== "boolean" ||
    !expiresAt.ok ||
    !createdAt.ok ||
    !updatedAt.ok ||
    !terminalAt.ok ||
    !correlationId.ok ||
    !transitionCount.ok
  ) {
    return { ok: false, error: "corrupt request summary row" };
  }

  if (!row.claimable && assigneeParticipantId.value === null) {
    return {
      ok: false,
      error: "directed request missing assigneeParticipantId",
    };
  }

  const lease: RequestLeaseRecord | null =
    row.claimable &&
    assigneeParticipantId.value !== null &&
    leaseToken.value > 0
      ? {
          token: leaseToken.value,
          expiresAt: leaseExpiresAt.value,
        }
      : null;

  return {
    ok: true,
    value: {
      id: id.value,
      conversationId: conversationId.value,
      requesterParticipantId: requesterParticipantId.value,
      assigneeParticipantId: assigneeParticipantId.value,
      claimable: row.claimable,
      requiredCapabilities: requiredCapabilities.value,
      lease,
      title: row.title,
      status: row.status,
      awaiting: row.awaiting,
      requiresReview: row.requiresReview,
      expiresAt: expiresAt.value,
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
      terminalAt: terminalAt.value,
      correlationId: correlationId.value,
      transitionCount: transitionCount.value,
    },
  };
}

export async function createRequestInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: CreateRequestInputRecord,
): Promise<
  Result<CreatedRequestRecord, RequestMutationFailure | StorageFailure>
> {
  const result = await createPlan(tx, principal, [input], false);
  if (!result.ok) return result;
  const [created] = result.value;
  return created
    ? { ok: true, value: created }
    : storageFailure("missing request receipt");
}

export async function createRequestBatchInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  steps: readonly RequestPlanStepRecord[],
) {
  const result = await createPlan(tx, principal, steps, true);
  if (!result.ok) return result;
  const ordered: CreatedRequestRecord[] = [];
  for (const [index, step] of steps.entries()) {
    const created = result.value[index];
    if (!created) return storageFailure("missing plan receipt");
    ordered[step.position] = created;
  }
  return { ok: true, value: ordered } as const;
}

async function createPlan(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  steps: readonly CreateRequestInputRecord[],
  batch: boolean,
): Promise<
  Result<CreatedRequestRecord[], RequestMutationFailure | StorageFailure>
> {
  if (!principal.scopes.includes("requests:write"))
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing requests:write scope" },
    };
  const first = steps[0];
  if (!first)
    return {
      ok: false,
      error: { _tag: "InvalidInput", reason: "Provide at least one step." },
    };
  let items: string;
  try {
    items = JSON.stringify(steps);
  } catch {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "input must be JSON-serializable",
      },
    };
  }
  let row: unknown;
  try {
    await applyRequestTxTimeouts(tx);
    [row] =
      await tx.execute(sql`select * from private.create_request_plan_in_tx(
      ${first.conversationId}::uuid,${first.idempotencyKey}::text,${items}::jsonb,${batch}::boolean)`);
  } catch (error) {
    return {
      ok: false,
      error:
        mapWriteRefusal(error, "step") ?? mapPgErrorToStorageFailure(error),
    };
  }
  if (!isRecord(row)) return storageFailure("invalid plan result");
  switch (row.outcome) {
    case "ok":
      break;
    case "forbidden_dependency_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing requests:read scope" },
      };
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing requests:write scope" },
      };
    case "forbidden_credential":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    case "forbidden_connection":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "connection revoked" },
      };
    case "forbidden_contact":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "participant revoked" },
      };
    case "forbidden_membership":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "participant is not an active conversation member",
        },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: { _tag: "Conflict", reason: "conversation is archived" },
      };
    case "dm_peer_revoked":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotency key reused with different payload",
        },
      };
    case "invalid_dependency":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "Choose requests you can read in this conversation.",
        },
      };
    case "invalid_assignee":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "assignee must be an active conversation member other than the requester",
        },
      };
    case "invalid_thread_root":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "thread root message not found",
        },
      };
    case "nested_thread_forbidden":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "cannot reply to a thread reply; threads are single-level",
        },
      };
    case "deleted_thread_root":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "cannot reply to a deleted message",
        },
      };
    case "invalid_causation_message":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "causation message not found",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: { _tag: "InvalidInput", reason: "invalid request payload" },
      };
    default:
      return storageFailure(
        `unexpected create_request_in_tx outcome "${row.outcome}"`,
      );
  }

  if (!Array.isArray(row.receipts) || row.receipts.length !== steps.length)
    return storageFailure("invalid plan receipts");
  const results: (Omit<CreatedRequestRecord, "request"> & {
    request: Summary;
  })[] = [];
  for (const [i, input] of steps.entries()) {
    const receipt: unknown = row.receipts[i];
    if (!isRecord(receipt)) return storageFailure("invalid request receipt");
    const parsed = parseCreatedRequest(receipt, principal, input);
    if (!parsed.ok) return parsed;
    results.push(parsed.value);
  }
  const hydrated = await withDependencies(
    tx,
    results.map((r) => r.request),
  );
  if (!hydrated.ok) return hydrated;
  const created: CreatedRequestRecord[] = [];
  for (const [i, result] of results.entries()) {
    const request = hydrated.value[i];
    if (!request) return storageFailure("missing request dependencies");
    created.push({ ...result, request });
  }
  return { ok: true, value: created };
}

function parseCreatedRequest(
  row: Record<string, unknown>,
  principal: ParticipantPrincipal,
  input: CreateRequestInputRecord,
): Result<
  Omit<CreatedRequestRecord, "request"> & { request: Summary },
  StorageFailure
> {
  const summary = parseRequestSummaryFromRow({
    id: row.request_id,
    conversationId: input.conversationId,
    requesterParticipantId: principal.participantId,
    assigneeParticipantId: row.assignee_participant_id,
    claimable: row.claimable,
    requiredCapabilities: row.required_capabilities,
    claimLeaseToken: row.claim_lease_token,
    claimLeaseSeconds: row.claim_lease_seconds,
    claimLeaseExpiresAt: row.claim_lease_expires_at,
    title: input.title.trim(),
    status: row.status,
    awaiting: row.awaiting,
    requiresReview: input.requiresReview,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    terminalAt: row.terminal_at,
    correlationId: row.correlation_id,
    transitionCount: row.transition_count,
  });
  const messageId = parseRequiredId(
    row.message_id,
    parseMessageId,
    "messageId",
  );
  const sequence = parseBigIntString(row.sequence);
  const outboxId = parseOptionalId(row.outbox_id, parseOutboxId, "outboxId");

  if (
    !summary.ok ||
    !messageId.ok ||
    !sequence.ok ||
    !outboxId.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return storageFailure("corrupt create_request_in_tx receipt");
  }

  return {
    ok: true,
    value: {
      request: summary.value,
      messageId: messageId.value,
      sequence: sequence.value,
      outboxId: outboxId.value,
      replayed: row.replayed,
    },
  };
}

export async function createRequest(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: CreateRequestInputRecord,
): Promise<Result<CreatedRequestRecord, RequestMutationFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    createRequestInTx(tx, principal, input),
  );
}

function rejectedTransition(
  error: RequestMutationFailure,
): Result<TransitionRequestTxOutcome, StorageFailure> {
  return { ok: true, value: { _tag: "Rejected", error } };
}

export async function transitionRequestInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: TransitionRequestInputRecord,
): Promise<
  Result<
    TransitionRequestTxOutcome,
    StorageFailure | PolicyBudgetDbFailure | AnswerWaitsDbFailure
  >
> {
  if (!principal.scopes.includes("requests:write")) {
    return rejectedTransition({
      _tag: "Forbidden",
      reason: "missing requests:write scope",
    });
  }

  let responseDataJson: string | null = null;
  if (input.responseData !== null) {
    try {
      responseDataJson = JSON.stringify(input.responseData);
    } catch {
      return rejectedTransition({
        _tag: "InvalidInput",
        reason: "responseData must be JSON-serializable",
      });
    }
  }

  let rows: Iterable<unknown>;
  try {
    await applyRequestTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          request_id,
          conversation_id,
          requester_participant_id,
          assignee_participant_id,
          title,
          status,
          awaiting,
          requires_review,
          expires_at,
          created_at,
          updated_at,
          terminal_at,
          correlation_id,
          transition_count,
          transition_seq,
          message_id,
          outbox_id,
          response_id,
          replayed,
          current_status,
          claimable,
          required_capabilities,
          claim_lease_token,
          claim_lease_seconds,
          claim_lease_expires_at,
          claimed_lease_token,
          claimed_lease_expires_at
        from private.transition_request_in_tx(
          ${input.requestId}::uuid,
          ${input.action}::text,
          ${input.idempotencyKey}::text,
          ${input.note}::text,
          ${input.responseText}::text,
          ${responseDataJson}::jsonb,
          ${input.expiresInSeconds}::integer,
          ${input.leaseToken ?? null}::integer,
          ${input.leaseSeconds ?? null}::integer
        )`,
    );
  } catch (error) {
    return {
      ok: false,
      error:
        mapWriteRefusal(error, "step") ?? mapPgErrorToStorageFailure(error),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt transition_request_in_tx response");
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "request_expired":
      return {
        ok: true,
        value: {
          _tag: "Expired",
          requestId: input.requestId,
          reason: "request has expired",
        },
      };
    case "forbidden_scope":
      return rejectedTransition({
        _tag: "Forbidden",
        reason: "missing requests:write scope",
      });
    case "forbidden_credential":
      return rejectedTransition({
        _tag: "Forbidden",
        reason: "credential revoked or expired",
      });
    case "forbidden_connection":
      return rejectedTransition({
        _tag: "Forbidden",
        reason: "connection revoked",
      });
    case "forbidden_contact":
      return rejectedTransition({
        _tag: "Forbidden",
        reason: "external contact revoked",
      });
    case "forbidden_participant":
      return rejectedTransition({
        _tag: "Forbidden",
        reason: "participant revoked",
      });
    case "forbidden_actor":
      return rejectedTransition({
        _tag: "Forbidden",
        reason: "participant is not permitted to perform this request action",
      });
    case "waiting":
      return rejectedTransition({
        _tag: "Conflict",
        reason: "This request is waiting for earlier requests to finish.",
      });
    case "claim_capability_missing":
      return rejectedTransition({
        _tag: "ClaimCapabilityMissing",
        reason:
          "participant lacks required capabilities to claim this pool request",
      });
    case "stale_lease":
      return rejectedTransition({
        _tag: "ClaimLeaseStale",
        reason: "claim lease token is stale or expired",
      });
    case "request_unavailable":
      return rejectedTransition({
        _tag: "RequestUnavailable",
        reason: "request not found or not accessible",
      });
    case "idempotency_conflict":
      return rejectedTransition({
        _tag: "IdempotencyConflict",
        reason: "idempotency key reused with different payload",
      });
    case "conversation_archived":
      return rejectedTransition({
        _tag: "Conflict",
        reason: "conversation is archived",
      });
    case "counterparty_inactive":
      return rejectedTransition({
        _tag: "Conflict",
        reason:
          "counterpart participant is no longer active in this conversation",
      });
    case "deadline_required":
      return rejectedTransition({
        _tag: "InvalidInput",
        reason:
          "expiresInSeconds is required when remaining request deadline is 60 seconds or less",
      });
    case "invalid_transition": {
      const currentStatus = isRequestStatus(row.current_status)
        ? row.current_status
        : undefined;
      return rejectedTransition({
        _tag: "InvalidTransition",
        reason:
          currentStatus !== undefined
            ? `cannot perform "${input.action}" while request is in status "${currentStatus}"`
            : `cannot perform "${input.action}" in the current request status`,
        currentStatus,
      });
    }
    case "invalid_input":
      return rejectedTransition({
        _tag: "InvalidInput",
        reason: "invalid request transition payload",
      });
    default:
      return storageFailure(
        `unexpected transition_request_in_tx outcome "${row.outcome}"`,
      );
  }

  const summary = parseRequestSummaryFromRow({
    id: row.request_id,
    conversationId: row.conversation_id,
    requesterParticipantId: row.requester_participant_id,
    assigneeParticipantId: row.assignee_participant_id,
    claimable: row.claimable,
    requiredCapabilities: row.required_capabilities,
    claimLeaseToken: row.claim_lease_token,
    claimLeaseSeconds: row.claim_lease_seconds,
    claimLeaseExpiresAt: row.claim_lease_expires_at,
    title: row.title,
    status: row.status,
    awaiting: row.awaiting,
    requiresReview: row.requires_review,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    terminalAt: row.terminal_at,
    correlationId: row.correlation_id,
    transitionCount: row.transition_count,
  });
  const transitionSeq = parseNonNegativeInt(row.transition_seq);
  const messageId = parseOptionalId(
    row.message_id,
    parseMessageId,
    "messageId",
  );
  const outboxId = parseOptionalId(row.outbox_id, parseOutboxId, "outboxId");
  const responseId = parseOptionalId(
    row.response_id,
    parseRequestResponseId,
    "responseId",
  );
  const claimedLeaseToken = parseOptionalPositiveInt(row.claimed_lease_token);
  const claimedLeaseExpiresAt = parseOptionalDate(row.claimed_lease_expires_at);

  if (
    !summary.ok ||
    !transitionSeq.ok ||
    !messageId.ok ||
    !outboxId.ok ||
    !responseId.ok ||
    !claimedLeaseToken.ok ||
    !claimedLeaseExpiresAt.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return storageFailure("corrupt transition_request_in_tx receipt");
  }

  const hydrated = await withRequestDependencies(tx, summary.value);
  if (!hydrated.ok) return hydrated;
  return {
    ok: true,
    value: {
      _tag: "Transitioned",
      value: {
        request: hydrated.value,
        transitionSeq: transitionSeq.value,
        messageId: messageId.value,
        outboxId: outboxId.value,
        responseId: responseId.value,
        replayed: row.replayed,
        claimedLeaseToken: claimedLeaseToken.value,
        claimedLeaseExpiresAt: claimedLeaseExpiresAt.value,
      },
    },
  };
}

export async function transitionRequest(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: TransitionRequestInputRecord,
): Promise<
  Result<
    Exclude<TransitionRequestTxOutcome, { readonly _tag: "Rejected" }>,
    RequestMutationFailure | DbFailure
  >
> {
  const txResult = await withRlsTransaction(rlsDb, principal, (tx) =>
    transitionRequestInTx(tx, principal, input),
  );
  if (!txResult.ok) return txResult;
  if (txResult.value._tag === "Rejected") {
    return { ok: false, error: txResult.value.error };
  }
  return { ok: true, value: txResult.value };
}

function rejectedRenew(
  error: RequestMutationFailure,
): Result<RenewRequestLeaseTxOutcome, StorageFailure> {
  return { ok: true, value: { _tag: "Rejected", error } };
}

export async function renewRequestLeaseInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RenewRequestLeaseInputRecord,
): Promise<
  Result<RenewRequestLeaseTxOutcome, StorageFailure | PolicyBudgetDbFailure>
> {
  if (!principal.scopes.includes("requests:write")) {
    return rejectedRenew({
      _tag: "Forbidden",
      reason: "missing requests:write scope",
    });
  }

  let rows: Iterable<unknown>;
  try {
    await applyRequestTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          request_id,
          claim_lease_token,
          claim_lease_seconds,
          claim_lease_expires_at,
          current_status
        from private.renew_request_lease_in_tx(
          ${input.requestId}::uuid,
          ${input.leaseToken}::integer,
          ${input.leaseSeconds}::integer
        )`,
    );
  } catch (error) {
    return {
      ok: false,
      error: mapPolicyBudgetError(error) ?? mapPgErrorToStorageFailure(error),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt renew_request_lease_in_tx response");
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "request_expired":
      return {
        ok: true,
        value: {
          _tag: "Expired",
          requestId: input.requestId,
          reason: "request has expired",
        },
      };
    case "stale_lease":
      return rejectedRenew({
        _tag: "ClaimLeaseStale",
        reason: "claim lease token is stale or expired",
      });
    case "forbidden_scope":
      return rejectedRenew({
        _tag: "Forbidden",
        reason: "missing requests:write scope",
      });
    case "forbidden_credential":
      return rejectedRenew({
        _tag: "Forbidden",
        reason: "credential revoked or expired",
      });
    case "forbidden_connection":
      return rejectedRenew({
        _tag: "Forbidden",
        reason: "connection revoked",
      });
    case "forbidden_contact":
      return rejectedRenew({
        _tag: "Forbidden",
        reason: "external contact revoked",
      });
    case "forbidden_participant":
      return rejectedRenew({
        _tag: "Forbidden",
        reason: "participant revoked",
      });
    case "request_unavailable":
      return rejectedRenew({
        _tag: "RequestUnavailable",
        reason: "request not found or not accessible",
      });
    case "invalid_input":
      return rejectedRenew({
        _tag: "InvalidInput",
        reason: "invalid renew lease payload",
      });
    default:
      return storageFailure(
        `unexpected renew_request_lease_in_tx outcome "${row.outcome}"`,
      );
  }

  const requestId = parseRequiredId(
    row.request_id,
    parseRequestId,
    "requestId",
  );
  const leaseToken = parseOptionalPositiveInt(row.claim_lease_token);
  const leaseSeconds = parseOptionalPositiveInt(row.claim_lease_seconds);
  const leaseExpiresAt = parseRequiredDate(
    row.claim_lease_expires_at,
    "claim_lease_expires_at",
  );
  if (
    !requestId.ok ||
    !leaseToken.ok ||
    leaseToken.value === null ||
    !leaseSeconds.ok ||
    leaseSeconds.value === null ||
    !leaseExpiresAt.ok
  ) {
    return storageFailure("corrupt renew_request_lease_in_tx receipt");
  }

  return {
    ok: true,
    value: {
      _tag: "Renewed",
      value: {
        requestId: requestId.value,
        leaseToken: leaseToken.value,
        leaseSeconds: leaseSeconds.value,
        leaseExpiresAt: leaseExpiresAt.value,
      },
    },
  };
}

export async function renewRequestLease(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RenewRequestLeaseInputRecord,
): Promise<
  Result<
    Exclude<RenewRequestLeaseTxOutcome, { readonly _tag: "Rejected" }>,
    RequestMutationFailure | DbFailure
  >
> {
  const txResult = await withRlsTransaction(rlsDb, principal, (tx) =>
    renewRequestLeaseInTx(tx, principal, input),
  );
  if (!txResult.ok) return txResult;
  if (txResult.value._tag === "Rejected") {
    return { ok: false, error: txResult.value.error };
  }
  return { ok: true, value: txResult.value };
}

function rejectedAdminCancel(
  error: RequestMutationFailure,
): Result<AdminCancelRequestTxOutcome, StorageFailure> {
  return { ok: true, value: { _tag: "Rejected", error } };
}

export async function adminCancelRequestInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AdminCancelRequestInputRecord,
): Promise<
  Result<AdminCancelRequestTxOutcome, StorageFailure | PolicyBudgetDbFailure>
> {
  if (principal.kind !== "human") {
    return rejectedAdminCancel({
      _tag: "Forbidden",
      reason: "workspace admin access required",
    });
  }

  let rows: Iterable<unknown>;
  try {
    await applyRequestTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          request_id,
          status,
          transition_seq,
          outbox_id,
          replayed,
          current_status
        from private.admin_cancel_request_in_tx(
          ${input.requestId}::uuid,
          ${input.reason}::text,
          ${input.idempotencyKey}::text
        )`,
    );
  } catch (error) {
    return {
      ok: false,
      error: mapPolicyBudgetError(error) ?? mapPgErrorToStorageFailure(error),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt admin_cancel_request_in_tx response");
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "request_expired":
      return {
        ok: true,
        value: {
          _tag: "Expired",
          requestId: input.requestId,
          reason: "request has expired",
        },
      };
    case "forbidden":
      return rejectedAdminCancel({
        _tag: "Forbidden",
        reason: "workspace admin access required",
      });
    case "request_unavailable":
      return rejectedAdminCancel({
        _tag: "RequestUnavailable",
        reason: "request not found",
      });
    case "idempotency_conflict":
      return rejectedAdminCancel({
        _tag: "IdempotencyConflict",
        reason: "idempotency key reused with different payload",
      });
    case "invalid_transition": {
      const currentStatus = isRequestStatus(row.current_status)
        ? row.current_status
        : undefined;
      return rejectedAdminCancel({
        _tag: "InvalidTransition",
        reason:
          currentStatus !== undefined
            ? `cannot cancel request while in status "${currentStatus}"`
            : "cannot cancel request in its current status",
        currentStatus,
      });
    }
    case "invalid_input":
      return rejectedAdminCancel({
        _tag: "InvalidInput",
        reason: "invalid admin cancel payload",
      });
    default:
      return storageFailure(
        `unexpected admin_cancel_request_in_tx outcome "${row.outcome}"`,
      );
  }

  const requestId = parseRequiredId(
    row.request_id,
    parseRequestId,
    "requestId",
  );
  const transitionSeq = parseNonNegativeInt(row.transition_seq);
  const outboxId = parseOptionalId(row.outbox_id, parseOutboxId, "outboxId");
  if (
    !requestId.ok ||
    !isRequestStatus(row.status) ||
    !transitionSeq.ok ||
    !outboxId.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return storageFailure("corrupt admin_cancel_request_in_tx receipt");
  }

  return {
    ok: true,
    value: {
      _tag: "Cancelled",
      value: {
        requestId: requestId.value,
        status: row.status,
        transitionSeq: transitionSeq.value,
        outboxId: outboxId.value,
        replayed: row.replayed,
      },
    },
  };
}

export async function adminCancelRequest(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: AdminCancelRequestInputRecord,
): Promise<
  Result<
    Exclude<AdminCancelRequestTxOutcome, { readonly _tag: "Rejected" }>,
    RequestMutationFailure | DbFailure
  >
> {
  const txResult = await withRlsTransaction(rlsDb, principal, (tx) =>
    adminCancelRequestInTx(tx, principal, input),
  );
  if (!txResult.ok) return txResult;
  if (txResult.value._tag === "Rejected") {
    return { ok: false, error: txResult.value.error };
  }
  return { ok: true, value: txResult.value };
}

export async function listRequestsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListRequestsQueryRecord,
): Promise<
  Result<ListRequestsResultRecord, RequestQueryFailure | StorageFailure>
> {
  if (!principal.scopes.includes("requests:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing requests:read scope" },
    };
  }
  if (
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > MAX_REQUEST_LIST_LIMIT
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `limit must be between 1 and ${MAX_REQUEST_LIST_LIMIT}`,
      },
    };
  }

  const conditions: SQL[] = [eq(requests.workspaceId, principal.workspaceId)];
  switch (query.role) {
    case "assignee":
      conditions.push(
        eq(requests.assigneeParticipantId, principal.participantId),
      );
      break;
    case "requester":
      conditions.push(
        eq(requests.requesterParticipantId, principal.participantId),
      );
      break;
    case "claimable":
      conditions.push(
        eq(requests.claimable, true),
        eq(requests.status, "requested"),
        isNull(requests.assigneeParticipantId),
        sql`${requests.requesterParticipantId} <> ${principal.participantId}::uuid`,
        sql`${requests.expiresAt} > pg_catalog.clock_timestamp()`,
      );
      break;
    case "any":
      break;
    default: {
      const unhandled: never = query.role;
      return unhandled;
    }
  }

  if (query.readyOnly) {
    conditions.push(
      eq(requests.status, "requested"),
      principal.kind === "external-contact"
        ? sql`exists(select 1 from private.request_dependency_state(array[${requests.id}]) s where s.ready)`
        : sql`not exists(select 1 from public.request_dependencies d join public.requests p
          on p.workspace_id=d.workspace_id and p.id=d.depends_on_request_id
          where d.workspace_id=${requests.workspaceId} and d.request_id=${requests.id} and p.status <> 'completed')`,
    );
  }
  if (query.matchCapabilities === true) {
    conditions.push(
      sql`${requests.requiredCapabilities} <@ (
        select p.capabilities
          from public.participants p
         where p.workspace_id = ${principal.workspaceId}::uuid
           and p.id = ${principal.participantId}::uuid
      )`,
    );
  }

  if (query.conversationId !== undefined) {
    conditions.push(eq(requests.conversationId, query.conversationId));
  }

  if (query.status !== undefined) {
    if (query.status === "open") {
      conditions.push(inArray(requests.status, [...REQUEST_OPEN_STATUSES]));
    } else if (query.status === "terminal") {
      conditions.push(inArray(requests.status, [...REQUEST_TERMINAL_STATUSES]));
    } else {
      conditions.push(eq(requests.status, query.status));
    }
  }

  if (query.cursor !== undefined) {
    conditions.push(
      sql`(${requests.createdAt}, ${requests.id}) < (${query.cursor.createdAt}::timestamptz, ${query.cursor.id}::uuid)`,
    );
  }

  let rows: readonly {
    readonly id: string;
    readonly conversationId: string;
    readonly requesterParticipantId: string;
    readonly assigneeParticipantId: string | null;
    readonly claimable: boolean;
    readonly requiredCapabilities: readonly string[];
    readonly claimLeaseToken: number;
    readonly claimLeaseSeconds: number;
    readonly claimLeaseExpiresAt: Date | null;
    readonly title: string;
    readonly status: string;
    readonly awaiting: string | null;
    readonly requiresReview: boolean;
    readonly expiresAt: Date;
    readonly createdAt: Date;
    readonly createdAtCursor: string;
    readonly updatedAt: Date;
    readonly terminalAt: Date | null;
    readonly correlationId: string;
    readonly transitionCount: number;
  }[];

  try {
    await applyRequestTxTimeouts(tx);
    rows = await tx
      .select({
        id: requests.id,
        conversationId: requests.conversationId,
        requesterParticipantId: requests.requesterParticipantId,
        assigneeParticipantId: requests.assigneeParticipantId,
        claimable: requests.claimable,
        requiredCapabilities: requests.requiredCapabilities,
        claimLeaseToken: requests.claimLeaseToken,
        claimLeaseSeconds: requests.claimLeaseSeconds,
        claimLeaseExpiresAt: requests.claimLeaseExpiresAt,
        title: requests.title,
        status: requests.status,
        awaiting: requests.awaiting,
        requiresReview: requests.requiresReview,
        expiresAt: requests.expiresAt,
        createdAt: requests.createdAt,
        createdAtCursor: sql<string>`to_char(${requests.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        updatedAt: requests.updatedAt,
        terminalAt: requests.terminalAt,
        correlationId: requests.correlationId,
        transitionCount: requests.transitionCount,
      })
      .from(requests)
      .where(and(...conditions))
      .orderBy(desc(requests.createdAt), desc(requests.id))
      .limit(query.limit + 1);
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  const items: Summary[] = [];
  let lastCreatedAtCursor: string | null = null;
  for (const row of pageRows) {
    const parsed = parseRequestSummaryFromRow(row);
    if (!parsed.ok) {
      return storageFailure(parsed.error);
    }
    items.push(parsed.value);
    lastCreatedAtCursor = row.createdAtCursor;
  }

  const hydrated = await withDependencies(tx, items);
  if (!hydrated.ok) return hydrated;
  const last = items[items.length - 1];
  const nextCursor: RequestListCursorRecord | null =
    hasMore && last !== undefined && lastCreatedAtCursor !== null
      ? { createdAt: lastCreatedAtCursor, id: last.id }
      : null;

  return {
    ok: true,
    value: {
      requests: Object.freeze(hydrated.value),
      hasMore,
      nextCursor,
    },
  };
}

export async function listRequests(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListRequestsQueryRecord,
): Promise<Result<ListRequestsResultRecord, RequestQueryFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listRequestsInTx(tx, principal, query),
  );
}

export async function getRequestStatusInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  requestId: RequestId,
): Promise<
  Result<RequestStatusResultRecord, RequestQueryFailure | StorageFailure>
> {
  if (!principal.scopes.includes("requests:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing requests:read scope" },
    };
  }

  try {
    await applyRequestTxTimeouts(tx);
    const reqRows = await tx
      .select({
        id: requests.id,
        conversationId: requests.conversationId,
        requesterParticipantId: requests.requesterParticipantId,
        assigneeParticipantId: requests.assigneeParticipantId,
        claimable: requests.claimable,
        requiredCapabilities: requests.requiredCapabilities,
        claimLeaseToken: requests.claimLeaseToken,
        claimLeaseSeconds: requests.claimLeaseSeconds,
        claimLeaseExpiresAt: requests.claimLeaseExpiresAt,
        title: requests.title,
        body: requests.body,
        input: requests.input,
        status: requests.status,
        awaiting: requests.awaiting,
        requiresReview: requests.requiresReview,
        expiresAt: requests.expiresAt,
        createdAt: requests.createdAt,
        updatedAt: requests.updatedAt,
        terminalAt: requests.terminalAt,
        correlationId: requests.correlationId,
        transitionCount: requests.transitionCount,
      })
      .from(requests)
      .where(
        and(
          eq(requests.workspaceId, principal.workspaceId),
          eq(requests.id, requestId),
        ),
      )
      .limit(1);

    const reqRow = reqRows[0];
    if (reqRow === undefined) {
      return {
        ok: false,
        error: {
          _tag: "RequestUnavailable",
          reason: "request not found or not accessible",
        },
      };
    }

    const summary = parseRequestSummaryFromRow(reqRow);
    const inputObj = parseJsonObject(reqRow.input, "request.input");
    if (!summary.ok || !inputObj.ok) {
      return storageFailure("corrupt request detail row");
    }

    const hydrated = await withRequestDependencies(tx, summary.value);
    if (!hydrated.ok) return hydrated;
    const trRows = await tx
      .select({
        id: requestTransitions.id,
        seq: requestTransitions.seq,
        action: requestTransitions.action,
        fromStatus: requestTransitions.fromStatus,
        toStatus: requestTransitions.toStatus,
        awaitingAfter: requestTransitions.awaitingAfter,
        actorKind: requestTransitions.actorKind,
        actorParticipantId: requestTransitions.actorParticipantId,
        viaAdmin: requestTransitions.viaAdmin,
        expiryTrigger: requestTransitions.expiryTrigger,
        leaseToken: requestTransitions.leaseToken,
        messageId: requestTransitions.messageId,
        responseId: requestTransitions.responseId,
        note: requestTransitions.note,
        occurredAt: requestTransitions.occurredAt,
      })
      .from(requestTransitions)
      .where(
        and(
          eq(requestTransitions.workspaceId, principal.workspaceId),
          eq(requestTransitions.requestId, requestId),
        ),
      )
      .orderBy(desc(requestTransitions.seq))
      .limit(MAX_REQUEST_STATUS_TRANSITIONS + 1);

    const historyTruncated = trRows.length > MAX_REQUEST_STATUS_TRANSITIONS;
    const latestTrRows = historyTruncated
      ? trRows.slice(0, MAX_REQUEST_STATUS_TRANSITIONS)
      : trRows;
    latestTrRows.reverse();

    const transitions: RequestTransitionRecord[] = [];
    for (const tr of latestTrRows) {
      const trId = parseRequiredId(
        tr.id,
        parseRequestTransitionId,
        "transitionId",
      );
      const seq = parseNonNegativeInt(tr.seq);
      const actorParticipantId = parseOptionalId(
        tr.actorParticipantId,
        parseParticipantId,
        "actorParticipantId",
      );
      const leaseToken = parseOptionalPositiveInt(tr.leaseToken);
      const messageId = parseOptionalId(
        tr.messageId,
        parseMessageId,
        "messageId",
      );
      const responseId = parseOptionalId(
        tr.responseId,
        parseRequestResponseId,
        "responseId",
      );
      const occurredAt = parseRequiredDate(tr.occurredAt, "occurredAt");

      if (
        !trId.ok ||
        !seq.ok ||
        !isRequestAction(tr.action) ||
        (tr.fromStatus !== null && !isRequestStatus(tr.fromStatus)) ||
        !isRequestStatus(tr.toStatus) ||
        (tr.awaitingAfter !== null && !isRequestAwaiting(tr.awaitingAfter)) ||
        !isRequestActorKind(tr.actorKind) ||
        !actorParticipantId.ok ||
        typeof tr.viaAdmin !== "boolean" ||
        (tr.expiryTrigger !== null &&
          !isRequestExpiryTrigger(tr.expiryTrigger)) ||
        !leaseToken.ok ||
        !messageId.ok ||
        !responseId.ok ||
        !occurredAt.ok
      ) {
        return storageFailure("corrupt request_transitions row");
      }

      transitions.push({
        id: trId.value,
        seq: seq.value,
        action: tr.action,
        fromStatus: tr.fromStatus,
        toStatus: tr.toStatus,
        awaitingAfter: tr.awaitingAfter,
        actorKind: tr.actorKind,
        actorParticipantId: actorParticipantId.value,
        viaAdmin: tr.viaAdmin,
        expiryTrigger: tr.expiryTrigger,
        leaseToken: leaseToken.value,
        messageId: messageId.value,
        responseId: responseId.value,
        note: tr.note,
        occurredAt: occurredAt.value,
      });
    }

    const respRows = await tx
      .select({
        id: requestResponses.id,
        responderParticipantId: requestResponses.responderParticipantId,
        attempt: requestResponses.attempt,
        text: requestResponses.text,
        data: requestResponses.data,
        createdAt: requestResponses.createdAt,
      })
      .from(requestResponses)
      .where(
        and(
          eq(requestResponses.workspaceId, principal.workspaceId),
          eq(requestResponses.requestId, requestId),
        ),
      )
      .orderBy(asc(requestResponses.attempt));

    const responses: RequestResponseRecord[] = [];
    for (const resp of respRows) {
      const respId = parseRequiredId(
        resp.id,
        parseRequestResponseId,
        "responseId",
      );
      const responderId = parseRequiredId(
        resp.responderParticipantId,
        parseParticipantId,
        "responderParticipantId",
      );
      const attempt = parseNonNegativeInt(resp.attempt);
      const dataObj = parseJsonObject(resp.data, "request_response.data");
      const createdAt = parseRequiredDate(resp.createdAt, "createdAt");

      if (
        !respId.ok ||
        !responderId.ok ||
        !attempt.ok ||
        attempt.value < 1 ||
        !dataObj.ok ||
        !createdAt.ok
      ) {
        return storageFailure("corrupt request_responses row");
      }

      responses.push({
        id: respId.value,
        responderParticipantId: responderId.value,
        attempt: attempt.value,
        text: resp.text,
        data: dataObj.value,
        createdAt: createdAt.value,
      });
    }

    return {
      ok: true,
      value: {
        request: {
          ...hydrated.value,
          body: reqRow.body,
          input: inputObj.value,
        },
        transitions: Object.freeze(transitions),
        responses: Object.freeze(responses),
        historyTruncated,
      },
    };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function getRequestStatus(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  requestId: RequestId,
): Promise<Result<RequestStatusResultRecord, RequestQueryFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getRequestStatusInTx(tx, principal, requestId),
  );
}

export async function getRequestOriginMessageIdInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  requestId: RequestId,
): Promise<Result<MessageId | null, RequestQueryFailure | StorageFailure>> {
  if (!principal.scopes.includes("requests:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing requests:read scope" },
    };
  }
  try {
    const rows = await tx
      .select({ messageId: requestTransitions.messageId })
      .from(requestTransitions)
      .where(
        and(
          eq(requestTransitions.workspaceId, principal.workspaceId),
          eq(requestTransitions.requestId, requestId),
          eq(requestTransitions.seq, 0),
        ),
      )
      .limit(1);
    const raw = rows[0]?.messageId ?? null;
    if (raw === null) return { ok: true, value: null };
    const parsed = parseMessageId(raw);
    if (!parsed.ok) return storageFailure("corrupt request origin messageId");
    return { ok: true, value: parsed.value };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

async function listDueRequestTargets(
  rlsDb: RlsDb,
  options: ListDueRequestsOptions,
  mode: "overall" | "lease",
): Promise<Result<readonly DueRequestTarget[], StorageFailure>> {
  const limit = options.limit ?? DEFAULT_DUE_REQUESTS_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_DUE_REQUESTS_LIMIT
  ) {
    return storageFailure(
      `due requests limit must be between 1 and ${MAX_DUE_REQUESTS_LIMIT}`,
    );
  }
  if (
    (options.afterExpiresAt === undefined) !==
    (options.afterId === undefined)
  ) {
    return storageFailure("afterExpiresAt and afterId must be paired");
  }
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageFailure("unrecognized database handle rejected at boundary");
  }

  const afterExpiresAtIso =
    options.afterExpiresAt === undefined
      ? null
      : typeof options.afterExpiresAt === "string"
        ? options.afterExpiresAt
        : options.afterExpiresAt.toISOString();
  const afterId = options.afterId ?? null;

  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      if (mode === "lease") {
        return tx`
          select
            workspace_id,
            request_id,
            claim_lease_expires_at as expires_at,
            to_char(claim_lease_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as expires_at_cursor
          from private.list_due_request_leases_for_worker(
            ${afterExpiresAtIso}::timestamptz,
            ${afterId}::uuid,
            ${limit}::integer
          )`;
      }
      return tx`
        select
          workspace_id,
          request_id,
          expires_at,
          to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as expires_at_cursor
        from private.list_due_requests_for_worker(
          ${afterExpiresAtIso}::timestamptz,
          ${afterId}::uuid,
          ${limit}::integer
        )`;
    });
    const targets: DueRequestTarget[] = [];
    for (const row of rows) {
      if (!isRecord(row)) {
        return storageFailure("malformed due request row");
      }
      const ws = parseRequiredId(
        row.workspace_id,
        parseWorkspaceId,
        "workspace_id",
      );
      const reqId = parseRequiredId(
        row.request_id,
        parseRequestId,
        "request_id",
      );
      const expiresAt = parseRequiredDate(row.expires_at, "expires_at");
      const expiresAtCursor =
        typeof row.expires_at_cursor === "string"
          ? row.expires_at_cursor
          : null;
      if (!ws.ok || !reqId.ok || !expiresAt.ok || expiresAtCursor === null) {
        return storageFailure("corrupt due request row");
      }
      targets.push({
        workspaceId: ws.value,
        requestId: reqId.value,
        expiresAt: expiresAt.value,
        expiresAtCursor,
      });
    }
    return { ok: true, value: Object.freeze(targets) };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function listDueRequestsForWorker(
  rlsDb: RlsDb,
  options: ListDueRequestsOptions = {},
): Promise<Result<readonly DueRequestTarget[], StorageFailure>> {
  return listDueRequestTargets(rlsDb, options, "overall");
}

export async function listDueRequestLeasesForWorker(
  rlsDb: RlsDb,
  options: ListDueRequestsOptions = {},
): Promise<Result<readonly DueRequestTarget[], StorageFailure>> {
  return listDueRequestTargets(rlsDb, options, "lease");
}

export async function expireRequestInTx(
  tx: RlsTx,
  principal: RequestSweepWorkerPrincipal,
  requestId: RequestId,
): Promise<Result<ExpireRequestResult, StorageFailure>> {
  if (principal.requestId !== requestId) {
    return { ok: true, value: { kind: "forbidden" } };
  }

  let rows: Iterable<unknown>;
  try {
    await applyRequestTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome from private.expire_request_in_tx(${requestId}::uuid)`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt expire_request_in_tx response");
  }

  switch (row.outcome) {
    case "expired":
      return { ok: true, value: { kind: "expired" } };
    case "lease_released":
      return { ok: true, value: { kind: "lease_released" } };
    case "busy":
      return { ok: true, value: { kind: "busy" } };
    case "not_due":
      return { ok: true, value: { kind: "not_due" } };
    case "already_terminal":
      return { ok: true, value: { kind: "already_terminal" } };
    case "forbidden":
      return { ok: true, value: { kind: "forbidden" } };
    default:
      return storageFailure(
        `unexpected expire_request_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function expireRequest(
  rlsDb: RlsDb,
  principal: RequestSweepWorkerPrincipal,
  requestId: RequestId,
): Promise<Result<ExpireRequestResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    expireRequestInTx(tx, principal, requestId),
  );
}
