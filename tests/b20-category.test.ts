import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  toA2aTaskState,
  toA2aTaskStatus,
  type A2aTaskState,
  type A2aTaskStatus,
  type RequestStatus,
} from "@nech/domain";
import {
  NECH_REPLY_MARKER,
  parseEmailCommand,
  stripQuotedReply,
  type EmailCommand,
} from "@nech/protocols";

const fixedAt = new Date("2026-12-18T10:00:00.000Z");

const emailCases: readonly {
  readonly body: string;
  readonly stripped: string;
  readonly target: "thread" | "approval";
  readonly expected: EmailCommand;
}[] = [
  {
    body: `APPROVE\r\nShip release\n${NECH_REPLY_MARKER}\nDECLINE`,
    stripped: "APPROVE\nShip release",
    target: "approval",
    expected: { kind: "decide", decision: "approve", note: "Ship release" },
  },
  {
    body: "DECLINE\nWait for QA\nOn Fri Ada wrote:\nAPPROVE",
    stripped: "DECLINE\nWait for QA",
    target: "approval",
    expected: { kind: "decide", decision: "decline", note: "Wait for QA" },
  },
  {
    body: "CLARIFY\nWhich tag?\n> prior quote",
    stripped: "CLARIFY\nWhich tag?",
    target: "approval",
    expected: {
      kind: "decide",
      decision: "request_clarification",
      note: "Which tag?",
    },
  },
  {
    body: "Looks good to me\n> old thread text",
    stripped: "Looks good to me",
    target: "thread",
    expected: { kind: "reply", text: "Looks good to me" },
  },
];

const requestCases: readonly {
  readonly status: RequestStatus;
  readonly state: A2aTaskState;
}[] = [
  { status: "requested", state: "submitted" },
  { status: "accepted", state: "working" },
  { status: "submitted", state: "working" },
  { status: "needs_input", state: "input-required" },
  { status: "completed", state: "completed" },
  { status: "declined", state: "rejected" },
  { status: "failed", state: "failed" },
  { status: "expired", state: "failed" },
  { status: "cancelled", state: "canceled" },
];

function identity<T>(value: T): T {
  return value;
}

function parseEmail(body: string, target: "thread" | "approval"): EmailCommand {
  return parseEmailCommand(stripQuotedReply(body), target);
}

function taskStatus(status: RequestStatus, at: Date): A2aTaskStatus {
  return toA2aTaskStatus(toA2aTaskState(status), at);
}

function withoutEffects(run: () => void) {
  const effects: string[] = [];
  const reject = (name: string): never => {
    effects.push(name);
    throw new Error(`Unexpected effect ${name}`);
  };
  const spies = [
    spyOn(Date, "now").mockImplementation(() => reject("clock")),
    spyOn(Math, "random").mockImplementation(() => reject("random")),
    spyOn(crypto, "randomUUID").mockImplementation(() => reject("uuid")),
    spyOn(fs, "readFileSync").mockImplementation(() => reject("read")),
    spyOn(fs, "writeFileSync").mockImplementation(() => reject("write")),
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => reject("fetch"), {
        preconnect: globalThis.fetch.preconnect,
      }),
    ),
  ];
  try {
    run();
    expect(effects).toEqual([]);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

function checkIdentity(side: "left" | "right") {
  function check<A, B>(arrow: (input: A) => B, input: A): B {
    const direct = arrow(input);
    const composed =
      side === "left" ? identity(arrow(input)) : arrow(identity(input));
    expect(composed).toEqual(direct);
    return direct;
  }

  for (const item of emailCases) {
    const reply = check(stripQuotedReply, item.body);
    expect(reply).toBe(item.stripped);
    const parseForTarget = (text: string) =>
      parseEmailCommand(text, item.target);
    expect(check(parseForTarget, reply)).toEqual(item.expected);
    expect(
      check((raw: string) => parseEmail(raw, item.target), item.body),
    ).toEqual(item.expected);
  }
  for (const item of requestCases) {
    const state = check(toA2aTaskState, item.status);
    expect(state).toBe(item.state);
    const formatStatus = (next: A2aTaskState) => toA2aTaskStatus(next, fixedAt);
    const expected: A2aTaskStatus = {
      state: item.state,
      timestamp: fixedAt.toISOString(),
    };
    expect(check(formatStatus, state)).toEqual(expected);
    expect(
      check((raw: RequestStatus) => taskStatus(raw, fixedAt), item.status),
    ).toEqual(expected);
  }
}

test("[control:b20-category-id-left] left identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b20-category-id-right] right identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b20-category-assoc] regrouping preserves parsed email commands and A2A task statuses without effects", () => {
  withoutEffects(() => {
    for (const { body, target, expected } of emailCases) {
      const commandFromReply = (text: string) =>
        parseEmailCommand(identity(text), target);
      const replyFromBody = (raw: string) => identity(stripQuotedReply(raw));
      const left = commandFromReply(stripQuotedReply(body));
      const right = parseEmailCommand(replyFromBody(body), target);
      expect(left).toEqual(right);
      expect(left).toEqual(expected);
    }
    for (const { status, state } of requestCases) {
      const statusFromState = (next: A2aTaskState) =>
        toA2aTaskStatus(identity(next), fixedAt);
      const stateFromRequest = (raw: RequestStatus) =>
        identity(toA2aTaskState(raw));
      const left = statusFromState(toA2aTaskState(status));
      const right = toA2aTaskStatus(stateFromRequest(status), fixedAt);
      expect(left).toEqual(right);
      expect(left).toEqual({ state, timestamp: fixedAt.toISOString() });
    }
  });
});
