import { ContactBudget } from "../src";
import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authorizeWorkerRequest,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseRequestId,
  parseWorkspaceId,
  type CredentialLookupStore,
  type ParticipantPrincipal,
  type RequestSweepLookupStore,
} from "@nech/auth";
import { StorageUnavailable, type DueRequestRow } from "@nech/domain";
import { Cause, Effect, Exit, Layer } from "effect";
import {
  mapAdminCancelOutcome,
  mapRequestTransitionOutcome,
  ParticipantInvocation,
  RequestService,
  RequestServiceLive,
  RequestSweepEnvironment,
  RequestSweepUnitOfWork,
  RequestUnitOfWork,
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
      leaseReleased: 0,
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

  test("RequestServiceLive.create rejects self-assignment in domain validation before opening a transaction while preserving scope order", async () => {
    async function makePrincipal(
      scopes: readonly ("requests:write" | "messages:read")[],
    ): Promise<ParticipantPrincipal> {
      const workspaceId = randomUUID();
      const participantId = randomUUID();
      const connectionId = randomUUID();
      const credentialId = randomUUID();
      const rawToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;
      const expectedHash = hashBearerToken(rawToken);
      const store: CredentialLookupStore = {
        async consumeContactBudget() {
          return { ok: true, value: { _tag: "Allowed" } };
        },
        async lookupCredentialByHash(tokenHash) {
          if (tokenHash !== expectedHash) return { ok: true, value: undefined };
          return {
            ok: true,
            value: {
              credentialId,
              workspaceId,
              participantId,
              connectionId,
              contactId: null,
              principalKind: "machine",
              contactStatus: null,
              scopes: [...scopes],
              revokedAt: null,
              expiresAt: null,
            },
          };
        },
        async lookupHumanParticipant() {
          return { ok: true, value: undefined };
        },
        async lookupOAuthAccessCredentialByHash() {
          return { ok: true, value: undefined };
        },
        async listHumanWorkspaces() {
          return { ok: true, value: [] };
        },
        async lookupOutboxForWorker() {
          return { ok: true, value: undefined };
        },
        async consumeStreamTicket() {
          return { ok: true, value: undefined };
        },
      };
      const auth = await authenticateBearerToken(
        store,
        rawToken,
        must(parseWorkspaceId(workspaceId)),
        () => new Date("2026-12-08T10:00:00.000Z"),
      );
      if (!auth.ok) throw new Error(auth.error._tag);
      return auth.value;
    }

    let txCalls = 0;
    const uowLayer = Layer.succeed(RequestUnitOfWork, {
      transaction: () => {
        txCalls += 1;
        return Effect.fail(
          new StorageUnavailable({ reason: "transaction should not open" }),
        );
      },
    });
    const serviceLayer = Layer.merge(
      Layer.succeed(ContactBudget, {
        now: () => new Date(0),
        consume: () => Effect.die(new Error("unexpected contact charge")),
      }),
      RequestServiceLive.pipe(Layer.provide(uowLayer)),
    );

    const writer = await makePrincipal(["requests:write"]);
    const selfExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* RequestService;
        return yield* svc.create({
          _tag: "CreateRequestCommand",
          dependsOnRequestIds: [],
          conversationId: must(parseConversationId(randomUUID())),
          assignment: {
            kind: "directed",
            assigneeParticipantId: writer.participantId,
          },
          assigneeParticipantId: writer.participantId,
          claimable: false,
          requiredCapabilities: [],
          title: "Self-assigned task",
          body: "Must fail in domain validation",
          input: {},
          requiresReview: false,
          expiresInSeconds: 3600,
          threadRootMessageId: null,
          causationMessageId: null,
          idempotencyKey: must(parseIdempotencyKey("k-self-app")),
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            serviceLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(writer),
            }),
          ),
        ),
      ),
    );
    expect(txCalls).toBe(0);
    expect(Exit.isFailure(selfExit)).toBe(true);
    if (Exit.isFailure(selfExit)) {
      const fail = Cause.findFail(selfExit.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("InvalidInput");
      }
    }

    const noWriteScope = await makePrincipal(["messages:read"]);
    const scopeExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* RequestService;
        return yield* svc.create({
          _tag: "CreateRequestCommand",
          dependsOnRequestIds: [],
          conversationId: must(parseConversationId(randomUUID())),
          assignment: {
            kind: "directed",
            assigneeParticipantId: noWriteScope.participantId,
          },
          assigneeParticipantId: noWriteScope.participantId,
          claimable: false,
          requiredCapabilities: [],
          title: "Unscoped self-assigned task",
          body: "Missing requests:write must still fail Forbidden first",
          input: {},
          requiresReview: false,
          expiresInSeconds: 3600,
          threadRootMessageId: null,
          causationMessageId: null,
          idempotencyKey: must(parseIdempotencyKey("k-self-scope")),
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            serviceLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(noWriteScope),
            }),
          ),
        ),
      ),
    );
    expect(txCalls).toBe(0);
    expect(Exit.isFailure(scopeExit)).toBe(true);
    if (Exit.isFailure(scopeExit)) {
      const fail = Cause.findFail(scopeExit.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("Forbidden");
      }
    }
    const distinctAssignee = must(parseParticipantId(randomUUID()));
    const validExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* RequestService;
        return yield* svc.create({
          _tag: "CreateRequestCommand",
          dependsOnRequestIds: [],
          conversationId: must(parseConversationId(randomUUID())),
          assignment: {
            kind: "directed",
            assigneeParticipantId: distinctAssignee,
          },
          assigneeParticipantId: distinctAssignee,
          claimable: false,
          requiredCapabilities: [],
          title: "Valid delegation",
          body: "Reaches transaction layer",
          input: {},
          requiresReview: false,
          expiresInSeconds: 3600,
          threadRootMessageId: null,
          causationMessageId: null,
          idempotencyKey: must(parseIdempotencyKey("k-valid-app")),
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            serviceLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(writer),
            }),
          ),
        ),
      ),
    );
    expect(txCalls).toBe(1);
    expect(Exit.isFailure(validExit)).toBe(true);
  });
});
