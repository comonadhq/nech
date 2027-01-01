import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type Result,
} from "@nech/auth";
import {
  REPORT_GAP_MS,
  REPORT_TAGS,
  WAITING_STATUSES,
  WORKFLOW_STATUS_TAGS,
  type AgentReportPullRequest,
  type ReportTag,
  type WorkflowStatusTag,
} from "@nech/contracts";
import { Effect, Schema } from "effect";
import {
  InvalidInput,
  IsoUtcTimestampSchema,
  UuidStringSchema,
} from "./messaging";
import {
  HELD_TEXT_FORMS,
  WAITING_KINDS,
  WAITING_PARTY_KINDS,
  WAITING_SIDES,
  type HeldText,
  type WaitingItem,
  type WaitingParty,
} from "./waiting-items";

export const AGENT_REPORT_GROUPS = [
  "needs_you",
  "in_progress",
  "quiet",
  "finished",
] as const;
export const AGENT_REPORT_AUDIENCES = ["mine", "all"] as const;
export const AGENT_REPORT_NEEDS = ["mention", "question", "blocked"] as const;
export const DEFAULT_AGENT_REPORT_LIMIT = 50;
export const MAX_AGENT_REPORT_LIMIT = 100;
export const QUIET_AFTER_MS = 24 * 60 * 60 * 1000;

const AI_KINDS = ["agent", "service", "external_contact"] as const;
const CONVERSATION_KINDS = [
  "public_channel",
  "private_channel",
  "dm",
  "group_dm",
] as const;

export type AgentReportGroup = (typeof AGENT_REPORT_GROUPS)[number];
export type AgentReportAudience = (typeof AGENT_REPORT_AUDIENCES)[number];
export type AgentReportNeed = (typeof AGENT_REPORT_NEEDS)[number];
export type AgentReportAiKind = (typeof AI_KINDS)[number];
export type AgentReportConversationKind = (typeof CONVERSATION_KINDS)[number];

export interface AgentReportAi {
  readonly participantId: ParticipantId;
  readonly displayName: string;
  readonly kind: AgentReportAiKind;
  readonly primaryProvider: string | null;
  readonly ownerParticipantId: ParticipantId | null;
  readonly ownerDisplayName: string | null;
}

export interface AgentReportConversation {
  readonly conversationId: ConversationId;
  readonly kind: AgentReportConversationKind;
  readonly channelSlug: string | null;
  readonly channelName: string | null;
  readonly archived: boolean;
}

export interface AgentReportMessage {
  readonly messageId: MessageId;
  readonly postedAt: Date;
  readonly senderParticipantId: ParticipantId;
  readonly tag: ReportTag | null;
  readonly stepName: string | null;
  readonly title: string;
  readonly nextAction: string | null;
  readonly pullRequest: AgentReportPullRequest | null;
}

export interface AgentReportFacts {
  readonly ai: AgentReportAi;
  readonly conversation: AgentReportConversation;
  readonly root: AgentReportMessage & { readonly tag: ReportTag };
  readonly latestReport: AgentReportMessage & { readonly tag: ReportTag };
  readonly latestStage: WorkflowStatusTag | null;
  readonly newest: AgentReportMessage;
  readonly newestMentionsViewer: boolean;
}

export interface AgentReportFactsSnapshot {
  readonly facts: readonly AgentReportFacts[];
  readonly hasOlderReports: boolean;
}

export interface ReportViewer {
  readonly participantId: ParticipantId;
  readonly observedAt: Date;
}

export interface AgentReport {
  readonly rootMessageId: MessageId;
  readonly ai: AgentReportAi;
  readonly conversation: AgentReportConversation;
  readonly title: string;
  readonly pullRequest: AgentReportPullRequest | null;
  readonly stage: WorkflowStatusTag;
  readonly group: AgentReportGroup;
  readonly need: AgentReportNeed | null;
  readonly nextAction: string;
  readonly nextActionIsLabelled: boolean;
  readonly startedAt: Date;
  readonly newestAt: Date;
  readonly history?: ReportHistory;
}

export interface AgentReportCursor {
  readonly observedAt: Date;
  readonly group: AgentReportGroup;
  readonly newestAt: Date;
  readonly rowId: string;
}

export interface AgentReportQuery {
  readonly _tag: "AgentReportQuery";
  readonly audience: AgentReportAudience;
  readonly includeWaiting: boolean;
  readonly includeHeld: boolean;
  readonly includeSteps: boolean;
  readonly aiParticipantId?: ParticipantId | undefined;
  readonly conversationId?: ConversationId | undefined;
  readonly stage?: WorkflowStatusTag | undefined;
  readonly cursor?: AgentReportCursor | undefined;
  readonly limit: number;
}

export type AgentReportCounts = Readonly<Record<AgentReportGroup, number>>;

export interface AgentReportPage {
  readonly observedAt: Date;
  readonly reports: readonly AgentReport[];
  readonly includesWaiting: boolean;
  readonly waiting: readonly WaitingItem[];
  readonly includesHeld: boolean;
  readonly held: readonly HeldText[];
  readonly counts: AgentReportCounts;
  readonly ais: readonly AgentReportAi[];
  readonly conversations: readonly AgentReportConversation[];
  readonly nextCursor: AgentReportCursor | null;
}

export interface AgentReportListing extends AgentReportPage {
  readonly hasOlderReports: boolean;
  readonly isReadOnly: boolean;
}

function resolveNeed(
  facts: AgentReportFacts,
  viewer: ReportViewer,
): AgentReportNeed | null {
  if (facts.newest.senderParticipantId === viewer.participantId) return null;
  if (facts.newestMentionsViewer) return "mention";
  if (facts.newest.tag === "QUESTION") return "question";
  if (facts.newest.tag === "BLOCKED") return "blocked";
  return null;
}

function resolveGroup(
  facts: AgentReportFacts,
  need: AgentReportNeed | null,
  observedAt: Date,
): AgentReportGroup {
  if (need !== null) return "needs_you";
  switch (facts.latestReport.tag) {
    case "MERGED":
    case "RELEASED":
    case "DONE":
      return "finished";
    case "START":
    case "PLAN":
    case "QUESTION":
    case "BLOCKED":
    case "PR":
    case "REVIEW":
    case "CI":
    case "STEP":
      return observedAt.getTime() - facts.newest.postedAt.getTime() >=
        QUIET_AFTER_MS
        ? "quiet"
        : "in_progress";
    default: {
      const unhandled: never = facts.latestReport.tag;
      return unhandled;
    }
  }
}

function resolveStage({
  latestReport: { tag },
  latestStage,
}: AgentReportFacts): WorkflowStatusTag {
  if (tag !== "STEP") return tag;
  const isOver =
    latestStage === "MERGED" ||
    latestStage === "RELEASED" ||
    latestStage === "DONE";
  return latestStage === null || isOver ? "START" : latestStage;
}

export function classifyAgentReport(
  facts: AgentReportFacts,
  viewer: ReportViewer,
): AgentReport {
  const need = resolveNeed(facts, viewer);
  const source = need === null ? facts.latestReport : facts.newest;
  return {
    rootMessageId: facts.root.messageId,
    ai: facts.ai,
    conversation: facts.conversation,
    title: facts.root.title,
    pullRequest: facts.latestReport.pullRequest ?? facts.root.pullRequest,
    stage: resolveStage(facts),
    group: resolveGroup(facts, need, viewer.observedAt),
    need,
    nextAction: source.nextAction ?? source.title,
    nextActionIsLabelled: source.nextAction !== null,
    startedAt: facts.root.postedAt,
    newestAt: facts.newest.postedAt,
  };
}

export type TaskAuthor = "ai" | "other_ai" | "person";

export interface TaskMessage {
  readonly tag: ReportTag | null;
  readonly stepName: string | null;
  readonly author: TaskAuthor;
  readonly postedAt: Date;
}

export interface ReportStep {
  readonly tag: ReportTag;
  readonly name: string | null;
  readonly rounds: number;
  readonly firstAt: Date;
  readonly lastAt: Date;
}

export interface ReportSilence {
  readonly from: Date;
  readonly to: Date;
}

export interface ReportTimeline {
  readonly steps: readonly ReportStep[];
  readonly silences: readonly ReportSilence[];
}

export interface ReportHistory extends ReportTimeline {
  readonly lastFromAiAt: Date | null;
  readonly isComplete: boolean;
}

export function foldTaskMessages(
  messages: readonly TaskMessage[],
): ReportTimeline {
  const steps: ReportStep[] = [];
  const silences: ReportSilence[] = [];
  let activeAt: Date | null = null;
  let isLastStepOpen = false;
  for (const { tag, stepName: name, author, postedAt } of messages) {
    if (tag === null && author !== "ai") continue;
    if (tag !== null && author === "person") {
      steps.push({ tag, name, rounds: 1, firstAt: postedAt, lastAt: postedAt });
      isLastStepOpen = false;
      continue;
    }
    const at: Date =
      activeAt !== null && activeAt > postedAt ? activeAt : postedAt;
    if (
      activeAt !== null &&
      at.getTime() - activeAt.getTime() >= REPORT_GAP_MS
    ) {
      silences.push({ from: activeAt, to: at });
      isLastStepOpen = false;
    }
    activeAt = at;
    if (tag === null) continue;
    const last = steps.at(-1);
    if (isLastStepOpen && last?.tag === tag && last.name === name)
      steps[steps.length - 1] = {
        ...last,
        rounds: last.rounds + 1,
        lastAt: at,
      };
    else steps.push({ tag, name, rounds: 1, firstAt: at, lastAt: at });
    isLastStepOpen = true;
  }
  const endedAt = steps.at(-1)?.lastAt;
  if (
    activeAt !== null &&
    endedAt !== undefined &&
    endedAt.getTime() - activeAt.getTime() >= REPORT_GAP_MS
  )
    silences.push({ from: activeAt, to: endedAt });
  return { steps, silences };
}

export interface TaskReplies {
  readonly messages: readonly TaskMessage[];
  readonly isComplete: boolean;
}

function foldTask(
  root: TaskMessage,
  { messages, isComplete }: TaskReplies,
): ReportHistory {
  const newestFromAi = messages.findLast(({ author }) => author === "ai");
  if (isComplete)
    return {
      ...foldTaskMessages([root, ...messages]),
      lastFromAiAt: (newestFromAi ?? root).postedAt,
      isComplete,
    };
  const start = foldTaskMessages([root]);
  const newest = foldTaskMessages(messages);
  return {
    steps: [...start.steps, ...newest.steps],
    silences: newest.silences,
    lastFromAiAt: newestFromAi?.postedAt ?? null,
    isComplete,
  };
}

export function addReportHistories(
  page: AgentReportPage,
  facts: readonly AgentReportFacts[],
  repliesByRoot: ReadonlyMap<MessageId, TaskReplies>,
): AgentReportPage {
  const rootById = new Map(facts.map(({ root }) => [root.messageId, root]));
  return {
    ...page,
    reports: page.reports.map((report) => {
      const root = rootById.get(report.rootMessageId);
      const replies = repliesByRoot.get(report.rootMessageId);
      return root === undefined || replies === undefined
        ? report
        : {
            ...report,
            history: foldTask({ ...root, author: "ai" }, replies),
          };
    }),
  };
}

type RowPosition = Pick<AgentReportCursor, "group" | "newestAt" | "rowId">;

type HomeRow = RowPosition &
  (
    | { readonly kind: "task"; readonly report: AgentReport }
    | { readonly kind: "item"; readonly item: WaitingItem }
    | { readonly kind: "held"; readonly text: HeldText }
  );

function toTaskRow(report: AgentReport): HomeRow {
  const { group, newestAt, rootMessageId } = report;
  return { kind: "task", report, group, newestAt, rowId: rootMessageId };
}

function toItemRow(item: WaitingItem): HomeRow {
  const { newestAt, itemId } = item;
  return { kind: "item", item, group: "needs_you", newestAt, rowId: itemId };
}

function toHeldRow(text: HeldText): HomeRow {
  const { newestAt, heldTextId } = text;
  return {
    kind: "held",
    text,
    group: "needs_you",
    newestAt,
    rowId: heldTextId,
  };
}

function compareRows(a: RowPosition, b: RowPosition): number {
  return (
    AGENT_REPORT_GROUPS.indexOf(a.group) -
      AGENT_REPORT_GROUPS.indexOf(b.group) ||
    b.newestAt.getTime() - a.newestAt.getTime() ||
    (a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0)
  );
}

function isForAudience(
  report: AgentReport,
  audience: AgentReportAudience,
  viewer: ReportViewer,
): boolean {
  return (
    audience === "all" ||
    report.ai.ownerParticipantId === viewer.participantId ||
    report.need === "mention"
  );
}

function matchesFilters(report: AgentReport, query: AgentReportQuery): boolean {
  return (
    (query.aiParticipantId === undefined ||
      report.ai.participantId === query.aiParticipantId) &&
    (query.conversationId === undefined ||
      report.conversation.conversationId === query.conversationId) &&
    (query.stage === undefined || report.stage === query.stage)
  );
}

function itemMatchesFilters(
  item: WaitingItem,
  query: AgentReportQuery,
): boolean {
  return (
    query.stage === undefined &&
    (query.aiParticipantId === undefined ||
      item.from.participantId === query.aiParticipantId) &&
    (query.conversationId === undefined ||
      item.conversation.conversationId === query.conversationId)
  );
}

function heldMatchesFilters(text: HeldText, query: AgentReportQuery): boolean {
  return (
    query.stage === undefined &&
    (query.aiParticipantId === undefined ||
      text.ai.participantId === query.aiParticipantId ||
      text.asker.participantId === query.aiParticipantId) &&
    (query.conversationId === undefined ||
      text.conversation.conversationId === query.conversationId)
  );
}

function toAi(party: WaitingParty): readonly AgentReportAi[] {
  const { kind } = party;
  return kind === "human" ? [] : [{ ...party, kind }];
}

export function pageAgentReports(
  reports: readonly AgentReport[],
  query: AgentReportQuery,
  viewer: ReportViewer,
  items: readonly WaitingItem[],
  held: readonly HeldText[] = [],
): AgentReportPage {
  const { observedAt } = viewer;
  const offered = reports.filter((report) =>
    isForAudience(report, query.audience, viewer),
  );
  const offeredItems = query.includeWaiting ? items : [];
  const offeredTexts = query.includeHeld ? held : [];
  const matching = [
    ...offered.filter((report) => matchesFilters(report, query)).map(toTaskRow),
    ...offeredItems
      .filter((item) => itemMatchesFilters(item, query))
      .map(toItemRow),
    ...offeredTexts
      .filter((text) => heldMatchesFilters(text, query))
      .map(toHeldRow),
  ].sort(compareRows);
  const { cursor } = query;
  const rest =
    cursor === undefined
      ? matching
      : matching.filter((row) => compareRows(cursor, row) < 0);
  const page = rest.slice(0, query.limit);
  const last = page.at(-1);
  const count = (group: AgentReportGroup) =>
    matching.filter((row) => row.group === group).length;
  const ais = [
    ...offered.map(({ ai }) => ai),
    ...offeredItems.flatMap(({ from }) => toAi(from)),
    ...offeredTexts.flatMap(({ ai, asker }) => [ai, ...toAi(asker)]),
  ];
  return {
    observedAt,
    reports: page.flatMap((row) => (row.kind === "task" ? [row.report] : [])),
    includesWaiting: query.includeWaiting,
    waiting: page.flatMap((row) => (row.kind === "item" ? [row.item] : [])),
    includesHeld: query.includeHeld,
    held: page.flatMap((row) => (row.kind === "held" ? [row.text] : [])),
    counts: {
      needs_you: count("needs_you"),
      in_progress: count("in_progress"),
      quiet: count("quiet"),
      finished: count("finished"),
    },
    ais: [...new Map(ais.map((ai) => [ai.participantId, ai])).values()].sort(
      (a, b) => a.displayName.localeCompare(b.displayName),
    ),
    conversations: [
      ...new Map(
        [...offered, ...offeredItems, ...offeredTexts].map(
          ({ conversation }) => [conversation.conversationId, conversation],
        ),
      ).values(),
    ].sort((a, b) => (a.channelName ?? "").localeCompare(b.channelName ?? "")),
    nextCursor:
      last !== undefined && rest.length > page.length
        ? {
            observedAt,
            group: last.group,
            newestAt: last.newestAt,
            rowId: last.rowId,
          }
        : null,
  };
}

const participantRefFields = {
  participantId: UuidStringSchema,
  displayName: Schema.String,
  primaryProvider: Schema.NullOr(Schema.String),
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  ownerDisplayName: Schema.NullOr(Schema.String),
};
const ParticipantRefSchema = Schema.Struct({
  ...participantRefFields,
  kind: Schema.Literals(AI_KINDS),
});

export const ReportConversationSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  kind: Schema.Literals(CONVERSATION_KINDS),
  channelSlug: Schema.NullOr(Schema.String),
  channelName: Schema.NullOr(Schema.String),
  archived: Schema.Boolean,
});

export const WaitingPartySchema = Schema.Struct({
  ...participantRefFields,
  kind: Schema.Literals(WAITING_PARTY_KINDS),
});

const ReportHistorySchema = Schema.Struct({
  steps: Schema.Array(
    Schema.Struct({
      tag: Schema.Literals(REPORT_TAGS),
      name: Schema.NullOr(Schema.String),
      rounds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      firstAt: IsoUtcTimestampSchema,
      lastAt: IsoUtcTimestampSchema,
    }),
  ),
  silences: Schema.Array(
    Schema.Struct({ from: IsoUtcTimestampSchema, to: IsoUtcTimestampSchema }),
  ),
  lastFromAiAt: Schema.NullOr(IsoUtcTimestampSchema),
  isComplete: Schema.Boolean,
});

export const AgentReportSchema = Schema.Struct({
  rootMessageId: UuidStringSchema,
  ai: ParticipantRefSchema,
  conversation: ReportConversationSchema,
  title: Schema.String,
  pullRequest: Schema.NullOr(
    Schema.Struct({ href: Schema.String, label: Schema.String }),
  ),
  stage: Schema.Literals(WORKFLOW_STATUS_TAGS),
  group: Schema.Literals(AGENT_REPORT_GROUPS),
  need: Schema.NullOr(Schema.Literals(AGENT_REPORT_NEEDS)),
  nextAction: Schema.String,
  nextActionIsLabelled: Schema.Boolean,
  startedAt: IsoUtcTimestampSchema,
  newestAt: IsoUtcTimestampSchema,
  history: Schema.optionalKey(ReportHistorySchema),
});

export const WaitingItemSchema = Schema.Struct({
  itemId: UuidStringSchema,
  kind: Schema.Literals(WAITING_KINDS),
  status: Schema.Literals(WAITING_STATUSES),
  side: Schema.Literals(WAITING_SIDES),
  title: Schema.String,
  about: Schema.NullOr(Schema.String),
  from: WaitingPartySchema,
  conversation: ReportConversationSchema,
  originMessageId: Schema.NullOr(UuidStringSchema),
  newestAt: IsoUtcTimestampSchema,
  closesAt: Schema.NullOr(IsoUtcTimestampSchema),
  isPeerGone: Schema.Boolean,
  question: Schema.NullOr(Schema.String),
  answer: Schema.NullOr(Schema.String),
  isAnswerCut: Schema.Boolean,
});

export const HeldTextSchema = Schema.Struct({
  heldTextId: UuidStringSchema,
  form: Schema.Literals(HELD_TEXT_FORMS),
  ai: ParticipantRefSchema,
  asker: WaitingPartySchema,
  conversation: ReportConversationSchema,
  title: Schema.NullOr(Schema.String),
  originMessageId: Schema.NullOr(UuidStringSchema),
  newestAt: IsoUtcTimestampSchema,
  closesAt: IsoUtcTimestampSchema,
});

export const ListAgentReportsInputSchema = Schema.Struct({
  audience: Schema.optionalKey(Schema.Literals(AGENT_REPORT_AUDIENCES)),
  includeWaiting: Schema.optionalKey(Schema.Boolean),
  includeHeld: Schema.optionalKey(Schema.Boolean),
  includeSteps: Schema.optionalKey(Schema.Boolean),
  aiParticipantId: Schema.optionalKey(UuidStringSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  stage: Schema.optionalKey(Schema.Literals(WORKFLOW_STATUS_TAGS)),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_AGENT_REPORT_LIMIT),
    ),
  ),
});

export const CountSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const ListAgentReportsResponseSchema = Schema.Struct({
  observedAt: IsoUtcTimestampSchema,
  reports: Schema.Array(AgentReportSchema),
  waiting: Schema.optionalKey(Schema.Array(WaitingItemSchema)),
  held: Schema.optionalKey(Schema.Array(HeldTextSchema)),
  isReadOnly: Schema.optionalKey(Schema.Boolean),
  counts: Schema.Struct({
    needs_you: CountSchema,
    in_progress: CountSchema,
    quiet: CountSchema,
    finished: CountSchema,
  }),
  ais: Schema.Array(ParticipantRefSchema),
  conversations: Schema.Array(ReportConversationSchema),
  hasOlderReports: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});

export type ListAgentReportsInput = Schema.Schema.Type<
  typeof ListAgentReportsInputSchema
>;
export type ListAgentReportsResponse = Schema.Schema.Type<
  typeof ListAgentReportsResponseSchema
>;

const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const CURSOR_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function encodeAgentReportCursor(cursor: AgentReportCursor): string {
  return Buffer.from(
    JSON.stringify([
      cursor.observedAt.toISOString(),
      cursor.group,
      cursor.newestAt.toISOString(),
      cursor.rowId,
    ]),
    "utf8",
  ).toString("base64url");
}

function parseCursorTime(raw: unknown): Date | null {
  if (typeof raw !== "string" || !CURSOR_TIME_PATTERN.test(raw)) return null;
  const time = new Date(raw);
  return Number.isNaN(time.getTime()) ? null : time;
}

export function decodeAgentReportCursor(
  raw: string,
): Result<AgentReportCursor, string> {
  const invalid = { ok: false, error: "invalid report cursor" } as const;
  if (!CURSOR_PATTERN.test(raw)) return invalid;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return invalid;
  }
  if (!Array.isArray(parsed) || parsed.length !== 4) return invalid;
  const [rawObservedAt, rawGroup, rawNewestAt, rawId]: readonly unknown[] =
    parsed;
  const observedAt = parseCursorTime(rawObservedAt);
  const newestAt = parseCursorTime(rawNewestAt);
  const group = AGENT_REPORT_GROUPS.find((known) => known === rawGroup);
  const id = parseMessageId(typeof rawId === "string" ? rawId : "");
  if (observedAt === null || newestAt === null || group === undefined || !id.ok)
    return invalid;
  return {
    ok: true,
    value: { observedAt, group, newestAt, rowId: id.value },
  };
}

export function parseOptional<A, E>(
  raw: string | undefined,
  parse: (raw: string) => Result<A, E>,
  reason: string,
): Effect.Effect<A | undefined, InvalidInput> {
  if (raw === undefined) return Effect.succeed(undefined);
  const parsed = parse(raw);
  return parsed.ok
    ? Effect.succeed(parsed.value)
    : Effect.fail(new InvalidInput({ reason, issues: [reason] }));
}

export function parseAgentReportQuery(
  input: ListAgentReportsInput,
): Effect.Effect<AgentReportQuery, InvalidInput> {
  return Effect.gen(function* () {
    const aiParticipantId = yield* parseOptional(
      input.aiParticipantId,
      parseParticipantId,
      "invalid participant identifier",
    );
    const conversationId = yield* parseOptional(
      input.conversationId,
      parseConversationId,
      "invalid conversation identifier",
    );
    const cursor = yield* parseOptional(
      input.cursor,
      decodeAgentReportCursor,
      "invalid report cursor",
    );
    return {
      _tag: "AgentReportQuery",
      audience: input.audience ?? "mine",
      includeWaiting: input.includeWaiting === true,
      includeHeld: input.includeHeld === true,
      includeSteps: input.includeSteps === true,
      aiParticipantId,
      conversationId,
      stage: input.stage,
      cursor,
      limit: input.limit ?? DEFAULT_AGENT_REPORT_LIMIT,
    };
  });
}

export function toListAgentReportsWireRecord({
  includesWaiting,
  waiting,
  includesHeld,
  held,
  isReadOnly,
  ...page
}: AgentReportListing): ListAgentReportsResponse {
  return {
    ...page,
    observedAt: page.observedAt.toISOString(),
    reports: page.reports.map(({ history, ...report }) => ({
      ...report,
      startedAt: report.startedAt.toISOString(),
      newestAt: report.newestAt.toISOString(),
      ...(history === undefined
        ? {}
        : {
            history: {
              ...history,
              steps: history.steps.map((step) => ({
                ...step,
                firstAt: step.firstAt.toISOString(),
                lastAt: step.lastAt.toISOString(),
              })),
              silences: history.silences.map(({ from, to }) => ({
                from: from.toISOString(),
                to: to.toISOString(),
              })),
              lastFromAiAt: history.lastFromAiAt?.toISOString() ?? null,
            },
          }),
    })),
    ...(includesWaiting
      ? {
          waiting: waiting.map((item) => ({
            ...item,
            newestAt: item.newestAt.toISOString(),
            closesAt: item.closesAt?.toISOString() ?? null,
          })),
          isReadOnly,
        }
      : {}),
    ...(includesHeld
      ? {
          held: held.map((text) => ({
            ...text,
            newestAt: text.newestAt.toISOString(),
            closesAt: text.closesAt.toISOString(),
          })),
        }
      : {}),
    nextCursor:
      page.nextCursor === null
        ? null
        : encodeAgentReportCursor(page.nextCursor),
  };
}
