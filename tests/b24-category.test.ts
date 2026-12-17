import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  planRestoreReconcile,
  replayBreaker,
  settleSnapshot,
  type BreakerHistory,
  type RestoreSnapshot,
} from "../packages/domain/src/operations";

const wsA = "00000000-0000-4000-8000-000000000001";
const wsB = "00000000-0000-4000-8000-000000000002";
const nowMs = Date.UTC(2026, 11, 17, 12, 0, 0);
const graceMs = 24 * 3_600_000;

const snapshotSamples: readonly RestoreSnapshot[] = [
  {
    scope: { _tag: "cluster" },
    nowMs,
    graceMs,
    versions: [
      {
        workspaceId: wsA,
        id: "v1",
        status: "pending",
        key: "artefacts/" + wsA + "/v1",
        deleted: false,
        nextScanAtMs: nowMs - 1000,
        leaseExpiresAtMs: null,
      },
      {
        workspaceId: wsA,
        id: "v2",
        status: "scanning",
        key: "artefacts/" + wsA + "/v2",
        deleted: false,
        nextScanAtMs: nowMs - 1000,
        leaseExpiresAtMs: nowMs - 500,
      },
      {
        workspaceId: wsA,
        id: "v3",
        status: "clean",
        key: "artefacts/" + wsA + "/v3",
        deleted: false,
        nextScanAtMs: nowMs - 1000,
        leaseExpiresAtMs: null,
      },
    ],
    blobs: [
      {
        workspaceId: wsA,
        id: "artefacts/" + wsA + "/v2",
        createdAtMs: nowMs - graceMs - 1000,
      },
      {
        workspaceId: wsA,
        id: "artefacts/" + wsA + "/orphan",
        createdAtMs: nowMs - graceMs,
      },
      {
        workspaceId: wsA,
        id: "artefacts/" + wsA + "/young",
        createdAtMs: nowMs - graceMs + 1,
      },
    ],
    leases: [
      {
        workspaceId: wsA,
        id: "h1",
        kind: "handoff_export",
        leaseExpiresAtMs: nowMs - 100,
      },
      {
        workspaceId: wsA,
        id: "x1",
        kind: "workspace_export",
        leaseExpiresAtMs: nowMs - 100,
      },
      {
        workspaceId: wsA,
        id: "d1",
        kind: "delivery",
        leaseExpiresAtMs: nowMs - 100,
      },
    ],
    exports: [
      {
        workspaceId: wsA,
        id: "e1",
        key: "workspace-exports/" + wsA + "/exports/e1.zip",
        ready: true,
        expired: false,
      },
    ],
    counters: [
      {
        workspaceId: wsA,
        id: wsA,
        kind: "reconcile_storage",
        stored: 100,
        actual: 25,
      },
      {
        workspaceId: wsA,
        id: "2026-12-01",
        kind: "reconcile_counters",
        stored: 9,
        actual: 4,
      },
    ],
  },
  {
    scope: { _tag: "workspace", workspaceId: wsA },
    nowMs,
    graceMs,
    versions: [
      {
        workspaceId: wsA,
        id: "v-not-due",
        status: "pending",
        key: "artefacts/" + wsA + "/v-not-due",
        deleted: false,
        nextScanAtMs: nowMs + 60_000,
        leaseExpiresAtMs: null,
      },
      {
        workspaceId: wsB,
        id: "v-other",
        status: "pending",
        key: "artefacts/" + wsB + "/v-other",
        deleted: false,
        nextScanAtMs: nowMs - 1000,
        leaseExpiresAtMs: null,
      },
    ],
    blobs: [],
    leases: [
      {
        workspaceId: wsA,
        id: "x-scoped",
        kind: "workspace_export",
        leaseExpiresAtMs: nowMs - 100,
      },
      {
        workspaceId: wsB,
        id: "h-other",
        kind: "handoff_export",
        leaseExpiresAtMs: nowMs - 100,
      },
    ],
    exports: [],
    counters: [],
  },
];

const historySamples: readonly BreakerHistory[] = [
  {
    state: { _tag: "closed", failures: 0 },
    events: [
      { _tag: "failure", nowMs: 1000 },
      { _tag: "failure", nowMs: 2000 },
      { _tag: "success" },
    ],
  },
  {
    state: { _tag: "closed", failures: 3 },
    events: [
      { _tag: "failure", nowMs: 1000 },
      { _tag: "failure", nowMs: 2000 },
      { _tag: "tick", nowMs: 32_000 },
      { _tag: "probe_start" },
      { _tag: "failure", nowMs: 33_000 },
    ],
  },
  {
    state: { _tag: "open", openedAtMs: 0 },
    events: [
      { _tag: "tick", nowMs: 30_000 },
      { _tag: "probe_start" },
      { _tag: "success" },
    ],
  },
];

function identity<T>(value: T): T {
  return value;
}

function compose<A, B, C>(
  g: (value: B) => C,
  f: (value: A) => B,
): (value: A) => C {
  return (value) => g(f(value));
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

  for (const snapshot of snapshotSamples) {
    check(planRestoreReconcile, snapshot);
    const settled = check(settleSnapshot, snapshot);
    check(settleSnapshot, settled);
    check(planRestoreReconcile, settled);
  }
  for (const history of historySamples) {
    const replayed = check(replayBreaker, history);
    check(replayBreaker, replayed);
  }
}

test("[control:b24-category-id-left] left identity preserves all three arrows and composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b24-category-id-right] right identity preserves all three arrows and composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b24-category-assoc] regrouping preserves settleSnapshot, planRestoreReconcile, and replayBreaker chains without effects", () => {
  withoutEffects(() => {
    const leftPlan = compose(
      compose(planRestoreReconcile, settleSnapshot),
      settleSnapshot,
    );
    const rightPlan = compose(
      planRestoreReconcile,
      compose(settleSnapshot, settleSnapshot),
    );
    const leftSettle = compose(
      compose(settleSnapshot, settleSnapshot),
      settleSnapshot,
    );
    const rightSettle = compose(
      settleSnapshot,
      compose(settleSnapshot, settleSnapshot),
    );
    for (const snapshot of snapshotSamples) {
      const plan = leftPlan(snapshot);
      expect(plan).toEqual(rightPlan(snapshot));
      expect(plan.fixes).toEqual([]);
      expect(leftSettle(snapshot)).toEqual(rightSettle(snapshot));
    }

    const leftReplay = compose(
      compose(replayBreaker, replayBreaker),
      replayBreaker,
    );
    const rightReplay = compose(
      replayBreaker,
      compose(replayBreaker, replayBreaker),
    );
    for (const history of historySamples) {
      expect(leftReplay(history)).toEqual(rightReplay(history));
    }
  });
});
