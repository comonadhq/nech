import { computeSha256Hex } from "@nech/auth";
import { Data, Schema } from "effect";
import type { PolicyRules } from "./governance";
import { UuidStringSchema, IsoUtcTimestampSchema } from "./messaging";

export type JsonValue = Schema.Json;
export type CanonicalJsonText = string;
export type Sha256Hex = string;

function quoted(text: string): string {
  if (text.isWellFormed() === false)
    throw new TypeError("Invalid Unicode in JSON");
  return JSON.stringify(text);
}

export function canonicalJson(value: JsonValue): CanonicalJsonText {
  if (typeof value === "string") return quoted(value);
  if (typeof value === "number" && Number.isFinite(value) === false)
    throw new TypeError("Non-finite JSON number");
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return "[" + value.map(canonicalJson).join(",") + "]";
  const entries = Object.entries<JsonValue>(value).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return (
    "{" +
    entries
      .map(([key, item]) => quoted(key) + ":" + canonicalJson(item))
      .join(",") +
    "}"
  );
}
export function sha256Hex(text: CanonicalJsonText): Sha256Hex {
  return computeSha256Hex(new TextEncoder().encode(text));
}
export function parametersSha256(value: JsonValue): Sha256Hex {
  return sha256Hex(canonicalJson(value));
}

export const APPROVAL_STATUS_VALUES = [
  "pending",
  "clarification_requested",
  "approved",
  "declined",
  "expired",
  "consumed",
  "cancelled",
] as const;
export const APPROVAL_DECISION_VALUES = [
  "approve",
  "decline",
  "request_clarification",
] as const;
export const APPROVAL_STALE_REASONS = [
  "expired",
  "consumed",
  "declined",
  "cancelled",
  "pending",
  "clarification_requested",
  "binding_mismatch",
  "artefact_stale",
  "linked_terminal",
  "policy_stricter",
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUS_VALUES)[number];
export type ApprovalDecision = (typeof APPROVAL_DECISION_VALUES)[number];
export type ApprovalStaleReason = (typeof APPROVAL_STALE_REASONS)[number];
export type ApprovalAction = ApprovalDecision | "consume" | "cancel" | "expire";
export type ApprovalRole = "approver" | "requester" | "other" | "system";
export class ApprovalStale extends Data.TaggedError("ApprovalStale")<{
  readonly reason: ApprovalStaleReason;
}> {}
export class ApprovalUnavailable extends Data.TaggedError(
  "ApprovalUnavailable",
)<{ readonly reason: string }> {}

export interface ApprovalState {
  readonly status: ApprovalStatus;
  readonly action: string;
  readonly parametersSha256: Sha256Hex;
  readonly artefact: {
    readonly versionId: string;
    readonly sha256: Sha256Hex;
  } | null;
  readonly linked: {
    readonly kind: "request" | "handoff";
    readonly id: string;
  } | null;
  readonly requiredApproverParticipantId: string;
  readonly requesterParticipantId: string;
  readonly expiresAt: number;
}

export function nextApprovalState(
  status: ApprovalStatus,
  action: ApprovalAction,
  actorRole: ApprovalRole,
): ApprovalStatus | null {
  const open = status === "pending" || status === "clarification_requested";
  switch (action) {
    case "approve":
      return open && actorRole === "approver" ? "approved" : null;
    case "decline":
      return open && actorRole === "approver" ? "declined" : null;
    case "request_clarification":
      return status === "pending" && actorRole === "approver"
        ? "clarification_requested"
        : null;
    case "consume":
      return status === "approved" && actorRole === "requester"
        ? "consumed"
        : null;
    case "cancel":
      return open && actorRole === "requester" ? "cancelled" : null;
    case "expire":
      return (open || status === "approved") && actorRole === "system"
        ? "expired"
        : null;
    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
}

export interface ConsumeSnapshot {
  readonly approval: ApprovalState;
  readonly binding: Pick<
    ApprovalState,
    "action" | "parametersSha256" | "artefact"
  >;
  readonly now: number;
  readonly ttlSeconds: number;
  readonly linkedTerminal: boolean;
  readonly artefactStale: boolean;
  readonly effectivePolicy: PolicyRules;
}
export type ConsumeOutcome =
  | { readonly _tag: "Consumed" }
  | { readonly _tag: "Stale"; readonly reason: ApprovalStaleReason };
export function classifyConsume({
  approval,
  binding,
  now,
  ttlSeconds,
  linkedTerminal,
  artefactStale,
  effectivePolicy,
}: ConsumeSnapshot): ConsumeOutcome {
  const { status, action, parametersSha256, artefact } = approval;
  if (status === "consumed") return { _tag: "Stale", reason: "consumed" };
  if (
    approval.expiresAt <= now &&
    nextApprovalState(status, "expire", "system") === "expired"
  )
    return { _tag: "Stale", reason: "expired" };
  if (status !== "approved") return { _tag: "Stale", reason: status };
  if (
    action !== binding.action ||
    parametersSha256 !== binding.parametersSha256 ||
    artefact?.versionId !== binding.artefact?.versionId ||
    artefact?.sha256 !== binding.artefact?.sha256
  )
    return { _tag: "Stale", reason: "binding_mismatch" };
  if (linkedTerminal) return { _tag: "Stale", reason: "linked_terminal" };
  if (artefactStale) return { _tag: "Stale", reason: "artefact_stale" };
  if (
    effectivePolicy.blockedActions.has(action) ||
    ttlSeconds > effectivePolicy.maxApprovalTtlSeconds
  )
    return { _tag: "Stale", reason: "policy_stricter" };
  return { _tag: "Consumed" };
}

const hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const status = Schema.Literals(APPROVAL_STATUS_VALUES);
const decision = Schema.Literals(APPROVAL_DECISION_VALUES);
const action = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9_.:-]{0,63}$/),
);
function validText(value: string) {
  return value.isWellFormed() && value.includes("\u0000") === false;
}
function validParameter(value: JsonValue): boolean {
  if (typeof value === "string") return validText(value);
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || value === null) return true;
  return Object.entries<JsonValue>(value).every(
    ([key, v]) => validText(key) && validParameter(v),
  );
}
const parameters = Schema.JsonObject.check(
  Schema.makeFilter(validParameter, {
    description: "Parameters must contain valid JSON and Unicode",
    toJsonSchema: () => ({}),
  }),
);
const textCheck = Schema.makeFilter(validText, {
  description: "Use valid Unicode without NUL",
  toJsonSchema: () => ({}),
});
const note = Schema.String.check(Schema.isMaxCodePoints(2000), textCheck);
const description = note.check(Schema.isMinCodePoints(1));
const idempotencyKey = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(256),
  textCheck,
);
const binding = {
  action,
  parameters,
  idempotencyKey,
  artefactVersionId: Schema.optionalKey(UuidStringSchema),
  artefactSha256: Schema.optionalKey(hash),
};
const paired = Schema.makeFilter(
  (input: {
    readonly artefactVersionId?: string;
    readonly artefactSha256?: string;
  }) =>
    (input.artefactVersionId === undefined) ===
    (input.artefactSha256 === undefined),
  {
    description: "Supply both artefact version and hash",
    toJsonSchema: () => ({}),
  },
);
const approvalId = UuidStringSchema;
export const RequestApprovalInputSchema = Schema.Struct({
  ...binding,
  conversationId: UuidStringSchema,
  requiredApproverParticipantId: UuidStringSchema,
  requestId: Schema.optionalKey(UuidStringSchema),
  handoffId: Schema.optionalKey(UuidStringSchema),
  reason: description,
  consequences: description,
  expiresInSeconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(300),
      Schema.isLessThanOrEqualTo(604800),
    ),
  ),
}).check(
  paired,
  Schema.makeFilter(
    (input) => input.requestId === undefined || input.handoffId === undefined,
    {
      description: "Link at most one request or handoff",
      toJsonSchema: () => ({}),
    },
  ),
);
export const GetApprovalInputSchema = Schema.Struct({ approvalId });
export const ListApprovalsInputSchema = Schema.Struct({
  conversationId: Schema.optionalKey(UuidStringSchema),
  status: Schema.optionalKey(status),
  cursor: Schema.optionalKey(approvalId),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(200),
    ),
  ),
});
export const DecideApprovalInputSchema = Schema.Struct({
  approvalId,
  decision,
  note: Schema.optionalKey(note),
  idempotencyKey,
});
export const ConsumeApprovalInputSchema = Schema.Struct({
  approvalId,
  ...binding,
}).check(paired);
export const CancelApprovalInputSchema = GetApprovalInputSchema;
const receipt = {
  approvalId,
  status,
  messageId: UuidStringSchema,
  replayed: Schema.Boolean,
};
export const RequestApprovalResponseSchema = Schema.Struct({
  ...receipt,
  parametersSha256: hash,
  expiresAt: IsoUtcTimestampSchema,
});
export const DecideApprovalResponseSchema = Schema.Struct(receipt);
export const ConsumeApprovalResponseSchema = Schema.Struct({
  approvalId,
  status: Schema.Literal("consumed"),
});
export const CancelApprovalResponseSchema = Schema.Struct({
  approvalId,
  status: Schema.Literal("cancelled"),
});
const reference = Schema.NullOr(UuidStringSchema);
const timestamp = Schema.NullOr(IsoUtcTimestampSchema);
export const GetApprovalResponseSchema = Schema.Struct({
  approvalId,
  status,
  action,
  parameters,
  parametersSha256: hash,
  conversationId: UuidStringSchema,
  requesterParticipantId: UuidStringSchema,
  requiredApproverParticipantId: UuidStringSchema,
  artefactVersionId: reference,
  artefactSha256: Schema.NullOr(hash),
  requestId: reference,
  handoffId: reference,
  reason: description,
  consequences: description,
  expiresAt: IsoUtcTimestampSchema,
  createdAt: IsoUtcTimestampSchema,
  decidedAt: timestamp,
  consumedAt: timestamp,
  terminalAt: timestamp,
});
export const ListApprovalsResponseSchema = Schema.Struct({
  items: Schema.Array(GetApprovalResponseSchema),
  nextCursor: reference,
});

export type RequestApprovalInput = typeof RequestApprovalInputSchema.Type;
export type RequestApprovalResponse = typeof RequestApprovalResponseSchema.Type;
export type GetApprovalInput = typeof GetApprovalInputSchema.Type;
export type GetApprovalResponse = typeof GetApprovalResponseSchema.Type;
export type ListApprovalsInput = typeof ListApprovalsInputSchema.Type;
export type ListApprovalsResponse = typeof ListApprovalsResponseSchema.Type;
export type ConsumeApprovalInput = typeof ConsumeApprovalInputSchema.Type;
export type ConsumeApprovalResponse = typeof ConsumeApprovalResponseSchema.Type;
export type CancelApprovalInput = typeof CancelApprovalInputSchema.Type;
export type CancelApprovalResponse = typeof CancelApprovalResponseSchema.Type;
export type DecideApprovalInput = typeof DecideApprovalInputSchema.Type & {
  readonly adapterEvent?: import("./adapters").AdapterEventClaim;
};
export type DecideApprovalResponse = typeof DecideApprovalResponseSchema.Type;
