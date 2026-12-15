import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  parseContactId,
  parseConversationId,
  parseDeliveryId,
  parseMessageId,
  parseWorkspaceId,
  type Result,
} from "@nech/auth";
import {
  decideContactTransition,
  encodePointerBody,
  gcraDecide,
  matchWellKnown,
  parseVerificationDomain,
  parseWellKnownFetch,
  toPointerDeliveryRecord,
  toPointerWakeWebhookPayload,
  type PointerDeliveryRecord,
  type PointerWakeRow,
  type WellKnownCandidate,
  type WellKnownFetchInput,
} from "@nech/domain";

function fixture<T>(result: Result<T, unknown>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const ids = {
  deliveryId: fixture(parseDeliveryId("10000000-0000-4000-8000-000000000001")),
  workspaceId: fixture(
    parseWorkspaceId("20000000-0000-4000-8000-000000000002"),
  ),
  conversationId: fixture(
    parseConversationId("30000000-0000-4000-8000-000000000003"),
  ),
  messageId: fixture(parseMessageId("40000000-0000-4000-8000-000000000004")),
};
const root = fixture(parseMessageId("50000000-0000-4000-8000-000000000005"));
const postedAt = "2026-12-14T12:34:56.789Z";
const pointers = [
  { sequence: "1", threadRootMessageId: null },
  { sequence: "9007199254740993", threadRootMessageId: root },
].map(({ sequence, threadRootMessageId }) => ({
  row: {
    ...ids,
    sequence: BigInt(sequence),
    threadRootMessageId,
    postedAt: new Date(postedAt),
    blocks: ["private"],
  },
  bytes: JSON.stringify({
    event: "message.appended",
    ...ids,
    sequence,
    threadRootMessageId,
    postedAt,
  }),
}));

const claim = {
  contactId: fixture(parseContactId("60000000-0000-4000-8000-000000000006")),
  challenge: "a".repeat(43),
  domain: fixture(parseVerificationDomain("acme-agent.dev")),
};
const stale = { ...claim, challenge: "b".repeat(43) };
const foreign = { ...claim, contactId: "70000000-0000-4000-8000-000000000007" };
const publications = [
  { body: { nechAgent: 1, contacts: [foreign, claim] }, expected: "matched" },
  { body: { nechAgent: 1, contacts: [foreign, stale] }, expected: "mismatch" },
  { body: { nechAgent: 2, contacts: [claim] }, expected: "mismatch" },
  { body: null, expected: "mismatch" },
] as const;

function identity<T>(value: T): T {
  return value;
}

function pointerBody(row: PointerWakeRow) {
  return encodePointerBody(
    toPointerWakeWebhookPayload(toPointerDeliveryRecord(row)),
  );
}

function checkDomain(input: WellKnownFetchInput) {
  return matchWellKnown(parseWellKnownFetch(input));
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

  for (const { row, bytes } of pointers) {
    const record = check(toPointerDeliveryRecord, row);
    const payload = check(toPointerWakeWebhookPayload, record);
    expect<string>(check(encodePointerBody, payload)).toBe(bytes);
    expect<string>(check(pointerBody, row)).toBe(bytes);
  }
  for (const { body, expected } of publications) {
    const candidate = check(parseWellKnownFetch, { claim, body });
    expect(check(matchWellKnown, candidate)).toBe(expected);
    expect(check(checkDomain, { claim, body })).toBe(expected);
  }
  expect(
    check(decideContactTransition, {
      state: { status: "blocked" },
      command: "unblock",
    }),
  ).toEqual({ ok: true, value: { status: "active" } });
  expect(
    check(decideContactTransition, {
      state: { status: "revoked" },
      command: "unblock",
    }),
  ).toEqual({ ok: false, error: { code: "invalid_transition" } });
  const policy = { limit: 60, windowMs: 60000 };
  expect(check(gcraDecide, { policy, nowMs: 0, tatMs: 59000 })).toEqual({
    allowed: true,
    nextTatMs: 60000,
  });
  expect(check(gcraDecide, { policy, nowMs: 0, tatMs: 59001 })).toEqual({
    allowed: false,
    retryAfterMs: 1,
  });
}

test("[control:b17-category-id-left] left identity preserves all seven arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b17-category-id-right] right identity preserves all seven arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b17-category-assoc] regrouping preserves exact pointer bytes and domain decisions without effects", () => {
  const encodeRecord = (record: PointerDeliveryRecord) =>
    encodePointerBody(toPointerWakeWebhookPayload(record));
  const projectRow = (row: PointerWakeRow) =>
    toPointerWakeWebhookPayload(toPointerDeliveryRecord(row));
  const matchCandidate = (candidate: WellKnownCandidate) =>
    matchWellKnown(identity(candidate));
  const parseCandidate = (input: WellKnownFetchInput) =>
    identity(parseWellKnownFetch(input));

  withoutEffects(() => {
    for (const { row, bytes } of pointers) {
      const left = encodeRecord(toPointerDeliveryRecord(row));
      const right = encodePointerBody(projectRow(row));
      expect(left).toBe(right);
      expect<string>(left).toBe(bytes);
    }
    for (const { body, expected } of publications) {
      const input = { claim, body };
      const left = matchCandidate(parseWellKnownFetch(input));
      const right = matchWellKnown(parseCandidate(input));
      expect(left).toBe(right);
      expect(left).toBe(expected);
    }
  });
});
