import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authorizeWorkerRequest,
  parseRequestId,
  parseWorkspaceId,
  type RequestSweepLookupStore,
} from "@nech/auth";
import { StorageUnavailable, type DueRequestRow } from "@nech/domain";
import { Cause, Effect, Exit, Layer } from "effect";
import {
  mapAdminCancelOutcome,
  mapRequestTransitionOutcome,
  RequestSweepEnvironment,
  RequestSweepUnitOfWork,
  sweepExpiredRequests,
  type ExpireRequestOutcome,
  type ListDueRequestsPageInput,
} from "../src";

function must<T>(
  res:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

const sweepLookup: RequestSweepLookupStore = {
  lookupRequestForWorker: async (workspaceId, requestId) => ({
    ok: true,
    value: { workspaceId, requestId },
  }),
};

describe("packages/application requests use cases and keyset expiry sweep", () => {
  test("maps committed Expired outcomes to RequestExpired after transaction commit", () => {
    const reqId = must(parseRequestId(randomUUID()));
    const trExit = Effect.runSyncExit(
      mapRequestTransitionOutcome({
        _tag: "Expired",
        requestId: reqId,
        reason: "request has expired",
      }),
    );
    expect(Exit.isFailure(trExit)).toBe(true);
    if (Exit.isFailure(trExit)) {
      const fail = Cause.findFail(trExit.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("RequestExpired");
      }
    }

    const adminExit = Effect.runSyncExit(
      mapAdminCancelOutcome({
        _tag: "Expired",
        requestId: reqId,
        reason: "request has expired",
      }),
    );
    expect(Exit.isFailure(adminExit)).toBe(true);
    if (Exit.isFailure(adminExit)) {
      const fail = Cause.findFail(adminExit.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("RequestExpired");
      }
    }
  });

  test("sweepExpiredRequests paginates keyset pages, counts busy/not_due/already_terminal, isolates per-row failures, and stops at deadline", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const rows: DueRequestRow[] = [
      {
        workspaceId: wsId,
        requestId: must(parseRequestId(randomUUID())),
        expiresAt: new Date("2026-12-08T10:00:00.001Z"),
        expiresAtCursor: "2026-12-08T10:00:00.001001Z",
      },
      {
        workspaceId: wsId,
        requestId: must(parseRequestId(randomUUID())),
        expiresAt: new Date("2026-12-08T10:00:00.002Z"),
        expiresAtCursor: "2026-12-08T10:00:00.002002Z",
      },
      {
        workspaceId: wsId,
        requestId: must(parseRequestId(randomUUID())),
        expiresAt: new Date("2026-12-08T10:00:00.003Z"),
        expiresAtCursor: "2026-12-08T10:00:00.003003Z",
      },
      {
        workspaceId: wsId,
        requestId: must(parseRequestId(randomUUID())),
        expiresAt: new Date("2026-12-08T10:00:00.004Z"),
        expiresAtCursor: "2026-12-08T10:00:00.004004Z",
      },
    ];
    const pageCalls: ListDueRequestsPageInput[] = [];
    const targetErrors: string[] = [];

    const outcomesByReq = new Map<string, ExpireRequestOutcome | "throw">([
      [rows[0]?.requestId ?? "", { kind: "expired" }],
      [rows[1]?.requestId ?? "", { kind: "busy" }],
      [rows[2]?.requestId ?? "", "throw"],
      [rows[3]?.requestId ?? "", { kind: "already_terminal" }],
    ]);

    const layer = Layer.mergeAll(
      Layer.succeed(RequestSweepUnitOfWork, {
        listDueRequests: (input) => {
          pageCalls.push(input);
          if (input.afterExpiresAt === undefined) {
            return Effect.succeed(rows.slice(0, input.limit));
          }
          const idx = rows.findIndex(
            (r) =>
              r.expiresAtCursor === input.afterExpiresAt &&
              r.requestId === input.afterId,
          );
          return Effect.succeed(
            idx < 0 ? [] : rows.slice(idx + 1, idx + 1 + input.limit),
          );
        },
        authorizeWorkerRequest: (workspaceId, requestId) =>
          Effect.promise(async () => {
            const auth = await authorizeWorkerRequest(
              sweepLookup,
              workspaceId,
              requestId,
            );
            if (!auth.ok) throw new Error(auth.error._tag);
            return auth.value;
          }),
        expireRequest: (_principal, requestId) => {
          const plan = outcomesByReq.get(requestId);
          if (plan === "throw") {
            return Effect.fail(
              new StorageUnavailable({ reason: "transient lock timeout" }),
            );
          }
          return Effect.succeed(plan ?? { kind: "not_due" });
        },
      }),
      Layer.succeed(RequestSweepEnvironment, {
        nowMs: () => 1_000,
        defaultPageSize: 2,
        defaultBudgetMs: 45_000,
      }),
    );

    const drained = await Effect.runPromise(
      sweepExpiredRequests({
        onTargetError: (target, err) => {
          targetErrors.push(`${target.requestId}:${err._tag}`);
        },
      }).pipe(Effect.provide(layer)),
    );

    expect(drained).toEqual({
      scanned: 4,
      expired: 1,
      busy: 1,
      notDue: 0,
      alreadyTerminal: 1,
      stoppedBy: "drained",
    });
    expect(pageCalls).toEqual([
      { limit: 2 },
      {
        afterExpiresAt: rows[1]?.expiresAtCursor,
        afterId: rows[1]?.requestId,
        limit: 2,
      },
      {
        afterExpiresAt: rows[3]?.expiresAtCursor,
        afterId: rows[3]?.requestId,
        limit: 2,
      },
    ]);
    expect(targetErrors).toHaveLength(1);

    let tick = 0;
    const deadlineLayer = Layer.mergeAll(
      Layer.succeed(RequestSweepUnitOfWork, {
        listDueRequests: () => Effect.succeed(rows),
        authorizeWorkerRequest: (workspaceId, requestId) =>
          Effect.promise(async () => {
            const auth = await authorizeWorkerRequest(
              sweepLookup,
              workspaceId,
              requestId,
            );
            if (!auth.ok) throw new Error(auth.error._tag);
            return auth.value;
          }),
        expireRequest: () =>
          Effect.succeed<ExpireRequestOutcome>({ kind: "expired" }),
      }),
      Layer.succeed(RequestSweepEnvironment, {
        nowMs: () => {
          tick += 30_000;
          return tick;
        },
        defaultPageSize: 2,
        defaultBudgetMs: 45_000,
      }),
    );

    const stopped = await Effect.runPromise(
      sweepExpiredRequests().pipe(Effect.provide(deadlineLayer)),
    );
    expect(stopped.stoppedBy).toBe("deadline");
    expect(stopped.scanned).toBeLessThan(rows.length);
  });
});
