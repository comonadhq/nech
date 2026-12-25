import { describe, expect, test } from "bun:test";
import {
  isWaitingFor,
  turnOfRequest,
  type WaitingFacts,
  type WaitingKind,
  type WaitingSide,
} from "@nech/contracts";

const ASKER = "asker";
const ASKED = "asked";
const NOW = Date.parse("2026-12-25T12:00:00.000Z");

const STATUSES: Readonly<Record<WaitingKind, readonly string[]>> = {
  approval: [
    "pending",
    "clarification_requested",
    "approved",
    "declined",
    "expired",
    "consumed",
    "cancelled",
  ],
  request: [
    "requested",
    "accepted",
    "needs_input",
    "submitted",
    "completed",
    "declined",
    "failed",
    "cancelled",
    "expired",
  ],
  handoff: [
    "open",
    "accepted",
    "needs_clarification",
    "returned",
    "completed",
    "declined",
    "cancelled",
  ],
  knowledge_request: ["open", "responded", "cancelled", "expired"],
};

function facts(over: Partial<WaitingFacts>): WaitingFacts {
  return {
    kind: "approval",
    status: "pending",
    turn: null,
    askerParticipantId: ASKER,
    askedParticipantId: ASKED,
    closesAtMs: null,
    isArchived: false,
    goneSide: null,
    isClaimed: false,
    isDirectChat: false,
    ...over,
  };
}

function waitsFor(over: Partial<WaitingFacts>): readonly string[] {
  return [ASKER, ASKED, "somebody"].filter((participantId) =>
    isWaitingFor(facts(over), { participantId, observedAtMs: NOW }),
  );
}

describe("who must act", () => {
  test("[control:b05-design-table] each state of the design table waits for its person, and each other state for nobody", () => {
    const waiting: (readonly [string, string, WaitingSide | null, string])[] =
      [];
    for (const kind of [
      "approval",
      "request",
      "handoff",
      "knowledge_request",
    ] as const)
      for (const status of STATUSES[kind])
        for (const turn of [null, "asker", "asked"] as const)
          for (const person of waitsFor({ kind, status, turn }))
            waiting.push([kind, status, turn, person]);
    const anyTurn = (kind: string, status: string, person: string) =>
      ([null, "asker", "asked"] as const).map(
        (turn) => [kind, status, turn, person] as const,
      );
    expect(waiting).toEqual([
      ...anyTurn("approval", "pending", ASKED),
      ["approval", "clarification_requested", "asker", ASKER],
      ["approval", "clarification_requested", "asked", ASKED],
      ...anyTurn("request", "requested", ASKED),
      ["request", "needs_input", "asker", ASKER],
      ["request", "needs_input", "asked", ASKED],
      ...anyTurn("request", "submitted", ASKER),
      ...anyTurn("handoff", "open", ASKED),
      ...anyTurn("handoff", "needs_clarification", ASKER),
      ...anyTurn("handoff", "returned", ASKER),
      ...anyTurn("knowledge_request", "open", ASKED),
    ]);
  });

  test("[control:b05-can-still-act] an item waits for nobody from its expiry on", () => {
    expect(waitsFor({ closesAtMs: NOW + 1 })).toEqual([ASKED]);
    expect(waitsFor({ closesAtMs: NOW })).toEqual([]);
  });

  test("[control:b05-closed-chat] where the server refuses each action, the item waits for nobody", () => {
    const open = {
      approval: "pending",
      request: "requested",
      handoff: "open",
      knowledge_request: "open",
    } as const;
    const kinds = [
      "approval",
      "request",
      "handoff",
      "knowledge_request",
    ] as const;
    const stillOpen = (over: Partial<WaitingFacts>) =>
      kinds.filter(
        (kind) => waitsFor({ kind, status: open[kind], ...over }).length > 0,
      );
    expect(stillOpen({ isArchived: true })).toEqual(["approval"]);
    expect(stillOpen({ goneSide: "asker" })).toEqual([...kinds]);
    expect(stillOpen({ goneSide: "asker", isDirectChat: true })).toEqual([
      "approval",
      "request",
    ]);
  });

  test("[control:b05-no-answer-possible] an item waits again for the person who asked when nobody can answer the question", () => {
    const approval = {
      status: "clarification_requested",
      turn: "asker",
    } as const;
    const request = { kind: "request", status: "needs_input" } as const;
    const handoff = { kind: "handoff", status: "needs_clarification" } as const;
    const cases: readonly (readonly [Partial<WaitingFacts>, string])[] = [
      [approval, ASKER],
      [{ ...approval, isArchived: true }, ASKED],
      [{ ...approval, goneSide: "asker" }, ASKED],
      [{ ...approval, goneSide: "asked" }, ASKER],
      [{ ...approval, goneSide: "asked", isArchived: true }, ASKER],
      [{ ...approval, turn: "asked", goneSide: "asked" }, ASKER],
      [{ ...request, turn: "asker" }, ASKER],
      [{ ...request, turn: "asker", goneSide: "asker" }, ASKED],
      [{ ...request, turn: "asked", goneSide: "asked" }, ASKER],
      [handoff, ASKER],
      [{ ...handoff, goneSide: "asker" }, ASKED],
      [{ ...handoff, goneSide: "asked" }, ASKER],
    ];
    expect(cases.map(([over]) => waitsFor(over))).toEqual(
      cases.map(([, person]) => [person]),
    );
    expect(
      waitsFor({
        ...request,
        turn: "asker",
        goneSide: "asker",
        isClaimed: true,
      }),
    ).toEqual([ASKER]);
  });

  test("a pool Request that nobody took waits for nobody", () => {
    expect(
      waitsFor({
        kind: "request",
        status: "requested",
        askedParticipantId: null,
      }),
    ).toEqual([]);
  });

  test("the side that a Request names has the turn", () => {
    expect(turnOfRequest("requester")).toBe("asker");
    expect(turnOfRequest("assignee")).toBe("asked");
    expect(turnOfRequest(null)).toBeNull();
  });
});
