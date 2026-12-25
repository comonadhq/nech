import {
  parseConversationId,
  parseParticipantId,
  type MessageId,
  type ParticipantId,
} from "@nech/auth";
import { Effect, Schema } from "effect";
import {
  CountSchema,
  parseOptional,
  ReportConversationSchema,
  WaitingPartySchema,
  type ReportViewer,
} from "./agent-reports";
import { HANDOFF_STATUS_VALUES } from "./handoffs";
import {
  InvalidInput,
  IsoUtcTimestampSchema,
  UuidStringSchema,
} from "./messaging";
import { REQUEST_STATUS_VALUES } from "./requests";
import {
  allowedWorkActions,
  HANDOFF_WORK_ACTIONS,
  REQUEST_WORK_ACTIONS,
  WORK_REFUSALS,
  type WorkActionAnswer,
  type WorkActionFacts,
} from "./work-actions";
import {
  toWorkItem,
  WORK_CLOSED_WORDS,
  WORK_GROUPS,
  type WorkItem,
  type WorkItemFacts,
  type WorkPage,
  type WorkQuery,
  type WorkShow,
} from "./work-items";

export const DEFAULT_WORK_ROWS = 50;
export const MAX_WORK_ROWS = 1_000;
const WORK_KINDS = ["request", "handoff"] as const;
const WORK_SHOWS = ["waiting", "open", "fits"] as const;

export interface WorkItemRef {
  readonly kind: (typeof WORK_KINDS)[number];
  readonly itemId: string;
}

export interface WorkItemDetail {
  readonly item: WorkItemFacts;
  readonly requiresReview: boolean;
  readonly origin: {
    readonly messageId: MessageId;
    readonly threadRootMessageId: MessageId;
  } | null;
  readonly isWorkspaceWritable: boolean;
  readonly viewer: {
    readonly capabilities: readonly string[];
    readonly canManageWorkspace: boolean;
  };
}

export interface OpenWorkItem
  extends
    WorkActionAnswer,
    Pick<WorkItemDetail, "requiresReview" | "origin" | "isWorkspaceWritable"> {
  readonly observedAt: Date;
  readonly item: WorkItem;
}

function actionFactsOf({
  item,
  requiresReview,
  isWorkspaceWritable,
}: WorkItemDetail): WorkActionFacts {
  const chat = {
    isArchived: item.conversation.archived,
    isWorkspaceWritable,
    goneSide: item.goneSide,
  };
  if (item.kind === "handoff")
    return {
      ...chat,
      kind: "handoff",
      status: item.status,
      senderParticipantId: item.starter.participantId,
      recipientParticipantId: item.holder.participantId,
      isDirectChat: item.conversation.kind === "dm",
    };
  return {
    ...chat,
    kind: "request",
    status: item.status,
    awaiting: item.awaiting,
    isClaimable: item.isClaimable,
    requiresReview,
    requesterParticipantId: item.starter.participantId,
    assigneeParticipantId: item.holder?.participantId ?? null,
    requiredCapabilities: item.requiredCapabilities,
    expiresAt: item.expiresAt,
    leaseExpiresAt: item.leaseExpiresAt,
  };
}

export function openWorkItem(
  detail: WorkItemDetail,
  { participantId, observedAt }: ReportViewer,
): OpenWorkItem {
  const { requiresReview, origin, isWorkspaceWritable, viewer } = detail;
  return {
    observedAt,
    item: toWorkItem(detail.item, observedAt),
    requiresReview,
    origin,
    isWorkspaceWritable,
    ...allowedWorkActions(actionFactsOf(detail), {
      ...viewer,
      participantId,
      observedAt,
    }),
  };
}

const RowsSchema = Schema.optionalKey(
  Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(MAX_WORK_ROWS),
  ),
);
const WORK_STATES = [...WORK_GROUPS, ...WORK_CLOSED_WORDS] as const;

export const ReadWorkInputSchema = Schema.Struct({
  conversationId: Schema.optionalKey(UuidStringSchema),
  holderParticipantId: Schema.optionalKey(UuidStringSchema),
  starterParticipantId: Schema.optionalKey(UuidStringSchema),
  kind: Schema.optionalKey(Schema.Literals(WORK_KINDS)),
  state: Schema.optionalKey(Schema.Literals(WORK_STATES)),
  show: Schema.optionalKey(Schema.Literals(WORK_SHOWS)),
  who: Schema.optionalKey(UuidStringSchema),
  needsInputRows: RowsSchema,
  inReviewRows: RowsSchema,
  inProgressRows: RowsSchema,
  requestedRows: RowsSchema,
  doneRows: RowsSchema,
  closedRows: RowsSchema,
});

export const WorkItemSchema = Schema.Struct({
  itemId: UuidStringSchema,
  kind: Schema.Literals(WORK_KINDS),
  title: Schema.String,
  status: Schema.Literals([
    ...new Set([...REQUEST_STATUS_VALUES, ...HANDOFF_STATUS_VALUES]),
  ]),
  conversation: ReportConversationSchema,
  starter: WaitingPartySchema,
  holder: Schema.NullOr(WaitingPartySchema),
  waitsForParticipantId: Schema.NullOr(UuidStringSchema),
  changedAt: IsoUtcTimestampSchema,
  request: Schema.NullOr(
    Schema.Struct({
      awaiting: Schema.NullOr(Schema.Literals(["requester", "assignee"])),
      isClaimable: Schema.Boolean,
      requiredCapabilities: Schema.Array(Schema.String),
      expiresAt: IsoUtcTimestampSchema,
      leaseExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
    }),
  ),
});

export const ReadWorkResponseSchema = Schema.Struct({
  observedAt: IsoUtcTimestampSchema,
  groups: Schema.Array(
    Schema.Struct({
      group: Schema.Literals(WORK_GROUPS),
      count: CountSchema,
      rows: Schema.Array(WorkItemSchema),
    }),
  ),
  stateCounts: Schema.Struct({
    needs_input: CountSchema,
    in_review: CountSchema,
    in_progress: CountSchema,
    requested: CountSchema,
    done: CountSchema,
    closed: CountSchema,
    declined: CountSchema,
    failed: CountSchema,
    cancelled: CountSchema,
    expired: CountSchema,
  }),
  numbers: Schema.Struct({
    waiting: CountSchema,
    inHands: CountSchema,
    openToClaim: CountSchema,
    fits: CountSchema,
  }),
  hasMoreOpenItems: Schema.Boolean,
});

export const OpenWorkItemInputSchema = Schema.Struct({
  kind: Schema.Literals(WORK_KINDS),
  itemId: UuidStringSchema,
});

export const OpenWorkItemResponseSchema = Schema.Struct({
  observedAt: IsoUtcTimestampSchema,
  item: WorkItemSchema,
  requiresReview: Schema.Boolean,
  origin: Schema.NullOr(
    Schema.Struct({
      messageId: UuidStringSchema,
      threadRootMessageId: UuidStringSchema,
    }),
  ),
  isWorkspaceWritable: Schema.Boolean,
  actions: Schema.Array(
    Schema.Struct({
      action: Schema.Literals([
        ...new Set([...REQUEST_WORK_ACTIONS, ...HANDOFF_WORK_ACTIONS]),
      ]),
      refusal: Schema.NullOr(Schema.Literals(WORK_REFUSALS)),
    }),
  ),
  missingCapabilities: Schema.Array(Schema.String),
});

export const ListWorkChatsInputSchema = Schema.Struct({
  with: UuidStringSchema,
});

export const ListWorkChatsResponseSchema = Schema.Struct({
  conversations: Schema.Array(ReportConversationSchema),
});

export type ReadWorkInput = Schema.Schema.Type<typeof ReadWorkInputSchema>;
export type ReadWorkResponse = Schema.Schema.Type<
  typeof ReadWorkResponseSchema
>;
export type OpenWorkItemInput = Schema.Schema.Type<
  typeof OpenWorkItemInputSchema
>;
export type OpenWorkItemResponse = Schema.Schema.Type<
  typeof OpenWorkItemResponseSchema
>;
export type ListWorkChatsInput = Schema.Schema.Type<
  typeof ListWorkChatsInputSchema
>;
export type ListWorkChatsResponse = Schema.Schema.Type<
  typeof ListWorkChatsResponseSchema
>;

const invalid = (reason: string) =>
  Effect.fail(new InvalidInput({ reason, issues: [reason] }));

function parseShow(
  show: ReadWorkInput["show"],
  who: ParticipantId | undefined,
): Effect.Effect<WorkShow | undefined, InvalidInput> {
  if (show === "waiting" || show === "fits")
    return who === undefined
      ? invalid(`show=${show} needs who`)
      : Effect.succeed({ by: show, participantId: who });
  if (who !== undefined) return invalid("who needs show=waiting or show=fits");
  return Effect.succeed(show === undefined ? undefined : { by: show });
}

export function parseReadWorkQuery(
  input: ReadWorkInput,
): Effect.Effect<WorkQuery, InvalidInput> {
  return Effect.gen(function* () {
    const parsePerson = (raw: string | undefined) =>
      parseOptional(raw, parseParticipantId, "invalid participant identifier");
    return {
      conversationId: yield* parseOptional(
        input.conversationId,
        parseConversationId,
        "invalid conversation identifier",
      ),
      holderParticipantId: yield* parsePerson(input.holderParticipantId),
      starterParticipantId: yield* parsePerson(input.starterParticipantId),
      kind: input.kind,
      state: input.state,
      show: yield* parseShow(input.show, yield* parsePerson(input.who)),
      windows: {
        needs_input: input.needsInputRows ?? DEFAULT_WORK_ROWS,
        in_review: input.inReviewRows ?? DEFAULT_WORK_ROWS,
        in_progress: input.inProgressRows ?? DEFAULT_WORK_ROWS,
        requested: input.requestedRows ?? DEFAULT_WORK_ROWS,
        done: input.doneRows ?? 0,
        closed: input.closedRows ?? 0,
      },
    };
  });
}

export function parseWorkChatsQuery(
  input: ListWorkChatsInput,
): Effect.Effect<ParticipantId, InvalidInput> {
  const participantId = parseParticipantId(input.with);
  return participantId.ok
    ? Effect.succeed(participantId.value)
    : invalid("invalid participant identifier");
}

function toWorkItemWireRecord(
  item: WorkItem,
): Schema.Schema.Type<typeof WorkItemSchema> {
  return {
    itemId: item.itemId,
    kind: item.kind,
    title: item.title,
    status: item.status,
    conversation: item.conversation,
    starter: item.starter,
    holder: item.holder,
    waitsForParticipantId: item.waitsForParticipantId,
    changedAt: item.changedAt.toISOString(),
    request:
      item.kind === "handoff"
        ? null
        : {
            awaiting: item.awaiting,
            isClaimable: item.isClaimable,
            requiredCapabilities: item.requiredCapabilities,
            expiresAt: item.expiresAt.toISOString(),
            leaseExpiresAt: item.leaseExpiresAt?.toISOString() ?? null,
          },
  };
}

export function toReadWorkWireRecord(page: WorkPage): ReadWorkResponse {
  return {
    ...page,
    observedAt: page.observedAt.toISOString(),
    groups: page.groups.map(({ group, count, rows }) => ({
      group,
      count,
      rows: rows.map(toWorkItemWireRecord),
    })),
  };
}

export function toOpenWorkItemWireRecord({
  observedAt,
  item,
  ...answer
}: OpenWorkItem): OpenWorkItemResponse {
  return {
    ...answer,
    observedAt: observedAt.toISOString(),
    item: toWorkItemWireRecord(item),
  };
}
