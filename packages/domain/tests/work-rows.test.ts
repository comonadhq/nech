import { describe, expect, test } from "bun:test";
import {
  parseConversationId,
  parseParticipantId,
  type ParticipantId,
} from "@nech/auth";
import {
  QUIET_AFTER_MS,
  REQUEST_STATUS_VALUES,
  HANDOFF_STATUS_VALUES,
  selectWorkItems,
  toWorkLine,
  workLineSource,
  type WorkAction,
  type WorkGroup,
  type WorkHandoffFacts,
  type WorkItemFacts,
  type WorkLineKind,
  type WorkQuery,
  type WorkRequestFacts,
  type WorkSnapshot,
} from "@nech/domain";

function must<T>(
  result: { readonly ok: true; readonly value: T } | { readonly ok: false },
): T {
  if (!result.ok) throw new Error("invalid fixture");
  return result.value;
}
const uuid = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-25T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const party = (n: number, displayName: string) => ({
  participantId: must(parseParticipantId(uuid(n))),
  displayName,
  kind: "human" as const,
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
});
const maya = party(1, "Maya");
const bob = party(2, "Bob");
const lena = party(3, "Lena");
const chat = (n: number, slug: string) => ({
  conversationId: must(parseConversationId(uuid(n))),
  kind: "public_channel" as const,
  channelSlug: slug,
  channelName: slug,
  archived: false,
});
const office = chat(9, "office");
const fair = chat(10, "fair");

const request = (over: Partial<WorkRequestFacts> = {}): WorkRequestFacts => ({
  itemId: uuid(100),
  kind: "request",
  status: "requested",
  awaiting: null,
  isClaimable: false,
  requiresReview: true,
  requiredCapabilities: [],
  expiresAt: new Date(NOW.getTime() + 60_000),
  leaseExpiresAt: null,
  title: "Insurance for the workshop",
  conversation: office,
  starter: maya,
  holder: bob,
  goneSide: null,
  changedAt: ago(60_000),
  ...over,
});
const handoff = (over: Partial<WorkHandoffFacts> = {}): WorkHandoffFacts => ({
  itemId: uuid(200),
  kind: "handoff",
  status: "open",
  title: "Photos of the autumn shoot",
  conversation: office,
  starter: maya,
  holder: bob,
  goneSide: null,
  changedAt: ago(60_000),
  ...over,
});
const free = (over: Partial<WorkRequestFacts> = {}) =>
  request({ isClaimable: true, holder: null, ...over });

const WINDOW = 50;
const query = (over: Partial<WorkQuery> = {}): WorkQuery => ({
  windows: {
    needs_you: WINDOW,
    in_progress: WINDOW,
    silent: WINDOW,
    waits_for_others: WINDOW,
    not_started: WINDOW,
    finished: WINDOW,
    closed: WINDOW,
  },
  ...over,
});
const readBy = (
  viewer: { readonly participantId: ParticipantId },
  open: readonly WorkItemFacts[],
  over: Partial<WorkSnapshot> = {},
  asked: WorkQuery = query(),
) =>
  selectWorkItems(
    {
      open,
      hasMoreOpenItems: false,
      closed: {
        counts: {
          finished: 0,
          declined: 0,
          failed: 0,
          cancelled: 0,
          expired: 0,
        },
        rowsOfState: [],
      },
      people: new Map(
        [maya, bob, lena].map(({ participantId }) => [
          participantId,
          {
            capabilities: ["contracts"],
            conversationIds: new Set([
              office.conversationId,
              fair.conversationId,
            ]),
          },
        ]),
      ),
      isWorkspaceWritable: true,
      ...over,
    },
    asked,
    { participantId: viewer.participantId, observedAt: NOW },
  );
const stepOf = (
  viewer: { readonly participantId: ParticipantId },
  item: WorkItemFacts,
  over: Partial<WorkSnapshot> = {},
) =>
  readBy(viewer, [item], over).groups.flatMap(({ rows }) => rows)[0]
    ?.nextAction;

describe("the group Silent", () => {
  test.each<[string, WorkItemFacts, WorkGroup]>([
    [
      "a task with a change less than a day ago",
      request({ status: "accepted", changedAt: ago(QUIET_AFTER_MS - 1) }),
      "in_progress",
    ],
    [
      "a task with no change for a day",
      request({ status: "accepted", changedAt: ago(QUIET_AFTER_MS) }),
      "silent",
    ],
    [
      "a Handoff with no change for a day",
      handoff({ status: "accepted", changedAt: ago(QUIET_AFTER_MS) }),
      "silent",
    ],
    [
      "an old question, which waits for a person",
      request({
        status: "needs_input",
        awaiting: "requester",
        changedAt: ago(9 * QUIET_AFTER_MS),
      }),
      "needs_you",
    ],
    [
      "an old result, which waits for its review",
      request({ status: "submitted", changedAt: ago(9 * QUIET_AFTER_MS) }),
      "needs_you",
    ],
  ])("[control:b06-silent] %s", (_name, item, expected) => {
    const page = readBy(maya, [item]);
    expect(
      page.groups.filter(({ count }) => count > 0).map(({ group }) => group),
    ).toEqual([expected]);
  });

  test("the filter Silent shows only these items, and In progress does not show them", () => {
    const items = [
      request({ itemId: uuid(1), status: "accepted" }),
      request({
        itemId: uuid(2),
        status: "accepted",
        changedAt: ago(QUIET_AFTER_MS),
      }),
    ];
    const idsIn = (state: "in_progress" | "silent") =>
      readBy(maya, items, {}, query({ state })).groups.flatMap(({ rows }) =>
        rows.map(({ itemId }) => itemId),
      );
    expect(idsIn("silent")).toEqual([uuid(2)]);
    expect(idsIn("in_progress")).toEqual([uuid(1)]);
  });
});

describe("the next step of a row", () => {
  test.each<[string, WorkItemFacts, WorkAction | null, WorkAction | null]>([
    ["a new Request", request(), null, "accept"],
    ["a new Handoff", handoff(), null, "accept"],
    ["a free Request", free(), null, "claim"],
    [
      "a free Request with an unknown need",
      free({ requiredCapabilities: ["law"] }),
      null,
      null,
    ],
    [
      "a free Request of somebody who left",
      free({ goneSide: "asker" }),
      null,
      null,
    ],
    ["a task", request({ status: "accepted" }), null, "respond"],
    [
      "a Handoff in work",
      handoff({ status: "accepted" }),
      null,
      "return_result",
    ],
    [
      "a question",
      request({ status: "needs_input", awaiting: "requester" }),
      "provide_input",
      null,
    ],
    [
      "a result that came back",
      request({ status: "needs_input", awaiting: "assignee" }),
      null,
      "respond",
    ],
    [
      "a question about a Handoff",
      handoff({ status: "needs_clarification" }),
      "provide_clarification",
      null,
    ],
    ["a result", request({ status: "submitted" }), "complete", null],
    [
      "the result of a Handoff",
      handoff({ status: "returned" }),
      "complete",
      null,
    ],
    [
      "a question for somebody who left",
      request({
        status: "needs_input",
        awaiting: "requester",
        goneSide: "asker",
      }),
      null,
      "fail",
    ],
    ["a task after its deadline", request({ expiresAt: NOW }), null, null],
    ["a finished task", request({ status: "completed" }), null, null],
  ])(
    "[control:b06-next-action] %s: %#",
    (_name, item, forStarter, forHolder) => {
      expect([stepOf(maya, item), stepOf(bob, item)]).toEqual([
        forStarter,
        forHolder,
      ]);
    },
  );

  test("the Read-Only Lock leaves no next step", () => {
    expect(stepOf(bob, request(), { isWorkspaceWritable: false })).toBeNull();
  });

  test("[control:b06-waits-has-action] each item that waits for a person has a next step for this person", () => {
    const items: readonly WorkItemFacts[] = [
      ...REQUEST_STATUS_VALUES.flatMap((status) =>
        (status === "needs_input"
          ? (["requester", "assignee"] as const)
          : [null]
        ).flatMap((awaiting) =>
          [null, "asker" as const, "asked" as const].map((goneSide) =>
            request({ status, awaiting, goneSide }),
          ),
        ),
      ),
      ...HANDOFF_STATUS_VALUES.flatMap((status) =>
        [null, "asker" as const, "asked" as const].map((goneSide) =>
          handoff({ status, goneSide }),
        ),
      ),
    ];
    const waiting = [maya, bob].flatMap((viewer) =>
      items.flatMap((item) =>
        readBy(viewer, [item])
          .groups.flatMap(({ rows }) => rows)
          .filter(
            ({ waitsForParticipantId }) =>
              waitsForParticipantId === viewer.participantId,
          ),
      ),
    );
    expect(waiting.length).toBeGreaterThan(9);
    expect(waiting.filter(({ nextAction }) => nextAction === null)).toEqual([]);
  });
});

describe("the numbers of the filter", () => {
  const items = [
    request({ itemId: uuid(1) }),
    request({ itemId: uuid(2), conversation: fair, status: "submitted" }),
    handoff({ itemId: uuid(3), starter: lena }),
    free({ itemId: uuid(4) }),
  ];

  test("[control:b06-open-counts] each value has the number of its open items", () => {
    expect(readBy(maya, items).openCounts).toEqual({
      conversations: [
        { id: office.conversationId, count: 3 },
        { id: fair.conversationId, count: 1 },
      ],
      holders: [{ id: bob.participantId, count: 3 }],
      starters: [
        { id: maya.participantId, count: 3 },
        { id: lena.participantId, count: 1 },
      ],
      kinds: { request: 3, handoff: 1 },
    });
  });

  test("the numbers follow the filters State and Show", () => {
    expect(
      readBy(maya, items, {}, query({ state: "needs_you" })).openCounts
        ?.conversations,
    ).toEqual([{ id: fair.conversationId, count: 1 }]);
    expect(
      readBy(maya, items, {}, query({ show: { by: "open" } })).openCounts
        ?.kinds,
    ).toEqual({ request: 1, handoff: 0 });
  });

  test("there is no number when the read does not have each open item", () => {
    expect(readBy(maya, items, { hasMoreOpenItems: true }).openCounts).toBe(
      null,
    );
  });
});

describe("the short line of a row", () => {
  test.each<[string, WorkItemFacts, WorkLineKind | null]>([
    [
      "a question",
      request({ status: "needs_input", awaiting: "requester" }),
      "question",
    ],
    [
      "a result that came back",
      request({ status: "needs_input", awaiting: "assignee" }),
      "changes",
    ],
    ["a result", request({ status: "submitted" }), "result"],
    ["a finished task", request({ status: "completed" }), "result"],
    ["a declined task", request({ status: "declined" }), "reason"],
    ["a cancelled task", request({ status: "cancelled" }), "reason"],
    ["a failed task", request({ status: "failed" }), "reason"],
    ["a task after its deadline", request({ status: "expired" }), null],
    ["a new task", request(), null],
    ["a task in work", request({ status: "accepted" }), null],
    [
      "a question about a Handoff",
      handoff({ status: "needs_clarification" }),
      "question",
    ],
    ["the result of a Handoff", handoff({ status: "returned" }), "result"],
    ["a finished Handoff", handoff({ status: "completed" }), "result"],
    ["a declined Handoff", handoff({ status: "declined" }), "reason"],
    ["a Handoff in work", handoff({ status: "accepted" }), null],
  ])("[control:b06-line-source] %s", (_name, item, expected) => {
    expect(workLineSource(item)).toBe(expected);
  });

  test.each<[string, string, string | null]>([
    ["a short text", "Which offer do you want?", "Which offer do you want?"],
    [
      "the first line with text",
      "\n  \n  Three couriers.  \nThe first one costs 19 pounds.",
      "Three couriers.",
    ],
    ["spaces and tabs", "Two\t offers", "Two offers"],
    ["exactly 120 characters", "a".repeat(120), "a".repeat(120)],
    [
      "a cut at the end of a word",
      `${"word ".repeat(23)}between and after`,
      `${"word ".repeat(22)}word…`,
    ],
    ["one word that is too long", "x".repeat(200), `${"x".repeat(119)}…`],
    ["a sign with two code units", "😀".repeat(121), `${"😀".repeat(119)}…`],
    ["no text", " \n ", null],
  ])("[control:b06-line-cut] %s", (_name, text, expected) => {
    expect(toWorkLine(text)).toBe(expected);
  });

  test("a hidden character stays in the line, so the page can show its number", () => {
    expect(toWorkLine("pay\u202Eyap")).toBe("pay\u202Eyap");
  });
});
