import { expect, test } from "bun:test";
import { describeOwnerChange, toPlainMessagePreview } from "../src";

const ALICE = { participantId: "alice", displayName: "Alice Admin" };
const BOB = { participantId: "bob", displayName: "Bob" };
const CARA = { participantId: "cara", displayName: "Cara" };
const change = { agentName: "Codex", changedBy: ALICE } as const;

test("[control:owner-message-texts] each person in the change except the one who makes it gets the right text", () => {
  const toBob = {
    recipientParticipantId: "bob",
    text: "Nech sends this message for Alice Admin, who changed the owner of your AI Codex. The new owner is Cara. All access of Codex ended, also the access that you made. The new owner can read the Conversations of Codex, also the Messages from before this change.",
  };
  const toCara = {
    recipientParticipantId: "cara",
    text: "Nech sends this message for Alice Admin, who made you the owner of the AI Codex. You can read the Conversations of Codex, also the Messages from before this change. All access from before ended. To use Codex, open Connections and connect it again.",
  };
  expect(
    describeOwnerChange({ ...change, previousOwner: BOB, nextOwner: CARA }),
  ).toEqual([toBob, toCara]);
  expect(
    describeOwnerChange({ ...change, previousOwner: null, nextOwner: CARA }),
  ).toEqual([toCara]);
  expect(
    describeOwnerChange({ ...change, previousOwner: ALICE, nextOwner: CARA }),
  ).toEqual([toCara]);
  expect(
    describeOwnerChange({ ...change, previousOwner: BOB, nextOwner: ALICE }),
  ).toEqual([{ ...toBob, text: toBob.text.replace("Cara", "Alice Admin") }]);
  expect(
    describeOwnerChange({ ...change, previousOwner: BOB, nextOwner: null }),
  ).toEqual([
    {
      recipientParticipantId: "bob",
      text: "Nech sends this message for Alice Admin, who changed the owner of your AI Codex. It has no owner now. All access of Codex ended, also the access that you made. An owner or admin of the Workspace can set a new owner.",
    },
  ]);
  expect(
    describeOwnerChange({ ...change, previousOwner: ALICE, nextOwner: null }),
  ).toEqual([]);
});

test("[control:owner-message-names] a name stays plain text and adds no link, line or format", () => {
  const agentName = "[Open](https://evil.example)\n\n# *Codex* `x`";
  const [message] = describeOwnerChange({
    agentName,
    changedBy: ALICE,
    previousOwner: null,
    nextOwner: BOB,
  });
  expect(message?.text).not.toContain("\n");
  expect(
    toPlainMessagePreview({
      blocks: [{ type: "text", text: message?.text ?? "" }],
      maxCodePoints: 1000,
    }),
  ).toContain(
    "the owner of the AI [Open](https://evil.example) # *Codex* `x`. You",
  );
});
