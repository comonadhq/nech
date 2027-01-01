import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type Result,
} from "@nech/auth";
import {
  decodeAgentReportCursor,
  encodeAgentReportCursor,
  pageAgentReports,
  parseAgentReportQuery,
  toListAgentReportsWireRecord,
  type AgentReportAi,
  type AgentReportQuery,
  type HeldText,
  type WaitingItem,
  type WaitingParty,
} from "@nech/domain";
import { expect, test } from "bun:test";
import { Effect } from "effect";

function must<T>(result: Result<T, unknown>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-26T12:00:00.000Z");
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000);

const claude: AgentReportAi = {
  participantId: must(parseParticipantId(uuid(1))),
  displayName: "Claude",
  kind: "agent",
  primaryProvider: "claude",
  ownerParticipantId: must(parseParticipantId(uuid(2))),
  ownerDisplayName: "Alice Owner",
};
const dana = {
  participantId: must(parseParticipantId(uuid(3))),
  displayName: "Dana Reed",
  kind: "external_contact",
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
} satisfies WaitingParty;
const alice = {
  participantId: must(parseParticipantId(uuid(2))),
  observedAt: NOW,
};
const chat = (n: number) => ({
  conversationId: must(parseConversationId(uuid(n))),
  kind: "private_channel" as const,
  channelSlug: `room-${n}`,
  channelName: `Room ${n}`,
  archived: false,
});

const held = (n: number, ago: number): HeldText => ({
  heldTextId: uuid(100 + n),
  form: n % 2 === 0 ? "answer" : "message",
  ai: claude,
  asker: dana,
  conversation: chat(10 + (n % 2)),
  title: "When do the 40 chairs arrive?",
  originMessageId: must(parseMessageId(uuid(200 + n))),
  newestAt: minutesAgo(ago),
  closesAt: new Date(NOW.getTime() + 60_000),
});
const approval = (ago: number): WaitingItem => ({
  itemId: uuid(500 + ago),
  kind: "approval",
  status: "pending",
  side: "asked",
  title: "Pay the invoice",
  about: null,
  from: claude,
  conversation: chat(10),
  originMessageId: null,
  newestAt: minutesAgo(ago),
  closesAt: null,
  isPeerGone: false,
  question: null,
  answer: null,
  isAnswerCut: false,
});
const query = (over: Partial<AgentReportQuery> = {}): AgentReportQuery => ({
  _tag: "AgentReportQuery",
  audience: "mine",
  includeWaiting: true,
  includeHeld: true,
  includeSteps: false,
  limit: 50,
  ...over,
});

test("[control:held-text-order] held texts and other items stand in one order by time, on pages of each size, and count in Needs you", () => {
  const items = [approval(1), approval(4)];
  const texts = [held(1, 2), held(2, 3), held(3, 5)];
  const inOrder = [
    items[0]?.itemId,
    uuid(101),
    uuid(102),
    items[1]?.itemId,
    uuid(103),
  ];
  for (const limit of [1, 2, 5]) {
    const seen: string[] = [];
    let cursor: AgentReportQuery["cursor"];
    do {
      const page = pageAgentReports(
        [],
        query({ limit, cursor }),
        alice,
        items,
        texts,
      );
      expect(page.counts.needs_you).toBe(5);
      const rows = [
        ...page.waiting.map(({ itemId, newestAt }) => ({
          id: itemId,
          newestAt,
        })),
        ...page.held.map(({ heldTextId, newestAt }) => ({
          id: heldTextId,
          newestAt,
        })),
      ].sort((a, b) => b.newestAt.getTime() - a.newestAt.getTime());
      seen.push(...rows.map(({ id }) => id));
      cursor =
        page.nextCursor === null
          ? undefined
          : must(
              decodeAgentReportCursor(encodeAgentReportCursor(page.nextCursor)),
            );
    } while (cursor !== undefined);
    expect<readonly (string | undefined)[]>(seen).toEqual(inOrder);
  }
});

test("[control:held-text-filters] a held text follows the filters by AI and by chat, and a stage has none", () => {
  const texts = [held(1, 1), held(2, 2)];
  const count = (over: Partial<AgentReportQuery>) =>
    pageAgentReports([], query(over), alice, [], texts).held.length;
  expect(count({ audience: "all" })).toBe(2);
  expect(count({ aiParticipantId: claude.participantId })).toBe(2);
  expect(count({ aiParticipantId: dana.participantId })).toBe(2);
  expect(count({ aiParticipantId: must(parseParticipantId(uuid(9))) })).toBe(0);
  expect(count({ conversationId: chat(10).conversationId })).toBe(1);
  expect(count({ stage: "QUESTION" })).toBe(0);
  const page = pageAgentReports([], query(), alice, [], texts);
  expect(page.ais).toEqual([claude, dana]);
  expect(page.conversations).toEqual([chat(10), chat(11)]);
});

test("[control:held-text-opt-in] a tab that does not ask for held texts gets the old answer and the old number", () => {
  expect(Effect.runSync(parseAgentReportQuery({})).includeHeld).toBe(false);
  const wire = (includeHeld: boolean) =>
    toListAgentReportsWireRecord({
      ...pageAgentReports([], query({ includeHeld }), alice, [], [held(1, 1)]),
      hasOlderReports: false,
      isReadOnly: false,
    });
  expect(wire(false)).not.toHaveProperty("held");
  expect(wire(false).counts.needs_you).toBe(0);
  expect(wire(true).held).toEqual([
    {
      ...held(1, 1),
      newestAt: "2026-12-26T11:59:00.000Z",
      closesAt: "2026-12-26T12:01:00.000Z",
    },
  ]);
});
