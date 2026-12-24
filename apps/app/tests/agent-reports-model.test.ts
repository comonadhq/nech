import { describe, expect, test } from "bun:test";
import {
  parseRichMessageBlocks,
  WORKFLOW_STATUS_TAGS,
  type AgentReportDto,
} from "@nech/contracts";
import {
  buildReportsQuery,
  findLatestReport,
  foldReportTrace,
  groupReports,
  holdReportOrder,
  mergeReportPages,
  reportThreadHref,
  type ReportMessage,
} from "../src/lib/agent-reports-model";
import { parseListAgentReportsResponse } from "../src/lib/m5-client-model";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import type { WebConversationMessage } from "../src/lib/workspace-shell-model";

const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function report(
  n: number,
  group: AgentReportDto["group"],
  over: Partial<AgentReportDto> = {},
): AgentReportDto {
  return {
    rootMessageId: uuid(n),
    ai: {
      participantId: uuid(900),
      displayName: "Codex",
      kind: "agent",
      primaryProvider: "codex",
      ownerParticipantId: uuid(901),
      ownerDisplayName: "Alice",
    },
    conversation: {
      conversationId: uuid(800),
      kind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      archived: false,
    },
    title: `Task ${n}`,
    pullRequest: null,
    stage: "PR",
    group,
    need: null,
    nextAction: "Wait",
    nextActionIsLabelled: true,
    startedAt: "2026-12-24T10:00:00.000Z",
    newestAt: "2026-12-24T11:00:00.000Z",
    ...over,
  };
}

function message(
  n: number,
  text: string,
  sender = uuid(900),
  isDeleted = false,
): ReportMessage {
  const common = {
    id: uuid(n),
    conversationId: uuid(800),
    senderParticipantId: sender,
    senderDisplayName: "Codex",
    senderHandle: "codex",
    sequence: String(n),
    kind: "message",
    requestId: null,
    handoffId: null,
    knowledgeRequestId: null,
    approvalId: null,
    correlationId: null,
    causationId: null,
    postedAt: "2026-12-24T11:00:00.000Z",
    threadRootMessageId: uuid(1),
    broadcastToChannel: false,
    replyCount: 0,
    latestReplyAt: null,
    revisionCount: 0,
    editedAt: null,
    mentions: [],
    latestReply: null,
  } as const;
  const value: WebConversationMessage = isDeleted
    ? {
        ...common,
        status: "deleted",
        deletedAt: "2026-12-24T11:00:00.000Z",
        blocks: [],
      }
    : {
        ...common,
        status: "live",
        deletedAt: null,
        blocks: [{ type: "text", text }],
      };
  return {
    message: value,
    documents: parseRichMessageBlocks([
      {
        text,
        policy: { allowInternalWorkspaceLinks: false, workspaceOrigins: [] },
      },
    ]),
  };
}

describe("agent reports on Home", () => {
  test("[control:b02-hold-order] live data changes the text of a held row, and never its place", () => {
    const held = groupReports([
      report(1, "needs_you"),
      report(2, "in_progress"),
      report(3, "in_progress"),
    ]);
    const next = holdReportOrder(held, [
      report(9, "needs_you"),
      report(3, "needs_you", { stage: "QUESTION" }),
      report(1, "finished", { stage: "DONE" }),
      report(2, "in_progress", { nextAction: "Merge" }),
    ]);
    const places = (sections: typeof held) =>
      sections.map(({ group, rows }) => [
        group,
        rows.map((row) => row.rootMessageId),
      ]);
    expect(places(next.sections)).toEqual(places(held));
    expect(next.sections[0]?.rows[0]?.stage).toBe("DONE");
    expect(next.sections[1]?.rows[0]?.nextAction).toBe("Merge");
    expect(next.hasNewOrder).toBe(true);
    expect(
      holdReportOrder(
        held,
        held.flatMap(({ rows }) => rows),
      ),
    ).toEqual({
      sections: held,
      hasNewOrder: false,
    });
  });

  test("[control:b02-hold-gone] a held row that left the list no longer needs the person, and the new order is offered", () => {
    const held = groupReports([
      report(1, "needs_you", { need: "mention" }),
      report(2, "needs_you", { need: "question" }),
    ]);
    const next = holdReportOrder(held, [
      report(2, "needs_you", { need: "question" }),
    ]);
    expect(
      next.sections[0]?.rows.map(({ rootMessageId, need }) => [
        rootMessageId,
        need,
      ]),
    ).toEqual([
      [uuid(1), null],
      [uuid(2), "question"],
    ]);
    expect(next.hasNewOrder).toBe(true);
  });

  test("[control:b02-hold-same-group] a new order inside one group is offered", () => {
    const [a, b] = [report(1, "in_progress"), report(2, "in_progress")];
    expect(holdReportOrder(groupReports([a, b]), [b, a]).hasNewOrder).toBe(
      true,
    );
  });

  test("[control:b02-trace] repeated stages and replies of one person each fold into one line", () => {
    const steps = foldReportTrace([
      message(1, "[START] Go"),
      message(2, "[REVIEW] One"),
      message(3, "[REVIEW] Two"),
      message(4, "gone", uuid(900), true),
      message(5, "[REVIEW] Three"),
      message(6, "Please hurry", uuid(901)),
      message(7, "Thanks", uuid(901)),
      message(8, "On it"),
      message(9, "[MERGED] Done"),
    ]);
    expect(
      steps.map((step) => [
        step.kind === "stage" ? step.tag : "replies",
        step.count,
        step.last.sequence,
      ]),
    ).toEqual([
      ["START", 1, "1"],
      ["REVIEW", 3, "5"],
      ["replies", 2, "7"],
      ["replies", 1, "8"],
      ["MERGED", 1, "9"],
    ]);
  });

  test("[control:b02-latest-report] the latest report is the newest live Message with a tag", () => {
    expect(
      findLatestReport([
        message(1, "[START] Go"),
        message(2, "[PR] Ready"),
        message(3, "Looks good", uuid(901)),
      ])?.message.sequence,
    ).toBe("2");
  });

  test("[control:b02-merge-pages] a task that moved between two pages shows once", () => {
    const page = {
      observedAt: "2026-12-24T12:00:00.000Z",
      counts: { needs_you: 0, in_progress: 2, quiet: 0, finished: 0 },
      ais: [],
      conversations: [],
      hasOlderReports: false,
      nextCursor: null,
    };
    expect(
      mergeReportPages([
        { ...page, reports: [report(1, "in_progress")] },
        {
          ...page,
          reports: [report(1, "in_progress"), report(2, "in_progress")],
        },
      ]).map((row) => row.rootMessageId),
    ).toEqual([uuid(1), uuid(2)]);
  });

  test("[control:b02-home-url] a sign-in keeps the filters of Home and drops what it does not know", () => {
    const id = uuid(7);
    for (const stage of WORKFLOW_STATUS_TAGS)
      expect(sanitizeReturnUrl(`/w/team?stage=${stage}`)).toBe(
        `/w/team?stage=${stage}`,
      );
    expect(
      sanitizeReturnUrl(
        `/w/team?whose=all&ai=${id}&in=${id}&report=${id}&evil=1`,
      ),
    ).toBe(`/w/team?whose=all&ai=${id}&in=${id}&report=${id}`);
    expect(sanitizeReturnUrl("/w/team?whose=me&stage=SHIPPED&ai=x")).toBe(
      "/w/team",
    );
    expect(sanitizeReturnUrl(`/w/team?channel=general&report=${id}`)).toBe(
      "/w/team?channel=general",
    );
  });

  test("[control:b02-links] a report links to its Thread in a Channel and in a direct message", () => {
    const row = report(5, "in_progress");
    expect(reportThreadHref("team", row, uuid(6))).toBe(
      `/w/team/channels/general?thread=${uuid(5)}&message=${uuid(6)}`,
    );
    expect(
      reportThreadHref("team", {
        ...row,
        conversation: { ...row.conversation, channelSlug: null, kind: "dm" },
      }),
    ).toBe(`/w/team/dm/${uuid(800)}?thread=${uuid(5)}`);
    expect(
      buildReportsQuery(
        { whose: "mine", ai: null, conversation: null, stage: "CI" },
        "",
      ).toString(),
    ).toBe("audience=mine&stage=CI");
  });

  test("[control:b02-response] the client refuses a response with an unknown group", () => {
    const response = {
      observedAt: "2026-12-24T12:00:00.000Z",
      reports: [report(1, "quiet")],
      counts: { needs_you: 0, in_progress: 0, quiet: 1, finished: 0 },
      ais: [report(1, "quiet").ai],
      conversations: [report(1, "quiet").conversation],
      hasOlderReports: false,
      nextCursor: null,
    };
    expect(parseListAgentReportsResponse(response)).toEqual(response);
    expect(
      parseListAgentReportsResponse({
        ...response,
        reports: [{ ...report(1, "quiet"), group: "later" }],
      }),
    ).toBeUndefined();
  });
});
