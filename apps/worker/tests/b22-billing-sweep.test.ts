import { test, expect } from "bun:test";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  sweepBillingSubscriptionsTask,
  createConfiguredBillingSweepRuntime,
  BILLING_SWEEP_TASK_MAX_DURATION_SECONDS,
} from "../src/billing";
test("[control:b22-billing-sweep] trial and grace expire once", () =>
  fixture(async (f) => {
    expect(sweepBillingSubscriptionsTask.id).toBe(
      "sweep-billing-subscriptions",
    );
    expect(BILLING_SWEEP_TASK_MAX_DURATION_SECONDS).toBe(60);
    const worker = createConfiguredBillingSweepRuntime({
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
    });
    try {
      await worker.runtime.runBillingSweep();
      for (const status of ["trialing", "past_due"]) {
        await f.admin`update public.billing_subscriptions set plan='personal',status=${status},trial_ends_at=now()-interval '2 days',expired_at=null,grace_ends_at=case when ${status}='past_due' then now()-interval '1 day' end where workspace_id=${f.ws}`;
        expect(must(await worker.runtime.runBillingSweep())).toEqual({
          scanned: 1,
          expired: 1,
          stoppedBy: "drained",
        });
        expect(
          (
            await f.admin`select status from public.billing_subscriptions where workspace_id=${f.ws}`
          )[0]?.status,
        ).toBe("expired");
        expect(must(await worker.runtime.runBillingSweep())).toEqual({
          scanned: 0,
          expired: 0,
          stoppedBy: "drained",
        });
      }
    } finally {
      await worker.close();
    }
  }));
