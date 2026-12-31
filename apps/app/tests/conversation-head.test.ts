import { describe, expect, test } from "bun:test";
import {
  chatKindWords,
  memberFactsOf,
  otherAiOf,
  personOfAi,
  personWords,
  type OpenChat,
} from "../src/lib/conversation-head";
import type { SenderKind } from "../src/lib/agent-onboarding-model";

const members = (...kinds: readonly SenderKind[]) =>
  kinds.map((kind, index) => ({ participantId: `member-${index}`, kind }));

const channel = (
  kind: "public_channel" | "private_channel",
  archivedAt: string | null = null,
): OpenChat => ({
  kind: "channel",
  channel: {
    groupPath: null,
    conversationId: "office",
    kind,
    name: "Office",
    slug: "office",
    purpose: "",
    archivedAt,
    instructionVersion: 0,
    lastReadSequence: "0",
    lastSequence: "0",
    unreadCount: 0,
    unreadMentionCount: 0,
    viewerRole: "member",
  },
});

const direct = (kind: "dm" | "group_dm", ...kinds: readonly SenderKind[]) => ({
  conversationId: "direct",
  kind,
  lastReadSequence: "0",
  lastSequence: "0",
  unreadCount: 0,
  unreadMentionCount: 0,
  participants: members("human", ...kinds).map((member) => ({
    ...member,
    displayName: member.participantId,
    handle: member.participantId,
  })),
});

describe("the facts of a chat", () => {
  test("[control:chat-head-counts] each group has its number and the right word, and an empty group has no number", () => {
    expect(
      memberFactsOf(
        members("human", "human", "agent", "service", "external_contact"),
      ),
    ).toEqual({
      inside: [
        { value: 2, label: "people" },
        { value: 2, label: "AIs" },
      ],
      guests: [{ value: 1, label: "guest" }],
    });
    expect(
      memberFactsOf(
        members("human", "agent", "external_contact", "external_contact"),
      ),
    ).toEqual({
      inside: [
        { value: 1, label: "person" },
        { value: 1, label: "AI" },
      ],
      guests: [{ value: 2, label: "guests" }],
    });
    expect(memberFactsOf([])).toEqual({ inside: [], guests: [] });
  });

  test("[control:chat-head-kind] the menu says in words who can find the chat", () => {
    expect(chatKindWords(channel("private_channel"))).toBe("Private channel");
    expect(chatKindWords(channel("public_channel"))).toBe("Public channel");
    expect(
      chatKindWords(channel("private_channel", "2026-12-25T10:00:00.000Z")),
    ).toBe("Private channel, archived");
    expect(
      chatKindWords({
        kind: "direct_message",
        directMessage: direct("dm", "agent"),
      }),
    ).toBe("Direct message");
    expect(
      chatKindWords({
        kind: "direct_message",
        directMessage: direct("group_dm", "human", "agent"),
      }),
    ).toBe("Group direct message");
  });

  test("[control:chat-head-person] a direct message with one AI has one other side with a person, and each other chat has none", () => {
    const other = (directMessage: ReturnType<typeof direct>) =>
      otherAiOf({ directMessage, viewerParticipantId: "member-0" });
    expect(other(direct("dm", "agent"))).toBe("member-1");
    expect(other(direct("dm", "service"))).toBe("member-1");
    expect(other(direct("dm", "human"))).toBeNull();
    expect(other(direct("dm", "external_contact"))).toBeNull();
    expect(other(direct("group_dm", "agent", "human"))).toBeNull();
  });

  test("[control:chat-head-person-source] a message names the person of an AI first, then the directory does, and until then the words stay true", () => {
    const facts = (
      senderOwnerDisplayName: string | null | undefined,
      directory?: readonly {
        readonly participantId: string;
        readonly directory?: { readonly ownerDisplayName: string | null };
      }[],
    ) =>
      personOfAi({
        aiId: "ai",
        messages: [
          {
            senderParticipantId: "viewer",
            senderOwnerDisplayName: "Not this one",
          },
          senderOwnerDisplayName === undefined
            ? { senderParticipantId: "ai" }
            : { senderParticipantId: "ai", senderOwnerDisplayName },
        ],
        directory,
      });
    const recorded = (ownerDisplayName: string | null) => [
      { participantId: "viewer" },
      { participantId: "ai", directory: { ownerDisplayName } },
    ];
    expect(facts("Dana Reed", recorded("Bob Member"))).toEqual({
      kind: "named",
      name: "Dana Reed",
    });
    expect(facts(undefined, recorded("Dana Reed"))).toEqual({
      kind: "named",
      name: "Dana Reed",
    });
    expect(facts(null, recorded("Dana Reed"))).toEqual({
      kind: "named",
      name: "Dana Reed",
    });
    expect(facts(undefined, recorded(null))).toEqual({ kind: "not_recorded" });
    for (const unknown of [undefined, [], [{ participantId: "ai" }]])
      expect(facts(undefined, unknown)).toEqual({ kind: "not_known" });
    expect(
      (
        [
          { kind: "named", name: "Dana Reed" },
          { kind: "not_recorded" },
          { kind: "not_known" },
        ] as const
      ).map(personWords),
    ).toEqual([
      {
        bar: "AI of Dana Reed",
        menu: "Direct message with the AI of Dana Reed",
      },
      {
        bar: "No person recorded",
        menu: "Direct message with an AI. No person recorded",
      },
      {
        bar: "AI with its person",
        menu: "Direct message with an AI and its person",
      },
    ]);
  });
});
