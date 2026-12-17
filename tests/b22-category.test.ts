import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  PLAN_IDS,
  SUBSCRIPTION_STATUSES,
  clampConnectLimits,
  effectiveStatus,
  parseBillingMode,
  writability,
  type BillingClock,
  type ConnectCeilings,
  type SubscriptionStatus,
} from "../packages/domain/src/billing";
import type { RawBillingMode } from "./b22-category.test-d";

const fixedNowMs = 1_797_400_000_000;

const rawModes: readonly RawBillingMode[] = [
  undefined,
  "",
  "beta",
  "paid",
  "Paid",
  "free",
];

const clocks: readonly BillingClock[] = SUBSCRIPTION_STATUSES.flatMap(
  (status) => [
    { status, trialEndsAtMs: null, graceEndsAtMs: null },
    { status, trialEndsAtMs: fixedNowMs + 1, graceEndsAtMs: null },
    { status, trialEndsAtMs: fixedNowMs, graceEndsAtMs: null },
    { status, trialEndsAtMs: null, graceEndsAtMs: fixedNowMs + 1 },
    { status, trialEndsAtMs: null, graceEndsAtMs: fixedNowMs },
  ],
);

const ceilings: readonly ConnectCeilings[] = [
  {
    ceilingContacts: 25,
    ceilingPendingInvitations: 50,
    maxContacts: 25,
    maxPendingInvitations: 50,
  },
  {
    ceilingContacts: 25,
    ceilingPendingInvitations: 50,
    maxContacts: 10,
    maxPendingInvitations: 15,
  },
  {
    ceilingContacts: 250,
    ceilingPendingInvitations: 500,
    maxContacts: 120,
    maxPendingInvitations: 210,
  },
  {
    ceilingContacts: 1_000,
    ceilingPendingInvitations: 2_000,
    maxContacts: 1_000,
    maxPendingInvitations: 2_000,
  },
];

function identity<T>(value: T): T {
  return value;
}

function statusClock(status: SubscriptionStatus): BillingClock {
  return { status, trialEndsAtMs: null, graceEndsAtMs: null };
}

function writabilityFromClock(row: BillingClock) {
  return writability(statusClock(effectiveStatus(row, fixedNowMs)), fixedNowMs);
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

  for (const raw of rawModes) {
    check(parseBillingMode, raw);
  }
  for (const row of clocks) {
    const status = check(
      (input: BillingClock) => effectiveStatus(input, fixedNowMs),
      row,
    );
    const writable = check(
      (input: SubscriptionStatus) =>
        writability(statusClock(input), fixedNowMs),
      status,
    );
    expect(check(writabilityFromClock, row)).toEqual(writable);
    expect(writable).toEqual(writability(row, fixedNowMs));
  }
  for (const current of ceilings) {
    for (const plan of PLAN_IDS) {
      const once = check(
        (input: ConnectCeilings) => clampConnectLimits(input, plan),
        current,
      );
      const twice = check(
        (input: ConnectCeilings) => clampConnectLimits(input, plan),
        once,
      );
      expect(twice).toEqual(once);
    }
  }
}

test("[control:b22-category-id-left] left identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b22-category-id-right] right identity preserves all four arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b22-category-assoc] regrouping preserves billing status writability and connect limit clamping without effects", () => {
  withoutEffects(() => {
    for (const row of clocks) {
      const writabilityAfterId = (status: SubscriptionStatus) =>
        writability(statusClock(identity(status)), fixedNowMs);
      const statusWithId = (input: BillingClock) =>
        identity(effectiveStatus(input, fixedNowMs));
      const left = writabilityAfterId(effectiveStatus(row, fixedNowMs));
      const right = writability(statusClock(statusWithId(row)), fixedNowMs);
      expect(left).toEqual(right);
      expect(left).toEqual(writability(row, fixedNowMs));
    }
    for (const current of ceilings) {
      for (const plan of PLAN_IDS) {
        const clampOnce = (input: ConnectCeilings) =>
          clampConnectLimits(input, plan);
        const clampAfterId = (input: ConnectCeilings) =>
          clampOnce(identity(input));
        const idAfterClamp = (input: ConnectCeilings) =>
          identity(clampOnce(input));
        const left = clampAfterId(clampOnce(current));
        const right = clampOnce(idAfterClamp(current));
        expect(left).toEqual(right);
        expect(left).toEqual(clampOnce(current));
      }
    }
  });
});
