import { describe, expect, test } from "bun:test";
import { firstPlaceOf, firstPlaceScript } from "../src/lib/first-place";
import type { WebConversationMessage } from "../src/lib/workspace-shell-model";

const message = (sequence: number): WebConversationMessage => ({
  status: "live",
  id: `m${sequence}`,
  conversationId: "general",
  senderParticipantId: "p",
  senderDisplayName: "Alice",
  senderHandle: "alice",
  sequence: String(sequence),
  kind: "message",
  requestId: null,
  handoffId: null,
  knowledgeRequestId: null,
  approvalId: null,
  correlationId: null,
  causationId: null,
  postedAt: "2026-12-24T10:00:00.000Z",
  threadRootMessageId: null,
  broadcastToChannel: false,
  replyCount: 0,
  latestReplyAt: null,
  latestReply: null,
  revisionCount: 0,
  editedAt: null,
  deletedAt: null,
  blocks: [{ type: "text", text: "Text" }],
  mentions: [],
});
const unread = (sequence: number) => ({
  messageId: `m${sequence}`,
  sequence: String(sequence),
  threadRootMessageId: null,
  broadcastToChannel: false,
  mentionsViewer: false,
});

describe("The first place of a chat", () => {
  const messages = [message(9), message(10), message(12)];

  test("[control:first-place] a chat opens at its first unread message, else at the newest one, and waits when that message is older", () => {
    const placeOf = (sequence: number | null, hasOlder = true) =>
      firstPlaceOf({
        messages,
        target: sequence === null ? null : unread(sequence),
        hasOlder,
      });
    expect(placeOf(null)).toEqual({ kind: "end" });
    expect(placeOf(10)).toEqual({ kind: "message", messageId: "m10" });
    expect(placeOf(11)).toEqual({ kind: "message", messageId: "m12" });
    expect(placeOf(13)).toEqual({ kind: "message", messageId: "m12" });
    expect(placeOf(8)).toEqual({ kind: "older" });
    expect(placeOf(8, false)).toEqual({ kind: "message", messageId: "m9" });
    expect(
      firstPlaceOf({ messages: [], target: unread(1), hasOlder: false }),
    ).toEqual({ kind: "end" });
  });

  test("[control:first-place-script] the script of the page carries only the letters of an ID, and it moves nothing while older messages load", () => {
    const fold = { maxHeightPx: 320, buttonHeightPx: 32 };
    const older = firstPlaceScript({ kind: "older" }, fold);
    expect(older).toContain("maxHeight");
    expect(older).not.toContain("scrollTop=");
    const script = firstPlaceScript(
      {
        kind: "message",
        messageId: `m1"]</script><img src=x onerror=alert(1)>`,
      },
      fold,
    );
    expect(script).toContain(
      '[data-message-id="m1scriptimgsrcxonerroralert1"]',
    );
    expect(script).not.toContain("<");
  });
});
