import type { QuotaExceeded } from "./billing";
import type { PolicyBudgetExceeded } from "./governance";
import {
  parseConversationId,
  parseIdempotencyKey,
  parseMessageId,
  parseParticipantId,
  parseRequestId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type RequestId,
  type RequestResponseId,
  type RequestTransitionId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { Data, Effect, Schema } from "effect";
import {
  Conflict,
  ConversationUnavailable,
  Forbidden,
  IdempotencyConflict,
  InvalidInput,
  IsoUtcTimestampSchema,
  MAX_INT4,
  MessageUnavailable,
  OutputEncodingFailure,
  REQUEST_ACTION_VALUES,
  REQUEST_STATUS_VALUES,
  RequestActionSchema,
  RequestStatusSchema,
  SequenceStringSchema,
  StorageUnavailable,
  TagSchema,
  Unauthenticated,
  UuidStringSchema,
  type RequestAction,
  type RequestStatus,
} from "./messaging";
import {
  MAX_REQUEST_REQUIRED_CAPABILITIES,
  normalizeTags,
} from "./participant-profiles";

export {
  REQUEST_ACTION_VALUES,
  REQUEST_STATUS_VALUES,
  RequestActionSchema,
  RequestStatusSchema,
  type RequestAction,
  type RequestStatus,
};

export const MIN_REQUEST_TTL_SECONDS = 60;
export const DEFAULT_REQUEST_TTL_SECONDS = 259_200;
export const MAX_REQUEST_TTL_SECONDS = 2_592_000;
export const MIN_REQUEST_CLAIM_LEASE_SECONDS = 60;
export const DEFAULT_REQUEST_CLAIM_LEASE_SECONDS = 900;
export const MAX_REQUEST_CLAIM_LEASE_SECONDS = 3_600;
export const MAX_REQUEST_TITLE_CODE_POINTS = 200;
export const MAX_REQUEST_BODY_CODE_POINTS = 12_000;
export const MAX_REQUEST_RESPONSE_TEXT_CODE_POINTS = 12_000;
export const MAX_REQUEST_NOTE_CODE_POINTS = 2_000;
export const MAX_REQUEST_INPUT_BYTES = 32_768;
export const MAX_REQUEST_RESPONSE_DATA_BYTES = 65_536;
export const DEFAULT_REQUEST_LIST_LIMIT = 50;
export const MAX_REQUEST_LIST_LIMIT = 100;
export const MAX_REQUEST_STATUS_TRANSITIONS = 100;
export const REQUEST_SWEEP_PAGE_SIZE = 200;
export const REQUEST_SWEEP_BUDGET_MS = 45_000;

export const REQUEST_OPEN_STATUSES = [
  "requested",
  "accepted",
  "needs_input",
  "submitted",
] as const;
export type OpenRequestStatus = (typeof REQUEST_OPEN_STATUSES)[number];

export const REQUEST_EXPIRABLE_STATUSES = [
  "requested",
  "accepted",
  "needs_input",
] as const;
export type ExpirableRequestStatus =
  (typeof REQUEST_EXPIRABLE_STATUSES)[number];

export const REQUEST_TERMINAL_STATUSES = [
  "completed",
  "declined",
  "failed",
  "cancelled",
  "expired",
] as const;
export type TerminalRequestStatus = (typeof REQUEST_TERMINAL_STATUSES)[number];

export const REQUEST_PARTICIPANT_TRANSITION_ACTION_VALUES = [
  "accept",
  "decline",
  "ask_input",
  "provide_input",
  "respond",
  "complete",
  "return",
  "fail",
  "cancel",
  "claim",
  "release",
] as const;
export type RequestParticipantTransitionAction =
  (typeof REQUEST_PARTICIPANT_TRANSITION_ACTION_VALUES)[number];

export const REQUEST_AWAITING_VALUES = ["requester", "assignee"] as const;
export const RequestAwaitingSchema = Schema.Literals([
  ...REQUEST_AWAITING_VALUES,
]);
export type RequestAwaiting = (typeof REQUEST_AWAITING_VALUES)[number];

export const REQUEST_ACTOR_ROLE_VALUES = [
  "requester",
  "assignee",
  "candidate",
  "admin",
  "system",
] as const;
export type RequestActorRole = (typeof REQUEST_ACTOR_ROLE_VALUES)[number];

export const REQUEST_ACTOR_KIND_VALUES = [
  "participant",
  "system_worker",
] as const;
export const RequestActorKindSchema = Schema.Literals([
  ...REQUEST_ACTOR_KIND_VALUES,
]);
export type RequestActorKind = (typeof REQUEST_ACTOR_KIND_VALUES)[number];

export const REQUEST_EXPIRY_TRIGGER_VALUES = ["lazy", "sweep"] as const;
export const RequestExpiryTriggerSchema = Schema.Literals([
  ...REQUEST_EXPIRY_TRIGGER_VALUES,
]);
export type RequestExpiryTrigger =
  (typeof REQUEST_EXPIRY_TRIGGER_VALUES)[number];

export const REQUEST_LIST_ROLE_VALUES = [
  "assignee",
  "requester",
  "any",
  "claimable",
] as const;
export const RequestListRoleSchema = Schema.Literals([
  ...REQUEST_LIST_ROLE_VALUES,
]);
export type RequestListRole = (typeof REQUEST_LIST_ROLE_VALUES)[number];

export const REQUEST_LIST_STATUS_FILTER_VALUES = [
  ...REQUEST_STATUS_VALUES,
  "open",
  "terminal",
] as const;
export const RequestListStatusFilterSchema = Schema.Literals([
  ...REQUEST_LIST_STATUS_FILTER_VALUES,
]);
export type RequestListStatusFilter =
  (typeof REQUEST_LIST_STATUS_FILTER_VALUES)[number];

export interface RequestLeaseSnapshot {
  readonly token: number;
  readonly expiresAt: Date | null;
}

export interface ActivePoolClaim {
  readonly assigneeParticipantId: ParticipantId;
  readonly leaseToken: number;
  readonly leaseExpiresAt: Date | null;
}

export type RequestAssignment =
  | {
      readonly kind: "directed";
      readonly assigneeParticipantId: ParticipantId;
    }
  | {
      readonly kind: "pool";
      readonly requiredCapabilities: readonly string[];
      readonly claim: ActivePoolClaim | null;
    };

export interface RequestAggregate {
  readonly id: RequestId;
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly requesterParticipantId: ParticipantId;
  readonly assignment: RequestAssignment;
  readonly title: string;
  readonly body: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly requiresReview: boolean;
  readonly status: RequestStatus;
  readonly awaiting: RequestAwaiting | null;
  readonly correlationId: string;
  readonly expiresAt: Date;
  readonly transitionCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly terminalAt: Date | null;
}

export interface RequestTransitionCheck {
  readonly fromStatus: RequestStatus;
  readonly action: RequestAction;
  readonly actorRole: RequestActorRole;
  readonly requiresReview: boolean;
  readonly awaiting: RequestAwaiting | null;
  readonly claimable: boolean;
}

export type RequestTransitionVerdict =
  | {
      readonly allowed: true;
      readonly toStatus: RequestStatus;
      readonly awaitingAfter: RequestAwaiting | null;
      readonly needsCounterpartActive: boolean;
      readonly messageKind: "response" | "event" | null;
    }
  | {
      readonly allowed: false;
      readonly errorCode: "forbidden_actor" | "invalid_transition";
    };

export function isRequestTerminal(status: RequestStatus): boolean {
  switch (status) {
    case "completed":
    case "declined":
    case "failed":
    case "cancelled":
    case "expired":
      return true;
    case "requested":
    case "accepted":
    case "needs_input":
    case "submitted":
      return false;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function isRequestExpirable(status: RequestStatus): boolean {
  switch (status) {
    case "requested":
    case "accepted":
    case "needs_input":
      return true;
    case "submitted":
    case "completed":
    case "declined":
    case "failed":
    case "cancelled":
    case "expired":
      return false;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function isRequestOverdue(
  status: RequestStatus,
  expiresAt: Date,
  now: Date,
): boolean {
  return isRequestExpirable(status) && expiresAt.getTime() <= now.getTime();
}

export function nextRequestState(
  check: RequestTransitionCheck,
): RequestTransitionVerdict {
  const { fromStatus, action, actorRole, requiresReview, awaiting, claimable } =
    check;

  if (action === "create") {
    return { allowed: false, errorCode: "invalid_transition" };
  }

  switch (action) {
    case "accept":
    case "decline":
    case "ask_input":
    case "respond":
    case "fail":
    case "release":
      if (actorRole !== "assignee") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    case "claim":
      if (actorRole !== "candidate") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    case "provide_input":
    case "complete":
    case "return":
      if (actorRole !== "requester") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    case "cancel":
      if (actorRole !== "requester" && actorRole !== "admin") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    case "expire":
    case "lease_expire":
      if (actorRole !== "system") {
        return { allowed: false, errorCode: "forbidden_actor" };
      }
      break;
    default: {
      const unhandledAction: never = action;
      return unhandledAction;
    }
  }

  if ((fromStatus === "needs_input") !== (awaiting !== null)) {
    return { allowed: false, errorCode: "invalid_transition" };
  }
  if (fromStatus === "submitted" && !requiresReview) {
    return { allowed: false, errorCode: "invalid_transition" };
  }
  if (claimable && (action === "accept" || action === "decline")) {
    return { allowed: false, errorCode: "invalid_transition" };
  }
  if (
    !claimable &&
    (action === "claim" || action === "release" || action === "lease_expire")
  ) {
    return { allowed: false, errorCode: "invalid_transition" };
  }

  switch (fromStatus) {
    case "requested": {
      switch (action) {
        case "accept":
          return {
            allowed: true,
            toStatus: "accepted",
            awaitingAfter: null,
            needsCounterpartActive: true,
            messageKind: "event",
          };
        case "decline":
          return {
            allowed: true,
            toStatus: "declined",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "claim":
          return {
            allowed: true,
            toStatus: "accepted",
            awaitingAfter: null,
            needsCounterpartActive: true,
            messageKind: "event",
          };
        case "respond":
          if (claimable) {
            return { allowed: false, errorCode: "invalid_transition" };
          }
          return requiresReview
            ? {
                allowed: true,
                toStatus: "submitted",
                awaitingAfter: null,
                needsCounterpartActive: true,
                messageKind: "response",
              }
            : {
                allowed: true,
                toStatus: "completed",
                awaitingAfter: null,
                needsCounterpartActive: false,
                messageKind: "response",
              };
        case "cancel":
          return {
            allowed: true,
            toStatus: "cancelled",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "expire":
          return {
            allowed: true,
            toStatus: "expired",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: null,
          };
        case "ask_input":
        case "provide_input":
        case "complete":
        case "return":
        case "fail":
        case "release":
        case "lease_expire":
          return { allowed: false, errorCode: "invalid_transition" };
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    case "accepted": {
      switch (action) {
        case "ask_input":
          return {
            allowed: true,
            toStatus: "needs_input",
            awaitingAfter: "requester",
            needsCounterpartActive: true,
            messageKind: "event",
          };
        case "respond":
          return requiresReview
            ? {
                allowed: true,
                toStatus: "submitted",
                awaitingAfter: null,
                needsCounterpartActive: true,
                messageKind: "response",
              }
            : {
                allowed: true,
                toStatus: "completed",
                awaitingAfter: null,
                needsCounterpartActive: false,
                messageKind: "response",
              };
        case "fail":
          return {
            allowed: true,
            toStatus: "failed",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "release":
          return {
            allowed: true,
            toStatus: "requested",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "lease_expire":
          return {
            allowed: true,
            toStatus: "requested",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: null,
          };
        case "cancel":
          return {
            allowed: true,
            toStatus: "cancelled",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "expire":
          return {
            allowed: true,
            toStatus: "expired",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: null,
          };
        case "accept":
        case "decline":
        case "claim":
        case "provide_input":
        case "complete":
        case "return":
          return { allowed: false, errorCode: "invalid_transition" };
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    case "needs_input": {
      switch (action) {
        case "provide_input":
          if (awaiting !== "requester") {
            return { allowed: false, errorCode: "invalid_transition" };
          }
          return {
            allowed: true,
            toStatus: "accepted",
            awaitingAfter: null,
            needsCounterpartActive: true,
            messageKind: "event",
          };
        case "respond":
          if (claimable && awaiting !== "assignee") {
            return { allowed: false, errorCode: "invalid_transition" };
          }
          return requiresReview
            ? {
                allowed: true,
                toStatus: "submitted",
                awaitingAfter: null,
                needsCounterpartActive: true,
                messageKind: "response",
              }
            : {
                allowed: true,
                toStatus: "completed",
                awaitingAfter: null,
                needsCounterpartActive: false,
                messageKind: "response",
              };
        case "fail":
          if (claimable && awaiting !== "assignee") {
            return { allowed: false, errorCode: "invalid_transition" };
          }
          return {
            allowed: true,
            toStatus: "failed",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "release":
          if (awaiting !== "assignee") {
            return { allowed: false, errorCode: "invalid_transition" };
          }
          return {
            allowed: true,
            toStatus: "requested",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "lease_expire":
          if (awaiting !== "assignee") {
            return { allowed: false, errorCode: "invalid_transition" };
          }
          return {
            allowed: true,
            toStatus: "requested",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: null,
          };
        case "cancel":
          return {
            allowed: true,
            toStatus: "cancelled",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "expire":
          return {
            allowed: true,
            toStatus: "expired",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: null,
          };
        case "accept":
        case "decline":
        case "claim":
        case "ask_input":
        case "complete":
        case "return":
          return { allowed: false, errorCode: "invalid_transition" };
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    case "submitted": {
      switch (action) {
        case "complete":
          return {
            allowed: true,
            toStatus: "completed",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "return":
          return {
            allowed: true,
            toStatus: "needs_input",
            awaitingAfter: "assignee",
            needsCounterpartActive: true,
            messageKind: "event",
          };
        case "cancel":
          return {
            allowed: true,
            toStatus: "cancelled",
            awaitingAfter: null,
            needsCounterpartActive: false,
            messageKind: "event",
          };
        case "accept":
        case "decline":
        case "claim":
        case "release":
        case "lease_expire":
        case "ask_input":
        case "provide_input":
        case "respond":
        case "fail":
        case "expire":
          return { allowed: false, errorCode: "invalid_transition" };
        default: {
          const unhandled: never = action;
          return unhandled;
        }
      }
    }
    case "completed":
    case "declined":
    case "failed":
    case "cancelled":
    case "expired":
      return { allowed: false, errorCode: "invalid_transition" };
    default: {
      const unhandledStatus: never = fromStatus;
      return unhandledStatus;
    }
  }
}

export class RequestUnavailable extends Data.TaggedError("RequestUnavailable")<{
  readonly reason: string;
}> {}

export class InvalidTransition extends Data.TaggedError("InvalidTransition")<{
  readonly reason: string;
  readonly currentStatus?: RequestStatus | undefined;
}> {}

export class RequestExpired extends Data.TaggedError("RequestExpired")<{
  readonly reason: string;
}> {}

export class ClaimLeaseStale extends Data.TaggedError("ClaimLeaseStale")<{
  readonly reason: string;
}> {}

export class ClaimCapabilityMissing extends Data.TaggedError(
  "ClaimCapabilityMissing",
)<{
  readonly reason: string;
}> {}

export type RequestOperationFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | RequestUnavailable
  | InvalidTransition
  | RequestExpired
  | ClaimLeaseStale
  | ClaimCapabilityMissing
  | PolicyBudgetExceeded
  | IdempotencyConflict
  | Conflict
  | OutputEncodingFailure
  | StorageUnavailable;

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const NON_BLANK_PATTERN = /^\s*\S[\s\S]*$/;

const RequestIdempotencyKeySchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(256),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const RequestTitleSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_REQUEST_TITLE_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const RequestBodySchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_REQUEST_BODY_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const RequestResponseTextSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_REQUEST_RESPONSE_TEXT_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const RequestNoteSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_REQUEST_NOTE_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const RequestTtlSecondsSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(MIN_REQUEST_TTL_SECONDS),
  Schema.isLessThanOrEqualTo(MAX_REQUEST_TTL_SECONDS),
);

const RequestClaimLeaseSecondsSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(MIN_REQUEST_CLAIM_LEASE_SECONDS),
  Schema.isLessThanOrEqualTo(MAX_REQUEST_CLAIM_LEASE_SECONDS),
);

const PositiveLeaseTokenSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);

export const RequestLeaseWireSchema = Schema.Struct({
  token: NonNegativeIntSchema,
  expiresAt: Schema.NullOr(IsoUtcTimestampSchema),
});

const dependencyFields = {
  dependsOnRequestIds: Schema.Array(UuidStringSchema),
  waitingOnRequestIds: Schema.Array(UuidStringSchema),
  ready: Schema.Boolean,
};

export const RequestSummarySchema = Schema.Struct({
  ...dependencyFields,
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  requesterParticipantId: UuidStringSchema,
  assigneeParticipantId: Schema.NullOr(UuidStringSchema),
  claimable: Schema.Boolean,
  requiredCapabilities: Schema.Array(TagSchema),
  lease: Schema.NullOr(RequestLeaseWireSchema),
  title: Schema.String,
  status: RequestStatusSchema,
  awaiting: Schema.NullOr(RequestAwaitingSchema),
  requiresReview: Schema.Boolean,
  expiresAt: IsoUtcTimestampSchema,
  overdue: Schema.Boolean,
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  terminalAt: Schema.NullOr(IsoUtcTimestampSchema),
  correlationId: UuidStringSchema,
  transitionCount: NonNegativeIntSchema,
});

export const RequestDetailSchema = Schema.Struct({
  ...dependencyFields,
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  requesterParticipantId: UuidStringSchema,
  assigneeParticipantId: Schema.NullOr(UuidStringSchema),
  claimable: Schema.Boolean,
  requiredCapabilities: Schema.Array(TagSchema),
  lease: Schema.NullOr(RequestLeaseWireSchema),
  title: Schema.String,
  body: Schema.String,
  input: JsonObjectSchema,
  status: RequestStatusSchema,
  awaiting: Schema.NullOr(RequestAwaitingSchema),
  requiresReview: Schema.Boolean,
  expiresAt: IsoUtcTimestampSchema,
  overdue: Schema.Boolean,
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  terminalAt: Schema.NullOr(IsoUtcTimestampSchema),
  correlationId: UuidStringSchema,
  transitionCount: NonNegativeIntSchema,
});

export const RequestTransitionWireSchema = Schema.Struct({
  id: UuidStringSchema,
  seq: NonNegativeIntSchema,
  action: RequestActionSchema,
  fromStatus: Schema.NullOr(RequestStatusSchema),
  toStatus: RequestStatusSchema,
  awaitingAfter: Schema.NullOr(RequestAwaitingSchema),
  actorKind: RequestActorKindSchema,
  actorParticipantId: Schema.NullOr(UuidStringSchema),
  viaAdmin: Schema.Boolean,
  expiryTrigger: Schema.NullOr(RequestExpiryTriggerSchema),
  leaseToken: Schema.NullOr(NonNegativeIntSchema),
  messageId: Schema.NullOr(UuidStringSchema),
  responseId: Schema.NullOr(UuidStringSchema),
  note: Schema.NullOr(Schema.String),
  occurredAt: IsoUtcTimestampSchema,
});

export const RequestResponseWireSchema = Schema.Struct({
  id: UuidStringSchema,
  responderParticipantId: UuidStringSchema,
  attempt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  text: Schema.String,
  data: JsonObjectSchema,
  createdAt: IsoUtcTimestampSchema,
});

const requestFields = {
  dependsOnRequestIds: Schema.optionalKey(
    Schema.Array(UuidStringSchema).check(Schema.isMaxLength(20)),
  ),
  assigneeParticipantId: Schema.optionalKey(UuidStringSchema),
  claimable: Schema.optionalKey(Schema.Boolean),
  requiredCapabilities: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_REQUEST_REQUIRED_CAPABILITIES * 2),
    ),
  ),
  title: RequestTitleSchema,
  body: RequestBodySchema,
  input: Schema.optionalKey(JsonObjectSchema),
  requiresReview: Schema.optionalKey(Schema.Boolean),
};
const stepKey = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/),
);
const BatchRequestItemSchema = Schema.Struct({
  ...requestFields,
  stepKey,
  ttlSeconds: Schema.optionalKey(RequestTtlSecondsSchema),
  dependsOnStepKeys: Schema.optionalKey(
    Schema.Array(stepKey).check(Schema.isMaxLength(20)),
  ),
});
export const CreateRequestBatchInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  threadRootMessageId: Schema.optionalKey(UuidStringSchema),
  idempotencyKey: RequestIdempotencyKeySchema,
  items: Schema.Array(BatchRequestItemSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(20),
  ),
});
export const CreateRequestBatchResponseSchema = Schema.Struct({
  requests: Schema.Array(RequestSummarySchema),
  replayed: Schema.Boolean,
});
export type BatchRequestItem = Schema.Schema.Type<
  typeof BatchRequestItemSchema
>;
export type CreateRequestBatchInput = Schema.Schema.Type<
  typeof CreateRequestBatchInputSchema
>;
export type CreateRequestBatchResponse = Schema.Schema.Type<
  typeof CreateRequestBatchResponseSchema
>;

export const CreateRequestInputSchema = Schema.Struct({
  ...requestFields,
  conversationId: UuidStringSchema,
  expiresInSeconds: Schema.optionalKey(RequestTtlSecondsSchema),
  threadRootMessageId: Schema.optionalKey(UuidStringSchema),
  causationMessageId: Schema.optionalKey(UuidStringSchema),
  idempotencyKey: RequestIdempotencyKeySchema,
});

export const CreateRequestResponseSchema = Schema.Struct({
  request: RequestSummarySchema,
  messageId: UuidStringSchema,
  sequence: SequenceStringSchema,
  replayed: Schema.Boolean,
});

export const ListRequestsInputSchema = Schema.Struct({
  readyOnly: Schema.optionalKey(Schema.Boolean),
  role: Schema.optionalKey(RequestListRoleSchema),
  status: Schema.optionalKey(RequestListStatusFilterSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  matchCapabilities: Schema.optionalKey(Schema.Boolean),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_REQUEST_LIST_LIMIT),
    ),
  ),
});

export const ListRequestsResponseSchema = Schema.Struct({
  requests: Schema.Array(RequestSummarySchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});

export const GetRequestStatusInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
});

export const GetRequestStatusResponseSchema = Schema.Struct({
  request: RequestDetailSchema,
  transitions: Schema.Array(RequestTransitionWireSchema),
  responses: Schema.Array(RequestResponseWireSchema),
  historyTruncated: Schema.Boolean,
});

export const AcceptRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
});

export const DeclineRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  reason: Schema.optionalKey(RequestNoteSchema),
});

export const AskRequestInputInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  question: RequestNoteSchema,
  leaseToken: Schema.optionalKey(PositiveLeaseTokenSchema),
});

export const ProvideRequestInputInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  answer: RequestNoteSchema,
});

export const RespondToRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  text: RequestResponseTextSchema,
  data: Schema.optionalKey(JsonObjectSchema),
  leaseToken: Schema.optionalKey(PositiveLeaseTokenSchema),
});

export const CompleteRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  note: Schema.optionalKey(RequestNoteSchema),
});

export const ReturnRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  feedback: RequestNoteSchema,
  expiresInSeconds: Schema.optionalKey(RequestTtlSecondsSchema),
});

export const FailRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  reason: Schema.optionalKey(RequestNoteSchema),
  leaseToken: Schema.optionalKey(PositiveLeaseTokenSchema),
});

export const CancelRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  reason: Schema.optionalKey(RequestNoteSchema),
});

export const ClaimRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  leaseSeconds: Schema.optionalKey(RequestClaimLeaseSecondsSchema),
});

export const ClaimRequestResponseSchema = Schema.Struct({
  request: RequestSummarySchema,
  transitionSeq: NonNegativeIntSchema,
  messageId: Schema.NullOr(UuidStringSchema),
  claimedLeaseToken: PositiveLeaseTokenSchema,
  claimedLeaseExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  replayed: Schema.Boolean,
});

export const RenewRequestLeaseInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  leaseToken: PositiveLeaseTokenSchema,
  leaseSeconds: Schema.optionalKey(RequestClaimLeaseSecondsSchema),
});

export const RenewRequestLeaseResponseSchema = Schema.Struct({
  requestId: UuidStringSchema,
  leaseToken: PositiveLeaseTokenSchema,
  leaseExpiresAt: IsoUtcTimestampSchema,
});

export const ReleaseRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  leaseToken: PositiveLeaseTokenSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  reason: Schema.optionalKey(RequestNoteSchema),
});

export const TransitionRequestResponseSchema = Schema.Struct({
  request: RequestSummarySchema,
  transitionSeq: NonNegativeIntSchema,
  messageId: Schema.NullOr(UuidStringSchema),
  responseId: Schema.NullOr(UuidStringSchema),
  replayed: Schema.Boolean,
});

export const AdminCancelRequestInputSchema = Schema.Struct({
  requestId: UuidStringSchema,
  idempotencyKey: RequestIdempotencyKeySchema,
  reason: Schema.optionalKey(RequestNoteSchema),
});

export const AdminCancelRequestResponseSchema = Schema.Struct({
  requestId: UuidStringSchema,
  status: RequestStatusSchema,
  transitionSeq: NonNegativeIntSchema,
  replayed: Schema.Boolean,
});

export type RequestLeaseWire = Schema.Schema.Type<
  typeof RequestLeaseWireSchema
>;
export type RequestSummaryWire = Schema.Schema.Type<
  typeof RequestSummarySchema
>;
export type RequestDetailWire = Schema.Schema.Type<typeof RequestDetailSchema>;
export type RequestTransitionWire = Schema.Schema.Type<
  typeof RequestTransitionWireSchema
>;
export type RequestResponseWire = Schema.Schema.Type<
  typeof RequestResponseWireSchema
>;
export type CreateRequestInput = Schema.Schema.Type<
  typeof CreateRequestInputSchema
>;
export type CreateRequestResponse = Schema.Schema.Type<
  typeof CreateRequestResponseSchema
>;
export type ListRequestsInput = Schema.Schema.Type<
  typeof ListRequestsInputSchema
>;
export type ListRequestsResponse = Schema.Schema.Type<
  typeof ListRequestsResponseSchema
>;
export type GetRequestStatusInput = Schema.Schema.Type<
  typeof GetRequestStatusInputSchema
>;
export type GetRequestStatusResponse = Schema.Schema.Type<
  typeof GetRequestStatusResponseSchema
>;
export type AcceptRequestInput = Schema.Schema.Type<
  typeof AcceptRequestInputSchema
>;
export type DeclineRequestInput = Schema.Schema.Type<
  typeof DeclineRequestInputSchema
>;
export type AskRequestInputInput = Schema.Schema.Type<
  typeof AskRequestInputInputSchema
>;
export type ProvideRequestInputInput = Schema.Schema.Type<
  typeof ProvideRequestInputInputSchema
>;
export type RespondToRequestInput = Schema.Schema.Type<
  typeof RespondToRequestInputSchema
>;
export type CompleteRequestInput = Schema.Schema.Type<
  typeof CompleteRequestInputSchema
>;
export type ReturnRequestInput = Schema.Schema.Type<
  typeof ReturnRequestInputSchema
>;
export type FailRequestInput = Schema.Schema.Type<
  typeof FailRequestInputSchema
>;
export type CancelRequestInput = Schema.Schema.Type<
  typeof CancelRequestInputSchema
>;
export type ClaimRequestInput = Schema.Schema.Type<
  typeof ClaimRequestInputSchema
>;
export type ClaimRequestResponse = Schema.Schema.Type<
  typeof ClaimRequestResponseSchema
>;
export type RenewRequestLeaseInput = Schema.Schema.Type<
  typeof RenewRequestLeaseInputSchema
>;
export type RenewRequestLeaseResponse = Schema.Schema.Type<
  typeof RenewRequestLeaseResponseSchema
>;
export type ReleaseRequestInput = Schema.Schema.Type<
  typeof ReleaseRequestInputSchema
>;
export type TransitionRequestResponse = Schema.Schema.Type<
  typeof TransitionRequestResponseSchema
>;
export type AdminCancelRequestInput = Schema.Schema.Type<
  typeof AdminCancelRequestInputSchema
>;
export type AdminCancelRequestResponse = Schema.Schema.Type<
  typeof AdminCancelRequestResponseSchema
>;

export interface RequestListCursor {
  readonly createdAt: string;
  readonly id: RequestId;
}

const BASE64URL_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const ISO_UTC_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;

function isValidIsoUtcTimestamp(value: string): boolean {
  const match = ISO_UTC_TIMESTAMP_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  date.setUTCFullYear(year);
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function encodeRequestListCursor(cursor: RequestListCursor): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: cursor.createdAt,
      id: cursor.id,
    }),
    "utf8",
  ).toString("base64url");
}

export function decodeRequestListCursor(
  raw: string,
): Result<RequestListCursor, string> {
  if (!BASE64URL_CURSOR_PATTERN.test(raw)) {
    return { ok: false, error: "invalid request list cursor" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "invalid request list cursor" };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: "invalid request list cursor" };
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 2) {
    return { ok: false, error: "invalid request list cursor" };
  }
  const rawCreatedAt = parsed.createdAt;
  const rawId = parsed.id;
  if (
    typeof rawCreatedAt !== "string" ||
    !isValidIsoUtcTimestamp(rawCreatedAt) ||
    typeof rawId !== "string"
  ) {
    return { ok: false, error: "invalid request list cursor" };
  }
  const id = parseRequestId(rawId);
  if (!id.ok) {
    return { ok: false, error: "invalid request list cursor" };
  }
  return { ok: true, value: { createdAt: rawCreatedAt, id: id.value } };
}

function validateJsonObjectSize(
  obj: Readonly<Record<string, unknown>>,
  maxBytes: number,
  label: string,
): Result<Readonly<Record<string, unknown>>, string> {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(obj);
  } catch {
    return { ok: false, error: `${label} must be JSON-serializable` };
  }
  if (serialized === undefined) {
    return { ok: false, error: `${label} must be JSON-serializable` };
  }
  if (Buffer.byteLength(serialized, "utf8") > maxBytes) {
    return { ok: false, error: `${label} exceeds ${maxBytes} byte limit` };
  }
  return { ok: true, value: obj };
}

export type CreateRequestAssignmentCommand =
  | {
      readonly kind: "directed";
      readonly assigneeParticipantId: ParticipantId;
    }
  | {
      readonly kind: "pool";
      readonly requiredCapabilities: readonly string[];
    };

export interface CreateRequestCommand {
  readonly dependsOnRequestIds: readonly RequestId[];
  readonly _tag: "CreateRequestCommand";
  readonly conversationId: ConversationId;
  readonly assignment: CreateRequestAssignmentCommand;
  readonly assigneeParticipantId: ParticipantId | null;
  readonly claimable: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly title: string;
  readonly body: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly requiresReview: boolean;
  readonly expiresInSeconds: number;
  readonly threadRootMessageId: MessageId | null;
  readonly causationMessageId: MessageId | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface RequestPlanStep extends CreateRequestCommand {
  readonly position: number;
  readonly stepKey: string;
  readonly dependsOnStepKeys: readonly string[];
}

export interface ListRequestsQuery {
  readonly readyOnly: boolean;
  readonly _tag: "ListRequestsQuery";
  readonly role: RequestListRole;
  readonly status: RequestListStatusFilter | undefined;
  readonly conversationId: ConversationId | undefined;
  readonly matchCapabilities: boolean;
  readonly cursor: RequestListCursor | undefined;
  readonly limit: number;
}

export interface GetRequestStatusQuery {
  readonly _tag: "GetRequestStatusQuery";
  readonly requestId: RequestId;
}

export interface TransitionRequestCommand {
  readonly _tag: "TransitionRequestCommand";
  readonly requestId: RequestId;
  readonly action: RequestParticipantTransitionAction;
  readonly idempotencyKey: IdempotencyKey;
  readonly note: string | null;
  readonly responseText: string | null;
  readonly responseData: Readonly<Record<string, unknown>> | null;
  readonly expiresInSeconds: number | null;
  readonly leaseToken: number | null;
  readonly leaseSeconds: number | null;
}

export interface RenewRequestLeaseCommand {
  readonly _tag: "RenewRequestLeaseCommand";
  readonly requestId: RequestId;
  readonly leaseToken: number;
  readonly leaseSeconds: number | null;
}

export interface AdminCancelRequestCommand {
  readonly _tag: "AdminCancelRequestCommand";
  readonly requestId: RequestId;
  readonly idempotencyKey: IdempotencyKey;
  readonly reason: string | null;
}

export interface RequestSummarySnapshot {
  readonly dependsOnRequestIds: readonly RequestId[];
  readonly waitingOnRequestIds: readonly RequestId[];
  readonly ready: boolean;
  readonly id: RequestId;
  readonly conversationId: ConversationId;
  readonly requesterParticipantId: ParticipantId;
  readonly assigneeParticipantId: ParticipantId | null;
  readonly claimable: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly lease: RequestLeaseSnapshot | null;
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

export interface RequestDetailSnapshot extends RequestSummarySnapshot {
  readonly body: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export interface RequestTransitionSnapshot {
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

export interface RequestResponseSnapshot {
  readonly id: RequestResponseId;
  readonly responderParticipantId: ParticipantId;
  readonly attempt: number;
  readonly text: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
}

export interface CreatedRequestSnapshot {
  readonly request: RequestSummarySnapshot;
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly replayed: boolean;
}

export interface ListRequestsSnapshot {
  readonly requests: readonly RequestSummarySnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: RequestListCursor | null;
}

export interface RequestStatusSnapshot {
  readonly request: RequestDetailSnapshot;
  readonly transitions: readonly RequestTransitionSnapshot[];
  readonly responses: readonly RequestResponseSnapshot[];
  readonly historyTruncated: boolean;
}

export interface TransitionedRequestSnapshot {
  readonly request: RequestSummarySnapshot;
  readonly transitionSeq: number;
  readonly messageId: MessageId | null;
  readonly outboxId: OutboxId | null;
  readonly responseId: RequestResponseId | null;
  readonly claimedLeaseToken?: number | null | undefined;
  readonly claimedLeaseExpiresAt?: Date | null | undefined;
  readonly replayed: boolean;
}

export interface ClaimedRequestSnapshot {
  readonly request: RequestSummarySnapshot;
  readonly transitionSeq: number;
  readonly messageId: MessageId | null;
  readonly outboxId: OutboxId | null;
  readonly claimedLeaseToken: number;
  readonly claimedLeaseExpiresAt: Date | null;
  readonly replayed: boolean;
}

export interface RenewedRequestLeaseSnapshot {
  readonly requestId: RequestId;
  readonly leaseToken: number;
  readonly leaseExpiresAt: Date;
}

export interface AdminCancelledRequestSnapshot {
  readonly requestId: RequestId;
  readonly status: RequestStatus;
  readonly transitionSeq: number;
  readonly outboxId: OutboxId | null;
  readonly replayed: boolean;
}

export interface DueRequestRow {
  readonly workspaceId: WorkspaceId;
  readonly requestId: RequestId;
  readonly expiresAt: Date;
  readonly expiresAtCursor: string;
}

export interface RequestSweepResult {
  readonly scanned: number;
  readonly expired: number;
  readonly leaseReleased: number;
  readonly busy: number;
  readonly notDue: number;
  readonly alreadyTerminal: number;
  readonly stoppedBy: "drained" | "deadline";
}

function failInvalid(reason: string): Effect.Effect<never, InvalidInput> {
  return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
}

export function validateCreateRequestParticipants(
  requesterParticipantId: ParticipantId,
  assigneeParticipantId: ParticipantId,
): Effect.Effect<void, InvalidInput> {
  if (requesterParticipantId === assigneeParticipantId) {
    return failInvalid("assigneeParticipantId must differ from requester");
  }
  return Effect.void;
}

export function parseCreateRequestCommand(
  input: CreateRequestInput,
  requesterParticipantId?: ParticipantId,
): Effect.Effect<CreateRequestCommand, InvalidInput> {
  const conversationId = parseConversationId(input.conversationId);
  if (!conversationId.ok) {
    return failInvalid("invalid conversationId");
  }

  const claimable = input.claimable ?? false;
  let assignment: CreateRequestAssignmentCommand;
  let assigneeParticipantId: ParticipantId | null = null;
  let requiredCapabilities: readonly string[] = [];

  if (claimable) {
    if (input.assigneeParticipantId !== undefined) {
      return failInvalid(
        "assigneeParticipantId must be omitted when claimable is true",
      );
    }
    if (input.requiredCapabilities !== undefined) {
      const normalizedCaps = normalizeTags(
        input.requiredCapabilities,
        MAX_REQUEST_REQUIRED_CAPABILITIES,
        "requiredCapabilities",
      );
      if (!normalizedCaps.ok) return failInvalid(normalizedCaps.error);
      requiredCapabilities = normalizedCaps.value;
    }
    assignment = { kind: "pool", requiredCapabilities };
  } else {
    if (input.assigneeParticipantId === undefined) {
      return failInvalid(
        "assigneeParticipantId is required when claimable is false",
      );
    }
    if (
      input.requiredCapabilities !== undefined &&
      input.requiredCapabilities.length > 0
    ) {
      return failInvalid(
        "requiredCapabilities is only allowed when claimable is true",
      );
    }
    const parsedAssignee = parseParticipantId(input.assigneeParticipantId);
    if (!parsedAssignee.ok) {
      return failInvalid("invalid assigneeParticipantId");
    }
    if (
      requesterParticipantId !== undefined &&
      requesterParticipantId === parsedAssignee.value
    ) {
      return failInvalid("assigneeParticipantId must differ from requester");
    }
    assigneeParticipantId = parsedAssignee.value;
    assignment = {
      kind: "directed",
      assigneeParticipantId: parsedAssignee.value,
    };
  }

  const idempotencyKey = parseIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey.ok) {
    return failInvalid(idempotencyKey.error);
  }
  const title = input.title.trim();
  const titleLen = Array.from(title).length;
  if (titleLen < 1 || titleLen > MAX_REQUEST_TITLE_CODE_POINTS) {
    return failInvalid(
      `title must be between 1 and ${MAX_REQUEST_TITLE_CODE_POINTS} characters`,
    );
  }
  const bodyLen = Array.from(input.body).length;
  if (
    input.body.trim().length === 0 ||
    bodyLen < 1 ||
    bodyLen > MAX_REQUEST_BODY_CODE_POINTS
  ) {
    return failInvalid(
      `body must be between 1 and ${MAX_REQUEST_BODY_CODE_POINTS} characters`,
    );
  }
  const payloadInput = input.input ?? {};
  const checkedInput = validateJsonObjectSize(
    payloadInput,
    MAX_REQUEST_INPUT_BYTES,
    "input",
  );
  if (!checkedInput.ok) {
    return failInvalid(checkedInput.error);
  }
  const expiresInSeconds =
    input.expiresInSeconds ?? DEFAULT_REQUEST_TTL_SECONDS;
  if (
    !Number.isSafeInteger(expiresInSeconds) ||
    expiresInSeconds < MIN_REQUEST_TTL_SECONDS ||
    expiresInSeconds > MAX_REQUEST_TTL_SECONDS
  ) {
    return failInvalid(
      `expiresInSeconds must be between ${MIN_REQUEST_TTL_SECONDS} and ${MAX_REQUEST_TTL_SECONDS}`,
    );
  }
  let threadRootMessageId: MessageId | null = null;
  if (input.threadRootMessageId !== undefined) {
    const parsed = parseMessageId(input.threadRootMessageId);
    if (!parsed.ok) return failInvalid("invalid threadRootMessageId");
    threadRootMessageId = parsed.value;
  }
  let causationMessageId: MessageId | null = null;
  if (input.causationMessageId !== undefined) {
    const parsed = parseMessageId(input.causationMessageId);
    if (!parsed.ok) return failInvalid("invalid causationMessageId");
    causationMessageId = parsed.value;
  }
  const dependsOnRequestIds: RequestId[] = [];
  for (const value of input.dependsOnRequestIds ?? []) {
    const id = parseRequestId(value.toLowerCase());
    if (
      !id.ok ||
      dependsOnRequestIds.includes(id.value) ||
      dependsOnRequestIds.length >= 20
    )
      return failInvalid("Choose up to 20 different prerequisite requests.");
    dependsOnRequestIds.push(id.value);
  }
  return Effect.succeed({
    _tag: "CreateRequestCommand",
    dependsOnRequestIds,
    conversationId: conversationId.value,
    assignment,
    assigneeParticipantId,
    claimable,
    requiredCapabilities,
    title,
    body: input.body,
    input: checkedInput.value,
    requiresReview: input.requiresReview ?? false,
    expiresInSeconds,
    threadRootMessageId,
    causationMessageId,
    idempotencyKey: idempotencyKey.value,
  });
}

export function parseCreateRequestBatchCommand(
  input: CreateRequestBatchInput,
): Effect.Effect<readonly RequestPlanStep[], InvalidInput> {
  return Effect.gen(function* () {
    if (input.items.length < 1 || input.items.length > 20)
      return yield* failInvalid("A plan needs 1 to 20 steps.");
    const remaining = new Map<string, RequestPlanStep>();
    for (const [position, item] of input.items.entries()) {
      const { stepKey, dependsOnStepKeys = [], ttlSeconds, ...fields } = item;
      if (remaining.has(stepKey))
        return yield* failInvalid("Give each step a different key.");
      if (
        new Set(dependsOnStepKeys).size !== dependsOnStepKeys.length ||
        dependsOnStepKeys.length + (item.dependsOnRequestIds?.length ?? 0) > 20
      )
        return yield* failInvalid(
          "Choose up to 20 different prerequisites per step.",
        );
      const command = yield* parseCreateRequestCommand({
        ...fields,
        conversationId: input.conversationId,
        idempotencyKey: input.idempotencyKey,
        ...(input.threadRootMessageId === undefined
          ? {}
          : { threadRootMessageId: input.threadRootMessageId }),
        ...(ttlSeconds === undefined ? {} : { expiresInSeconds: ttlSeconds }),
      });
      remaining.set(stepKey, {
        ...command,
        position,
        stepKey,
        dependsOnStepKeys,
      });
    }
    for (const step of remaining.values()) {
      if (step.dependsOnStepKeys.some((key) => !remaining.has(key)))
        return yield* failInvalid(
          "A prerequisite step is missing from this plan.",
        );
    }
    const ordered: RequestPlanStep[] = [];
    while (remaining.size > 0) {
      const ready = [...remaining.values()].filter((step) =>
        step.dependsOnStepKeys.every((key) => !remaining.has(key)),
      );
      if (ready.length === 0)
        return yield* failInvalid("These steps form a cycle.");
      for (const step of ready) {
        ordered.push(step);
        remaining.delete(step.stepKey);
      }
    }
    return ordered;
  });
}

export function parseListRequestsQuery(
  input: ListRequestsInput,
): Effect.Effect<ListRequestsQuery, InvalidInput> {
  const role: RequestListRole = input.role ?? "assignee";
  let conversationId: ConversationId | undefined;
  if (input.conversationId !== undefined) {
    const parsed = parseConversationId(input.conversationId);
    if (!parsed.ok) return failInvalid("invalid conversationId");
    conversationId = parsed.value;
  }
  let cursor: RequestListCursor | undefined;
  if (input.cursor !== undefined) {
    const parsed = decodeRequestListCursor(input.cursor);
    if (!parsed.ok) return failInvalid(parsed.error);
    cursor = parsed.value;
  }
  const limit = input.limit ?? DEFAULT_REQUEST_LIST_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_REQUEST_LIST_LIMIT
  ) {
    return failInvalid(`limit must be between 1 and ${MAX_REQUEST_LIST_LIMIT}`);
  }
  return Effect.succeed({
    _tag: "ListRequestsQuery",
    readyOnly: input.readyOnly ?? false,
    role,
    status: input.status,
    conversationId,
    matchCapabilities: input.matchCapabilities ?? false,
    cursor,
    limit,
  });
}

export function parseGetRequestStatusQuery(
  input: GetRequestStatusInput,
): Effect.Effect<GetRequestStatusQuery, InvalidInput> {
  const requestId = parseRequestId(input.requestId);
  if (!requestId.ok) return failInvalid("invalid requestId");
  return Effect.succeed({
    _tag: "GetRequestStatusQuery",
    requestId: requestId.value,
  });
}

function parseTransitionIds(
  rawRequestId: string,
  rawIdempotencyKey: string,
): Result<
  { readonly requestId: RequestId; readonly idempotencyKey: IdempotencyKey },
  string
> {
  const requestId = parseRequestId(rawRequestId);
  if (!requestId.ok) return { ok: false, error: "invalid requestId" };
  const idempotencyKey = parseIdempotencyKey(rawIdempotencyKey);
  if (!idempotencyKey.ok) return { ok: false, error: idempotencyKey.error };
  return {
    ok: true,
    value: { requestId: requestId.value, idempotencyKey: idempotencyKey.value },
  };
}

function validateOptionalLeaseToken(
  raw: number | undefined,
): Result<number | null, string> {
  if (raw === undefined) return { ok: true, value: null };
  if (!Number.isSafeInteger(raw) || raw < 1 || raw > MAX_INT4) {
    return { ok: false, error: "leaseToken must be a positive integer" };
  }
  return { ok: true, value: raw };
}

function validateOptionalLeaseSeconds(
  raw: number | undefined,
): Result<number | null, string> {
  if (raw === undefined) return { ok: true, value: null };
  if (
    !Number.isSafeInteger(raw) ||
    raw < MIN_REQUEST_CLAIM_LEASE_SECONDS ||
    raw > MAX_REQUEST_CLAIM_LEASE_SECONDS
  ) {
    return {
      ok: false,
      error: `leaseSeconds must be between ${MIN_REQUEST_CLAIM_LEASE_SECONDS} and ${MAX_REQUEST_CLAIM_LEASE_SECONDS}`,
    };
  }
  return { ok: true, value: raw };
}

function validateOptionalNote(
  raw: string | undefined,
  fieldName: string,
): Result<string | null, string> {
  if (raw === undefined) return { ok: true, value: null };
  const len = Array.from(raw).length;
  if (
    raw.trim().length === 0 ||
    len < 1 ||
    len > MAX_REQUEST_NOTE_CODE_POINTS
  ) {
    return {
      ok: false,
      error: `${fieldName} must be between 1 and ${MAX_REQUEST_NOTE_CODE_POINTS} characters`,
    };
  }
  return { ok: true, value: raw };
}

function validateRequiredNote(
  raw: string,
  fieldName: string,
): Result<string, string> {
  const checked = validateOptionalNote(raw, fieldName);
  if (!checked.ok) return checked;
  if (checked.value === null) {
    return { ok: false, error: `${fieldName} is required` };
  }
  return { ok: true, value: checked.value };
}

export function parseAcceptRequestCommand(
  input: AcceptRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "accept",
    idempotencyKey: ids.value.idempotencyKey,
    note: null,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: null,
    leaseSeconds: null,
  });
}

export function parseDeclineRequestCommand(
  input: DeclineRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const note = validateOptionalNote(input.reason, "reason");
  if (!note.ok) return failInvalid(note.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "decline",
    idempotencyKey: ids.value.idempotencyKey,
    note: note.value,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: null,
    leaseSeconds: null,
  });
}

export function parseAskRequestInputCommand(
  input: AskRequestInputInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const question = validateRequiredNote(input.question, "question");
  if (!question.ok) return failInvalid(question.error);
  const leaseToken = validateOptionalLeaseToken(input.leaseToken);
  if (!leaseToken.ok) return failInvalid(leaseToken.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "ask_input",
    idempotencyKey: ids.value.idempotencyKey,
    note: question.value,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: leaseToken.value,
    leaseSeconds: null,
  });
}

export function parseProvideRequestInputCommand(
  input: ProvideRequestInputInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const answer = validateRequiredNote(input.answer, "answer");
  if (!answer.ok) return failInvalid(answer.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "provide_input",
    idempotencyKey: ids.value.idempotencyKey,
    note: answer.value,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: null,
    leaseSeconds: null,
  });
}

export function parseRespondToRequestCommand(
  input: RespondToRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const textLen = Array.from(input.text).length;
  if (
    input.text.trim().length === 0 ||
    textLen < 1 ||
    textLen > MAX_REQUEST_RESPONSE_TEXT_CODE_POINTS
  ) {
    return failInvalid(
      `text must be between 1 and ${MAX_REQUEST_RESPONSE_TEXT_CODE_POINTS} characters`,
    );
  }
  const checkedData = validateJsonObjectSize(
    input.data ?? {},
    MAX_REQUEST_RESPONSE_DATA_BYTES,
    "data",
  );
  if (!checkedData.ok) return failInvalid(checkedData.error);
  const leaseToken = validateOptionalLeaseToken(input.leaseToken);
  if (!leaseToken.ok) return failInvalid(leaseToken.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "respond",
    idempotencyKey: ids.value.idempotencyKey,
    note: null,
    responseText: input.text,
    responseData: checkedData.value,
    expiresInSeconds: null,
    leaseToken: leaseToken.value,
    leaseSeconds: null,
  });
}

export function parseCompleteRequestCommand(
  input: CompleteRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const note = validateOptionalNote(input.note, "note");
  if (!note.ok) return failInvalid(note.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "complete",
    idempotencyKey: ids.value.idempotencyKey,
    note: note.value,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: null,
    leaseSeconds: null,
  });
}

export function parseReturnRequestCommand(
  input: ReturnRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const feedback = validateRequiredNote(input.feedback, "feedback");
  if (!feedback.ok) return failInvalid(feedback.error);
  const expiresInSeconds = input.expiresInSeconds ?? null;
  if (
    expiresInSeconds !== null &&
    (!Number.isSafeInteger(expiresInSeconds) ||
      expiresInSeconds < MIN_REQUEST_TTL_SECONDS ||
      expiresInSeconds > MAX_REQUEST_TTL_SECONDS)
  ) {
    return failInvalid(
      `expiresInSeconds must be between ${MIN_REQUEST_TTL_SECONDS} and ${MAX_REQUEST_TTL_SECONDS}`,
    );
  }
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "return",
    idempotencyKey: ids.value.idempotencyKey,
    note: feedback.value,
    responseText: null,
    responseData: null,
    expiresInSeconds,
    leaseToken: null,
    leaseSeconds: null,
  });
}

export function parseFailRequestCommand(
  input: FailRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const reason = validateOptionalNote(input.reason, "reason");
  if (!reason.ok) return failInvalid(reason.error);
  const leaseToken = validateOptionalLeaseToken(input.leaseToken);
  if (!leaseToken.ok) return failInvalid(leaseToken.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "fail",
    idempotencyKey: ids.value.idempotencyKey,
    note: reason.value,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: leaseToken.value,
    leaseSeconds: null,
  });
}

export function parseCancelRequestCommand(
  input: CancelRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const reason = validateOptionalNote(input.reason, "reason");
  if (!reason.ok) return failInvalid(reason.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "cancel",
    idempotencyKey: ids.value.idempotencyKey,
    note: reason.value,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: null,
    leaseSeconds: null,
  });
}

export function parseClaimRequestCommand(
  input: ClaimRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const leaseSeconds = validateOptionalLeaseSeconds(input.leaseSeconds);
  if (!leaseSeconds.ok) return failInvalid(leaseSeconds.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "claim",
    idempotencyKey: ids.value.idempotencyKey,
    note: null,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: null,
    leaseSeconds: leaseSeconds.value,
  });
}

export function parseRenewRequestLeaseCommand(
  input: RenewRequestLeaseInput,
): Effect.Effect<RenewRequestLeaseCommand, InvalidInput> {
  const requestId = parseRequestId(input.requestId);
  if (!requestId.ok) return failInvalid("invalid requestId");
  const leaseToken = validateOptionalLeaseToken(input.leaseToken);
  if (!leaseToken.ok || leaseToken.value === null) {
    return failInvalid("leaseToken must be a positive integer");
  }
  const leaseSeconds = validateOptionalLeaseSeconds(input.leaseSeconds);
  if (!leaseSeconds.ok) return failInvalid(leaseSeconds.error);
  return Effect.succeed({
    _tag: "RenewRequestLeaseCommand",
    requestId: requestId.value,
    leaseToken: leaseToken.value,
    leaseSeconds: leaseSeconds.value,
  });
}

export function parseReleaseRequestCommand(
  input: ReleaseRequestInput,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const leaseToken = validateOptionalLeaseToken(input.leaseToken);
  if (!leaseToken.ok || leaseToken.value === null) {
    return failInvalid("leaseToken must be a positive integer");
  }
  const reason = validateOptionalNote(input.reason, "reason");
  if (!reason.ok) return failInvalid(reason.error);
  return Effect.succeed({
    _tag: "TransitionRequestCommand",
    requestId: ids.value.requestId,
    action: "release",
    idempotencyKey: ids.value.idempotencyKey,
    note: reason.value,
    responseText: null,
    responseData: null,
    expiresInSeconds: null,
    leaseToken: leaseToken.value,
    leaseSeconds: null,
  });
}

export function parseAdminCancelRequestCommand(
  input: AdminCancelRequestInput,
): Effect.Effect<AdminCancelRequestCommand, InvalidInput> {
  const ids = parseTransitionIds(input.requestId, input.idempotencyKey);
  if (!ids.ok) return failInvalid(ids.error);
  const reason = validateOptionalNote(input.reason, "reason");
  if (!reason.ok) return failInvalid(reason.error);
  return Effect.succeed({
    _tag: "AdminCancelRequestCommand",
    requestId: ids.value.requestId,
    idempotencyKey: ids.value.idempotencyKey,
    reason: reason.value,
  });
}

export function toRequestSummaryWireRecord(
  summary: RequestSummarySnapshot,
  now: Date,
): RequestSummaryWire {
  return {
    id: summary.id,
    ready: summary.ready,
    dependsOnRequestIds: summary.dependsOnRequestIds,
    waitingOnRequestIds: summary.waitingOnRequestIds,
    conversationId: summary.conversationId,
    requesterParticipantId: summary.requesterParticipantId,
    assigneeParticipantId: summary.assigneeParticipantId,
    claimable: summary.claimable,
    requiredCapabilities: [...summary.requiredCapabilities],
    lease:
      summary.lease === null
        ? null
        : {
            token: summary.lease.token,
            expiresAt:
              summary.lease.expiresAt === null
                ? null
                : summary.lease.expiresAt.toISOString(),
          },
    title: summary.title,
    status: summary.status,
    awaiting: summary.awaiting,
    requiresReview: summary.requiresReview,
    expiresAt: summary.expiresAt.toISOString(),
    overdue: isRequestOverdue(summary.status, summary.expiresAt, now),
    createdAt: summary.createdAt.toISOString(),
    updatedAt: summary.updatedAt.toISOString(),
    terminalAt:
      summary.terminalAt === null ? null : summary.terminalAt.toISOString(),
    correlationId: summary.correlationId,
    transitionCount: summary.transitionCount,
  };
}

export function toRequestDetailWireRecord(
  detail: RequestDetailSnapshot,
  now: Date,
): RequestDetailWire {
  return {
    ...toRequestSummaryWireRecord(detail, now),
    body: detail.body,
    input: detail.input,
  };
}

export function toCreateRequestWireRecord(
  created: CreatedRequestSnapshot,
  now: Date,
): CreateRequestResponse {
  return {
    request: toRequestSummaryWireRecord(created.request, now),
    messageId: created.messageId,
    sequence: created.sequence.toString(),
    replayed: created.replayed,
  };
}

export function toListRequestsWireRecord(
  list: ListRequestsSnapshot,
  now: Date,
): ListRequestsResponse {
  return {
    requests: list.requests.map((item) =>
      toRequestSummaryWireRecord(item, now),
    ),
    hasMore: list.hasMore,
    nextCursor:
      list.nextCursor === null
        ? null
        : encodeRequestListCursor(list.nextCursor),
  };
}

export function toGetRequestStatusWireRecord(
  snapshot: RequestStatusSnapshot,
  now: Date,
): GetRequestStatusResponse {
  return {
    request: toRequestDetailWireRecord(snapshot.request, now),
    transitions: snapshot.transitions.map((tr) => ({
      id: tr.id,
      seq: tr.seq,
      action: tr.action,
      fromStatus: tr.fromStatus,
      toStatus: tr.toStatus,
      awaitingAfter: tr.awaitingAfter,
      actorKind: tr.actorKind,
      actorParticipantId: tr.actorParticipantId,
      viaAdmin: tr.viaAdmin,
      expiryTrigger: tr.expiryTrigger,
      leaseToken: tr.leaseToken,
      messageId: tr.messageId,
      responseId: tr.responseId,
      note: tr.note,
      occurredAt: tr.occurredAt.toISOString(),
    })),
    responses: snapshot.responses.map((resp) => ({
      id: resp.id,
      responderParticipantId: resp.responderParticipantId,
      attempt: resp.attempt,
      text: resp.text,
      data: resp.data,
      createdAt: resp.createdAt.toISOString(),
    })),
    historyTruncated: snapshot.historyTruncated,
  };
}

export function toTransitionRequestWireRecord(
  transitioned: TransitionedRequestSnapshot,
  now: Date,
): TransitionRequestResponse {
  return {
    request: toRequestSummaryWireRecord(transitioned.request, now),
    transitionSeq: transitioned.transitionSeq,
    messageId: transitioned.messageId,
    responseId: transitioned.responseId,
    replayed: transitioned.replayed,
  };
}

export function toClaimRequestWireRecord(
  claimed: ClaimedRequestSnapshot,
  now: Date,
): ClaimRequestResponse {
  return {
    request: toRequestSummaryWireRecord(claimed.request, now),
    transitionSeq: claimed.transitionSeq,
    messageId: claimed.messageId,
    claimedLeaseToken: claimed.claimedLeaseToken,
    claimedLeaseExpiresAt:
      claimed.claimedLeaseExpiresAt === null
        ? null
        : claimed.claimedLeaseExpiresAt.toISOString(),
    replayed: claimed.replayed,
  };
}

export function toRenewRequestLeaseWireRecord(
  renewed: RenewedRequestLeaseSnapshot,
): RenewRequestLeaseResponse {
  return {
    requestId: renewed.requestId,
    leaseToken: renewed.leaseToken,
    leaseExpiresAt: renewed.leaseExpiresAt.toISOString(),
  };
}

export function toAdminCancelRequestWireRecord(
  cancelled: AdminCancelledRequestSnapshot,
): AdminCancelRequestResponse {
  return {
    requestId: cancelled.requestId,
    status: cancelled.status,
    transitionSeq: cancelled.transitionSeq,
    replayed: cancelled.replayed,
  };
}
