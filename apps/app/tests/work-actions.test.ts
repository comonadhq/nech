import { describe, expect, test } from "bun:test";
import type {
  GetRequestStatusResponseDto,
  OpenWorkItemResponseDto,
} from "@nech/contracts";
import { findTextProblem } from "../src/lib/item-actions";
import {
  buildWorkActionBody,
  actionsDuringEditHold,
  describeNeeds,
  describePassOn,
  describeReview,
  describeWhyNot,
  findFirstField,
  lacksKnowledge,
  listWorkActions,
  toWorkAction,
} from "../src/lib/work-actions";
import { readRequestContent } from "../src/lib/work-content";

const AT = "2026-12-25T12:00:00.000Z";
const person = (participantId: string) => ({
  participantId,
  displayName: participantId,
  kind: "human" as const,
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
});
type Answer = OpenWorkItemResponseDto["actions"][number];
const opened = (
  actions: readonly Answer[],
  over: Partial<OpenWorkItemResponseDto["item"]> = {},
  missingCapabilities: readonly string[] = [],
): OpenWorkItemResponseDto => ({
  observedAt: AT,
  requiresReview: true,
  origin: null,
  isWorkspaceWritable: true,
  actions,
  missingCapabilities,
  item: {
    itemId: "item",
    kind: "request",
    title: "Contract for the storage room",
    status: "requested",
    group: "not_started",
    conversation: {
      conversationId: "money",
      kind: "public_channel",
      channelSlug: "money",
      channelName: "money",
      archived: false,
    },
    starter: person("Priya Shah"),
    holder: null,
    waitsForParticipantId: null,
    goneSide: null,
    changedAt: AT,
    request: {
      awaiting: null,
      isClaimable: true,
      requiredCapabilities: ["contracts", "money"],
      expiresAt: AT,
      leaseExpiresAt: null,
    },
    ...over,
  },
});
const allow = (...actions: readonly Answer["action"][]): readonly Answer[] =>
  actions.map((action) => ({ action, refusal: null }));
const labels = (
  answer: OpenWorkItemResponseDto,
  leaseToken: number | null = 7,
) => listWorkActions(answer, leaseToken).map(({ label }) => label);

describe("the actions of an open task", () => {
  test("[control:b06-item-actions] the buttons are exactly the actions that the server permits, with the main one first", () => {
    expect(
      labels(
        opened([
          { action: "claim", refusal: "not_yours" },
          ...allow("return", "complete", "cancel"),
        ]),
      ),
    ).toEqual(["Accept result", "Send back", "Cancel it"]);
    expect(labels(opened([]))).toEqual([]);
  });

  test("[control:b06-item-main] a task that a person did not accept yet offers this first, and a result at once is in the menu", () => {
    const actions = listWorkActions(
      opened(allow("respond", "accept", "decline", "fail")),
      null,
    );
    expect(actions.map(({ label, place }) => [label, place])).toEqual([
      ["Accept work", "main"],
      ["Decline", "second"],
    ]);
    const given = listWorkActions(
      opened(allow("respond", "accept", "decline"), {
        request: {
          awaiting: null,
          isClaimable: false,
          requiredCapabilities: [],
          expiresAt: AT,
          leaseExpiresAt: null,
        },
      }),
      null,
    );
    expect(given.map(({ menuLabel, place }) => [menuLabel, place])).toEqual([
      ["Accept work", "main"],
      ["Write result", "menu"],
      ["Decline", "second"],
    ]);
    expect(findFirstField(given)).toBeNull();
  });

  test("[control:b06-item-lease] with no token of the claim, no button stands there that the server refuses", () => {
    const claimed = opened(allow("respond", "ask_input", "release", "cancel"));
    expect(labels(claimed, null)).toEqual(["Cancel it"]);
    expect(labels(claimed, 7)).toHaveLength(4);
    const given = opened(allow("respond", "fail"), {
      request: {
        awaiting: null,
        isClaimable: false,
        requiredCapabilities: [],
        expiresAt: AT,
        leaseExpiresAt: null,
      },
    });
    expect(labels(given, null)).toEqual(["Send result", "Say that it failed"]);
  });

  test("[control:b06-item-field] each action sends its text in the field of its door", () => {
    const facts = { leaseToken: 7, isDeadlineOver: true };
    const body = (
      action: Answer["action"],
      kind: "request" | "handoff" = "request",
    ) => buildWorkActionBody(toWorkAction(action, kind), " Because ", facts);
    expect(body("respond")).toEqual({ text: "Because", leaseToken: 7 });
    expect(body("return")).toEqual({
      feedback: "Because",
      expiresInSeconds: 259_200,
    });
    expect(body("decline")).toEqual({ reason: "Because" });
    expect(body("decline", "handoff")).toEqual({ note: "Because" });
    expect(body("cancel", "handoff")).toEqual({ note: "Because" });
    expect(body("admin_cancel", "handoff")).toEqual({ reason: "Because" });
    expect(body("return_result", "handoff")).toEqual({
      resultSummary: "Because",
    });
    expect(body("renew_lease")).toEqual({ leaseToken: 7, leaseSeconds: 3_600 });
    expect(body("claim")).toEqual({ leaseSeconds: 3_600 });
  });

  test("[control:b06-item-text] an answer, a result and a send back need a text, and a reason is free", () => {
    expect(
      findFirstField(listWorkActions(opened(allow("respond")), 7))?.action,
    ).toBe("respond");
    expect(
      findFirstField(listWorkActions(opened(allow("complete", "return")), 7)),
    ).toBeNull();
    expect(findTextProblem(toWorkAction("return", "request"), " ")).toBe(
      'Write your text first, then select "Send back".',
    );
    expect(findTextProblem(toWorkAction("decline", "request"), "")).toBeNull();
    expect(
      findTextProblem(
        toWorkAction("return_result", "handoff"),
        "x".repeat(12_001),
      ),
    ).toBe("Your text has 12,001 characters. The limit is 12,000.");
  });

  test("[control:b06-item-why] a free task says why it fits, and an action that is off says what a person can change", () => {
    const missing = opened(
      [{ action: "claim", refusal: "missing_capabilities" }],
      {},
      ["contracts"],
    );
    const needs = "This needs somebody who knows contracts and money.";
    expect(
      [
        opened(allow("claim")),
        missing,
        opened(allow("cancel"), { starter: person("me") }),
        opened([], { holder: person("claude"), status: "accepted" }),
        opened([], { holder: person("me"), status: "accepted" }),
        opened([], { group: "closed", status: "cancelled" }),
      ].map((task) => describeNeeds(task, "me")),
    ).toEqual([
      "This fits you. You wrote that you know contracts and money.",
      null,
      needs,
      needs,
      null,
      null,
    ]);
    expect([
      lacksKnowledge(missing),
      lacksKnowledge(opened([], {}, ["contracts"])),
      lacksKnowledge({
        ...missing,
        item: { ...missing.item, group: "closed" },
      }),
    ]).toEqual([true, false, false]);
    const refused = (refusal: Answer["refusal"]) =>
      describeWhyNot(
        opened([{ action: "claim", refusal }], {}, ["contracts"]),
        "Priya Shah",
      );
    expect(refused("missing_capabilities")).toBe(
      "Only somebody who knows contracts can take this. You can add it to your profile.",
    );
    expect(refused("other_side_gone")).toBe(
      "Priya Shah is not in this chat any more, so you have fewer choices.",
    );
    expect(refused("archived")).toContain("archived");
    expect(refused("not_yours")).toBeNull();
  });
});

test("[control:b06-item-content] the newest result or question stands last, directly above the buttons, and earlier results stay", () => {
  const step = (
    seq: number,
    action: GetRequestStatusResponseDto["transitions"][number]["action"],
    actorParticipantId: string | null,
    note: string | null = null,
  ) => ({
    id: `step-${seq}`,
    seq,
    action,
    actorKind: "participant" as const,
    actorParticipantId,
    awaitingAfter: null,
    expiryTrigger: null,
    fromStatus: null,
    toStatus: "accepted" as const,
    leaseToken: null,
    messageId: null,
    note,
    occurredAt: AT,
    responseId: null,
    viaAdmin: false,
  });
  const response = (attempt: number, text: string) => ({
    id: `response-${attempt}`,
    attempt,
    text,
    data: {},
    createdAt: AT,
    responderParticipantId: "claude",
  });
  const names = new Map([
    ["alice", "You"],
    ["claude", "Claude"],
  ]);
  const task: GetRequestStatusResponseDto = {
    historyTruncated: false,
    request: {
      id: "item",
      title: "Insurance",
      body: "Find two offers",
      input: {},
      status: "needs_input",
      awaiting: "assignee",
      assigneeParticipantId: "claude",
      requesterParticipantId: "alice",
      claimable: false,
      conversationId: "office",
      correlationId: "talk",
      createdAt: AT,
      updatedAt: AT,
      expiresAt: AT,
      terminalAt: null,
      lease: null,
      overdue: false,
      requiredCapabilities: [],
      requiresReview: true,
      transitionCount: 4,
      dependsOnRequestIds: [],
      waitingOnRequestIds: [],
      ready: false,
    },
    responses: [response(2, "Northgate"), response(1, "Harbour")],
    transitions: [
      step(4, "return", "alice", "Say the price too"),
      step(1, "create", "alice"),
      step(2, "accept", "claude"),
      step(3, "respond", "claude"),
    ],
  };
  const nameOf = (id: string | null) => names.get(id ?? "") ?? "Somebody";
  const content = readRequestContent(task, nameOf);
  const show = (sections: typeof content.newest) =>
    sections.map((section) => [
      section.label,
      section.kind === "text" ? section.text : "",
    ]);
  expect(show(content.task)).toEqual([["You asked", "Find two offers"]]);
  expect(show(content.earlier)).toEqual([["Result 1", "Harbour"]]);
  expect(show(content.newest)).toEqual([
    ["Result", "Northgate"],
    ["What must change", "Say the price too"],
  ]);
  expect(content.steps.map(({ text, note }) => [text, note])).toEqual([
    ["You asked for this", null],
    ["Claude accepted", null],
    ["Claude sent a result", null],
    ["You sent it back", null],
  ]);
  const hold = "Held because another participant edited the task message.";
  const paused = (note: string) =>
    readRequestContent(
      {
        ...task,
        request: { ...task.request, awaiting: "requester" },
        transitions: [
          {
            ...step(4, "ask_input", "claude", note),
            toStatus: "needs_input",
            awaitingAfter: "requester",
          },
        ],
      },
      nameOf,
    );
  expect(paused(hold).editHeld).toBe(true);
  expect(paused("How much?").editHeld).toBe(false);
  expect(show(paused(hold).newest)).toEqual([["Result", "Northgate"]]);
  const answered = readRequestContent(
    {
      ...task,
      request: { ...task.request, status: "accepted", awaiting: null },
      transitions: [
        ...task.transitions,
        step(5, "ask_input", "claude", "Which month?"),
        step(6, "provide_input", "alice", "December, only shop 2"),
      ],
    },
    nameOf,
  );
  const cut = readRequestContent(
    { ...task, transitions: [step(1, "respond", "claude", "North")] },
    nameOf,
  );
  expect(cut.steps.map(({ note }) => note)).toEqual([null]);
  expect(show(answered.newest)).toEqual([
    ["Result", "Northgate"],
    ["Question", "Which month?"],
    ["Answer", "December, only shop 2"],
  ]);
  expect(answered.steps.slice(3).map(({ text, note }) => [text, note])).toEqual(
    [
      ["You sent it back", "Say the price too"],
      ["Claude asked a question", null],
      ["You answered", null],
    ],
  );
});

test.each([
  [{ status: "accepted", holder: person("me") }, "Pass it on"],
  [{ status: "needs_input", holder: person("me") }, "Pass it on"],
  [{ status: "accepted", holder: person("claude") }, null],
  [{ status: "requested", holder: person("me") }, null],
  [
    { kind: "handoff", status: "returned", starter: person("me") },
    "Pass it on again",
  ],
  [{ kind: "handoff", status: "open", starter: person("me") }, null],
  [{ status: "declined", starter: person("me") }, null],
] as const)(
  "[control:b06-pass-on-who] only the person who has the work, or whose work came back, passes it on (%#)",
  (over, label) => {
    const task = opened([], over);
    expect(describePassOn(task, "me")).toBe(label);
    const { conversation } = task.item;
    expect(
      describePassOn(
        opened([], {
          ...over,
          conversation: { ...conversation, archived: true },
        }),
        "me",
      ),
    ).toBeNull();
    expect(
      describePassOn({ ...task, isWorkspaceWritable: false }, "me"),
    ).toBeNull();
  },
);

test("[control:b06-direct-end] each reader of an open request knows who checks its result", () => {
  const read = (
    requiresReview: boolean,
    over: Partial<OpenWorkItemResponseDto["item"]> = {},
  ) =>
    describeReview({ ...opened([], over), requiresReview }, "me", "Priya Shah");
  const mine = { holder: person("me"), status: "accepted" } as const;
  expect([
    read(false, mine),
    read(true, mine),
    read(false),
    read(true),
    read(true, { starter: person("me") }),
  ]).toEqual([
    "Your result closes the request, because nobody checks it first.",
    "Priya Shah checks your result before the request is finished.",
    "The result closes the request, because nobody checks it first.",
    "Priya Shah checks the result before the request is finished.",
    "You check the result before the request is finished.",
  ]);
  expect([
    read(true, { status: "submitted" }),
    read(true, { status: "completed", group: "finished" }),
    read(false, { kind: "handoff", request: null }),
  ]).toEqual([null, null, null]);
});

test("a pool edit ends the assignment, so only the requester can answer without a holder", () => {
  const task = opened(
    [
      { action: "provide_input", refusal: "other_side_gone" },
      ...allow("respond", "fail", "cancel"),
    ],
    { status: "needs_input" },
  );
  const held = {
    ...task,
    item: {
      ...task.item,
      request: {
        isClaimable: true,
        awaiting: "requester" as const,
        requiredCapabilities: [],
        expiresAt: AT,
        leaseExpiresAt: null,
      },
    },
  };
  expect(labels(actionsDuringEditHold(held, "Priya Shah"))).toEqual([
    "Send answer",
    "Cancel it",
  ]);
  expect(labels(actionsDuringEditHold(held, "somebody"))).toEqual([
    "Cancel it",
  ]);
  expect(
    labels(
      actionsDuringEditHold(
        { ...held, isWorkspaceWritable: false },
        "Priya Shah",
      ),
    ),
  ).toEqual(["Cancel it"]);
});
