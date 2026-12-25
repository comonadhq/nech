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
} from "./work-actions";
import { WAITING_SIDES } from "./waiting-items";
import {
  toWorkActionFacts,
  toWorkItem,
  WORK_CLOSED_WORDS,
  WORK_GROUPS,
  type WorkItem,
  type WorkItemFacts,
  type WorkPage,
  type WorkQuery,
  type WorkRow,
  type WorkShow,
} from "./work-items";
import {
  toWorkLine,
  WORK_LINE_KINDS,
  workLineSource,
  type WorkLineKind,
} from "./work-lines";

export const DEFAULT_WORK_ROWS = 50;
export const MAX_WORK_ROWS = 1_000;
const WORK_KINDS = ["request", "handoff"] as const;
const WORK_SHOWS = ["waiting", "open", "fits", "hands"] as const;

export interface WorkItemRef {
  readonly kind: (typeof WORK_KINDS)[number];
  readonly itemId: string;
}

export type WorkLineQuery = WorkItemRef & {
  readonly source: WorkLineKind;
};
export type WorkLineTexts = ReadonlyMap<string, string>;

export interface WorkPageAnswer {
  readonly page: WorkPage;
  readonly lineTexts: WorkLineTexts;
}

export function findWorkLines({ groups }: WorkPage): readonly WorkLineQuery[] {
  return groups.flatMap(({ rows }) =>
    rows.flatMap((row) => {
      const source = workLineSource(row);
      return source === null
        ? []
        : [{ kind: row.kind, itemId: row.itemId, source }];
    }),
  );
}

export interface WorkItemDetail {
  readonly item: WorkItemFacts;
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
    Pick<WorkItemDetail, "origin" | "isWorkspaceWritable"> {
  readonly observedAt: Date;
  readonly requiresReview: boolean;
  readonly item: WorkItem;
}

export function openWorkItem(
  detail: WorkItemDetail,
  { participantId, observedAt }: ReportViewer,
): OpenWorkItem {
  const { item, origin, isWorkspaceWritable, viewer } = detail;
  return {
    observedAt,
    item: toWorkItem(item, { participantId, observedAt }),
    requiresReview: item.kind === "request" && item.requiresReview,
    origin,
    isWorkspaceWritable,
    ...allowedWorkActions(toWorkActionFacts(item, isWorkspaceWritable), {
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
const WorkActionSchema = Schema.Literals([
  ...new Set([...REQUEST_WORK_ACTIONS, ...HANDOFF_WORK_ACTIONS]),
]);
const ValueCountsSchema = Schema.Array(
  Schema.Struct({ id: UuidStringSchema, count: CountSchema }),
);

export const ReadWorkInputSchema = Schema.Struct({
  conversationId: Schema.optionalKey(UuidStringSchema),
  holderParticipantId: Schema.optionalKey(UuidStringSchema),
  starterParticipantId: Schema.optionalKey(UuidStringSchema),
  kind: Schema.optionalKey(Schema.Literals(WORK_KINDS)),
  state: Schema.optionalKey(Schema.Literals(WORK_STATES)),
  show: Schema.optionalKey(Schema.Literals(WORK_SHOWS)),
  who: Schema.optionalKey(UuidStringSchema),
  needsYouRows: RowsSchema,
  inProgressRows: RowsSchema,
  silentRows: RowsSchema,
  waitsForOthersRows: RowsSchema,
  notStartedRows: RowsSchema,
  finishedRows: RowsSchema,
  closedRows: RowsSchema,
});

export const WorkItemSchema = Schema.Struct({
  itemId: UuidStringSchema,
  kind: Schema.Literals(WORK_KINDS),
  title: Schema.String,
  status: Schema.Literals([
    ...new Set([...REQUEST_STATUS_VALUES, ...HANDOFF_STATUS_VALUES]),
  ]),
  group: Schema.Literals(WORK_GROUPS),
  conversation: ReportConversationSchema,
  starter: WaitingPartySchema,
  holder: Schema.NullOr(WaitingPartySchema),
  waitsForParticipantId: Schema.NullOr(UuidStringSchema),
  goneSide: Schema.NullOr(Schema.Literals(WAITING_SIDES)),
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

export const WorkRowSchema = Schema.Struct({
  ...WorkItemSchema.fields,
  nextAction: Schema.NullOr(WorkActionSchema),
  line: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(WORK_LINE_KINDS),
      text: Schema.String,
    }),
  ),
});

export const ReadWorkResponseSchema = Schema.Struct({
  observedAt: IsoUtcTimestampSchema,
  groups: Schema.Array(
    Schema.Struct({
      group: Schema.Literals(WORK_GROUPS),
      count: CountSchema,
      rows: Schema.Array(WorkRowSchema),
    }),
  ),
  stateCounts: Schema.Struct({
    needs_you: CountSchema,
    in_progress: CountSchema,
    silent: CountSchema,
    waits_for_others: CountSchema,
    not_started: CountSchema,
    finished: CountSchema,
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
  openCounts: Schema.NullOr(
    Schema.Struct({
      conversations: ValueCountsSchema,
      holders: ValueCountsSchema,
      starters: ValueCountsSchema,
      kinds: Schema.Struct({ request: CountSchema, handoff: CountSchema }),
    }),
  ),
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
      action: WorkActionSchema,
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
  if (show === "waiting" || show === "fits" || show === "hands")
    return who === undefined
      ? invalid(`show=${show} needs who`)
      : Effect.succeed({ by: show, participantId: who });
  if (who !== undefined)
    return invalid("who needs show=waiting, show=fits or show=hands");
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
        needs_you: input.needsYouRows ?? DEFAULT_WORK_ROWS,
        in_progress: input.inProgressRows ?? DEFAULT_WORK_ROWS,
        silent: input.silentRows ?? DEFAULT_WORK_ROWS,
        waits_for_others: input.waitsForOthersRows ?? DEFAULT_WORK_ROWS,
        not_started: input.notStartedRows ?? DEFAULT_WORK_ROWS,
        finished: input.finishedRows ?? 0,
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
    group: item.group,
    conversation: item.conversation,
    starter: item.starter,
    holder: item.holder,
    waitsForParticipantId: item.waitsForParticipantId,
    goneSide: item.goneSide,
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

function toWorkRowWireRecord(
  row: WorkRow,
  lineTexts: WorkLineTexts,
): Schema.Schema.Type<typeof WorkRowSchema> {
  const kind = workLineSource(row);
  const text = toWorkLine(lineTexts.get(row.itemId) ?? "");
  return {
    ...toWorkItemWireRecord(row),
    nextAction: row.nextAction,
    line: kind === null || text === null ? null : { kind, text },
  };
}

export function toReadWorkWireRecord({
  page,
  lineTexts,
}: WorkPageAnswer): ReadWorkResponse {
  return {
    ...page,
    observedAt: page.observedAt.toISOString(),
    groups: page.groups.map(({ group, count, rows }) => ({
      group,
      count,
      rows: rows.map((row) => toWorkRowWireRecord(row, lineTexts)),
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
