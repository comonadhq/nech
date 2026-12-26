import { describe, expect, test } from "bun:test";
import type { WaitingItemDto } from "@nech/contracts";
import { describeApprovalTalk } from "../src/lib/approval-talk";
import {
  describeApprovalText,
  foldParameters,
  foldText,
  showHiddenCharacters,
} from "../src/lib/approval-text";
import {
  classifyDecisionResponse,
  createDecisionDraft,
  resolveDecisionKey,
  settleDecisionDraft,
  settleDecisionKeys,
  toApprovalCard,
} from "../src/lib/approvals-model";
import {
  mayApprove,
  mayDecide,
  NOTHING_SHOWN,
  reduceDecisionGuard,
  READY_AFTER_MS,
  type DecisionGuardEvent,
} from "../src/lib/decision-guard";
import {
  isPlaceSteady,
  NOWHERE,
  observePlace,
  type SeenPlace,
} from "../src/lib/steady-place";
import { isOtherLetter, isStillTyping } from "../src/lib/typing-watch";
import {
  describeItem,
  findApprovalsWithEqualWords,
} from "../src/lib/waiting-item-view";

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
    const many = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [`part${index}`, "x"]),
      );
    expect(isLong({ parameters: many(12) })).toBe(false);
    expect(isLong({ parameters: many(13) })).toBe(true);
  });

  test("[control:b05-long-in-sum] many short parameters are long together, and the first ones show", () => {
    const parameters = (count: number, lines: number) =>
      describeApprovalText(
        approval({
          parameters: Object.fromEntries(
            Array.from({ length: count }, (_, index) => [
              `part${index}`,
              Array.from({ length: lines }, () => "x").join("\n"),
            ]),
          ),
        }),
      );
    const folded = (count: number, lines: number) => {
      const text = parameters(count, lines);
      return [foldParameters(text.parameters).length, text.isLong];
    };
    expect(folded(2, 12)).toEqual([2, false]);
    expect(folded(12, 12)).toEqual([2, true]);
    expect(folded(12, 2)).toEqual([12, false]);
    expect(folded(12, 3)).toEqual([8, true]);
    expect(folded(1, 40)).toEqual([1, true]);
  });

  test("folded text says how much is hidden", () => {
    expect(foldText(`${"a\n".repeat(12)}b\nc`)).toEqual({
      start: `${"a\n".repeat(11)}a`,
      hidden: "2 more lines, 4 more characters",
    });
    expect(foldText("x".repeat(601))).toEqual({
      start: "x".repeat(600),
      hidden: "1 more character",
    });
    expect(foldText(`a\n${"x".repeat(20_598)}`).hidden).toBe(
      "20,000 more characters",
    );
  });

  test("[control:b05-redacted] removed content is not the text of an Approval", () => {
    const removed = { reason: "[redacted]", consequences: "[redacted]" };
    expect(
      describeApprovalText(approval({ ...removed, parameters: {} })).isRemoved,
    ).toBe(true);
    expect(describeApprovalText(approval()).isRemoved).toBe(false);
  });
});

describe("the place of the buttons", () => {
  const at = (
    top: number,
    { topInFrame = 200, room = 2_000 } = {},
  ): SeenPlace => ({
    onScreen: { left: 0, top, width: 300, height: 40 },
    inFrame: { left: 0, top: topInFrame, width: 300, height: 40 },
    roomToScroll: room,
  });
  const see = (
    looks: readonly (readonly [number, SeenPlace | null, boolean?])[],
  ) =>
    looks.reduce(
      (steady, [nowMs, seen, isPersonScrolling = false]) =>
        observePlace(steady, seen, nowMs, isPersonScrolling),
      NOWHERE,
    );

  test("[control:b05-steady-place] a press counts only when the buttons stood still for the whole time", () => {
    expect(READY_AFTER_MS).toBe(700);
    const still = see([
      [1000, at(500)],
      [1100, at(500)],
    ]);
    expect(isPlaceSteady(still, 1699)).toBe(false);
    expect(isPlaceSteady(still, 1700)).toBe(true);
    const moved = see([
      [1000, at(500)],
      [2000, at(460)],
    ]);
    expect(isPlaceSteady(moved, 2000)).toBe(false);
    expect(isPlaceSteady(moved, 2700)).toBe(true);
    const cameBack = see([
      [1000, at(500)],
      [2000, null],
      [2100, at(500)],
    ]);
    expect(isPlaceSteady(cameBack, 2100)).toBe(false);
    expect(isPlaceSteady(NOWHERE, 9999)).toBe(false);
  });

  test("[control:b05-whose-scroll] a scroll by the person does not start the time again, and a jump by the page does", () => {
    const isSteadyAfter = (next: SeenPlace, isByPerson: boolean) =>
      isPlaceSteady(
        see([
          [1000, at(500)],
          [2000, next, isByPerson],
        ]),
        2000,
      );
    expect(isSteadyAfter(at(300), true)).toBe(true);
    expect(isSteadyAfter(at(300), false)).toBe(false);
    expect(isSteadyAfter(at(300, { topInFrame: 260 }), true)).toBe(false);
    expect(isSteadyAfter(at(300, { room: 2_100 }), true)).toBe(false);
  });
});

describe("a person who types", () => {
  test("[control:b05-typing-is-no-shortcut] a letter that is no shortcut turns the shortcuts off for a time", () => {
    const press = (key: string, code = "") => isOtherLetter({ key, code });
    expect(["w", "é", "7", "?", "N"].map((key) => press(key))).toEqual(
      Array.from({ length: 5 }, () => true),
    );
    expect(
      ["a", "D", "j", "K", " ", "Enter", "Tab"].map((key) => press(key)),
    ).toEqual(Array.from({ length: 7 }, () => false));
    expect(isStillTyping(null, 5_000)).toBe(false);
    expect(isStillTyping(5_000, 6_499)).toBe(true);
    expect(isStillTyping(5_000, 6_500)).toBe(false);
  });

  test("[control:b05-keys-in-each-alphabet] on a keyboard with a different alphabet, the place of the key decides", () => {
    const shortcuts = [
      ["ф", "KeyA"],
      ["В", "KeyD"],
      ["ξ", "KeyJ"],
      ["ל", "KeyK"],
    ] as const;
    const others = [
      ["ц", "KeyW"],
      ["q", "KeyA"],
      ["é", "Digit2"],
    ] as const;
    const isOther = ([key, code]: readonly [string, string]) =>
      isOtherLetter({ key, code });
    expect(shortcuts.map(isOther)).toEqual([false, false, false, false]);
    expect(others.map(isOther)).toEqual([true, true, true]);
  });
});

describe("the talk about an Approval", () => {
  const names = new Map([
    [FIRST, "Codex"],
    [SECOND, "Alice"],
  ]);
  const nameOf = (id: string) => names.get(id) ?? "a person who left";
  const about = (over: Partial<WaitingItemDto> = {}): WaitingItemDto => ({
    itemId: FIRST,
    kind: "approval",
    status: "clarification_requested",
    side: "asked",
    title: "deploy.production",
    about: null,
    from: {
      participantId: FIRST,
      displayName: "Codex",
      kind: "agent",
      primaryProvider: null,
      ownerParticipantId: null,
      ownerDisplayName: null,
    },
    conversation: {
      conversationId: SECOND,
      kind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      archived: false,
    },
    originMessageId: null,
    newestAt: "2026-12-25T00:00:00.000Z",
    closesAt: null,
    isPeerGone: false,
    question: "Is the backup ready?",
    answer: `Ask @[nech:p:${SECOND}]`,
    isAnswerCut: true,
    ...over,
  });
  const talk = (
    viewer: string,
    item: WaitingItemDto | undefined,
    isListComplete = true,
    status: "pending" | "clarification_requested" = "clarification_requested",
  ) =>
    describeApprovalTalk(
      {
        status,
        requesterParticipantId: FIRST,
        requiredApproverParticipantId: SECOND,
      },
      viewer,
      nameOf,
      { item, isListComplete },
    );

  test("[control:b05-who-it-waits-for] the page says who an Approval with a question waits for, and never guesses that somebody answered", () => {
    expect(talk(SECOND, undefined, true, "pending")).toBeNull();
    const neutral = "There is a question about this Approval";
    expect(
      [
        talk(SECOND, undefined),
        talk(SECOND, undefined, false),
        talk(SECOND, about()),
        talk(SECOND, about({ answer: null, isPeerGone: true })),
        talk(FIRST, undefined),
        talk(FIRST, about({ side: "asker", answer: null })),
        talk(FIRST, about({ side: "asker", isPeerGone: true })),
        talk("somebody", undefined),
      ].map((said) => said?.state),
    ).toEqual([
      "Waits for an answer from Codex. You can decide at any time.",
      `${neutral} to Codex.`,
      "Codex answered your question.",
      "Your question has no answer, and nobody can answer it now. You can decide.",
      `${neutral}. Alice can decide at any time.`,
      "Alice asked you a question. Answer in the Thread.",
      "Alice left. Nobody can decide this Approval, and you can cancel it.",
      `${neutral} to Codex.`,
    ]);
  });

  test("the answer names each person that it mentions, and says that it is cut", () => {
    expect(talk(SECOND, about())).toMatchObject({
      question: "Is the backup ready?",
      answer: "Ask @Alice",
      isAnswerCut: true,
    });
  });
});

describe("the row of an item that waits", () => {
  const waiting = (over: Partial<WaitingItemDto>): WaitingItemDto => ({
    itemId: FIRST,
    kind: "request",
    status: "needs_input",
    side: "asker",
    title: "t",
    about: null,
    from: {
      participantId: FIRST,
      displayName: "Codex",
      kind: "agent",
      primaryProvider: null,
      ownerParticipantId: null,
      ownerDisplayName: null,
    },
    conversation: {
      conversationId: SECOND,
      kind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      archived: false,
    },
    originMessageId: null,
    newestAt: "2026-12-25T00:00:00.000Z",
    closesAt: null,
    isPeerGone: false,
    question: null,
    answer: null,
    isAnswerCut: false,
    ...over,
  });
  const describeWith = (over: Partial<WaitingItemDto>) =>
    describeItem(waiting(over), Date.parse("2026-12-25T01:00:00.000Z"));
  const next = (over: Partial<WaitingItemDto>) => describeWith(over).next;

  test("[control:b22-plain-words] an Approval has its consequences as the title, and its action when it has none", () => {
    const approval = {
      kind: "approval",
      status: "pending",
      side: "asked",
      title: "mails.send",
      closesAt: "2026-12-26T00:00:00.000Z",
    } as const;
    const about = "Hall and Berg each get one mail.";
    const words = (over: Partial<WaitingItemDto>) => {
      const { title, next: line } = describeWith({ ...approval, ...over });
      return [title, line];
    };
    expect([
      words({ about }),
      words({ about: "Hall gets\u202E one mail." }),
      words({ about: null }),
      words({ about: "  " }),
      words({ about: "[redacted]" }),
      words({ about, status: "clarification_requested", answer: "Yes" }),
      words({ about, kind: "request", status: "requested" }),
    ]).toEqual([
      [about, "Ends in 23 h"],
      ["Hall gets[U+202E] one mail.", "Ends in 23 h"],
      ["mails.send", "Ends in 23 h. Approve or decline"],
      ["mails.send", "Ends in 23 h. Approve or decline"],
      ["mails.send", "Ends in 23 h. Approve or decline"],
      [about, "Ends in 23 h. Your question has an answer. Approve or decline"],
      ["mails.send", "Ends in 23 h. Accept or decline"],
    ]);
  });

  test("[control:b22-equal-words] only open Approvals with the same words get their action in the row", () => {
    const item = (itemId: string, over: Partial<WaitingItemDto>) => ({
      ...waiting({ kind: "approval", status: "pending" }),
      itemId,
      ...over,
    });
    const about = "Customers get the new version.";
    expect([
      ...findApprovalsWithEqualWords([
        item("a", { about }),
        item("b", { about: `${about} ` }),
        item("c", { about: "Hall gets one mail." }),
        item("d", { about: null }),
        item("e", { about: null }),
        item("f", { about, kind: "request" }),
        item("g", { about: `${about}\nCommit 1a2b3c on the shop.` }),
      ]),
    ]).toEqual(["a", "b", "g"]);
  });

  test("[control:b05-row-is-true] the row names only what the person can do now", () => {
    const approval = {
      kind: "approval",
      status: "clarification_requested",
    } as const;
    const gone = { isPeerGone: true } as const;
    const pending = {
      kind: "approval",
      status: "pending",
      side: "asked",
    } as const;
    expect([
      next(pending),
      next({ ...pending, about: "Customers get the new version." }),
      next({ ...pending, about: "[redacted]" }),
      next({ ...approval, side: "asked", answer: "Yes" }),
      next({ ...approval, side: "asked" }),
      next({ ...approval, side: "asker" }),
      next({ ...approval, side: "asker", ...gone }),
      next({}),
      next(gone),
      next({ side: "asked", ...gone }),
      next({ status: "requested", side: "asked", ...gone }),
      next({ kind: "handoff", status: "open", side: "asked", ...gone }),
      next({
        kind: "handoff",
        status: "needs_clarification",
        side: "asked",
        ...gone,
      }),
    ]).toEqual([
      "Approve or decline",
      null,
      "Approve or decline",
      "Your question has an answer. Approve or decline",
      "Nobody can answer your question. Approve or decline",
      "Answer the question about your Approval",
      "Codex left. Cancel the Approval",
      "Answer the question",
      "Codex left. Cancel it",
      "Codex left. Say that it failed",
      "Codex left. Decline",
      "Codex left. Accept or decline",
      "Codex left. Decline",
    ]);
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
  test("[control:b05-text-stays] when somebody else closes an Approval, the note of the person stays and the unknown result goes", () => {
    const payload = {
      approvalId: FIRST,
      decision: "approve",
      note: "Ship it",
    } as const;
    const draft = {
      ...createDecisionDraft(FIRST),
      note: "Ship it",
      unresolved: payload,
    };
    expect(settleDecisionDraft(draft, approval())).toBe(draft);
    expect(
      settleDecisionDraft(draft, approval({ status: "cancelled" })),
    ).toEqual({ ...createDecisionDraft(FIRST), note: "Ship it" });
  });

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
