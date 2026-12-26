import { describe, expect, test } from "bun:test";
import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
} from "@nech/auth";
import { WORKFLOW_STATUS_TAGS } from "@nech/contracts";
import {
  classifyAgentReport,
  decodeAgentReportCursor,
  encodeAgentReportCursor,
  pageAgentReports,
  parseAgentReportQuery,
  selectWaitingItems,
  toListAgentReportsWireRecord,
  type AgentReport,
  type AgentReportConversation,
  type AgentReportQuery,
  type WaitingItem,
  type WaitingItemFacts,
} from "@nech/domain";
import { Effect } from "effect";

function must<T>(
  result: { readonly ok: true; readonly value: T } | { readonly ok: false },
): T {
  if (!result.ok) throw new Error("invalid fixture");
  return result.value;
}
const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = (n: number) => must(parseParticipantId(uuid(n)));
const conversation = (n: number): AgentReportConversation => ({
  conversationId: must(parseConversationId(uuid(n))),
  kind: "public_channel",
  channelSlug: `channel-${n}`,
  channelName: `Channel ${n}`,
  archived: false,
});

const NOW = new Date("2026-12-25T12:00:00.000Z");
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const alice = {
  participantId: person(1),
  displayName: "Alice",
  kind: "human" as const,
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
};
const codex = {
  participantId: person(2),
  displayName: "Codex",
  kind: "agent" as const,
  primaryProvider: "codex",
  ownerParticipantId: person(1),
  ownerDisplayName: "Alice",
};
const asAlice = { participantId: alice.participantId, observedAt: NOW };
const asCodex = { participantId: codex.participantId, observedAt: NOW };

function approval(over: Partial<WaitingItemFacts> = {}): WaitingItemFacts {
  return {
    itemId: uuid(500),
    kind: "approval",
    status: "pending",
    turn: null,
    title: "deploy.production",
    about: "Customers get the new version.",
    conversation: conversation(10),
    originMessageId: must(parseMessageId(uuid(501))),
    asker: codex,
    asked: alice,
    waitsSince: minutes(-5),
    closesAt: minutes(30),
    goneSide: null,
    isClaimed: false,
    question: null,
    answer: null,
    isAnswerCut: false,
    ...over,
  };
}

const query = (over: Partial<AgentReportQuery> = {}): AgentReportQuery => ({
  _tag: "AgentReportQuery",
  audience: "all",
  includeWaiting: true,
  includeHeld: false,
  includeSteps: false,
  limit: 50,
  ...over,
});

function reports(count: number): readonly AgentReport[] {
  return Array.from({ length: count }, (_, i) => {
    const base = {
      messageId: must(parseMessageId(uuid(1000 + i))),
      postedAt: minutes(-(i % 7)),
      senderParticipantId: codex.participantId,
      title: `Task ${i}`,
      nextAction: null,
      pullRequest: null,
      stepName: null,
      tag: WORKFLOW_STATUS_TAGS[i % 10] ?? "START",
    };
    return classifyAgentReport(
      {
        ai: codex,
        conversation: conversation(10 + (i % 2)),
        root: base,
        latestReport: base,
        latestStage: "START",
        newest: base,
        newestMentionsViewer: i % 4 === 0,
      },
      asAlice,
    );
  });
}

function items(count: number): readonly WaitingItem[] {
  return selectWaitingItems(
    Array.from({ length: count }, (_, i) =>
      approval({
        itemId: uuid(5000 + i),
        waitsSince: minutes(-(i % 7)),
        conversation: conversation(10 + (i % 2)),
      }),
    ),
    asAlice,
  );
}

describe("waiting items", () => {
  test("an item names the other side, and only its person has it", () => {
    expect(selectWaitingItems([approval()], asAlice)).toEqual([
      {
        itemId: uuid(500),
        kind: "approval",
        status: "pending",
        side: "asked",
        title: "deploy.production",
        about: "Customers get the new version.",
        from: codex,
        conversation: conversation(10),
        originMessageId: must(parseMessageId(uuid(501))),
        newestAt: minutes(-5),
        closesAt: minutes(30),
        isPeerGone: false,
        question: null,
        answer: null,
        isAnswerCut: false,
      },
    ]);
    expect(selectWaitingItems([approval()], asCodex)).toEqual([]);
    const asked = approval({
      status: "clarification_requested",
      turn: "asker",
    });
    expect(selectWaitingItems([asked], asAlice)).toEqual([]);
    expect(selectWaitingItems([asked], asCodex)).toMatchObject([
      { side: "asker", from: alice },
    ]);
  });

  test("an item in an archived Channel or after its expiry is not there", () => {
    const archived = { ...conversation(10), archived: true };
    const handoff = {
      kind: "handoff",
      status: "open",
      closesAt: null,
    } as const;
    expect(
      selectWaitingItems(
        [
          approval({ ...handoff, itemId: uuid(1), conversation: archived }),
          approval({
            ...handoff,
            itemId: uuid(2),
            goneSide: "asker",
            conversation: { ...conversation(10), kind: "dm" },
          }),
          approval({ itemId: uuid(3), closesAt: NOW }),
          approval({ itemId: uuid(4), conversation: archived }),
        ],
        asAlice,
      ).map(({ itemId }) => itemId),
    ).toEqual([uuid(4)]);
  });

  test("[control:b05-pages-equal-list] the pages joined in order have each task and item one time, and the count is their number", () => {
    const tasks = reports(23);
    const waiting = items(17);
    const id = (page: ReturnType<typeof pageAgentReports>) => [
      ...page.reports.map(({ rootMessageId }): string => rootMessageId),
      ...page.waiting.map(({ itemId }) => itemId),
    ];
    const whole = pageAgentReports(
      tasks,
      query({ limit: 100 }),
      asAlice,
      waiting,
    );
    const needing = tasks.filter(({ group }) => group === "needs_you").length;
    expect(whole.counts.needs_you).toBe(needing + 17);
    expect(new Set(id(whole)).size).toBe(40);
    for (const limit of [1, 7, 39, 40]) {
      const joined: string[] = [];
      const times: number[] = [];
      let cursor: AgentReportQuery["cursor"];
      do {
        const page = pageAgentReports(
          tasks,
          query({ limit, cursor }),
          asAlice,
          waiting,
        );
        expect(page.counts).toEqual(whole.counts);
        expect(id(page).length).toBeLessThanOrEqual(limit);
        joined.push(...id(page));
        const inPage = [
          ...page.reports
            .filter(({ group }) => group === "needs_you")
            .map(({ newestAt }) => newestAt.getTime()),
          ...page.waiting.map(({ newestAt }) => newestAt.getTime()),
        ].toSorted((a, b) => b - a);
        times.push(...inPage);
        cursor =
          page.nextCursor === null
            ? undefined
            : must(
                decodeAgentReportCursor(
                  encodeAgentReportCursor(page.nextCursor),
                ),
              );
      } while (cursor !== undefined);
      expect(joined.toSorted()).toEqual(id(whole).toSorted());
      expect(times).toEqual(times.toSorted((a, b) => b - a));
    }
  });

  test("[control:b05-item-filters] an item follows the filters by AI and by Channel, and a stage has no items", () => {
    const waiting = items(4);
    const count = (over: Partial<AgentReportQuery>) =>
      pageAgentReports([], query(over), asAlice, waiting).waiting.length;
    expect(count({})).toBe(4);
    expect(count({ audience: "mine" })).toBe(4);
    expect(count({ aiParticipantId: codex.participantId })).toBe(4);
    expect(count({ aiParticipantId: person(9) })).toBe(0);
    expect(count({ conversationId: conversation(10).conversationId })).toBe(2);
    expect(count({ stage: "QUESTION" })).toBe(0);
    const offered = pageAgentReports([], query(), asAlice, waiting);
    expect(offered.ais).toEqual([codex]);
    expect(offered.conversations).toEqual([conversation(10), conversation(11)]);
  });

  test("[control:b05-opt-in] a tab that does not ask for the items gets the old answer", () => {
    expect(Effect.runSync(parseAgentReportQuery({})).includeWaiting).toBe(
      false,
    );
    const wire = (includeWaiting: boolean) =>
      toListAgentReportsWireRecord({
        ...pageAgentReports([], query({ includeWaiting }), asAlice, items(1)),
        hasOlderReports: false,
        isReadOnly: true,
      });
    expect(Object.keys(wire(false)).toSorted()).toEqual([
      "ais",
      "conversations",
      "counts",
      "hasOlderReports",
      "nextCursor",
      "observedAt",
      "reports",
    ]);
    expect(wire(false).counts.needs_you).toBe(0);
    expect(wire(true).isReadOnly).toBe(true);
    expect(wire(true).waiting).toEqual([
      {
        itemId: uuid(5000),
        kind: "approval",
        status: "pending",
        side: "asked",
        title: "deploy.production",
        about: "Customers get the new version.",
        from: codex,
        conversation: conversation(10),
        originMessageId: uuid(501),
        newestAt: NOW.toISOString(),
        closesAt: minutes(30).toISOString(),
        isPeerGone: false,
        question: null,
        answer: null,
        isAnswerCut: false,
      },
    ]);
  });
});
