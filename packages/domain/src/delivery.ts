import {
  parseConnectionId,
  parseDeliveryId,
  parseOutboxId,
  parseWorkspaceId,
  type ConnectionId,
  type ConversationId,
  type DeliveryId,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type WorkspaceId,
} from "@nech/auth";
import { Brand, Data, Effect, Schema } from "effect";
import type { ConnectionUnavailable } from "./connections";
import type { DestinationRejectionReason } from "./egress";
import {
  Conflict,
  parseLabelFilter,
  type ThreadLabel,
  ConversationMessageSchema,
  DeliveryMessageSchema,
  Forbidden,
  InvalidInput,
  parseGroupFilter,
  IsoUtcTimestampSchema,
  MAX_BIGINT_SEQUENCE,
  MAX_INT4,
  NonNegativeSequenceStringSchema,
  OutputEncodingFailure,
  SearchConversationKindSchema,
  SequenceStringSchema,
  StorageUnavailable,
  toConversationMessageWireRecord,
  toDeliveryMessageWireRecord,
  Unauthenticated,
  UuidStringSchema,
  type ConversationMessageSnapshot,
  type DeliveryMessageSnapshot,
  type SearchConversationKind,
} from "./messaging";

export const DELIVERY_TASK_MAX_DURATION_SECONDS = 60;
export const DELIVERY_CLAIM_CUTOFF_MS = 35_000;
export const DELIVERY_COMPLETE_RESERVE_MS = 7_000;
export const DELIVERY_MIN_RETRY_DELAY_MS = 15_000;
export const DELIVERY_MAX_RETRY_DELAY_MS = 900_000;
export const DELIVERY_MAX_ATTEMPTS = 8;
export const DEFAULT_INBOX_POLL_LIMIT = 50;
export const MAX_INBOX_POLL_LIMIT = 100;
export const DEFAULT_DELIVERY_LIST_LIMIT = 50;
export const MAX_DELIVERY_LIST_LIMIT = 100;
export const MAX_DELIVERY_REDRIVE_BATCH_LIMIT = 50;

export const DeliveryStatusValues = [
  "pending",
  "leased",
  "sent",
  "dead_letter",
] as const;
export type DeliveryStatus = (typeof DeliveryStatusValues)[number];

export const DeliveryTransientCodes = [
  "HTTP_408",
  "HTTP_429",
  "HTTP_5XX",
  "DNS_FAILURE",
  "TIMEOUT",
  "TRANSPORT_ERROR",
] as const;
export type DeliveryTransientCode = (typeof DeliveryTransientCodes)[number];

export const DeliveryTerminalCodes = [
  "HTTP_4XX",
  "HTTP_UNEXPECTED_STATUS",
  "REDIRECT_REFUSED",
  "DESTINATION_SYNTAX",
  "DESTINATION_ADDRESS",
  "RESPONSE_TOO_LARGE",
  "MISSING_SIGNING_SECRET",
  "SECRET_UNREADABLE",
  "TARGET_REVOKED",
  "MAX_ATTEMPTS",
  "TTL_EXPIRED",
] as const;
export type DeliveryTerminalCode = (typeof DeliveryTerminalCodes)[number];

export type DeliveryCompletionTerminalCode = Exclude<
  DeliveryTerminalCode,
  "MAX_ATTEMPTS" | "TTL_EXPIRED"
>;

export const DeliveryFailureCodeValues = [
  ...DeliveryTransientCodes,
  ...DeliveryTerminalCodes,
  "LEASE_EXPIRED",
] as const;
export type DeliveryFailureCode = (typeof DeliveryFailureCodeValues)[number];

export type DeliveryAttemptOutcome =
  | { readonly _tag: "HttpResponse"; readonly status: number }
  | { readonly _tag: "RedirectRefused"; readonly status: number }
  | {
      readonly _tag: "DestinationRejected";
      readonly reason: DestinationRejectionReason;
    }
  | {
      readonly _tag: "DnsFailure";
      readonly phase: "lookup" | "timeout" | "empty";
    }
  | { readonly _tag: "Timeout"; readonly phase: "socket" | "total" }
  | { readonly _tag: "TransportError" }
  | { readonly _tag: "ResponseBodyTooLarge" }
  | { readonly _tag: "MissingSigningSecret" }
  | { readonly _tag: "SecretUnreadable" }
  | { readonly _tag: "TargetRevoked" };

export type AttemptVerdict =
  | { readonly kind: "sent"; readonly httpStatus: number }
  | {
      readonly kind: "transient";
      readonly code: DeliveryTransientCode;
      readonly httpStatus: number | null;
    }
  | {
      readonly kind: "terminal";
      readonly code: DeliveryCompletionTerminalCode;
      readonly httpStatus: number | null;
    };

export function classifyAttemptOutcome(
  outcome: DeliveryAttemptOutcome,
): AttemptVerdict {
  switch (outcome._tag) {
    case "HttpResponse": {
      const status = outcome.status;
      if (status >= 200 && status <= 299) {
        return { kind: "sent", httpStatus: status };
      }
      if (status === 408) {
        return { kind: "transient", code: "HTTP_408", httpStatus: status };
      }
      if (status === 429) {
        return { kind: "transient", code: "HTTP_429", httpStatus: status };
      }
      if (status >= 500 && status <= 599) {
        return { kind: "transient", code: "HTTP_5XX", httpStatus: status };
      }
      if (status >= 400 && status <= 499) {
        return { kind: "terminal", code: "HTTP_4XX", httpStatus: status };
      }
      return {
        kind: "terminal",
        code: "HTTP_UNEXPECTED_STATUS",
        httpStatus: status >= 100 && status <= 599 ? status : null,
      };
    }
    case "RedirectRefused":
      return {
        kind: "terminal",
        code: "REDIRECT_REFUSED",
        httpStatus:
          outcome.status >= 100 && outcome.status <= 599
            ? outcome.status
            : null,
      };
    case "DestinationRejected": {
      switch (outcome.reason) {
        case "syntax":
          return {
            kind: "terminal",
            code: "DESTINATION_SYNTAX",
            httpStatus: null,
          };
        case "address":
          return {
            kind: "terminal",
            code: "DESTINATION_ADDRESS",
            httpStatus: null,
          };
        default: {
          const unhandledReason: never = outcome.reason;
          return unhandledReason;
        }
      }
    }
    case "DnsFailure":
      return { kind: "transient", code: "DNS_FAILURE", httpStatus: null };
    case "Timeout":
      return { kind: "transient", code: "TIMEOUT", httpStatus: null };
    case "TransportError":
      return { kind: "transient", code: "TRANSPORT_ERROR", httpStatus: null };
    case "ResponseBodyTooLarge":
      return {
        kind: "terminal",
        code: "RESPONSE_TOO_LARGE",
        httpStatus: null,
      };
    case "MissingSigningSecret":
      return {
        kind: "terminal",
        code: "MISSING_SIGNING_SECRET",
        httpStatus: null,
      };
    case "SecretUnreadable":
      return { kind: "terminal", code: "SECRET_UNREADABLE", httpStatus: null };
    case "TargetRevoked":
      return { kind: "terminal", code: "TARGET_REVOKED", httpStatus: null };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function computeRetryDelayMs(
  attemptNumber: number,
  random: number,
): number {
  const safeAttempt = Number.isFinite(attemptNumber)
    ? Math.max(1, Math.floor(attemptNumber))
    : 1;
  const clampedRandom = Number.isFinite(random)
    ? Math.min(1, Math.max(0, random))
    : 0.5;
  const exponent = Math.min(safeAttempt - 1, 10);
  const base = Math.min(
    DELIVERY_MAX_RETRY_DELAY_MS,
    DELIVERY_MIN_RETRY_DELAY_MS * 2 ** exponent,
  );
  const jittered = Math.round(base * (0.75 + 0.5 * clampedRandom));
  return Math.min(
    DELIVERY_MAX_RETRY_DELAY_MS,
    Math.max(DELIVERY_MIN_RETRY_DELAY_MS, jittered),
  );
}

export const DeliveryJobSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  outboxId: UuidStringSchema,
});

export type DeliveryJobInput = Schema.Schema.Type<typeof DeliveryJobSchema>;

export interface DeliveryJobCommand {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
}

export type DeliveryStopReason = "drained" | "deadline" | "busy";

export interface DeliveryJobResult {
  readonly workspaceId: string;
  readonly outboxId: string;
  readonly targets: number;
  readonly attempted: number;
  readonly sent: number;
  readonly retrying: number;
  readonly deadLettered: number;
  readonly staleLease: number;
  readonly stoppedBy: DeliveryStopReason;
}

export interface DeliverySweepResult {
  readonly scanned: number;
  readonly processed: number;
  readonly sent: number;
  readonly retrying: number;
  readonly deadLettered: number;
  readonly staleLease: number;
  readonly stoppedBy: "drained" | "deadline";
}

export class OutboxUnavailable extends Data.TaggedError("OutboxUnavailable")<{
  readonly reason: string;
}> {}

export class DeliveryUnavailable extends Data.TaggedError(
  "DeliveryUnavailable",
)<{
  readonly reason: string;
}> {}

export type DeliveryJobFailure =
  InvalidInput | Forbidden | OutboxUnavailable | StorageUnavailable;

export type DeliveryAdminDomainFailure =
  | Unauthenticated
  | InvalidInput
  | Forbidden
  | DeliveryUnavailable
  | ConnectionUnavailable
  | Conflict
  | StorageUnavailable
  | OutputEncodingFailure;

export function parseDeliveryJobCommand(
  input: DeliveryJobInput,
): Effect.Effect<DeliveryJobCommand, InvalidInput> {
  const parsedWorkspace = parseWorkspaceId(input.workspaceId);
  const parsedOutbox = parseOutboxId(input.outboxId);
  if (!parsedWorkspace.ok || !parsedOutbox.ok) {
    return Effect.fail(
      new InvalidInput({
        reason: "invalid DeliveryJob identifiers",
        issues: ["invalid DeliveryJob identifiers"],
      }),
    );
  }
  return Effect.succeed({
    workspaceId: parsedWorkspace.value,
    outboxId: parsedOutbox.value,
  });
}

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

export const DeliveryStatusSchema = Schema.Literals([...DeliveryStatusValues]);
export const DeliveryFailureCodeSchema = Schema.Literals([
  ...DeliveryFailureCodeValues,
]);
export const DeliveryTerminalCodeSchema = Schema.Literals([
  ...DeliveryTerminalCodes,
]);

export const MessageAppendedWebhookConversationSchema = Schema.Struct({
  id: UuidStringSchema,
  kind: SearchConversationKindSchema,
  channelSlug: Schema.NullOr(Schema.String),
  channelName: Schema.NullOr(Schema.String),
});

export const MessageAppendedWebhookSchema = Schema.Struct({
  type: Schema.Literal("message.appended"),
  timestamp: IsoUtcTimestampSchema,
  data: Schema.Struct({
    workspaceId: UuidStringSchema,
    deliveryId: UuidStringSchema,
    connectionId: UuidStringSchema,
    recipientParticipantId: UuidStringSchema,
    conversation: MessageAppendedWebhookConversationSchema,
    message: DeliveryMessageSchema,
  }),
});

export type MessageAppendedWebhookPayload = Schema.Schema.Type<
  typeof MessageAppendedWebhookSchema
>;

export interface MessageAppendedWebhookSnapshot {
  readonly workspaceId: WorkspaceId;
  readonly deliveryId: DeliveryId;
  readonly connectionId: ConnectionId;
  readonly recipientParticipantId: ParticipantId;
  readonly conversation: {
    readonly id: ConversationId;
    readonly kind: SearchConversationKind;
    readonly channelSlug: string | null;
    readonly channelName: string | null;
  };
  readonly message: DeliveryMessageSnapshot;
}

export function toMessageAppendedWebhookPayload(
  snapshot: MessageAppendedWebhookSnapshot,
): MessageAppendedWebhookPayload {
  const wireMessage = toDeliveryMessageWireRecord(snapshot.message);
  return {
    type: "message.appended",
    timestamp: wireMessage.postedAt,
    data: {
      workspaceId: snapshot.workspaceId,
      deliveryId: snapshot.deliveryId,
      connectionId: snapshot.connectionId,
      recipientParticipantId: snapshot.recipientParticipantId,
      conversation: {
        id: snapshot.conversation.id,
        kind: snapshot.conversation.kind,
        channelSlug: snapshot.conversation.channelSlug,
        channelName: snapshot.conversation.channelName,
      },
      message: wireMessage,
    },
  };
}

export const DeliveryPayloadModeSchema = Schema.Literals(["full", "pointer"]);
export type DeliveryPayloadMode = Schema.Schema.Type<
  typeof DeliveryPayloadModeSchema
>;

export interface PointerWakeRow {
  readonly deliveryId: DeliveryId;
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly threadRootMessageId: MessageId | null;
  readonly postedAt: Date;
}
export interface PointerDeliveryRecord extends Omit<
  PointerWakeRow,
  "sequence" | "postedAt"
> {
  readonly sequence: string;
  readonly postedAt: string;
}
export const PointerWakeWebhookSchema = Schema.Struct({
  event: Schema.Literal("message.appended"),
  deliveryId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  conversationId: UuidStringSchema,
  messageId: UuidStringSchema,
  sequence: SequenceStringSchema,
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  postedAt: IsoUtcTimestampSchema,
});
export type PointerWakeWebhook = Schema.Schema.Type<
  typeof PointerWakeWebhookSchema
>;
export type PointerWakeBody = string & Brand.Brand<"PointerWakeBody">;
const pointerBody = Brand.nominal<PointerWakeBody>();

export function toPointerDeliveryRecord(
  row: PointerWakeRow,
): PointerDeliveryRecord {
  return {
    deliveryId: row.deliveryId,
    workspaceId: row.workspaceId,
    conversationId: row.conversationId,
    messageId: row.messageId,
    sequence: row.sequence.toString(),
    threadRootMessageId: row.threadRootMessageId,
    postedAt: row.postedAt.toISOString(),
  };
}
export function toPointerWakeWebhookPayload(
  record: PointerDeliveryRecord,
): PointerWakeWebhook {
  return { event: "message.appended", ...record };
}
export function encodePointerBody(
  payload: PointerWakeWebhook,
): PointerWakeBody {
  return pointerBody(
    JSON.stringify(Schema.decodeUnknownSync(PointerWakeWebhookSchema)(payload)),
  );
}

export const InboxFilterSchema = Schema.Struct({
  groupPrefix: Schema.optionalKey(Schema.String),
  label: Schema.optionalKey(Schema.String),
  afterCursor: Schema.optionalKey(NonNegativeSequenceStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_INBOX_POLL_LIMIT),
    ),
  ),
  unreadOnly: Schema.optionalKey(Schema.Boolean),
});

export const InboxPollInputSchema = Schema.Struct({
  ...InboxFilterSchema.fields,
  snoozedOnly: Schema.optionalKey(Schema.Boolean),
});

export type InboxPollInput = Schema.Schema.Type<typeof InboxPollInputSchema>;

export interface InboxPollQuery {
  readonly groupPrefix?: string | undefined;
  readonly snoozedOnly?: boolean;
  readonly label?: ThreadLabel;
  readonly wait?: {
    readonly startAtLatest: boolean;
    readonly conversationId?: ConversationId | undefined;
    readonly threadRootMessageId?: MessageId | undefined;
  };
  readonly afterCursor: bigint;
  readonly limit: number;
  readonly unreadOnly: boolean;
}

export const InboxItemSchema = Schema.Struct({
  inboxCursor: NonNegativeSequenceStringSchema,
  readAt: Schema.NullOr(IsoUtcTimestampSchema),
  conversationKind: SearchConversationKindSchema,
  channelSlug: Schema.NullOr(Schema.String),
  channelName: Schema.NullOr(Schema.String),
  message: ConversationMessageSchema,
});

export type InboxItemWire = Schema.Schema.Type<typeof InboxItemSchema>;

export const InboxPollResponseSchema = Schema.Struct({
  items: Schema.Array(InboxItemSchema),
  hasMore: Schema.Boolean,
  nextCursor: NonNegativeSequenceStringSchema,
});

export type InboxPollResponse = Schema.Schema.Type<
  typeof InboxPollResponseSchema
>;

export interface InboxItemSnapshot {
  readonly inboxCursor: bigint;
  readonly readAt: Date | null;
  readonly conversationKind: SearchConversationKind;
  readonly channelSlug: string | null;
  readonly channelName: string | null;
  readonly message: ConversationMessageSnapshot;
}

export interface InboxPollSnapshot {
  readonly recheckAfterMs?: number;
  readonly items: readonly InboxItemSnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: bigint;
}

export function parseInboxPollQuery(
  input: InboxPollInput,
): Effect.Effect<InboxPollQuery, InvalidInput> {
  const groupPrefix = parseGroupFilter(input.groupPrefix);
  if (groupPrefix instanceof InvalidInput) return Effect.fail(groupPrefix);
  let afterCursor = 0n;
  if (input.afterCursor !== undefined) {
    if (!/^(?:0|[1-9]\d*)$/.test(input.afterCursor)) {
      return Effect.fail(
        new InvalidInput({
          reason: "afterCursor must be a non-negative 64-bit integer string",
          issues: ["afterCursor must be a non-negative 64-bit integer string"],
        }),
      );
    }
    const parsed = BigInt(input.afterCursor);
    if (parsed < 0n || parsed > MAX_BIGINT_SEQUENCE) {
      return Effect.fail(
        new InvalidInput({
          reason: "afterCursor exceeds 64-bit signed integer range",
          issues: ["afterCursor exceeds 64-bit signed integer range"],
        }),
      );
    }
    afterCursor = parsed;
  }
  const limit = input.limit ?? DEFAULT_INBOX_POLL_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_INBOX_POLL_LIMIT
  ) {
    return Effect.fail(
      new InvalidInput({
        reason: `limit must be between 1 and ${String(MAX_INBOX_POLL_LIMIT)}`,
        issues: [`limit must be between 1 and ${String(MAX_INBOX_POLL_LIMIT)}`],
      }),
    );
  }
  const label = parseLabelFilter(input.label);
  if (label instanceof InvalidInput) return Effect.fail(label);
  return Effect.succeed({
    ...(label ? { label } : {}),
    ...(groupPrefix !== undefined ? { groupPrefix } : {}),
    afterCursor,
    limit,
    ...(input.snoozedOnly ? { snoozedOnly: true } : {}),
    unreadOnly: input.unreadOnly ?? false,
  });
}

export function toInboxPollWireRecord(
  snapshot: InboxPollSnapshot,
): InboxPollResponse {
  return {
    items: snapshot.items.map((item) => ({
      inboxCursor: item.inboxCursor.toString(),
      readAt: item.readAt === null ? null : item.readAt.toISOString(),
      conversationKind: item.conversationKind,
      channelSlug: item.channelSlug,
      channelName: item.channelName,
      message: toConversationMessageWireRecord(item.message),
    })),
    hasMore: snapshot.hasMore,
    nextCursor: snapshot.nextCursor.toString(),
  };
}

export const ListDeliveriesInputSchema = Schema.Struct({
  status: Schema.optionalKey(DeliveryStatusSchema),
  connectionId: Schema.optionalKey(UuidStringSchema),
  beforeDeliveryId: Schema.optionalKey(UuidStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_DELIVERY_LIST_LIMIT),
    ),
  ),
});

export type ListDeliveriesInput = Schema.Schema.Type<
  typeof ListDeliveriesInputSchema
>;

export interface ListDeliveriesQuery {
  readonly status?: DeliveryStatus | undefined;
  readonly connectionId?: ConnectionId | undefined;
  readonly beforeDeliveryId?: DeliveryId | undefined;
  readonly limit: number;
}

export const DeliverySummaryWireSchema = Schema.Struct({
  id: UuidStringSchema,
  connectionId: UuidStringSchema,
  recipientParticipantId: UuidStringSchema,
  outboxId: UuidStringSchema,
  messageId: UuidStringSchema,
  conversationId: UuidStringSchema,
  status: DeliveryStatusSchema,
  attempts: NonNegativeIntSchema,
  redriveGeneration: NonNegativeIntSchema,
  nextAttemptAt: IsoUtcTimestampSchema,
  expiresAt: IsoUtcTimestampSchema,
  lastFailureCode: Schema.NullOr(DeliveryFailureCodeSchema),
  deadLetterReason: Schema.NullOr(DeliveryTerminalCodeSchema),
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
});

export type DeliverySummaryWire = Schema.Schema.Type<
  typeof DeliverySummaryWireSchema
>;

export const ListDeliveriesResponseSchema = Schema.Struct({
  items: Schema.Array(DeliverySummaryWireSchema),
  hasMore: Schema.Boolean,
  nextBeforeDeliveryId: Schema.NullOr(UuidStringSchema),
});

export type ListDeliveriesResponse = Schema.Schema.Type<
  typeof ListDeliveriesResponseSchema
>;

export interface DeliverySummarySnapshot {
  readonly id: DeliveryId;
  readonly connectionId: ConnectionId;
  readonly recipientParticipantId: ParticipantId;
  readonly outboxId: OutboxId;
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly redriveGeneration: number;
  readonly nextAttemptAt: Date;
  readonly expiresAt: Date;
  readonly lastFailureCode: DeliveryFailureCode | null;
  readonly deadLetterReason: DeliveryTerminalCode | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ListDeliveriesSnapshot {
  readonly items: readonly DeliverySummarySnapshot[];
  readonly hasMore: boolean;
  readonly nextBeforeDeliveryId: DeliveryId | null;
}

export function parseListDeliveriesQuery(
  input: ListDeliveriesInput,
): Effect.Effect<ListDeliveriesQuery, InvalidInput> {
  const issues: string[] = [];
  let connectionId: ConnectionId | undefined;
  if (input.connectionId !== undefined) {
    const parsed = parseConnectionId(input.connectionId);
    if (!parsed.ok) issues.push("invalid connectionId");
    else connectionId = parsed.value;
  }
  let beforeDeliveryId: DeliveryId | undefined;
  if (input.beforeDeliveryId !== undefined) {
    const parsed = parseDeliveryId(input.beforeDeliveryId);
    if (!parsed.ok) issues.push("invalid beforeDeliveryId");
    else beforeDeliveryId = parsed.value;
  }
  const limit = input.limit ?? DEFAULT_DELIVERY_LIST_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_DELIVERY_LIST_LIMIT
  ) {
    issues.push(
      `limit must be between 1 and ${String(MAX_DELIVERY_LIST_LIMIT)}`,
    );
  }
  if (issues.length > 0) {
    return Effect.fail(
      new InvalidInput({
        reason: issues[0] ?? "invalid deliveries query",
        issues,
      }),
    );
  }
  return Effect.succeed({
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(connectionId !== undefined ? { connectionId } : {}),
    ...(beforeDeliveryId !== undefined ? { beforeDeliveryId } : {}),
    limit,
  });
}

export function toListDeliveriesWireRecord(
  snapshot: ListDeliveriesSnapshot,
): ListDeliveriesResponse {
  return {
    items: snapshot.items.map((item) => ({
      id: item.id,
      connectionId: item.connectionId,
      recipientParticipantId: item.recipientParticipantId,
      outboxId: item.outboxId,
      messageId: item.messageId,
      conversationId: item.conversationId,
      status: item.status,
      attempts: item.attempts,
      redriveGeneration: item.redriveGeneration,
      nextAttemptAt: item.nextAttemptAt.toISOString(),
      expiresAt: item.expiresAt.toISOString(),
      lastFailureCode: item.lastFailureCode,
      deadLetterReason: item.deadLetterReason,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    })),
    hasMore: snapshot.hasMore,
    nextBeforeDeliveryId: snapshot.nextBeforeDeliveryId,
  };
}

export const RedriveSingleDeliveryInputSchema = Schema.Struct({
  mode: Schema.Literal("single"),
  deliveryId: UuidStringSchema,
});

export const RedriveBatchDeliveriesInputSchema = Schema.Struct({
  mode: Schema.Literal("batch"),
  connectionId: UuidStringSchema,
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_DELIVERY_REDRIVE_BATCH_LIMIT),
    ),
  ),
});

export const RedriveDeliveriesInputSchema = Schema.Union([
  RedriveSingleDeliveryInputSchema,
  RedriveBatchDeliveriesInputSchema,
]);

export type RedriveDeliveriesInput = Schema.Schema.Type<
  typeof RedriveDeliveriesInputSchema
>;

export type RedriveDeliveriesCommand =
  | { readonly mode: "single"; readonly deliveryId: DeliveryId }
  | {
      readonly mode: "batch";
      readonly connectionId: ConnectionId;
      readonly limit: number;
    };

export const RedrivenDeliveryWireSchema = Schema.Struct({
  deliveryId: UuidStringSchema,
  expiresAt: IsoUtcTimestampSchema,
  redriveGeneration: NonNegativeIntSchema,
});

export const RedriveDeliveriesResponseSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  redriven: Schema.Array(RedrivenDeliveryWireSchema),
  skippedInactive: NonNegativeIntSchema,
  hasMore: Schema.Boolean,
});

export type RedriveDeliveriesResponse = Schema.Schema.Type<
  typeof RedriveDeliveriesResponseSchema
>;

export interface RedrivenDeliverySnapshot {
  readonly deliveryId: DeliveryId;
  readonly outboxId: OutboxId;
  readonly expiresAt: Date;
  readonly redriveGeneration: number;
}

export interface RedriveDeliveriesSnapshot {
  readonly connectionId: ConnectionId;
  readonly redriven: readonly RedrivenDeliverySnapshot[];
  readonly skippedInactive: number;
  readonly hasMore: boolean;
}

export function parseRedriveDeliveriesCommand(
  input: RedriveDeliveriesInput,
): Effect.Effect<RedriveDeliveriesCommand, InvalidInput> {
  switch (input.mode) {
    case "single": {
      const parsed = parseDeliveryId(input.deliveryId);
      if (!parsed.ok) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid deliveryId",
            issues: ["invalid deliveryId"],
          }),
        );
      }
      return Effect.succeed({ mode: "single", deliveryId: parsed.value });
    }
    case "batch": {
      const parsed = parseConnectionId(input.connectionId);
      if (!parsed.ok) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid connectionId",
            issues: ["invalid connectionId"],
          }),
        );
      }
      const limit = input.limit ?? MAX_DELIVERY_REDRIVE_BATCH_LIMIT;
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MAX_DELIVERY_REDRIVE_BATCH_LIMIT
      ) {
        return Effect.fail(
          new InvalidInput({
            reason: `limit must be between 1 and ${String(MAX_DELIVERY_REDRIVE_BATCH_LIMIT)}`,
            issues: [
              `limit must be between 1 and ${String(MAX_DELIVERY_REDRIVE_BATCH_LIMIT)}`,
            ],
          }),
        );
      }
      return Effect.succeed({
        mode: "batch",
        connectionId: parsed.value,
        limit,
      });
    }
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }
}

export function toRedriveDeliveriesWireRecord(
  snapshot: RedriveDeliveriesSnapshot,
): RedriveDeliveriesResponse {
  return {
    connectionId: snapshot.connectionId,
    redriven: snapshot.redriven.map((item) => ({
      deliveryId: item.deliveryId,
      expiresAt: item.expiresAt.toISOString(),
      redriveGeneration: item.redriveGeneration,
    })),
    skippedInactive: snapshot.skippedInactive,
    hasMore: snapshot.hasMore,
  };
}
