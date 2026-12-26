import { describe, expect, spyOn, test } from "bun:test";
import { submitMessageEdit } from "../src/components/feed/message-card-api";
import { submitPublishChannelInstructions } from "../src/components/conversations/conversation-panels-api";
import {
  readMessageEdit,
  startMessageEdit,
} from "../src/lib/message-edit-draft";

const message = (text: string, revisionCount: number, status = "live") => ({
  blocks: [{ type: "text", text }] as const,
  mentions: [],
  revisionCount,
  status: status === "live" ? ("live" as const) : ("deleted" as const),
});

describe("the edit of a message that somebody else changes in the meantime", () => {
  const before = message("The van comes on Tuesday.", 0);
  const after = message("The van comes on Monday.", 1);

  test("takes the new text while the person wrote nothing", () => {
    expect(readMessageEdit(startMessageEdit(before), after)).toEqual(
      startMessageEdit(after),
    );
  });

  test("keeps a text that the person wrote, with its old revision", () => {
    const written = { ...startMessageEdit(before), text: "On Wednesday." };
    expect(readMessageEdit(written, after)).toBe(written);
    expect(written.revision).toBe(0);
  });

  test("is gone when the message has the text of a save with a lost answer", () => {
    const lost = {
      ...startMessageEdit(before),
      text: "The van comes on Monday.",
      save: { kind: "failed", message: "No answer." },
    } as const;
    expect(readMessageEdit(lost, after)).toBeNull();
    expect(
      readMessageEdit({ ...lost, text: "The van comes on Monday. " }, after),
    ).toBeNull();
    expect(readMessageEdit(lost, before)).toBe(lost);
  });

  test("waits for the answer of its own save, also when the new text shows first", () => {
    const sent = {
      ...startMessageEdit(before),
      save: { kind: "runs" },
    } as const;
    expect(readMessageEdit(sent, after)).toBe(sent);
  });

  test("is gone when the message is deleted, and stays the same when nothing changed", () => {
    const edit = startMessageEdit(before);
    expect(readMessageEdit(edit, message("", 0, "deleted"))).toBeNull();
    expect(readMessageEdit(edit, before)).toBe(edit);
    expect(readMessageEdit(null, after)).toBeNull();
  });
});

test("[control:save-time-limit] a save that gets no answer ends, and the text is open again", async () => {
  const limit = spyOn(AbortSignal, "timeout").mockReturnValue(
    AbortSignal.abort(),
  );
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (_: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted === true) reject(init.signal.reason);
        }),
      { preconnect: globalThis.fetch.preconnect },
    ),
  );
  try {
    const place = { workspaceSlug: "acme", conversationId: "general" };
    expect(
      await submitMessageEdit({
        ...place,
        messageId: "message",
        blocks: [{ type: "text", text: "The van comes on Monday." }],
        expectedRevision: 0,
        explicitMentionIds: [],
      }),
    ).toEqual({
      ok: false,
      unauthorized: false,
      message:
        "Nech does not know if your change is saved. Check your connection and try again.",
    });
    expect(
      await submitPublishChannelInstructions({ ...place, body: "Ask Bob." }),
    ).toEqual({
      ok: false,
      message:
        "Nech does not know if your text is published. Check your connection and try again.",
    });
  } finally {
    limit.mockRestore();
    request.mockRestore();
  }
});
