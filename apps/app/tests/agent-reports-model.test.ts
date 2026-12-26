import { describe, expect, test } from "bun:test";
import {
  parseRichMessageBlocks,
  WORKFLOW_STATUS_TAGS,
  type AgentReportDto,
  type WaitingItemDto,
} from "@nech/contracts";
import {
  buildReportsQuery,
  findLatestReport,
  foldReportTrace,
  dropDecidedItem,
  findClockOffsetMs,
  findNextExpiryMs,
  findNextNeed,
  groupRows,
  holdRowOrder,
  mergeHomePages,
  needsViewer,
  reportThreadHref,
  toItemRow,
  toTaskRow,
  waitingItemHref,
  type HomePage,
  type HomeRow,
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

function item(n: number, over: Partial<WaitingItemDto> = {}): WaitingItemDto {
  return {
    itemId: uuid(n),
    kind: "approval",
    status: "pending",
    side: "asked",
    title: "deploy.production",
    about: "Customers get the new version.",
    from: report(1, "quiet").ai,
    conversation: report(1, "quiet").conversation,
    originMessageId: null,
    newestAt: "2026-12-24T11:00:00.000Z",
    closesAt: "2026-12-26T11:00:00.000Z",
    isPeerGone: false,
    question: null,
    answer: null,
    isAnswerCut: false,
    ...over,
  };
}

function page(input: {
  readonly reports?: readonly AgentReportDto[];
  readonly waiting?: readonly WaitingItemDto[];
  readonly needsYou?: number;
  readonly receivedAt?: string;
}): HomePage {
  return {
    observedAt: "2026-12-24T12:00:00.000Z",
    reports: input.reports ?? [],
    ...(input.waiting === undefined ? {} : { waiting: input.waiting }),
    counts: {
      needs_you: input.needsYou ?? 0,
      in_progress: 2,
      quiet: 0,
      finished: 0,
    },
    ais: [],
    conversations: [],
    hasOlderReports: false,
    nextCursor: null,
    receivedAtMs: Date.parse(input.receivedAt ?? "2026-12-24T12:00:00.000Z"),
  };
}

describe("agent reports on Home", () => {
  const task = (...args: Parameters<typeof report>) =>
    toTaskRow(report(...args));
  const describeRow = (row: HomeRow | undefined) =>
    row?.kind === "task" ? row.report : undefined;

  test("[control:b02-hold-order] live data changes the text of a held row, and never its place", () => {
    const held = groupRows([
      task(1, "needs_you"),
      task(2, "in_progress"),
      task(3, "in_progress"),
    ]);
    const next = holdRowOrder(
      held,
      [
        task(9, "needs_you"),
        task(3, "needs_you", { stage: "QUESTION" }),
        task(1, "finished", { stage: "DONE" }),
        task(2, "in_progress", { nextAction: "Merge" }),
      ],
      true,
    );
    const places = (sections: typeof held) =>
      sections.map(({ group, rows }) => [group, rows.map((row) => row.id)]);
    expect(places(next.sections)).toEqual(places(held));
    expect(describeRow(next.sections[0]?.rows[0])?.stage).toBe("DONE");
    expect(describeRow(next.sections[1]?.rows[0])?.nextAction).toBe("Merge");
    expect(next.hasNewOrder).toBe(true);
    expect(
      holdRowOrder(
        held,
        held.flatMap(({ rows }) => rows),
        true,
      ),
    ).toEqual({ sections: held, hasNewOrder: false, newNeeds: 0 });
  });

  test("[control:b02-hold-gone] a held row that left the list no longer needs the person, and the new order is offered", () => {
    const held = groupRows([
      task(1, "needs_you", { need: "mention" }),
      task(2, "needs_you", { need: "question" }),
      toItemRow(item(3)),
    ]);
    const next = holdRowOrder(
      held,
      [task(2, "needs_you", { need: "question" })],
      true,
    );
    expect(
      next.sections[0]?.rows.map((row) => [row.id, needsViewer(row)]),
    ).toEqual([
      [uuid(1), false],
      [uuid(2), true],
      [uuid(3), false],
    ]);
    expect(describeRow(next.sections[0]?.rows[0])?.need).toBeNull();
    expect(next.hasNewOrder).toBe(true);
  });

  test("[control:b05-next-page-is-not-gone] with more pages to load, only a row that comes before the last loaded one is gone", () => {
    const at = (n: number, hour: number) =>
      toItemRow(item(n, { newestAt: `2026-12-24T0${hour}:00:00.000Z` }));
    const held = groupRows([at(1, 9), at(2, 8), at(3, 7)]);
    const needs = (latest: readonly HomeRow[], isComplete: boolean) =>
      holdRowOrder(held, latest, isComplete).sections[0]?.rows.map(needsViewer);
    expect(needs([at(4, 9), at(2, 8)], false)).toEqual([false, true, true]);
    expect(needs([at(4, 9), at(2, 8)], true)).toEqual([false, true, false]);
    expect(needs([at(1, 9), task(5, "in_progress")], false)).toEqual([
      true,
      false,
      false,
    ]);
  });

  test("[control:b05-next-expiry] the list asks again when the first item expires, also with a wrong clock on the computer", () => {
    const closing = (n: number, closesAt: string | null) =>
      item(n, { closesAt });
    const at = (iso: string) => Date.parse(iso);
    expect(
      findNextExpiryMs([page({ waiting: [closing(1, null)] })]),
    ).toBeNull();
    const pages = (receivedAt: string) => [
      page({
        waiting: [closing(1, "2026-12-24T13:00:00.000Z")],
        receivedAt,
      }),
      page({
        waiting: [closing(2, "2026-12-24T12:00:30.000Z")],
        receivedAt: "2026-12-24T12:00:20.000Z",
      }),
    ];
    expect(findNextExpiryMs(pages("2026-12-24T12:00:00.000Z"))).toBe(
      at("2026-12-24T12:00:30.000Z"),
    );
    expect(findNextExpiryMs(pages("2026-12-24T12:10:00.000Z"))).toBe(
      at("2026-12-24T12:10:30.000Z"),
    );
    expect(findClockOffsetMs(pages("2026-12-24T12:10:00.000Z"))).toBe(-600_000);
  });

  test("[control:b02-hold-same-group] a new order inside one group is offered", () => {
    const [a, b] = [task(1, "in_progress"), task(2, "in_progress")];
    expect(holdRowOrder(groupRows([a, b]), [b, a], true).hasNewOrder).toBe(
      true,
    );
  });

  test("[control:b05-count-equals-rows] while a row is open, the rows that need the person and the new ones are the count", () => {
    for (let mask = 0; mask < 64; mask += 1) {
      const isIn = (n: number) => (mask & (1 << n)) !== 0;
      const all = [0, 1, 2, 3, 4, 5].map((n) =>
        n % 2 === 0
          ? task(n, isIn(n) ? "needs_you" : "in_progress")
          : toItemRow(item(n)),
      );
      const latest = all.filter((row, n) => row.kind === "task" || isIn(n));
      const { sections, newNeeds } = holdRowOrder(
        groupRows([
          task(0, "needs_you"),
          toItemRow(item(1)),
          task(2, "in_progress"),
          toItemRow(item(3)),
        ]),
        latest,
        true,
      );
      const shown = sections
        .filter(({ group }) => group === "needs_you")
        .flatMap(({ rows }) => rows)
        .filter(needsViewer).length;
      expect(shown + newNeeds).toBe(latest.filter(needsViewer).length);
    }
  });

  test("[control:b05-next-row] after a decision the next row that still needs the person opens, then the one before", () => {
    const held = groupRows([
      toItemRow(item(1)),
      toItemRow(item(2)),
      task(3, "needs_you"),
      task(4, "in_progress"),
    ]);
    const latest = [toItemRow(item(1)), toItemRow(item(2)), task(4, "quiet")];
    const { sections } = holdRowOrder(held, latest, true);
    expect(findNextNeed(sections, uuid(1))?.id).toBe(uuid(2));
    expect(findNextNeed(sections, uuid(2))?.id).toBe(uuid(1));
    expect(findNextNeed(groupRows([toItemRow(item(1))]), uuid(1))).toBeNull();
  });

  test("[control:b05-drop-decided] a decided item leaves each page and each count at once, and an unknown one changes nothing", () => {
    const pages = [
      page({ waiting: [item(1), item(2)], needsYou: 3 }),
      page({ waiting: [item(3)], needsYou: 3 }),
    ];
    const dropped = dropDecidedItem(pages, uuid(2));
    expect(mergeHomePages(dropped).map(({ id }) => id)).toEqual([
      uuid(1),
      uuid(3),
    ]);
    expect(dropped.map(({ counts }) => counts.needs_you)).toEqual([2, 2]);
    expect(dropDecidedItem(pages, uuid(9))).toBe(pages);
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
      message(9, "[STEP] Offers: one"),
      message(10, "[STEP] Offers: two"),
      message(11, "[STEP] Booked"),
      message(12, `[STEP] ${"x".repeat(21)}`),
      message(13, "[STEP] Step: again"),
      message(14, "[REVIEW] Last"),
      message(15, "[STEP] Review: the plan"),
      message(16, "[MERGED] Done"),
    ]);
    expect(
      steps.map((step) => [
        step.kind === "stage" ? step.title : "replies",
        step.count,
        step.last.sequence,
      ]),
    ).toEqual([
      ["Started", 1, "1"],
      ["Review", 3, "5"],
      ["replies", 2, "7"],
      ["replies", 1, "8"],
      ["Offers", 2, "10"],
      ["Booked", 1, "11"],
      ["Step", 1, "12"],
      ["Step", 1, "13"],
      ["Review", 1, "14"],
      ["Review", 1, "15"],
      ["Merged", 1, "16"],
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

  test("[control:b02-merge-pages] a task that moved between two pages shows once, and items stand between tasks by time", () => {
    const at = (minute: number) =>
      `2026-12-24T10:${String(minute).padStart(2, "0")}:00.000Z`;
    expect(
      mergeHomePages([
        page({
          reports: [
            report(1, "needs_you", { newestAt: at(30) }),
            report(2, "needs_you", { newestAt: at(10) }),
          ],
          waiting: [item(3, { newestAt: at(20) })],
        }),
        page({
          reports: [
            report(2, "needs_you", { newestAt: at(10) }),
            report(4, "in_progress"),
          ],
          waiting: [item(5, { newestAt: at(5) })],
        }),
      ]).map(({ id }) => id),
    ).toEqual([1, 3, 2, 5, 4].map(uuid));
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
    ).toBe(
      "audience=mine&includeWaiting=true&includeHeld=true&includeSteps=true&stage=CI",
    );
    expect(waitingItemHref("team", item(1))).toBe("/w/team/channels/general");
    expect(waitingItemHref("team", item(1, { originMessageId: uuid(6) }))).toBe(
      `/w/team/channels/general?thread=${uuid(6)}`,
    );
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
    const withItem = { ...response, waiting: [item(2)] };
    expect(parseListAgentReportsResponse(withItem)).toEqual(withItem);
    expect(
      parseListAgentReportsResponse({
        ...response,
        waiting: [{ ...item(2), secret: "x" }],
      }),
    ).toBeUndefined();
    expect(
      parseListAgentReportsResponse({
        ...response,
        reports: [{ ...report(1, "quiet"), group: "later" }],
      }),
    ).toBeUndefined();
  });
});
