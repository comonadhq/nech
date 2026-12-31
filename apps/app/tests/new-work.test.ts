import { describe, expect, test } from "bun:test";
import {
  buildHandoffMessage,
  describeLink,
  EMPTY_HANDOFF,
  findHandoffProblems,
  hasMoreThanNeeded,
  listChatsWithout,
  listCleanFiles,
  listFactsFor,
  readGoal,
  startFromRequest,
  withoutLink,
} from "../src/lib/new-handoff";
import {
  buildRequestMessage,
  describeCreateRefusal,
  describeNextStep,
  describeReaders,
  EMPTY_REQUEST,
  findRequestProblems,
  keepTrueProblems,
  listChatsWith,
  NEW_CHAT_ID,
  pickChat,
  type ChatChoice,
} from "../src/lib/new-work";

const channel: ChatChoice = {
  id: "c1",
  label: "#money",
  kind: "public_channel",
};
const direct: ChatChoice = { id: "d1", label: "Bob", kind: "dm" };
const fresh: ChatChoice = {
  id: NEW_CHAT_ID,
  label: "New chat with Bob",
  kind: "new",
};
const shared = (id: string, kind: "dm" | "public_channel", archived = false) =>
  ({
    conversationId: id,
    kind,
    archived,
    channelName: null,
    channelSlug: null,
  }) as const;

describe("the chats that a person can choose", () => {
  test("[control:b06-new-chats] an archived chat is no choice, and a new chat is offered only when the two have none", () => {
    const nameOf = ({ conversationId }: { readonly conversationId: string }) =>
      conversationId;
    expect(
      listChatsWith(
        [shared("c1", "public_channel"), shared("c2", "public_channel", true)],
        nameOf,
        "Bob",
      ),
    ).toEqual([
      { id: NEW_CHAT_ID, label: "New chat with Bob", kind: "new" },
      { id: "c1", label: "c1", kind: "public_channel" },
    ]);
    expect(
      listChatsWith(
        [shared("c1", "public_channel"), shared("d1", "dm")],
        nameOf,
        "Bob",
      ).map(({ id }) => id),
    ).toEqual(["c1", "d1"]);
  });

  test("[control:b06-new-chat-default] the chosen chat stays while it is possible, and else the chat with the fewest readers is first", () => {
    expect(pickChat([channel, direct], "c1")).toEqual(channel);
    expect(pickChat([channel, direct], "gone")).toEqual(direct);
    expect(pickChat([fresh, channel], null)).toEqual(fresh);
    expect(pickChat([channel], null)).toEqual(channel);
    expect(pickChat([], "c1")).toBeNull();
  });
});

describe("who can read it", () => {
  const person = (participantId: string, displayName: string) =>
    ({ participantId, displayName, kind: "human", owner: null }) as const;
  const alice = person("me", "Alice");
  const priya = person("priya", "Priya Shah");
  const ai = (
    participantId: string,
    displayName: string,
    owner: ReturnType<typeof person>,
  ) => ({ participantId, displayName, kind: "agent", owner }) as const;

  test("[control:b06-new-readers-chat] a channel says how many people, AIs and guests are in it", () => {
    const members = [
      alice,
      person("bob", "Bob"),
      ai("a1", "Claude", alice),
      {
        participantId: "g",
        displayName: "Dana",
        kind: "external_contact",
        owner: null,
      } as const,
    ];
    expect(
      describeReaders({ ...channel, kind: "private_channel" }, members, "me"),
    ).toBe("2 people, 1 AI and 1 guest from outside in #money can read it.");
    expect(describeReaders(channel, members.slice(0, 1), "me")).toBe(
      "1 person in #money can read it. Everybody in the Workspace can join.",
    );
  });

  test("[control:b06-new-readers-direct] a direct message names each reader, also the person of the AI", () => {
    const read = (
      chat: ChatChoice,
      other: ReturnType<typeof person | typeof ai>,
    ) => describeReaders(chat, [alice, other], "me");
    expect(read(direct, ai("a1", "Copilot", priya))).toBe(
      "You, Copilot and Priya Shah can read it.",
    );
    expect(read(fresh, person("bob", "Bob"))).toBe("You and Bob can read it.");
    expect(read(direct, ai("a1", "Claude", alice))).toBe(
      "You and Claude can read it.",
    );
  });
});

describe("a new request", () => {
  const draft = {
    ...EMPTY_REQUEST,
    title: " Compare the bills ",
    personId: "bob",
  };

  test("[control:b06-new-request-body] the server gets the task, the person, the chat and the end, and empty details repeat the task", () => {
    const common = {
      assigneeParticipantId: "bob",
      title: "Compare the bills",
      requiresReview: true,
      expiresInSeconds: 259_200,
    };
    expect(buildRequestMessage(draft, channel)).toEqual({
      directMessageWith: null,
      payload: { ...common, conversationId: "c1", body: "Compare the bills" },
    });
    expect(
      buildRequestMessage({ ...draft, details: "12 bills\n" }, fresh),
    ).toEqual({
      directMessageWith: "bob",
      payload: { ...common, body: "12 bills" },
    });
  });

  test("[control:b06-new-request-free] a free request names no person, and says what the taker must know", () => {
    const free = {
      ...draft,
      isForAnyone: true,
      capabilities: ["taxes"],
      isChecked: false,
    };
    expect(buildRequestMessage(free, channel).payload).toEqual({
      conversationId: "c1",
      claimable: true,
      requiredCapabilities: ["taxes"],
      title: "Compare the bills",
      body: "Compare the bills",
      requiresReview: false,
      expiresInSeconds: 259_200,
    });
  });

  test("[control:typed-tag-counts-request] a typed skill counts with no Enter, and one that is not possible stops the request and says why", () => {
    const typed = {
      ...draft,
      isForAnyone: true,
      capabilities: ["taxes"],
      typedCapability: "Car insurance",
    };
    expect(findRequestProblems(typed, channel)).toEqual([]);
    expect(buildRequestMessage(typed, channel).payload).toMatchObject({
      requiredCapabilities: ["taxes", "car-insurance"],
    });
    const impossible = { ...typed, typedCapability: "c++" };
    expect(findRequestProblems(impossible, channel)).toEqual([
      {
        field: "capabilities",
        text: "Nech cannot save c++. Use only the letters a to z, digits and hyphens, and 64 characters at most.",
        nextStep: "Change what they must know first.",
      },
    ]);
    expect(
      findRequestProblems(
        { ...impossible, isForAnyone: false, personId: "bob" },
        channel,
      ),
    ).toEqual([]);
  });

  test.each([
    [EMPTY_REQUEST, null, "title", "Write what you need."],
    [
      { ...draft, details: "x".repeat(12_001) },
      channel,
      "details",
      "Your text has 12,001 characters. The limit is 12,000.",
    ],
    [{ ...draft, personId: null }, null, "person", "Choose who does it."],
    [draft, null, "chat", "Choose a chat."],
  ] as const)(
    "[control:b06-new-request-problem] the first missing part is named, in the order of the form (%#)",
    (unfinished, chat, field, text) => {
      expect(findRequestProblems(unfinished, chat)[0]).toEqual({ field, text });
    },
  );

  test("[control:b06-new-request-reason] a shown reason stays while it is true, also when an earlier field gets a problem, and it goes when its field is right", () => {
    const shown = findRequestProblems({ ...draft, personId: null }, channel);
    const after = (next: Partial<typeof draft>) =>
      keepTrueProblems(shown, () =>
        findRequestProblems({ ...draft, personId: null, ...next }, channel),
      );
    expect(shown).toEqual([{ field: "person", text: "Choose who does it." }]);
    expect(after({ details: "12 bills" })).toEqual(shown);
    expect(after({ title: "" })).toEqual(shown);
    expect(after({ personId: "bob" })).toEqual([]);
    expect(after({ isForAnyone: true })).toEqual([]);
  });

  test("[control:b06-new-next-step] the foot repeats a reason only when the field has no shorter next step", () => {
    const title = { field: "title", text: "Write what you need." };
    expect(describeNextStep([title])).toBe("Write what you need.");
    expect(
      describeNextStep([
        { ...title, nextStep: "Write the task first." },
        title,
      ]),
    ).toBe("Write the task first.");
    expect(describeNextStep([])).toBe("");
  });

  test("[control:b06-new-request-ready] a complete request, also a free one with no person, has no problem", () => {
    expect(findRequestProblems(draft, channel)).toEqual([]);
    expect(
      findRequestProblems(
        { ...draft, personId: null, isForAnyone: true },
        channel,
      ),
    ).toEqual([]);
  });
});

describe("work that goes on to somebody", () => {
  const fact = {
    id: "m1",
    title: "Fair",
    version: 3,
    chatId: null,
    check: null,
  };
  const draft = {
    ...EMPTY_HANDOFF,
    title: "Trip",
    personId: "bob",
    summary: "Flights are done.",
    objective: "Five rooms",
    expectedResult: "Name of the hotel",
  };

  test("[control:b06-pass-on-outside] a person outside the chat of the task gets its goal and no link, and the form says so", () => {
    const work = { id: "r1", title: "Trip", goal: "Five rooms", chat: channel };
    const draft = { ...EMPTY_HANDOFF, work, title: "Rooms", personId: "carol" };
    expect(describeLink(work, true, "Carol")).toBe(
      "This is your task in #money. It stays with you, and the result comes back to you.",
    );
    expect(describeLink({ ...work, chat: direct }, false, "Carol")).toBe(
      "Carol is not in your chat with Bob, so the new task has no link to your task. Your task stays with you, and the result comes back to you.",
    );
    expect(withoutLink(draft)).toEqual({
      ...draft,
      work: null,
      objective: "Five rooms",
    });
    expect(withoutLink({ ...draft, objective: "Two rooms" }).objective).toBe(
      "Two rooms",
    );
  });

  test("[control:b06-pass-on-body] the server gets the linked task, each limit as one line, and the version of each fact", () => {
    const complete = {
      ...draft,
      work: { id: "r1", title: "Trip", goal: null, chat: channel },
      decisions: "Near the fair\n\n At most 120 euros ",
      files: [
        { id: "f1", name: "a.pdf", versionId: "v1", conversationId: "c9" },
      ],
      facts: [fact],
    };
    expect(buildHandoffMessage(complete, channel)).toEqual({
      directMessageWith: null,
      payload: {
        conversationId: "c1",
        recipientParticipantId: "bob",
        requestId: "r1",
        title: "Trip",
        objective: "Five rooms",
        summary: "Flights are done.",
        expectedResult: "Name of the hotel",
        decisions: ["Near the fair", "At most 120 euros"],
        constraints: [],
        memories: [{ memoryId: "m1", expectedVersion: 3 }],
        items: [
          {
            itemKind: "artefact_version",
            sourceConversationId: "c9",
            artefactId: "f1",
            artefactVersionId: "v1",
          },
        ],
      },
    });
  });

  test.each([
    [{ ...draft, title: "" }, "title", "Write a name for this work."],
    [{ ...draft, personId: null }, "person", "Choose who continues."],
    [
      { ...draft, summary: " " },
      "summary",
      "Write what is done and what is open.",
    ],
    [{ ...draft, objective: "" }, "objective", "Write the goal."],
    [
      { ...draft, expectedResult: "" },
      "expectedResult",
      "Write what must come back to you.",
    ],
    [
      { ...draft, constraints: `ok\n${"x".repeat(501)}` },
      "constraints",
      "A line has 501 characters. The limit is 500.",
    ],
    [
      {
        ...draft,
        facts: [
          {
            ...fact,
            check: { kind: "changed", title: "Fair", version: 4 },
          },
        ],
      },
      "facts",
      "A fact changed. Look at it first.",
    ],
  ] as const)(
    "[control:b06-pass-on-problem] each part that is missing or wrong is named (%#)",
    (unfinished, field, text) => {
      expect(findHandoffProblems(unfinished, channel, new Set())[0]).toEqual({
        field,
        text,
      });
    },
  );

  const AT = "2026-12-25T12:00:00.000Z";
  const request = {
    id: "r1",
    title: "Trip",
    body: "Five rooms near the fair.",
    status: "accepted",
    awaiting: "assignee",
    claimable: false,
    requesterParticipantId: "bob",
    assigneeParticipantId: "me",
    requestMessageId: "message",
    latestResponseId: null,
    latestResponseAt: null,
    input: {},
    conversationId: "c1",
    correlationId: "talk",
    createdAt: AT,
    updatedAt: AT,
    expiresAt: AT,
    terminalAt: null,
    lease: null,
    overdue: false,
    requiredCapabilities: [],
    requiresReview: true,
    transitionCount: 2,
    dependsOnRequestIds: [],
    waitingOnRequestIds: [],
    ready: false,
  } as const;
  const detail = { historyTruncated: false, transitions: [], responses: [] };

  test("[control:b06-pass-on-from-request] the form starts with the task and its chat, the text of the task is the goal, and nothing opens the longer part", () => {
    const started = startFromRequest({ ...detail, request }, channel);
    expect(started).toEqual({
      ...EMPTY_HANDOFF,
      work: { id: "r1", title: "Trip", goal: request.body, chat: channel },
      title: "Trip",
      chatId: "c1",
    });
    expect(hasMoreThanNeeded(started)).toBe(false);
    expect(readGoal(started)).toBe("Five rooms near the fair.");
    expect(readGoal({ ...started, objective: "Three rooms" })).toBe(
      "Three rooms",
    );
    expect(readGoal({ ...EMPTY_HANDOFF, title: "Order paper" })).toBe(
      "Order paper",
    );
    expect(
      readGoal(
        startFromRequest(
          { ...detail, request: { ...request, body: "x".repeat(2_001) } },
          channel,
        ),
      ),
    ).toBe("Trip");
  });

  test("[control:b06-pass-on-removed] a task with a removed content starts an empty form, and not one with the word of the server", () => {
    const removed = { ...request, title: "[redacted]", body: "[redacted]" };
    const started = startFromRequest({ ...detail, request: removed }, channel);
    expect([started.title, readGoal(started), started.summary]).toEqual([
      "",
      "",
      "",
    ]);
  });

  test("[control:b06-pass-on-came-back] a task that came back goes on with its last result and with what must change", () => {
    const step = (seq: number, note: string) => ({
      id: `step-${seq}`,
      seq,
      action: "return" as const,
      actorKind: "participant" as const,
      actorParticipantId: "bob",
      awaitingAfter: null,
      expiryTrigger: null,
      fromStatus: null,
      toStatus: "needs_input" as const,
      leaseToken: null,
      messageId: null,
      note,
      occurredAt: AT,
      responseId: null,
      viaAdmin: false,
    });
    const start = (awaiting: "assignee" | null) =>
      startFromRequest(
        {
          ...detail,
          request: { ...request, awaiting },
          transitions: [step(5, "Say the price too"), step(3, "Two offers")],
          responses: [
            {
              id: "response",
              attempt: 1,
              text: "Hotel Mirador",
              data: {},
              createdAt: AT,
              responderParticipantId: "me",
            },
          ],
        },
        channel,
      ).summary;
    expect(start("assignee")).toBe(
      "Hotel Mirador\n\nWhat must change:\nSay the price too",
    );
    expect(start(null)).toBe("Hotel Mirador");
  });

  test("[control:b06-pass-on-facts] a fact of one chat does not go to a different chat", () => {
    const own = { ...fact, id: "m2", chatId: "c1" };
    expect(listFactsFor([fact, own], channel)).toEqual([fact, own]);
    expect(listFactsFor([fact, own], direct)).toEqual([fact]);
    expect(listFactsFor([fact, own], null)).toEqual([fact]);
  });

  test("[control:b06-pass-on-short] four fields are enough, and the server gets a goal and an expected result", () => {
    const short = {
      ...EMPTY_HANDOFF,
      title: "Trip",
      personId: "bob",
      summary: "Flights are done.",
    };
    expect(findHandoffProblems(short, channel, new Set())).toEqual([]);
    expect(buildHandoffMessage(short, channel).payload).toMatchObject({
      objective: "Trip",
      expectedResult: "Say when it is finished, and what the result is.",
    });
  });

  test("[control:b06-pass-on-clean] the form offers only a file that the scan found clean, that is open to the chat and that nobody withdrew", () => {
    const version = {
      id: "v1",
      artefactId: "f1",
      createdAt: AT,
      declaredMimeType: "application/pdf",
      detectedMimeType: "application/pdf",
      filename: "Costs.pdf",
      revokeReason: null,
      revokedAt: null,
      revokedByParticipantId: null,
      scanEngine: null,
      scanStatus: "clean" as const,
      scanVerdict: null,
      scannedAt: AT,
      sha256: "0",
      sizeBytes: 1,
      updatedAt: AT,
      uploadedByParticipantId: "me",
      versionNumber: 1,
    };
    const artefact = {
      id: "f1",
      conversationId: "c1",
      createdAt: AT,
      createdByParticipantId: "me",
      description: null,
      isRestricted: false,
      latestVersion: version,
      latestVersionNumber: 1,
      requestId: null,
      revokeReason: null,
      revokedAt: null,
      revokedByParticipantId: null,
      sourceMessageId: null,
      title: "Costs",
      updatedAt: AT,
    };
    const waits = { ...version, scanStatus: "scanning" as const };
    expect(
      listCleanFiles([
        artefact,
        { ...artefact, id: "f2", latestVersion: waits },
        { ...artefact, id: "f3", isRestricted: true },
        { ...artefact, id: "f4", revokedAt: AT },
        { ...artefact, id: "f5", latestVersion: { ...version, revokedAt: AT } },
        { ...artefact, id: "f6", latestVersion: null },
      ]),
    ).toEqual([
      { id: "f1", name: "Costs.pdf", versionId: "v1", conversationId: "c1" },
    ]);
  });

  test("[control:b06-pass-on-file] a file from an open chat that the person is not in stops the send, and the server decides about an archived chat", () => {
    const file = {
      id: "f1",
      name: "Costs.pdf",
      versionId: "v1",
      conversationId: "finance",
    };
    const chats = (...ids: readonly string[]) =>
      ids.map((conversationId) => ({ conversationId }));
    const find = (open: readonly string[], shared?: readonly string[]) =>
      findHandoffProblems(
        { ...draft, facts: [], files: [file] },
        channel,
        listChatsWithout(
          chats(...open),
          shared === undefined ? undefined : chats(...shared),
        ),
      )[0]?.text ?? null;
    expect([
      find(["c1", "finance"], ["c1"]),
      find(["c1", "finance"], ["c1", "finance"]),
      find(["c1"], ["c1"]),
      find(["c1", "finance"]),
    ]).toEqual([
      "A file cannot go to this person or AI. Remove it.",
      null,
      null,
      null,
    ]);
  });

  test("[control:b06-pass-on-ready] complete work has no problem", () => {
    expect(
      findHandoffProblems({ ...draft, facts: [fact] }, channel, new Set()),
    ).toEqual([]);
  });
});

test("[control:b06-new-refusal] a refusal says what the person can do", () => {
  expect(describeCreateRefusal(402, null)).toBe(
    "The Workspace is read-only now, or its plan has reached a limit.",
  );
  for (const status of [400, 403, 404, 409])
    expect(describeCreateRefusal(status, null)).toBe(
      "This person or AI cannot get it in this chat now. Choose a different chat.",
    );
  expect(describeCreateRefusal(404, "ARTEFACT_UNAVAILABLE")).toBe(
    "A file that goes with it is not there any more. Remove it.",
  );
  expect(describeCreateRefusal(404, "MEMORY_UNAVAILABLE")).toBe(
    "This person or AI cannot get one of the facts. Remove the facts, or choose somebody else.",
  );
  expect(describeCreateRefusal(429, null)).toBe(
    "The server refused this. Try again in a minute.",
  );
});
