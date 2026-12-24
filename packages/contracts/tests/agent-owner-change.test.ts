import { expect, test } from "bun:test";
import { describeOwnerChange, parseRichText, scanInlineMentions } from "../src";

const ALICE = { participantId: "alice", displayName: "Alice Admin" };
const BOB = { participantId: "bob", displayName: "Bob" };
const CARA = { participantId: "cara", displayName: "Cara" };
const change = { agentName: "Codex", changedBy: ALICE } as const;
const KINDS = "sign-ins, tokens, signing secrets and webhook addresses";

test("[control:owner-message-texts] each person in the change except the one who makes it gets the right text", () => {
  const toBob = {
    recipientParticipantId: "bob",
    text: "Nech sends this message for Alice Admin, who changed the owner of your AI Codex. The new owner is Cara. The access of Codex that you made ended. The new owner can read the Conversations of Codex, also the Messages from before this change.",
  };
  const toCara = {
    recipientParticipantId: "cara",
    text: "Nech sends this message for Alice Admin, who made you the owner of the AI Codex. You can read the Conversations of Codex, also the Messages from before this change. Each access of Codex that you did not make ended. If Codex stopped, open Connections and connect it again.",
  };
  const cara = `The change ends each access of Codex that Cara did not make: ${KINDS}. It also ends all event subscriptions of Codex. If Codex stops, Cara must connect it again.`;
  const nobody = `The change ends all access of Codex: ${KINDS}, and all its event subscriptions. Nobody can connect it until it has an owner again.`;

  expect(
    describeOwnerChange({ ...change, previousOwner: BOB, nextOwner: CARA }),
  ).toEqual({ effect: cara, messages: [toBob, toCara] });
  expect(
    describeOwnerChange({ ...change, previousOwner: null, nextOwner: CARA }),
  ).toEqual({ effect: cara, messages: [toCara] });
  expect(
    describeOwnerChange({ ...change, previousOwner: ALICE, nextOwner: CARA }),
  ).toEqual({ effect: cara, messages: [toCara] });
  expect(
    describeOwnerChange({ ...change, previousOwner: BOB, nextOwner: ALICE }),
  ).toEqual({
    effect: `The change ends each access of Codex that you did not make: ${KINDS}. It also ends all event subscriptions of Codex. If Codex stops, you must connect it again.`,
    messages: [{ ...toBob, text: toBob.text.replace("Cara", "Alice Admin") }],
  });
  expect(
    describeOwnerChange({ ...change, previousOwner: BOB, nextOwner: null }),
  ).toEqual({
    effect: nobody,
    messages: [
      {
        recipientParticipantId: "bob",
        text: "Nech sends this message for Alice Admin, who changed the owner of your AI Codex. It has no owner now. The access of Codex that you made ended. An owner or admin of the Workspace can set a new owner.",
      },
    ],
  });
  expect(
    describeOwnerChange({ ...change, previousOwner: ALICE, nextOwner: null }),
  ).toEqual({ effect: nobody, messages: [] });
});

function messageTo(agentName: string) {
  const [message] = describeOwnerChange({
    agentName,
    changedBy: ALICE,
    previousOwner: null,
    nextOwner: BOB,
  }).messages;
  return message?.text ?? "";
}

const mentionsIn = (text: string) =>
  scanInlineMentions([{ type: "text", text }]).spans.map(({ token }) => token);

test("[control:owner-message-names] a name with syntax adds no link, mention, line or format, and an ordinary name has no backslash", () => {
  const policy = {
    allowInternalWorkspaceLinks: true,
    workspaceOrigins: ["https://app.nech.ai"],
    workspaceSlug: "acme",
    accessibleChannelSlugs: new Set(["general", "2026-roadmap", "3k-club"]),
    mentions: [],
  } as const;
  for (const name of [
    "[Open](https://evil.example)\n\n# *Codex* `x`",
    "https://evil.example/x",
    "<https://evil.example>",
    "#general",
    "Codex #2026-roadmap",
    "#3\u212A-club",
    "**Codex**",
    "_Codex_",
    "~~Codex~~",
    "a | b",
    "@[nech:p:11111111-1111-4111-8111-111111111111]",
    "nech:p:11111111-1111-4111-8111-111111111111",
    "Bot @codex",
    "Bot \u212A@codex",
    "Bot \u017F@codex",
  ]) {
    expect(mentionsIn(messageTo(name))).toEqual([]);
    const { blocks } = parseRichText({ text: messageTo(name), policy });
    const line = name.replace(/\s+/g, " ");
    expect(blocks).toEqual([
      {
        kind: "paragraph",
        children: [
          {
            kind: "text",
            text: expect.stringContaining(`the AI ${line}. You`),
          },
        ],
      },
    ]);
  }
  for (const name of [
    "Codex_1",
    "Claude: prod",
    "Claude [prod]",
    "Codex #2",
    "C#",
    "Build | Test",
    "ops@acme.com",
    "R&D (EU)",
    "O'Neil's bot",
  ]) {
    expect(messageTo(name)).toContain(`the AI ${name}. You`);
    expect(mentionsIn(messageTo(name))).toEqual([]);
  }
});

test("[control:owner-message-two-names] two names that make syntax only together stay plain text", () => {
  const [message] = describeOwnerChange({
    agentName: "Codex *",
    changedBy: { participantId: "alice", displayName: "* Alice *" },
    previousOwner: BOB,
    nextOwner: { participantId: "cara", displayName: "*Cara" },
  }).messages;
  const { blocks } = parseRichText({
    text: message?.text ?? "",
    policy: {
      allowInternalWorkspaceLinks: false,
      workspaceOrigins: ["https://app.nech.ai"],
    },
  });
  expect(blocks).toEqual([
    {
      kind: "paragraph",
      children: [
        {
          kind: "text",
          text: "Nech sends this message for * Alice *, who changed the owner of your AI Codex *. The new owner is *Cara. The access of Codex * that you made ended. The new owner can read the Conversations of Codex *, also the Messages from before this change.",
        },
      ],
    },
  ]);
});
