import { describe, expect, test } from "bun:test";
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
