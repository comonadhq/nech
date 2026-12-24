import {
  findReportTag,
  type AgentReportDto,
  type ListAgentReportsResponseDto,
  type RichTextDocument,
  type WorkflowStatusTag,
} from "@nech/contracts";
import { UUID_PATTERN } from "./return-url";
import type { WebConversationMessage } from "./workspace-shell-model";

export type ReportGroup = AgentReportDto["group"];

export const REPORT_GROUPS = [
  { id: "needs_you", title: "Needs you" },
  { id: "in_progress", title: "In progress" },
  { id: "quiet", title: "No news for a day" },
  { id: "finished", title: "Finished" },
] as const satisfies readonly {
  readonly id: ReportGroup;
  readonly title: string;
}[];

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

export interface ReportSection {
  readonly group: ReportGroup;
  readonly rows: readonly AgentReportDto[];
}

export function groupReports(
  reports: readonly AgentReportDto[],
): readonly ReportSection[] {
  return REPORT_GROUPS.map(({ id }) => ({
    group: id,
    rows: reports.filter((report) => report.group === id),
  }));
}

export interface HeldReports {
  readonly sections: readonly ReportSection[];
  readonly hasNewOrder: boolean;
}

function orderKey(sections: readonly ReportSection[]): string {
  return sections
    .map(
      ({ group, rows }) =>
        `${group}:${rows.map((row) => row.rootMessageId).join(",")}`,
    )
    .join(";");
}

export function holdReportOrder(
  held: readonly ReportSection[],
  latest: readonly AgentReportDto[],
): HeldReports {
  const latestById = new Map(latest.map((row) => [row.rootMessageId, row]));
  return {
    sections: held.map(({ group, rows }) => ({
      group,
      rows: rows.map(
        (row) => latestById.get(row.rootMessageId) ?? { ...row, need: null },
      ),
    })),
    hasNewOrder: orderKey(held) !== orderKey(groupReports(latest)),
  };
}

export type TraceStep =
  | {
      readonly kind: "stage";
      readonly tag: WorkflowStatusTag;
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
    const tag = findReportTag(documents);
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
    const repeats = previous?.kind === "stage" && previous.tag === tag;
    if (repeats) steps.pop();
    steps.push({
      kind: "stage",
      tag,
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
  const query = new URLSearchParams({ audience: filters.whose });
  if (filters.ai !== null) query.set("aiParticipantId", filters.ai);
  if (filters.conversation !== null)
    query.set("conversationId", filters.conversation);
  if (filters.stage !== null) query.set("stage", filters.stage);
  if (cursor !== "") query.set("cursor", cursor);
  return query;
}

export function mergeReportPages(
  pages: readonly ListAgentReportsResponseDto[],
): readonly AgentReportDto[] {
  const byId = new Map<string, AgentReportDto>();
  for (const page of pages)
    for (const report of page.reports)
      if (!byId.has(report.rootMessageId))
        byId.set(report.rootMessageId, report);
  return [...byId.values()];
}
