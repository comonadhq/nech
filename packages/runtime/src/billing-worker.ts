import type { Result } from "@nech/auth";
import {
  sweepBillingSubscriptions,
  type RlsDb,
  type StorageFailure,
} from "@nech/db";

export interface BillingSweepResult {
  readonly scanned: number;
  readonly expired: number;
  readonly stoppedBy: "drained" | "page_limit" | "deadline";
}
export interface CreateBillingSweepRuntimeOptions {
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly budgetMs?: number;
  readonly nowMs?: () => number;
}
export interface BillingSweepProcessRuntime {
  readonly runBillingSweep: () => Promise<
    Result<BillingSweepResult, StorageFailure>
  >;
  readonly dispose: () => Promise<void>;
}

export function createBillingSweepRuntime(
  db: RlsDb,
  options: CreateBillingSweepRuntimeOptions = {},
): BillingSweepProcessRuntime {
  const {
    pageSize = 200,
    maxPages = 50,
    budgetMs = 45000,
    nowMs = Date.now,
  } = options;
  return {
    dispose: async () => {},
    runBillingSweep: async () => {
      const deadline = nowMs() + budgetMs;
      let expired = 0;
      const done = (stoppedBy: BillingSweepResult["stoppedBy"]) =>
        ({
          ok: true,
          value: { scanned: expired, expired, stoppedBy },
        }) satisfies Result<BillingSweepResult, StorageFailure>;
      for (let page = 0; page < maxPages; page++) {
        if (nowMs() >= deadline) return done("deadline");
        const result = await sweepBillingSubscriptions(db, pageSize);
        if (!result.ok) return result;
        if (result.value.expiredCount === undefined)
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "invalid billing sweep size",
            },
          };
        expired += result.value.expiredCount;
        if (result.value.expiredCount < pageSize) return done("drained");
      }
      return done("page_limit");
    },
  };
}
