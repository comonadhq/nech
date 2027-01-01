import {
  findReportTag,
  readAgentReport,
  type AgentReportDto,
  type HeldTextDto,
  type ListAgentReportsResponseDto,
  type ReportTag,
  type RichTextDocument,
  type WaitingItemDto,
  type WorkflowStatusTag,
} from "@nech/contracts";
import { UUID_PATTERN } from "./return-url";
import type { WebConversationMessage } from "./workspace-shell-model";

export type ReportGroup = AgentReportDto["group"];

export const REPORT_GROUPS = [
  { id: "needs_you", title: "Needs you" },
  { id: "in_progress", title: "In progress" },
  { id: "quiet", title: "Silent" },
  { id: "finished", title: "Finished" },
] as const satisfies readonly {
  readonly id: ReportGroup;
  readonly title: string;
}[];

export const NEED_WORDS = {
  viewer: {
    title: "Needs you",
    state: "needs you",
    over: "No longer needs you",
  },
  person: {
    title: "Waits for a person",
    state: "waits for a person",
    over: "No longer waits for a person",
  },
} as const;

export function findWhoIsNeeded(
  { need, ai }: AgentReportDto,
  viewerParticipantId: string,
): keyof typeof NEED_WORDS {
  return need === "mention" || ai.ownerParticipantId === viewerParticipantId
    ? "viewer"
    : "person";
}

export const STAGE_LABELS: Readonly<Record<WorkflowStatusTag, string>> = {
  START: "Started",
  PLAN: "Plan",
  QUESTION: "Question",
  BLOCKED: "Blocked",
  PR: "Pull request",
  REVIEW: "Review",
  CI: "CI",
  MERGED: "Merged",
  RELEASED: "Released",
  DONE: "Done",
};

export function nameStep(tag: ReportTag, name: string | null): string {
  return tag === "STEP" ? (name ?? "Step") : STAGE_LABELS[tag];
}

export type HomeRow = {
  readonly id: string;
  readonly group: ReportGroup;
  readonly newestAt: string;
} & (
  | { readonly kind: "task"; readonly report: AgentReportDto }
  | {
      readonly kind: "item";
      readonly item: WaitingItemDto;
      readonly isGone: boolean;
    }
  | {
      readonly kind: "held";
      readonly held: HeldTextDto;
      readonly isGone: boolean;
    }
);

export function toTaskRow(report: AgentReportDto): HomeRow {
  const { rootMessageId: id, group, newestAt } = report;
  return { kind: "task", id, group, newestAt, report };
}

export function toItemRow(item: WaitingItemDto): HomeRow {
  const { itemId: id, newestAt } = item;
  return {
    kind: "item",
    id,
    group: "needs_you",
    newestAt,
    item,
    isGone: false,
  };
}

export function toHeldRow(held: HeldTextDto): HomeRow {
  const { heldTextId: id, newestAt } = held;
  return {
    kind: "held",
    id,
    group: "needs_you",
    newestAt,
    held,
    isGone: false,
  };
}

export function needsViewer(row: HomeRow): boolean {
  return row.kind === "task" ? row.report.group === "needs_you" : !row.isGone;
}

export interface HomeSection {
  readonly group: ReportGroup;
  readonly rows: readonly HomeRow[];
}

export function groupRows(rows: readonly HomeRow[]): readonly HomeSection[] {
  return REPORT_GROUPS.map(({ id }) => ({
    group: id,
    rows: rows.filter((row) => row.group === id),
  }));
}

export interface HeldRows {
  readonly sections: readonly HomeSection[];
  readonly hasNewOrder: boolean;
  readonly newNeeds: number;
}

function orderKey(sections: readonly HomeSection[]): string {
  return sections
    .map(({ group, rows }) => `${group}:${rows.map((row) => row.id).join(",")}`)
    .join(";");
}

function keepGoneRow(row: HomeRow): HomeRow {
  return row.kind === "task"
    ? {
        ...row,
        report: { ...row.report, need: null, group: "in_progress" },
      }
    : { ...row, isGone: true };
}

export function holdRowOrder(
  held: readonly HomeSection[],
  latest: readonly HomeRow[],
  isComplete: boolean,
): HeldRows {
  const latestById = new Map(latest.map((row) => [row.id, row]));
  const lastRow = latest.at(-1);
  const isPerhapsOnNextPage = (row: HomeRow) =>
    !isComplete && lastRow !== undefined && compareRows(row, lastRow) > 0;
  const heldIds = new Set(
    held
      .filter(({ group }) => group === "needs_you")
      .flatMap(({ rows }) => rows.map((row) => row.id)),
  );
  return {
    sections: held.map(({ group, rows }) => ({
      group,
      rows: rows.map(
        (row) =>
          latestById.get(row.id) ??
          (isPerhapsOnNextPage(row) ? row : keepGoneRow(row)),
      ),
    })),
    hasNewOrder: orderKey(held) !== orderKey(groupRows(latest)),
    newNeeds: latest.filter((row) => needsViewer(row) && !heldIds.has(row.id))
      .length,
  };
}

export function findNextNeed(
  sections: readonly HomeSection[],
  decidedId: string,
): HomeRow | null {
  const rows = sections.find(({ group }) => group === "needs_you")?.rows ?? [];
  const place = rows.findIndex((row) => row.id === decidedId);
  const isOpen = (row: HomeRow) => row.id !== decidedId && needsViewer(row);
  return (
    rows.slice(place + 1).find(isOpen) ??
    rows.slice(0, Math.max(0, place)).findLast(isOpen) ??
    null
  );
}

export interface HomePage extends ListAgentReportsResponseDto {
  readonly receivedAtMs: number;
}

export function dropDecidedItem(
  pages: readonly HomePage[],
  itemId: string,
): readonly HomePage[] {
  const isThere = pages.some(
    ({ waiting = [], held = [] }) =>
      waiting.some((item) => item.itemId === itemId) ||
      held.some(({ heldTextId }) => heldTextId === itemId),
  );
  if (!isThere) return pages;
  return pages.map((page) => ({
    ...page,
    waiting: (page.waiting ?? []).filter((item) => item.itemId !== itemId),
    held: (page.held ?? []).filter(({ heldTextId }) => heldTextId !== itemId),
    counts: { ...page.counts, needs_you: page.counts.needs_you - 1 },
  }));
}

export function findClockOffsetMs(pages: readonly HomePage[]): number {
  const [first] = pages;
  return first === undefined
    ? 0
    : Date.parse(first.observedAt) - first.receivedAtMs;
}

export function findNextExpiryMs(pages: readonly HomePage[]): number | null {
  const ends = pages.flatMap(({ waiting = [], held = [] }) =>
    [...waiting, ...held].flatMap(({ closesAt }) =>
      closesAt === null ? [] : [Date.parse(closesAt)],
    ),
  );
  return ends.length === 0
    ? null
    : Math.min(...ends) - findClockOffsetMs(pages);
}

export type TraceStep =
  | {
      readonly kind: "stage";
      readonly tag: ReportTag;
      readonly name: string | null;
      readonly title: string;
      readonly count: number;
      readonly last: WebConversationMessage;
    }
  | {
      readonly kind: "replies";
      readonly count: number;
      readonly last: WebConversationMessage;
    };

export interface ReportMessage {
  readonly message: WebConversationMessage;
  readonly documents: readonly RichTextDocument[];
}

export function foldReportTrace(
  messages: readonly ReportMessage[],
): readonly TraceStep[] {
  const steps: TraceStep[] = [];
  for (const { message, documents } of messages) {
    if (message.status === "deleted") continue;
    const { tag, stepName: name } = readAgentReport(documents);
    const previous = steps.at(-1);
    if (tag === null) {
      const continues =
        previous?.kind === "replies" &&
        previous.last.senderParticipantId === message.senderParticipantId;
      if (continues) steps.pop();
      steps.push({
        kind: "replies",
        count: continues ? previous.count + 1 : 1,
        last: message,
      });
      continue;
    }
    const repeats =
      previous?.kind === "stage" &&
      previous.tag === tag &&
      previous.name === name;
    if (repeats) steps.pop();
    steps.push({
      kind: "stage",
      tag,
      name,
      title: nameStep(tag, name),
      count: repeats ? previous.count + 1 : 1,
      last: message,
    });
  }
  return steps;
}

export function findLatestReport(
  messages: readonly ReportMessage[],
): ReportMessage | undefined {
  return messages.findLast(
    ({ message, documents }) =>
      message.status !== "deleted" && findReportTag(documents) !== null,
  );
}

export function reportThreadHref(
  workspaceSlug: string,
  report: Pick<AgentReportDto, "conversation" | "rootMessageId">,
  messageId?: string,
): string {
  const { channelSlug, conversationId } = report.conversation;
  const query = new URLSearchParams({ thread: report.rootMessageId });
  if (messageId !== undefined) query.set("message", messageId);
  return channelSlug === null
    ? `/w/${workspaceSlug}/dm/${conversationId}?${query}`
    : `/w/${workspaceSlug}/channels/${channelSlug}?${query}`;
}

export interface ReportFilters {
  readonly whose: "mine" | "all";
  readonly ai: string | null;
  readonly conversation: string | null;
  readonly stage: WorkflowStatusTag | null;
}

export function parseReportId(raw: string): string | null {
  return UUID_PATTERN.test(raw) ? raw.toLowerCase() : null;
}

export function buildReportsQuery(
  filters: ReportFilters,
  cursor: string,
): URLSearchParams {
  const query = new URLSearchParams({
    audience: filters.whose,
    includeWaiting: "true",
    includeHeld: "true",
    includeSteps: "true",
  });
  if (filters.ai !== null) query.set("aiParticipantId", filters.ai);
  if (filters.conversation !== null)
    query.set("conversationId", filters.conversation);
  if (filters.stage !== null) query.set("stage", filters.stage);
  if (cursor !== "") query.set("cursor", cursor);
  return query;
}

function placeOfGroup({ group }: HomeRow): number {
  return REPORT_GROUPS.findIndex(({ id }) => id === group);
}

function compareRows(a: HomeRow, b: HomeRow): number {
  return (
    placeOfGroup(a) - placeOfGroup(b) ||
    Date.parse(b.newestAt) - Date.parse(a.newestAt) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function mergeHomePages(
  pages: readonly ListAgentReportsResponseDto[],
): readonly HomeRow[] {
  const byId = new Map<string, HomeRow>();
  for (const { reports, waiting = [], held = [] } of pages) {
    const tasks = reports.map(toTaskRow);
    const needs = [
      ...tasks.filter((row) => row.group === "needs_you"),
      ...waiting.map(toItemRow),
      ...held.map(toHeldRow),
    ].sort(compareRows);
    const others = tasks.filter((row) => row.group !== "needs_you");
    for (const row of [...needs, ...others])
      if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()];
}

export function waitingItemHref(
  workspaceSlug: string,
  item: Pick<WaitingItemDto, "originMessageId"> & {
    readonly conversation: Pick<
      WaitingItemDto["conversation"],
      "channelSlug" | "conversationId"
    >;
  },
): string {
  const { channelSlug, conversationId } = item.conversation;
  const path =
    channelSlug === null
      ? `/w/${workspaceSlug}/dm/${conversationId}`
      : `/w/${workspaceSlug}/channels/${channelSlug}`;
  return item.originMessageId === null
    ? path
    : `${path}?thread=${item.originMessageId}`;
}
