import { expect, test } from "bun:test";
import { fixture, first } from "./b17-schema-counts.test";

test("[control:b22-lock-order] plan sync holds 9170 while waiting for connect limits and leaves the subscription available", () =>
  fixture(async ({ admin, ws, post }) => {
    const waiting = Promise.withResolvers<void>();
    const holder = admin.begin(async (tx) => {
      await tx`select workspace_id from private.workspace_connect_limits where workspace_id=${ws} for update`;
      waiting.resolve();
      for (let attempt = 0; attempt < 500; attempt++) {
        const [blocked] =
          await tx`select l.pid from pg_locks l where l.locktype='advisory' and l.classid=9170 and l.objid=hashtext(${ws})::oid and l.granted and pg_backend_pid()=any(pg_blocking_pids(l.pid))`;
        if (blocked !== undefined) {
          expect(
            first(
              await tx`select workspace_id from public.billing_subscriptions where workspace_id=${ws} for update nowait`,
            ).workspace_id,
          ).toBe(ws);
          await post();
          return;
        }
      }
      throw new Error("plan writer did not wait after acquiring 9170");
    });
    const sync = waiting.promise.then(
      () => admin`select private.sync_workspace_plan_limits(${ws})`,
    );
    await Promise.all([holder, sync]);
  }));
