import { describe, expect, test } from "bun:test";
import {
  buildItemActionBody,
  describeRefusal,
  findTextProblem,
} from "../src/lib/item-actions";
import { toWorkAction } from "../src/lib/work-actions";

const NO_FACTS = { leaseToken: null, isDeadlineOver: false };

describe("the text of an action", () => {
  test("the text goes into the field of the action, and an empty text goes nowhere", () => {
    const decline = toWorkAction("decline", "request");
    expect(buildItemActionBody(decline, " Too late ", NO_FACTS)).toEqual({
      reason: "Too late",
    });
    expect(buildItemActionBody(decline, "  ", NO_FACTS)).toEqual({});
  });

  test("[control:b05-text-limit] a text that the server would refuse stops before the send, and the person sees the limit", () => {
    const sendBack = toWorkAction("return", "request");
    expect(findTextProblem(sendBack, "x".repeat(2_000))).toBeNull();
    expect(findTextProblem(sendBack, "x".repeat(2_001))).toBe(
      "Your text has 2,001 characters. The limit is 2,000.",
    );
    expect(findTextProblem(sendBack, `${"👩".repeat(2_000)} `)).toBeNull();
    const limitOf = (...of: Parameters<typeof toWorkAction>) =>
      toWorkAction(...of).maxText;
    expect([
      limitOf("respond", "request"),
      limitOf("return_result", "handoff"),
      limitOf("decline", "request"),
      limitOf("decline", "handoff"),
      limitOf("provide_clarification", "handoff"),
    ]).toEqual([12_000, 12_000, 2_000, 4_000, 4_000]);
  });

  test("[control:b05-lease-only-where-accepted] the lease goes only with an action that the server reads it from", () => {
    const facts = { leaseToken: 7, isDeadlineOver: false };
    const body = (action: "respond" | "complete" | "return", text: string) =>
      buildItemActionBody(toWorkAction(action, "request"), text, facts);
    expect(body("respond", "Done")).toEqual({ text: "Done", leaseToken: 7 });
    expect(body("complete", "")).toEqual({});
    expect(body("return", "Again")).toEqual({ feedback: "Again" });
  });

  test("a result that goes back after its deadline gets three more days", () => {
    const late = { leaseToken: null, isDeadlineOver: true };
    expect(
      buildItemActionBody(toWorkAction("return", "request"), "Again", late),
    ).toEqual({
      feedback: "Again",
      expiresInSeconds: 259_200,
    });
    expect(
      buildItemActionBody(toWorkAction("complete", "request"), "", late),
    ).toEqual({});
  });

  test("a refusal says what happened in plain words", () => {
    expect([402, 403, 404, 409, 400].map(describeRefusal)).toEqual([
      "The Workspace is read-only now, or its plan has reached a limit.",
      "You cannot act on this now.",
      "You cannot act on this now.",
      "The server refused this, because the item changed or somebody left. You see its newest state.",
      "The server refused this action.",
    ]);
  });
});
