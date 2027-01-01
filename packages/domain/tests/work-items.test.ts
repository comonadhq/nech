import { describe, expect, test } from "bun:test";
import {
  parseConversationId,
  parseParticipantId,
  type ParticipantId,
} from "@nech/auth";
import {
  HANDOFF_STATUS_VALUES,
  REQUEST_STATUS_VALUES,
  selectWaitingItems,
  selectWorkItems,
  toWorkItem,
  WORK_GROUPS,
  type WaitingItemFacts,
  type WorkGroup,
  type WorkHandoffFacts,
  type WorkItemFacts,
  type WorkPage,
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
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-25T12:00:00.000Z");
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const party = (n: number, displayName: string) => ({
  participantId: must(parseParticipantId(uuid(n))),
  displayName,
  kind: "human" as const,
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
});
const alice = party(1, "Alice");
const bob = party(2, "Bob");
const conversation = {
  conversationId: must(parseConversationId(uuid(9))),
  kind: "public_channel" as const,
  channelSlug: "general",
  channelName: "General",
  archived: false,
};

const directChat = {
  conversation: { ...conversation, kind: "dm" as const },
};

const request = (over: Partial<WorkRequestFacts> = {}): WorkRequestFacts => ({
  itemId: uuid(100),
  kind: "request",
  status: "requested",
  awaiting: null,
  isClaimable: false,
  requiresReview: true,
  requiredCapabilities: [],
  expiresAt: minutes(60),
  leaseExpiresAt: null,
  title: "Check the numbers",
  conversation,
  starter: alice,
  holder: bob,
  goneSide: null,
  changedAt: minutes(-5),
  ...over,
});
const handoff = (over: Partial<WorkHandoffFacts> = {}): WorkHandoffFacts => ({
  itemId: uuid(200),
  kind: "handoff",
  status: "open",
  title: "Move the refunds",
  conversation,
  starter: alice,
  holder: bob,
  goneSide: null,
  changedAt: minutes(-5),
  ...over,
});
const pool = (over: Partial<WorkRequestFacts> = {}) =>
  request({ isClaimable: true, holder: null, ...over });

const NONE_CLOSED = {
  counts: { finished: 0, declined: 0, failed: 0, cancelled: 0, expired: 0 },
  rowsOfState: [],
};
const snapshot = (
  open: readonly WorkItemFacts[],
  over: Partial<WorkSnapshot> = {},
): WorkSnapshot => ({
  open,
  hasMoreOpenItems: false,
  closed: NONE_CLOSED,
  people: new Map(),
  isWorkspaceWritable: true,
  ...over,
});
const windows = (size: number): WorkQuery["windows"] => ({
  needs_you: size,
  in_progress: size,
  silent: size,
  waits_for_others: size,
  not_started: size,
  finished: size,
  closed: size,
});
const query = (over: Partial<WorkQuery> = {}): WorkQuery => ({
  windows: windows(50),
  ...over,
});
const reader = (
  capabilities: readonly string[] | null,
  ...chats: number[]
) => ({
  capabilities,
  conversationIds: new Set(
    [9, ...chats].map((n) => must(parseConversationId(uuid(n)))),
  ),
});
const asAlice = { participantId: alice.participantId, observedAt: NOW };
const asBob = { participantId: bob.participantId, observedAt: NOW };

const rowsOf = (page: WorkPage, group: WorkGroup) =>
  page.groups.find((entry) => entry.group === group)?.rows ?? [];
const idsOf = (page: WorkPage) =>
  page.groups.flatMap(({ rows }) => rows.map(({ itemId }) => itemId));
const countsOf = (page: WorkPage) => page.groups.map(({ count }) => count);

const EXPECTED_GROUPS = {
  request: {
    requested: ["not_started", "needs_you"],
    accepted: ["in_progress", "in_progress"],
    needs_input: ["needs_you", "waits_for_others"],
    submitted: ["needs_you", "waits_for_others"],
    completed: ["finished", "finished"],
    declined: ["closed", "closed"],
    failed: ["closed", "closed"],
    cancelled: ["closed", "closed"],
    expired: ["closed", "closed"],
  },
  handoff: {
    open: ["not_started", "needs_you"],
    accepted: ["in_progress", "in_progress"],
    needs_clarification: ["needs_you", "waits_for_others"],
    returned: ["needs_you", "waits_for_others"],
    completed: ["finished", "finished"],
    declined: ["closed", "closed"],
    cancelled: ["closed", "closed"],
  },
} as const;

const groupsWithRows = (page: WorkPage) =>
  page.groups.filter(({ rows }) => rows.length > 0).map(({ group }) => group);

describe("groups of Work", () => {
  test("[control:b06-one-group] each status of each kind is in exactly one group for each person", () => {
    const items: readonly [WorkItemFacts, readonly [WorkGroup, WorkGroup]][] = [
      ...REQUEST_STATUS_VALUES.map(
        (status): [WorkItemFacts, readonly [WorkGroup, WorkGroup]] => [
          request({
            status,
            awaiting: status === "needs_input" ? "requester" : null,
          }),
          EXPECTED_GROUPS.request[status],
        ],
      ),
      ...HANDOFF_STATUS_VALUES.map(
        (status): [WorkItemFacts, readonly [WorkGroup, WorkGroup]] => [
          handoff({ status }),
          EXPECTED_GROUPS.handoff[status],
        ],
      ),
    ];
    for (const [item, [forAlice, forBob]] of items) {
      const isClosed = forAlice === "finished" || forAlice === "closed";
      const facts = snapshot(isClosed ? [] : [item], {
        closed: { ...NONE_CLOSED, rowsOfState: isClosed ? [item] : [] },
      });
      expect({
        status: item.status,
        alice: groupsWithRows(selectWorkItems(facts, query(), asAlice)),
        bob: groupsWithRows(selectWorkItems(facts, query(), asBob)),
      }).toEqual({ status: item.status, alice: [forAlice], bob: [forBob] });
    }
    expect(WORK_GROUPS).toEqual([
      "needs_you",
      "in_progress",
      "silent",
      "waits_for_others",
      "not_started",
      "finished",
      "closed",
    ]);
  });

  test("[control:b06-closed-is-not-done] only a completed item is in Finished", () => {
    const ends = (
      ["completed", "declined", "failed", "cancelled", "expired"] as const
    ).map((status, i) => request({ itemId: uuid(300 + i), status }));
    const page = selectWorkItems(
      snapshot([], { closed: { ...NONE_CLOSED, rowsOfState: ends } }),
      query(),
      asAlice,
    );
    expect(rowsOf(page, "finished").map(({ status }) => status)).toEqual([
      "completed",
    ]);
    expect(rowsOf(page, "closed").map(({ status }) => status)).toEqual([
      "expired",
      "cancelled",
      "failed",
      "declined",
    ]);
  });
});

describe("order and windows of Work", () => {
  test("the newest change is first, and equal times have one fixed order", () => {
    const page = selectWorkItems(
      snapshot([
        request({ itemId: uuid(1), changedAt: minutes(-9) }),
        handoff({ itemId: uuid(3), changedAt: minutes(-2) }),
        request({ itemId: uuid(2), changedAt: minutes(-2) }),
      ]),
      query(),
      asAlice,
    );
    expect(idsOf(page)).toEqual([uuid(3), uuid(2), uuid(1)]);
  });

  test("[control:b06-window-is-prefix] after changes, each window is the start of the ordered list", () => {
    const states = [
      { status: "requested", awaiting: null },
      { status: "accepted", awaiting: null },
      { status: "needs_input", awaiting: "assignee" },
      { status: "submitted", awaiting: null },
    ] as const;
    let items: readonly WorkRequestFacts[] = Array.from(
      { length: 1_000 },
      (_, i) =>
        request({
          itemId: uuid(1_000 + ((i * 389) % 1_000)),
          changedAt: minutes(-((i * 7) % 90)),
          ...(states[i % 4] ?? states[0]),
        }),
    );
    for (let round = 1; round <= 5; round += 1) {
      items = items.map((item, i) =>
        i % 211 === round
          ? {
              ...item,
              ...(states[(i + round) % 4] ?? states[0]),
              changedAt: minutes(round),
            }
          : item,
      );
      const whole = selectWorkItems(
        snapshot(items),
        query({ windows: windows(1_000) }),
        asAlice,
      );
      expect(new Set(idsOf(whole)).size).toBe(1_000);
      expect(countsOf(whole).reduce((sum, count) => sum + count, 0)).toBe(
        1_000,
      );
      const part = selectWorkItems(
        snapshot(items),
        query({ windows: { ...windows(50), not_started: 120 } }),
        asAlice,
      );
      expect(countsOf(part)).toEqual(countsOf(whole));
      for (const group of WORK_GROUPS)
        expect(rowsOf(part, group)).toEqual(
          rowsOf(whole, group).slice(0, group === "not_started" ? 120 : 50),
        );
    }
  });
});

describe("filters and numbers of Work", () => {
  const mixed = [
    request({ itemId: uuid(1) }),
    request({ itemId: uuid(2), status: "submitted" }),
    request({
      itemId: uuid(3),
      status: "accepted",
      holder: alice,
      starter: bob,
    }),
    handoff({ itemId: uuid(4), status: "returned" }),
    handoff({ itemId: uuid(5), starter: bob, holder: alice }),
    pool({ itemId: uuid(6), starter: bob, requiredCapabilities: ["sql"] }),
    pool({ itemId: uuid(7), starter: bob, requiredCapabilities: ["rust"] }),
    pool({ itemId: uuid(8) }),
  ];
  const full = snapshot(mixed, {
    closed: {
      counts: { finished: 6, declined: 3, failed: 1, cancelled: 2, expired: 4 },
      rowsOfState: [],
    },
    people: new Map([
      [alice.participantId, reader(["sql"])],
      [bob.participantId, reader([])],
    ]),
  });

  test("with no filter the page counts each group, and the numbers of the viewer", () => {
    const page = selectWorkItems(full, query(), asAlice);
    expect(countsOf(page)).toEqual([3, 1, 0, 0, 4, 6, 10]);
    expect(page.numbers).toEqual({
      waiting: 3,
      inHands: 1,
      openToClaim: 3,
      fits: 1,
    });
  });

  test("a filter by State counts only that state, and the menu keeps the number of each state", () => {
    const declined = request({ itemId: uuid(50), status: "declined" });
    const page = selectWorkItems(
      { ...full, closed: { ...full.closed, rowsOfState: [declined] } },
      query({ state: "declined" }),
      asAlice,
    );
    expect(countsOf(page)).toEqual([0, 0, 0, 0, 0, 0, 3]);
    expect(idsOf(page)).toEqual([uuid(50)]);
    expect(page.stateCounts).toEqual({
      needs_you: 3,
      in_progress: 1,
      silent: 0,
      waits_for_others: 0,
      not_started: 4,
      finished: 6,
      closed: 10,
      declined: 3,
      failed: 1,
      cancelled: 2,
      expired: 4,
    });
    expect(
      idsOf(selectWorkItems(full, query({ state: "needs_you" }), asAlice)),
    ).toEqual([uuid(5), uuid(4), uuid(2)]);
  });

  test("a colleague who opens the link gets the items that wait for the named person", () => {
    const waitingOnAlice = query({
      show: { by: "waiting", participantId: alice.participantId },
    });
    const forAlice = selectWorkItems(full, waitingOnAlice, asAlice);
    const forBob = selectWorkItems(full, waitingOnAlice, asBob);
    expect(idsOf(forAlice)).toEqual([uuid(5), uuid(4), uuid(2)]);
    expect(idsOf(forBob).toSorted()).toEqual(idsOf(forAlice).toSorted());
    expect(countsOf(forBob)).toEqual([0, 0, 0, 2, 1, 0, 0]);
    expect(forBob.numbers.waiting).toBe(1);
  });

  test("'open to claim' is the same for each reader, and a match needs each Capability and a different requester", () => {
    const open = query({ show: { by: "open" } });
    expect(idsOf(selectWorkItems(full, open, asAlice))).toEqual([
      uuid(8),
      uuid(7),
      uuid(6),
    ]);
    expect(idsOf(selectWorkItems(full, open, asBob))).toEqual([
      uuid(8),
      uuid(7),
      uuid(6),
    ]);
    const fits = (participantId: typeof alice.participantId) =>
      idsOf(
        selectWorkItems(
          full,
          query({ show: { by: "fits", participantId } }),
          asBob,
        ),
      );
    expect(fits(alice.participantId)).toEqual([uuid(6)]);
    expect(fits(bob.participantId)).toEqual([uuid(8)]);
  });

  test.each<[string, Partial<WorkRequestFacts>]>([
    ["after its deadline", { expiresAt: NOW }],
    [
      "in an archived chat",
      { conversation: { ...conversation, archived: true } },
    ],
    ["with a claimant", { status: "accepted", holder: bob }],
  ])("nobody can claim an item %s", (_name, over) => {
    const page = selectWorkItems(
      snapshot([pool(over)]),
      query({ show: { by: "open" } }),
      asBob,
    );
    expect(idsOf(page)).toEqual([]);
  });
});

describe("limits of the numbers and of a shared filter", () => {
  test("the numbers follow the filter State", () => {
    const page = selectWorkItems(
      snapshot([
        request({ itemId: uuid(1) }),
        request({ itemId: uuid(2), status: "submitted", starter: bob }),
        request({ itemId: uuid(3), status: "accepted" }),
        pool({ itemId: uuid(4) }),
      ]),
      query({ state: "needs_you" }),
      asBob,
    );
    expect(page.numbers).toEqual({
      waiting: 2,
      inHands: 0,
      openToClaim: 0,
      fits: 0,
    });
  });

  const archived = { conversation: { ...conversation, archived: true } };
  test.each<[string, WorkItemFacts, number]>([
    ["a Request", request({ status: "accepted" }), 1],
    ["a Handoff", handoff({ status: "accepted" }), 1],
    [
      "a Request in an archived chat",
      request({ status: "accepted", ...archived }),
      0,
    ],
    [
      "a Handoff in an archived chat",
      handoff({ status: "accepted", ...archived }),
      0,
    ],
    [
      "a Handoff in a direct chat with nobody else",
      handoff({ status: "accepted", ...directChat, goneSide: "asker" }),
      0,
    ],
    [
      "a Request after its deadline",
      request({ status: "accepted", expiresAt: NOW }),
      0,
    ],
    [
      "a claim after its lease",
      request({ status: "accepted", isClaimable: true, leaseExpiresAt: NOW }),
      0,
    ],
  ])("in Bob's hands: %s", (_name, item, count) => {
    expect(
      selectWorkItems(snapshot([item]), query(), asBob).numbers.inHands,
    ).toBe(count);
  });

  test("a filter for a different person has no item of a chat that this person is not in", () => {
    const launch = {
      ...conversation,
      conversationId: must(parseConversationId(uuid(10))),
    };
    const items = [
      request({ itemId: uuid(1), starter: bob, holder: alice }),
      request({
        itemId: uuid(2),
        starter: bob,
        holder: alice,
        conversation: launch,
      }),
      pool({ itemId: uuid(3), starter: bob }),
      pool({ itemId: uuid(4), starter: bob, conversation: launch }),
    ];
    const show = (by: "waiting" | "fits", alicesChats: number[]) =>
      idsOf(
        selectWorkItems(
          snapshot(items, {
            people: new Map([
              [alice.participantId, reader([], ...alicesChats)],
            ]),
          }),
          query({ show: { by, participantId: alice.participantId } }),
          asBob,
        ),
      );
    expect(show("waiting", [])).toEqual([uuid(1)]);
    expect(show("waiting", [10])).toEqual([uuid(2), uuid(1)]);
    expect(show("fits", [])).toEqual([uuid(3)]);
    expect(show("fits", [10])).toEqual([uuid(4), uuid(3)]);
  });

  test("nothing matches a guest, who cannot claim", () => {
    const page = selectWorkItems(
      snapshot([pool()], {
        people: new Map([[bob.participantId, reader(null)]]),
      }),
      query({ show: { by: "fits", participantId: bob.participantId } }),
      asAlice,
    );
    expect(idsOf(page)).toEqual([]);
  });
});

describe("an item whose side is gone", () => {
  test.each<[string, WorkItemFacts, ParticipantId | null]>([
    ["a Handoff whose recipient is gone", handoff({ goneSide: "asked" }), null],
    [
      "a Handoff whose sender is gone",
      handoff({ goneSide: "asker" }),
      bob.participantId,
    ],
    [
      "a result for a requester who is gone",
      request({ status: "submitted", goneSide: "asker" }),
      null,
    ],
    [
      "a question for a sender who is gone",
      handoff({ status: "needs_clarification", goneSide: "asker" }),
      bob.participantId,
    ],
  ])("%s waits for the person who can still act", (_name, item, expected) => {
    expect(toWorkItem(item, asAlice).waitsForParticipantId).toBe(expected);
  });
});

describe("Work and Home", () => {
  const archivedChat = { ...conversation, archived: true };
  const items: readonly WorkItemFacts[] = [
    request({ itemId: uuid(1) }),
    request({ itemId: uuid(2), status: "submitted", expiresAt: minutes(-1) }),
    request({ itemId: uuid(3), status: "needs_input", awaiting: "requester" }),
    request({ itemId: uuid(4), status: "needs_input", awaiting: "assignee" }),
    request({ itemId: uuid(5), status: "accepted" }),
    request({ itemId: uuid(6), expiresAt: NOW }),
    request({ itemId: uuid(7), conversation: archivedChat }),
    pool({ itemId: uuid(8) }),
    request({
      itemId: uuid(9),
      isClaimable: true,
      status: "needs_input",
      awaiting: "assignee",
      leaseExpiresAt: minutes(1),
    }),
    request({
      itemId: uuid(10),
      isClaimable: true,
      status: "needs_input",
      awaiting: "assignee",
      leaseExpiresAt: NOW,
    }),
    handoff({ itemId: uuid(11) }),
    handoff({ itemId: uuid(12), status: "returned" }),
    handoff({ itemId: uuid(13), status: "needs_clarification" }),
    handoff({ itemId: uuid(14), status: "accepted" }),
    handoff({ itemId: uuid(15), conversation: archivedChat }),
    handoff({ itemId: uuid(16), ...directChat, goneSide: "asker" }),
    handoff({ itemId: uuid(17), goneSide: "asker" }),
    handoff({
      itemId: uuid(18),
      status: "needs_clarification",
      goneSide: "asker",
    }),
    request({
      itemId: uuid(19),
      status: "needs_input",
      awaiting: "assignee",
      goneSide: "asked",
    }),
  ];
  const closesAtOnHome: Readonly<Record<string, Date>> = {
    [uuid(1)]: minutes(60),
    [uuid(3)]: minutes(60),
    [uuid(4)]: minutes(60),
    [uuid(6)]: NOW,
    [uuid(7)]: minutes(60),
    [uuid(9)]: minutes(1),
    [uuid(10)]: NOW,
    [uuid(19)]: minutes(60),
  };
  const TURN = { requester: "asker", assignee: "asked" } as const;
  const onHome: readonly WaitingItemFacts[] = items.flatMap((item) => {
    if (item.status === "accepted" || item.holder === null) return [];
    const { status } = item;
    if (
      status !== "requested" &&
      status !== "submitted" &&
      status !== "needs_input" &&
      status !== "open" &&
      status !== "needs_clarification" &&
      status !== "returned"
    )
      return [];
    const awaiting = item.kind === "request" ? item.awaiting : null;
    return [
      {
        itemId: item.itemId,
        kind: item.kind,
        status,
        turn: awaiting === null ? null : TURN[awaiting],
        title: item.title,
        conversation: item.conversation,
        originMessageId: null,
        asker: item.starter,
        asked: item.holder,
        waitsSince: item.changedAt,
        closesAt: closesAtOnHome[item.itemId] ?? null,
        goneSide: item.goneSide,
        isClaimed: item.kind === "request" && item.isClaimable,
        about: null,
        question: null,
        answer: null,
        isAnswerCut: false,
      },
    ];
  });

  test.each([
    ["Alice", asAlice, [2, 3, 12, 13, 19]],
    ["Bob", asBob, [1, 4, 9, 11, 17, 18]],
  ] as const)(
    "%s has the same Requests and Handoffs in Work and in Needs you",
    (_name, who, expected) => {
      const work = idsOf(
        selectWorkItems(
          snapshot(items),
          query({ show: { by: "waiting", participantId: who.participantId } }),
          who,
        ),
      );
      const home = selectWaitingItems(onHome, who).map(({ itemId }) => itemId);
      expect(work.toSorted()).toEqual(expected.map(uuid).toSorted());
      expect(home.toSorted()).toEqual(work.toSorted());
    },
  );
});
