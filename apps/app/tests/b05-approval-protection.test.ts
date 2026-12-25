import { describe, expect, test } from "bun:test";
import {
  describeApprovalText,
  foldText,
  showHiddenCharacters,
} from "../src/lib/approval-text";
import {
  classifyDecisionResponse,
  resolveDecisionKey,
  settleDecisionKeys,
  toApprovalCard,
} from "../src/lib/approvals-model";
import {
  mayApprove,
  mayDecide,
  NOTHING_SHOWN,
  reduceDecisionGuard,
  type DecisionGuardEvent,
} from "../src/lib/decision-guard";

const FIRST = "10000000-0000-4000-8000-000000000001";
const SECOND = "10000000-0000-4000-8000-000000000002";

function approval(
  over: Partial<Parameters<typeof toApprovalCard>[0]> = {},
): ReturnType<typeof toApprovalCard> {
  return toApprovalCard(
    {
      approvalId: FIRST,
      status: "pending",
      action: "deploy.production",
      parameters: { commit: "3298afd0", target: "production" },
      parametersSha256: "a".repeat(64),
      conversationId: SECOND,
      requesterParticipantId: SECOND,
      requiredApproverParticipantId: SECOND,
      artefactVersionId: null,
      artefactSha256: null,
      requestId: null,
      handoffId: null,
      reason: "The tests passed",
      consequences: "Customers get the new version",
      expiresAt: "2026-12-26T00:00:00.000Z",
      createdAt: "2026-12-25T00:00:00.000Z",
      decidedAt: null,
      consumedAt: null,
      terminalAt: null,
      ...over,
    },
    1,
  );
}

describe("the text of an Approval", () => {
  test("[control:b05-all-parameters] each parameter shows with its full value", () => {
    expect(
      describeApprovalText(
        approval({
          parameters: {
            commit: "3298afd0",
            count: 5,
            version: "5",
            force: true,
            answer: "true",
            nothing: null,
            blank: "",
            spaced: " x",
            nested: { steps: ["build", "ship"] },
          },
        }),
      ).parameters,
    ).toEqual([
      { name: "commit", text: "3298afd0" },
      { name: "count", text: "5" },
      { name: "version", text: '"5"' },
      { name: "force", text: "true" },
      { name: "answer", text: '"true"' },
      { name: "nothing", text: "null" },
      { name: "blank", text: '""' },
      { name: "spaced", text: '" x"' },
      {
        name: "nested",
        text: '{\n  "steps": [\n    "build",\n    "ship"\n  ]\n}',
      },
    ]);
  });

  test("[control:b05-hidden-characters] a character that hides or turns text shows its number, and an emoji stays", () => {
    expect(showHiddenCharacters("safe\u202Egnp.exe")).toBe(
      "safe[U+202E]gnp.exe",
    );
    expect(showHiddenCharacters("de\u200Bploy\u0007")).toBe(
      "de[U+200B]ploy[U+0007]",
    );
    expect(showHiddenCharacters("two\nlines\tand ⚠️ 👩‍💻")).toBe(
      "two\nlines[U+0009]and ⚠️ 👩‍💻",
    );
    const { parameters, consequences } = describeApprovalText(
      approval({
        consequences: "fine\u2066",
        parameters: { "na\u200Dme": { deep: "\u202Eabc" } },
      }),
    );
    expect(consequences).toBe("fine[U+2066]");
    expect(parameters).toEqual([
      { name: "na[U+200D]me", text: '{\n  "deep": "[U+202E]abc"\n}' },
    ]);
  });

  test("[control:b05-long-text] each long part makes the text long, also when only its lines are many", () => {
    const isLong = (over: Parameters<typeof approval>[0]) =>
      describeApprovalText(approval(over)).isLong;
    expect(isLong({})).toBe(false);
    expect(isLong({ reason: "x".repeat(600) })).toBe(false);
    expect(isLong({ reason: "x".repeat(601) })).toBe(true);
    expect(isLong({ consequences: `a${"\n".repeat(12)}b` })).toBe(true);
    expect(isLong({ parameters: { script: "x".repeat(601) } })).toBe(true);
    expect(isLong({ parameters: { [`k${"x".repeat(700)}`]: 1 } })).toBe(true);
  });

  test("folded text says how much is hidden", () => {
    expect(foldText(`${"a\n".repeat(12)}b\nc`)).toEqual({
      start: `${"a\n".repeat(11)}a`,
      hidden: "2 more lines",
    });
    expect(foldText("x".repeat(601))).toEqual({
      start: "x".repeat(600),
      hidden: "1 more character",
    });
  });

  test("[control:b05-redacted] removed content is not the text of an Approval", () => {
    const removed = { reason: "[redacted]", consequences: "[redacted]" };
    expect(
      describeApprovalText(approval({ ...removed, parameters: {} })).isRemoved,
    ).toBe(true);
    expect(describeApprovalText(approval()).isRemoved).toBe(false);
  });
});

describe("the guard of a decision", () => {
  const run = (events: readonly DecisionGuardEvent[]) =>
    events.reduce(reduceDecisionGuard, NOTHING_SHOWN);

  test("[control:b05-no-blind-approval] no order of events lets a person approve text that was not open, or an item that just came", () => {
    const events: readonly DecisionGuardEvent[] = [
      { type: "shown", itemId: FIRST },
      { type: "shown", itemId: SECOND },
      { type: "ready", itemId: FIRST },
      { type: "ready", itemId: SECOND },
      { type: "text-opened", itemId: FIRST },
      { type: "text-opened", itemId: SECOND },
      { type: "answered", itemId: FIRST },
    ];
    let paths: readonly (readonly DecisionGuardEvent[])[] = [[]];
    let approved = 0;
    for (let length = 1; length <= 5; length += 1) {
      paths = paths.flatMap((path) => events.map((event) => [...path, event]));
      for (const path of paths) {
        const guard = run(path);
        for (const itemId of [FIRST, SECOND]) {
          const isShown = (event: DecisionGuardEvent) =>
            event.type === "shown" && event.itemId === itemId;
          const current = path.findLast((event) => event.type === "shown");
          const isCurrent = current?.itemId === itemId;
          const sinceOther = path.slice(
            path.findLastIndex(
              (event) => event.type === "shown" && event.itemId !== itemId,
            ) + 1,
          );
          const since = isCurrent
            ? sinceOther.slice(sinceOther.findIndex(isShown))
            : [];
          const lastOf = (...types: readonly DecisionGuardEvent["type"][]) =>
            since.findLastIndex(
              (event) => types.includes(event.type) && event.itemId === itemId,
            );
          const isTextOpen = lastOf("text-opened") !== -1;
          const mayPress =
            isCurrent && lastOf("ready") > lastOf("text-opened", "answered");
          expect(mayDecide(guard, itemId)).toBe(mayPress);
          expect(mayApprove(guard, itemId, { isLong: true })).toBe(
            mayPress && isTextOpen,
          );
          expect(mayApprove(guard, itemId, { isLong: false })).toBe(mayPress);
          if (mayPress && isTextOpen) approved += 1;
        }
      }
    }
    expect(approved).toBeGreaterThan(0);
  });

  test("live data for the same item does not start the time again", () => {
    const guard = run([
      { type: "shown", itemId: FIRST },
      { type: "text-opened", itemId: FIRST },
      { type: "ready", itemId: FIRST },
      { type: "shown", itemId: FIRST },
    ]);
    expect(mayApprove(guard, FIRST, { isLong: true })).toBe(true);
  });
});

describe("the answer to a decision", () => {
  const error = (code: string, message = "text") => ({
    error: { code, message },
  });

  test("[control:b05-refused-is-known] a refused decision is not an unknown result", () => {
    expect(
      classifyDecisionResponse(409, error("INVALID_TRANSITION")).kind,
    ).toBe("stale");
    expect(classifyDecisionResponse(409, error("APPROVAL_STALE")).kind).toBe(
      "stale",
    );
    for (const [status, code] of [
      [402, "QUOTA_EXCEEDED"],
      [409, "SESSION_REPLACED"],
      [428, "PERSON_MISSING"],
      [401, "UNAUTHENTICATED"],
    ] as const)
      expect(classifyDecisionResponse(status, error(code)).kind).toBe(
        "refused",
      );
    for (const status of [null, 408, 429, 500, 502, 503])
      expect(classifyDecisionResponse(status, undefined).kind).toBe(
        "ambiguous",
      );
  });

  test("[control:b05-one-key] only an unknown result keeps the key for the next press", () => {
    const payload = {
      approvalId: FIRST,
      decision: "approve",
      note: null,
    } as const;
    const first = resolveDecisionKey(
      { approvalId: FIRST, keys: new Map() },
      payload,
      "first",
    );
    const again = (status: number | null) =>
      [
        ...resolveDecisionKey(
          settleDecisionKeys(
            first,
            classifyDecisionResponse(status, undefined),
          ),
          payload,
          "second",
        ).keys.values(),
      ].join();
    expect(again(null)).toBe("first");
    expect(again(503)).toBe("first");
    expect(again(402)).toBe("second");
  });
});
