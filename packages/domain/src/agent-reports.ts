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
  WORKFLOW_STATUS_TAGS,
  type AgentReportPullRequest,
  type WorkflowStatusTag,
} from "@nech/contracts";
import { Effect, Schema } from "effect";
import {
  InvalidInput,
  IsoUtcTimestampSchema,
  UuidStringSchema,
} from "./messaging";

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
  readonly tag: WorkflowStatusTag | null;
  readonly title: string;
  readonly nextAction: string | null;
  readonly pullRequest: AgentReportPullRequest | null;
}

export interface AgentReportFacts {
  readonly ai: AgentReportAi;
  readonly conversation: AgentReportConversation;
  readonly root: AgentReportMessage & { readonly tag: WorkflowStatusTag };
  readonly latestReport: AgentReportMessage & {
    readonly tag: WorkflowStatusTag;
  };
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
}

export interface AgentReportCursor {
  readonly observedAt: Date;
  readonly group: AgentReportGroup;
  readonly newestAt: Date;
  readonly rootMessageId: MessageId;
}

export interface AgentReportQuery {
  readonly _tag: "AgentReportQuery";
  readonly audience: AgentReportAudience;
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
  readonly counts: AgentReportCounts;
  readonly ais: readonly AgentReportAi[];
  readonly conversations: readonly AgentReportConversation[];
  readonly nextCursor: AgentReportCursor | null;
}

export interface AgentReportListing extends AgentReportPage {
  readonly hasOlderReports: boolean;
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
    stage: facts.latestReport.tag,
    group: resolveGroup(facts, need, viewer.observedAt),
    need,
    nextAction: source.nextAction ?? source.title,
    nextActionIsLabelled: source.nextAction !== null,
    startedAt: facts.root.postedAt,
    newestAt: facts.newest.postedAt,
  };
}

type ReportPosition = Pick<AgentReport, "group" | "newestAt" | "rootMessageId">;

function compareReports(a: ReportPosition, b: ReportPosition): number {
  return (
    AGENT_REPORT_GROUPS.indexOf(a.group) -
      AGENT_REPORT_GROUPS.indexOf(b.group) ||
    b.newestAt.getTime() - a.newestAt.getTime() ||
    (a.rootMessageId < b.rootMessageId
      ? -1
      : a.rootMessageId > b.rootMessageId
        ? 1
        : 0)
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

export function pageAgentReports(
  reports: readonly AgentReport[],
  query: AgentReportQuery,
  viewer: ReportViewer,
): AgentReportPage {
  const { observedAt } = viewer;
  const offered = reports.filter((report) =>
    isForAudience(report, query.audience, viewer),
  );
  const matching = offered
    .filter((report) => matchesFilters(report, query))
    .sort(compareReports);
  const { cursor } = query;
  const rest =
    cursor === undefined
      ? matching
      : matching.filter((report) => compareReports(cursor, report) < 0);
  const page = rest.slice(0, query.limit);
  const last = page.at(-1);
  const count = (group: AgentReportGroup) =>
    matching.filter((report) => report.group === group).length;
  return {
    observedAt,
    reports: page,
    counts: {
      needs_you: count("needs_you"),
      in_progress: count("in_progress"),
      quiet: count("quiet"),
      finished: count("finished"),
    },
    ais: [
      ...new Map(offered.map(({ ai }) => [ai.participantId, ai])).values(),
    ].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    conversations: [
      ...new Map(
        offered.map(({ conversation }) => [
          conversation.conversationId,
          conversation,
        ]),
      ).values(),
    ].sort((a, b) => (a.channelName ?? "").localeCompare(b.channelName ?? "")),
    nextCursor:
      last !== undefined && rest.length > page.length
        ? {
            observedAt,
            group: last.group,
            newestAt: last.newestAt,
            rootMessageId: last.rootMessageId,
          }
        : null,
  };
}

const ParticipantRefSchema = Schema.Struct({
  participantId: UuidStringSchema,
  displayName: Schema.String,
  kind: Schema.Literals(AI_KINDS),
  primaryProvider: Schema.NullOr(Schema.String),
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  ownerDisplayName: Schema.NullOr(Schema.String),
});

const ReportConversationSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  kind: Schema.Literals(CONVERSATION_KINDS),
  channelSlug: Schema.NullOr(Schema.String),
  channelName: Schema.NullOr(Schema.String),
  archived: Schema.Boolean,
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
});

export const ListAgentReportsInputSchema = Schema.Struct({
  audience: Schema.optionalKey(Schema.Literals(AGENT_REPORT_AUDIENCES)),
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

const CountSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const ListAgentReportsResponseSchema = Schema.Struct({
  observedAt: IsoUtcTimestampSchema,
  reports: Schema.Array(AgentReportSchema),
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
      cursor.rootMessageId,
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
    value: { observedAt, group, newestAt, rootMessageId: id.value },
  };
}

function optional<A, E>(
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
    const aiParticipantId = yield* optional(
      input.aiParticipantId,
      parseParticipantId,
      "invalid participant identifier",
    );
    const conversationId = yield* optional(
      input.conversationId,
      parseConversationId,
      "invalid conversation identifier",
    );
    const cursor = yield* optional(
      input.cursor,
      decodeAgentReportCursor,
      "invalid report cursor",
    );
    return {
      _tag: "AgentReportQuery",
      audience: input.audience ?? "mine",
      aiParticipantId,
      conversationId,
      stage: input.stage,
      cursor,
      limit: input.limit ?? DEFAULT_AGENT_REPORT_LIMIT,
    };
  });
}

export function toListAgentReportsWireRecord(
  page: AgentReportListing,
): ListAgentReportsResponse {
  return {
    ...page,
    observedAt: page.observedAt.toISOString(),
    reports: page.reports.map((report) => ({
      ...report,
      startedAt: report.startedAt.toISOString(),
      newestAt: report.newestAt.toISOString(),
    })),
    nextCursor:
      page.nextCursor === null
        ? null
        : encodeAgentReportCursor(page.nextCursor),
  };
}
