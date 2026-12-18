import {
  planRestoreReconcile,
  replayBreaker,
  settleSnapshot,
  type BreakerHistory,
  type RestorePlan,
  type RestoreSnapshot,
} from "../packages/domain/src/operations";

type Exact<A, B> = [A, B] extends [B, A] ? true : never;

export const b24CategoryTypedWitness = {
  planRestoreReconcile,
  settleSnapshot,
  replayBreaker,
} satisfies {
  planRestoreReconcile: (snapshot: RestoreSnapshot) => RestorePlan;
  settleSnapshot: (snapshot: RestoreSnapshot) => RestoreSnapshot;
  replayBreaker: (history: BreakerHistory) => BreakerHistory;
};

export const b24Composites = {
  doubleSettle: (snapshot: RestoreSnapshot): RestoreSnapshot =>
    settleSnapshot(settleSnapshot(snapshot)),
  planAfterSettle: (snapshot: RestoreSnapshot): RestorePlan =>
    planRestoreReconcile(settleSnapshot(snapshot)),
  doubleReplay: (history: BreakerHistory): BreakerHistory =>
    replayBreaker(replayBreaker(history)),
  planReturn: true satisfies Exact<
    ReturnType<typeof planRestoreReconcile>,
    RestorePlan
  >,
  settleReturn: true satisfies Exact<
    ReturnType<typeof settleSnapshot>,
    RestoreSnapshot
  >,
  replayReturn: true satisfies Exact<
    ReturnType<typeof replayBreaker>,
    BreakerHistory
  >,
};
