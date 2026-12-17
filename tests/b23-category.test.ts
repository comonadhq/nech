import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { parseMessageId, parseRequestId } from "@nech/auth";
import { PLAN_IDS } from "../packages/domain/src/billing";
import {
  DEFAULT_RETENTION_WINDOWS,
  clampRetention,
  isPurgeDue,
  redactBlocks,
  retentionBounds,
  type RetentionWindows,
} from "../packages/domain/src/compliance";
import type { StoredBlock } from "../packages/domain/src/messaging";
import type { PurgeKind } from "./b23-category.test-d";

const fixedNowMs = Date.UTC(2026, 11, 17, 12, 0, 0);
const dayMs = 86_400_000;

const windowSamples: readonly RetentionWindows[] = [
  DEFAULT_RETENTION_WINDOWS,
  {
    revokedBlobRetentionDays: 0,
    deletedMessageRetentionDays: 0,
    aiUsageRetentionDays: 1,
    auditRetentionDays: 100,
  },
  {
    revokedBlobRetentionDays: 1,
    deletedMessageRetentionDays: 7,
    aiUsageRetentionDays: 30,
    auditRetentionDays: 365,
  },
  {
    revokedBlobRetentionDays: 500,
    deletedMessageRetentionDays: 400,
    aiUsageRetentionDays: 500,
    auditRetentionDays: 3000,
  },
];

const purgeKinds: readonly PurgeKind[] = [
  "blob",
  "tombstone",
  "ai_usage",
  "audit",
];

const sampleRequestId = parseRequestId("00000000-0000-4000-8000-000000000001");
const sampleMessageId = parseMessageId("00000000-0000-4000-8000-000000000002");
if (!sampleRequestId.ok || !sampleMessageId.ok) {
  throw new Error("Invalid fixed fixture UUID");
}

const blockSamples: readonly (readonly StoredBlock[])[] = [
  [{ type: "text", text: "sensitive draft" }],
  [
    { type: "text", text: "correlated request body" },
    {
      type: "request_ref",
      requestId: sampleRequestId.value,
      status: "requested",
      action: "create",
    },
  ],
  [{ type: "redacted", reason: "correlated_redaction" }],
];

function identity<T>(value: T): T {
  return value;
}

function windowDaysForKind(windows: RetentionWindows, kind: PurgeKind): number {
  switch (kind) {
    case "blob":
      return windows.revokedBlobRetentionDays;
    case "tombstone":
      return windows.deletedMessageRetentionDays;
    case "ai_usage":
      return windows.aiUsageRetentionDays;
    case "audit":
      return windows.auditRetentionDays;
    default:
      return kind satisfies never;
  }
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

  for (const plan of PLAN_IDS) {
    check(retentionBounds, plan);
    for (const windows of windowSamples) {
      const once = check(
        (input: RetentionWindows) => clampRetention(input, plan),
        windows,
      );
      const twice = check(
        (input: RetentionWindows) => clampRetention(input, plan),
        once,
      );
      expect(twice).toEqual(once);
      for (const kind of purgeKinds) {
        const days = windowDaysForKind(once, kind);
        for (const ageDays of [0, days - 1, days, days + 1]) {
          const at = fixedNowMs - ageDays * dayMs;
          const due = check(
            (input: RetentionWindows) =>
              isPurgeDue(kind, at, fixedNowMs, windowDaysForKind(input, kind)),
            once,
          );
          expect(due).toEqual(
            isPurgeDue(
              kind,
              at,
              fixedNowMs,
              windowDaysForKind(clampRetention(windows, plan), kind),
            ),
          );
        }
      }
    }
  }
  for (const blocks of blockSamples) {
    check(redactBlocks, blocks);
  }
}

test("[control:b23-category-id-left] left identity preserves all four compliance arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b23-category-id-right] right identity preserves all four compliance arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b23-category-assoc] regrouping preserves retention clamping and purge eligibility without effects", () => {
  withoutEffects(() => {
    for (const plan of PLAN_IDS) {
      const clampOnce = (input: RetentionWindows) =>
        clampRetention(input, plan);
      const clampAfterId = (input: RetentionWindows) =>
        clampOnce(identity(input));
      const idAfterClamp = (input: RetentionWindows) =>
        identity(clampOnce(input));
      for (const windows of windowSamples) {
        const leftClamp = clampAfterId(clampOnce(windows));
        const rightClamp = clampOnce(idAfterClamp(windows));
        expect(leftClamp).toEqual(rightClamp);
        expect(leftClamp).toEqual(clampOnce(windows));

        for (const kind of purgeKinds) {
          const days = windowDaysForKind(leftClamp, kind);
          for (const ageDays of [days - 1, days, days + 1]) {
            const at = fixedNowMs - ageDays * dayMs;
            const purgeAfterId = (input: RetentionWindows) =>
              isPurgeDue(
                kind,
                at,
                fixedNowMs,
                windowDaysForKind(identity(input), kind),
              );
            const leftPurge = purgeAfterId(clampOnce(windows));
            const rightPurge = isPurgeDue(
              kind,
              at,
              fixedNowMs,
              windowDaysForKind(idAfterClamp(windows), kind),
            );
            expect(leftPurge).toEqual(rightPurge);
          }
        }
      }
    }
  });
});
