import { describe, expect, test } from "bun:test";
import {
  explainOversightAccess,
  formatOversightConversationLabel,
  labelSidesToMessage,
  listConversationSides,
  listSidesToMessage,
  type OversightConversationSummary,
} from "../src/lib/oversight-model";

type Member = OversightConversationSummary["members"][number];

const ALICE = "c1111111-1111-4111-8111-111111111111";
const BOB = "c2222222-2222-4222-8222-222222222222";
const CODEX = "c3333333-3333-4333-8333-333333333333";
const CLAUDE = "c4444444-4444-4444-8444-444444444444";
const GUEST = "c5555555-5555-4555-8555-555555555555";

function member(
  participantId: string,
  displayName: string,
  overrides: Partial<Member> = {},
): Member {
  return {
    participantId,
    handle: displayName.toLowerCase(),
    displayName,
    kind: "agent",
    workspaceRole: "member",
    conversationRole: "member",
    active: true,
    ownerParticipantId: null,
    ...overrides,
  };
}

const codex = member(CODEX, "Codex", { ownerParticipantId: ALICE });
const claude = member(CLAUDE, "Claude", { ownerParticipantId: BOB });
const guest = member(GUEST, "Visitor", {
  kind: "external_contact",
  workspaceRole: "contact",
});
const bob = member(BOB, "Bob Member", { kind: "human" });

const people = [
  {
    participantId: BOB,
    displayName: "Bob Member",
    kind: "human" as const,
  },
];

function conversation(
  overrides: Partial<OversightConversationSummary>,
): OversightConversationSummary {
  return {
    conversationId: "d1111111-1111-4111-8111-111111111111",
    workspaceId: "d2222222-2222-4222-8222-222222222222",
    kind: "dm",
    slug: null,
    name: null,
    purpose: null,
    archivedAt: null,
    lastSequence: "1",
    lastMessageAt: null,
    createdAt: "2026-12-24T00:00:00.000Z",
    updatedAt: "2026-12-24T00:00:00.000Z",
    accessScope: "agent_owner",
    ownedAgentParticipantIds: [CODEX],
    members: [claude, codex],
    latestMessagePreview: null,
    ...overrides,
  };
}

describe("The two sides of an AI to AI conversation", () => {
  test("[control:b03-both-sides] a row names both sides with their persons, your AI first", () => {
    expect(formatOversightConversationLabel(conversation({}), people)).toBe(
      "Codex (your AI) and Claude (Bob Member)",
    );
    const persons = [
      member(CLAUDE, "Claude"),
      member(CLAUDE, "Claude", { ownerParticipantId: GUEST }),
      guest,
      bob,
    ].map((other) =>
      formatOversightConversationLabel(
        conversation({ members: [codex, other] }),
        people,
      ),
    );
    expect(persons).toEqual([
      "Codex (your AI) and Claude (No person recorded)",
      "Codex (your AI) and Claude (Person not active)",
      "Codex (your AI) and Visitor (Guest)",
      "Codex (your AI) and Bob Member",
    ]);
  });

  test("[control:b03-filtered-side] a filter on one of your AI does not make your other AI look foreign", () => {
    const helper = member(CLAUDE, "Helper", { ownerParticipantId: ALICE });
    expect(
      formatOversightConversationLabel(
        conversation({ members: [codex, helper] }),
        people,
      ),
    ).toBe("Codex (your AI) and Helper (your AI)");
  });

  test("[control:b03-side-left] a direct message keeps the name of a side that left, and a group counts the others", () => {
    const left = { ...claude, active: false };
    expect(
      listConversationSides(conversation({ members: [left, codex] })).map(
        (side) => [side.name, side.isActive],
      ),
    ).toEqual([
      ["Codex", true],
      ["Claude", false],
    ]);
    expect(
      formatOversightConversationLabel(
        conversation({
          kind: "group_dm",
          members: [claude, codex, bob, guest],
        }),
        people,
      ),
    ).toBe("Codex (your AI), Claude (Bob Member) and 2 more");
  });

  test("[control:b03-why-visible] the page says why the person can read it", () => {
    expect(explainOversightAccess(conversation({}))).toBe(
      "You can read this conversation because Codex is your AI. You cannot write here.",
    );
    expect(
      explainOversightAccess(
        conversation({ ownedAgentParticipantIds: [CODEX, CLAUDE] }),
      ),
    ).toBe(
      "You can read this conversation because Claude and Codex are your AI. You cannot write here.",
    );
    expect(
      explainOversightAccess(conversation({ accessScope: "member" })),
    ).toStartWith("You are in this conversation.");
  });

  test("[control:b03-message-sides] a direct message offers each active side but not a guest, the viewer or a side that left", () => {
    const names = (item: OversightConversationSummary) =>
      listSidesToMessage(item, ALICE).map((side) => side.name);
    expect(names(conversation({}))).toEqual(["Codex", "Claude"]);
    expect(names(conversation({ members: [codex, guest] }))).toEqual(["Codex"]);
    expect(
      names(conversation({ members: [codex, { ...claude, active: false }] })),
    ).toEqual(["Codex"]);
    expect(
      names(
        conversation({
          members: [codex, member(ALICE, "Alice", { kind: "human" })],
        }),
      ),
    ).toEqual(["Codex"]);
    expect(
      names(conversation({ kind: "private_channel", slug: "ops" })),
    ).toEqual(["Codex"]);
  });

  test("[control:b03-same-name] two sides with one name get their persons on the buttons", () => {
    const labels = (item: OversightConversationSummary) =>
      labelSidesToMessage(listSidesToMessage(item, ALICE, people)).map(
        ({ label }) => label,
      );
    const twin = { ...claude, displayName: "Codex" };
    expect(labels(conversation({ members: [codex, twin] }))).toEqual([
      "Codex (your AI)",
      "Codex (Bob Member)",
    ]);
    expect(labels(conversation({}))).toEqual(["Codex", "Claude"]);

    const second = member(CLAUDE, "Codex", {
      handle: "codex-2",
      ownerParticipantId: ALICE,
    });
    const pair = conversation({ members: [codex, second] });
    expect(labels(pair)).toEqual([
      "Codex (your AI, @codex)",
      "Codex (your AI, @codex-2)",
    ]);
    expect(formatOversightConversationLabel(pair, people)).toBe(
      "Codex (your AI, @codex) and Codex (your AI, @codex-2)",
    );
  });
});
