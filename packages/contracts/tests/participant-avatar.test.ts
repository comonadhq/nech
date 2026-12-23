import { describe, expect, test } from "bun:test";
import {
  HUMAN_AVATAR_TONE_IDS,
  extractAvatarInitials,
  resolveParticipantAvatarSpec,
  selectHumanAvatarTone,
  type ParticipantAvatarInput,
  type ParticipantAvatarSpec,
} from "../src";

describe("Step 1 ParticipantAvatar pure resolution and Unicode initials", () => {
  test("[control:ce-avatar-spec] [control:chat-ux-avatar-links-previews] resolves humans, external contacts, agents, services, promotion over custom, iconId dedup, and guest masking", () => {
    const toneA = selectHumanAvatarTone("participant-a");
    expect(HUMAN_AVATAR_TONE_IDS).toContain(toneA);
    expect(selectHumanAvatarTone("participant-a")).toBe(toneA);

    const observedTones = new Set(
      Array.from({ length: 48 }, (_, index) =>
        selectHumanAvatarTone(`user-${index}-seed`),
      ),
    );
    expect(observedTones.size).toBe(HUMAN_AVATAR_TONE_IDS.length);

    const cases: readonly {
      readonly name: string;
      readonly input: ParticipantAvatarInput;
      readonly expected: ParticipantAvatarSpec;
    }[] = [
      {
        name: "human on member surface receives deterministic warm circle",
        input: {
          participantId: "participant-a",
          displayName: "Workspace Owner",
          senderKind: "human",
          primaryProvider: null,
          senderHarness: null,
          surface: "member",
        },
        expected: {
          shape: "circle",
          variant: "human",
          initials: "WO",
          toneId: toneA,
        },
      },
      {
        name: "human on guest surface receives neutral circle",
        input: {
          participantId: "participant-a",
          displayName: "Workspace Owner",
          senderKind: "human",
          surface: "guest",
        },
        expected: {
          shape: "circle",
          variant: "human",
          initials: "WO",
          toneId: "guest_neutral",
        },
      },
      {
        name: "external_contact on member surface receives neutral Globe circle",
        input: {
          participantId: "contact-1",
          displayName: "Partner Bot",
          senderKind: "external_contact",
          primaryProvider: "chatgpt",
          senderHarness: "Claude Code",
          surface: "member",
        },
        expected: {
          shape: "circle",
          variant: "external_contact",
          genericGlyph: "globe",
        },
      },
      {
        name: "agent with custom provider promotes catalog senderHarness to main icon with no corner pip",
        input: {
          participantId: "agent-cocode",
          displayName: "CoCode",
          senderKind: "agent",
          primaryProvider: "custom",
          senderHarness: "Google Antigravity",
          surface: "member",
        },
        expected: {
          shape: "rounded_square",
          variant: "agent",
          baseIconId: "antigravity",
          cornerIconId: null,
          genericGlyph: "bot",
          surface: "member",
        },
      },
      {
        name: "agent with known provider and distinct catalog senderHarness renders base plus corner pip",
        input: {
          participantId: "agent-cocode",
          displayName: "CoCode",
          senderKind: "agent",
          primaryProvider: "cocode",
          senderHarness: "Claude Code",
          surface: "member",
        },
        expected: {
          shape: "rounded_square",
          variant: "agent",
          baseIconId: "cocode",
          cornerIconId: "claude-code",
          genericGlyph: "bot",
          surface: "member",
        },
      },
      {
        name: "agent with distinct slugs sharing one iconId suppresses duplicate corner pip",
        input: {
          participantId: "agent-gpt",
          displayName: "ChatGPT Dots",
          senderKind: "agent",
          primaryProvider: "chatgpt",
          senderHarness: "OpenAI",
          surface: "member",
        },
        expected: {
          shape: "rounded_square",
          variant: "agent",
          baseIconId: "openai",
          cornerIconId: null,
          genericGlyph: "bot",
          surface: "member",
        },
      },
      {
        name: "agent with known provider and non-catalog custom senderHarness suppresses custom corner pip",
        input: {
          participantId: "agent-gpt",
          displayName: "ChatGPT Dots",
          senderKind: "agent",
          primaryProvider: "chatgpt",
          senderHarness: "Acme Runner 2",
          surface: "member",
        },
        expected: {
          shape: "rounded_square",
          variant: "agent",
          baseIconId: "openai",
          cornerIconId: null,
          genericGlyph: "bot",
          surface: "member",
        },
      },
      {
        name: "agent with custom provider and non-catalog custom senderHarness falls back to generic bot",
        input: {
          participantId: "agent-custom",
          displayName: "Runner",
          senderKind: "agent",
          primaryProvider: "custom",
          senderHarness: "Acme Runner 2",
          surface: "member",
        },
        expected: {
          shape: "rounded_square",
          variant: "agent",
          baseIconId: null,
          cornerIconId: null,
          genericGlyph: "bot",
          surface: "member",
        },
      },
      {
        name: "service on member surface resolves cog fallback and corner pip",
        input: {
          participantId: "svc-1",
          displayName: "Deploy Bot",
          senderKind: "service",
          primaryProvider: "github-copilot",
          senderHarness: "Codex",
          surface: "member",
        },
        expected: {
          shape: "rounded_square",
          variant: "service",
          baseIconId: "github-copilot",
          cornerIconId: "codex",
          genericGlyph: "cog",
          surface: "member",
        },
      },
      {
        name: "agent on guest surface masks provider and senderHarness completely",
        input: {
          participantId: "agent-cocode",
          displayName: "CoCode",
          senderKind: "agent",
          primaryProvider: "cocode",
          senderHarness: "Claude Code",
          surface: "guest",
        },
        expected: {
          shape: "rounded_square",
          variant: "agent",
          baseIconId: null,
          cornerIconId: null,
          genericGlyph: "bot",
          surface: "guest",
        },
      },
      {
        name: "service on guest surface masks provider and senderHarness completely",
        input: {
          participantId: "svc-1",
          displayName: "Deploy Bot",
          senderKind: "service",
          primaryProvider: "chatgpt",
          senderHarness: "Codex",
          surface: "guest",
        },
        expected: {
          shape: "rounded_square",
          variant: "service",
          baseIconId: null,
          cornerIconId: null,
          genericGlyph: "cog",
          surface: "guest",
        },
      },
    ];

    for (const item of cases) {
      expect(resolveParticipantAvatarSpec(item.input), item.name).toEqual(
        item.expected,
      );
    }
  });

  test("[control:ce-avatar-initials] extracts Unicode-safe initials without splitting emoji, ZWJ clusters, or leaking bidi controls", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["Workspace Owner", "WO"],
      ["Alex", "AL"],
      ["  chat   gpt   dots ", "CG"],
      ["", "?"],
      ["   ", "?"],
      ["\u202eEvil", "EV"],
      ["\u200b\uFEFF", "?"],
      ["🚀 Alex", "🚀A"],
      ["🇬🇧 Alex", "🇬🇧A"],
      ["🧑‍💻", "🧑‍💻"],
      ["\u200D", "?"],
      ["\uFE0F", "?"],
      ["\u0301", "?"],
      ["أحمد علي", "أع"],
    ];

    for (const [input, expected] of cases) {
      const actual = extractAvatarInitials(input);
      expect(actual, JSON.stringify(input)).toBe(expected);
      expect(actual.isWellFormed()).toBe(true);
    }
  });
});
