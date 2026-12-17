import { expect, test } from "bun:test";
import {
  nextBreakerState,
  replayBreaker,
  decideRateWindow,
  planRestoreReconcile,
  settleSnapshot,
  type RestoreSnapshot,
  type BreakerState,
  type BreakerEvent,
} from "../src";

test("[control:b24-circuit-breaker] L1 counts consecutive failures and admits one probe", () => {
  const initial: BreakerState = { _tag: "closed", failures: 0 };
  for (let mask = 0; mask < 256; mask++) {
    let state: BreakerState = initial;
    let streak = 0;
    const events: BreakerEvent[] = [];
    for (let i = 0; i < 8; i++) {
      const event: BreakerEvent =
        mask & (1 << i) ? { _tag: "failure", nowMs: i } : { _tag: "success" };
      events.push(event);
      const prior: BreakerState = state;
      state = nextBreakerState(state, event);
      streak = event._tag === "success" ? 0 : streak + 1;
      expect(state).toEqual(
        prior._tag === "open"
          ? prior
          : streak === 5
            ? { _tag: "open", openedAtMs: i }
            : { _tag: "closed", failures: streak },
      );
    }
    expect(replayBreaker({ state: initial, events })).toEqual({
      state,
      events: [],
    });
  }
  const open: BreakerState = { _tag: "open", openedAtMs: 10 };
  expect(nextBreakerState(open, { _tag: "tick", nowMs: 30009 })).toEqual(open);
  const ready = nextBreakerState(open, { _tag: "tick", nowMs: 30010 });
  expect(ready).toEqual({ _tag: "half_open", probing: false });
  expect(nextBreakerState(ready, { _tag: "success" })).toEqual(ready);
  const busy = nextBreakerState(ready, { _tag: "probe_start" });
  expect(busy).toEqual({ _tag: "half_open", probing: true });
  expect(nextBreakerState(busy, { _tag: "probe_start" })).toEqual(busy);
  expect(nextBreakerState(busy, { _tag: "tick", nowMs: 60010 })).toEqual(busy);
  expect(nextBreakerState(busy, { _tag: "failure", nowMs: 30011 })).toEqual({
    _tag: "open",
    openedAtMs: 30011,
  });
  expect(nextBreakerState(busy, { _tag: "success" })).toEqual(initial);
});

test("[control:b24-rate-window] L2 limits hits from either machine in each window", () => {
  for (let order = 0; order < 64; order++) {
    const counts = new Map<number, number>();
    const machines = [
      (count: number) => decideRateWindow(count, 1001, { maxRequests: 2 }),
      (count: number) => decideRateWindow(count, 1, { maxRequests: 2 }),
    ];
    for (let i = 0; i < 6; i++) {
      const window = Math.floor(i / 3);
      const count = (counts.get(window) ?? 0) + 1;
      counts.set(window, count);
      const machine = (order >> i) & 1;
      expect(machines[machine]?.(count)).toEqual(
        count <= 2
          ? { _tag: "allowed" }
          : { _tag: "limited", retryAfterSeconds: machine === 0 ? 2 : 1 },
      );
    }
  }
});

test("[control:b24-restore-plan] L3 settled snapshots retain each deferred entry and have zero fixes", () => {
  for (const age of [9, 10, 11])
    for (const lease of [99, 100, 101])
      for (const due of [99, 100, 101])
        for (const scoped of [true, false]) {
          const base = { workspaceId: "w", id: "v" };
          const snapshot: RestoreSnapshot = {
            scope: scoped
              ? { _tag: "workspace", workspaceId: "w" }
              : { _tag: "cluster" },
            nowMs: 100,
            graceMs: 10,
            versions: [
              {
                ...base,
                status: "pending",
                key: "missing",
                deleted: false,
                nextScanAtMs: due,
                leaseExpiresAtMs: lease,
              },
              {
                ...base,
                id: "clean",
                status: "clean",
                key: "absent",
                deleted: false,
                nextScanAtMs: 0,
                leaseExpiresAtMs: null,
              },
            ],
            blobs: [{ ...base, id: "orphan", createdAtMs: 100 - age }],
            leases: [
              { ...base, id: "d", kind: "delivery", leaseExpiresAtMs: 100 },
              {
                ...base,
                id: "e",
                kind: "workspace_export",
                leaseExpiresAtMs: 100,
              },
            ],
            exports: [],
            counters: [],
          };
          const plan = planRestoreReconcile(snapshot);
          const deferred: Array<(typeof plan.deferred)[number]> = [];
          if (lease > 100 || due > 100)
            deferred.push({
              ...base,
              reason: lease > 100 ? "leased" : "not_due",
            });
          deferred.push({
            workspaceId: "w",
            id: "d",
            reason: "delivery_sweep",
          });
          if (scoped)
            deferred.push({
              workspaceId: "w",
              id: "e",
              reason: "unscoped_claim",
            });
          expect(plan.deferred).toEqual(deferred);
          const fixes: Array<(typeof plan.fixes)[number]["_tag"]> = [];
          if (lease <= 100 && due <= 100) fixes.push("fail_missing_version");
          if (!scoped) fixes.push("reclaim_workspace_export");
          if (age >= 10) fixes.push("delete_orphan");
          expect(plan.fixes.map((fix) => fix._tag)).toEqual(fixes);
          expect(plan.unrecoverable).toEqual([
            { workspaceId: "w", id: "clean", kind: "clean_version" },
          ]);
          const settled = settleSnapshot(snapshot);
          expect(planRestoreReconcile(settled)).toEqual({ ...plan, fixes: [] });
          expect(settleSnapshot(settled)).toEqual(settled);
        }
});

test("restore keeps live references and limits each repair to its workspace", () => {
  const row = { workspaceId: "w", id: "v" };
  const snapshot: RestoreSnapshot = {
    scope: { _tag: "workspace", workspaceId: "w" },
    nowMs: 20,
    graceMs: 10,
    versions: [
      {
        ...row,
        status: "scanning",
        key: "v",
        deleted: false,
        leaseExpiresAtMs: 20,
        nextScanAtMs: 0,
      },
    ],
    blobs: [
      { ...row, createdAtMs: 0 },
      { ...row, id: "expired", createdAtMs: 10 },
      { ...row, workspaceId: "elsewhere", createdAtMs: 0 },
    ],
    exports: [
      { ...row, id: "ready", ready: true, key: "missing", expired: false },
      { ...row, id: "old", key: "expired", expired: true, ready: true },
    ],
    leases: [
      { ...row, kind: "handoff_export", leaseExpiresAtMs: 20 },
      { ...row, id: "live", kind: "handoff_export", leaseExpiresAtMs: 21 },
    ],
    counters: [
      { ...row, kind: "reconcile_storage", stored: 0, actual: 2 },
      { ...row, kind: "reconcile_counters", stored: 2, actual: 1 },
    ],
  };
  const plan = planRestoreReconcile(snapshot);
  expect(plan).toEqual({
    fixes: [
      { ...row, _tag: "reclaim_scan" },
      { ...row, _tag: "reclaim_handoff_export" },
      { ...row, _tag: "reconcile_storage" },
      { ...row, _tag: "reconcile_counters" },
      { ...row, id: "expired", _tag: "delete_orphan" },
    ],
    deferred: [],
    unrecoverable: [{ ...row, id: "ready", kind: "ready_export" }],
  });
  expect(planRestoreReconcile(settleSnapshot(snapshot))).toEqual({
    ...plan,
    fixes: [],
  });
});
