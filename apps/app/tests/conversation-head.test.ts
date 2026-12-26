import { describe, expect, test } from "bun:test";
import {
  chatKindWords,
  memberFactsOf,
  personOfOtherAi,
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

  test("[control:chat-head-person] the person of an AI shows only when a message recorded this person", () => {
    const person = (
      directMessage: ReturnType<typeof direct>,
      senderOwnerDisplayName: string | null | undefined,
      senderParticipantId = "member-1",
    ) =>
      personOfOtherAi({
        directMessage,
        viewerParticipantId: "member-0",
        messages: [
          senderOwnerDisplayName === undefined
            ? { senderParticipantId }
            : { senderParticipantId, senderOwnerDisplayName },
        ],
      });
    expect(person(direct("dm", "agent"), "Dana Reed")).toBe("Dana Reed");
    expect(person(direct("dm", "service"), "Dana Reed")).toBe("Dana Reed");
    expect(person(direct("dm", "agent"), null)).toBeNull();
    expect(person(direct("dm", "agent"), undefined)).toBeNull();
    expect(person(direct("dm", "agent"), "Dana Reed", "member-0")).toBeNull();
    expect(person(direct("dm", "human"), "Dana Reed")).toBeNull();
    expect(
      person(direct("group_dm", "agent", "human"), "Dana Reed"),
    ).toBeNull();
  });
});
