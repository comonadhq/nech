import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  authorizeWorkerOutbox,
  parseConnectionId,
  parseDeliveryId,
  parseOutboxId,
  parseWorkspaceId,
  type CredentialLookupStore,
  type DeliveryWorkerPrincipal,
  type OutboxId,
  type WorkspaceId,
} from "@nech/auth";
import { Effect, Layer } from "effect";
import {
  DeliveryEnvironment,
  executeDeliveryJob,
  OutboundWebhookSender,
  runDeliverySweep,
  WorkerUnitOfWork,
  type ClaimedDeliveryWork,
  type CompleteDeliveryCommand,
  type CompleteDeliveryOutcome,
  type DeliveryEnvironmentService,
  type DueOutboxItem,
  type ExpandOutboxOutcome,
  type OutboundWebhookSenderService,
  type WorkerUnitOfWorkService,
} from "../src";
import { StorageUnavailable, type DeliveryJobFailure } from "@nech/domain";

function must<T>(
  res:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

const workerLookupStore: CredentialLookupStore = {
  async consumeContactBudget() {
    return { ok: true, value: { _tag: "Allowed" } };
  },
  lookupCredentialByHash: async () => ({ ok: true, value: undefined }),
  lookupOAuthAccessCredentialByHash: async () => ({
    ok: true,
    value: undefined,
  }),
  lookupHumanParticipant: async () => ({ ok: true, value: undefined }),
  listHumanWorkspaces: async () => ({ ok: true, value: [] }),
  lookupOutboxForWorker: async (workspaceId, outboxId) => ({
    ok: true,
    value: { workspaceId, outboxId },
  }),
  consumeStreamTicket: async () => ({ ok: true, value: undefined }),
};

function makeWorker(
  workspaceId: WorkspaceId,
  outboxId: OutboxId,
): Effect.Effect<DeliveryWorkerPrincipal> {
  return Effect.promise(async () => {
    const auth = await authorizeWorkerOutbox(
      workerLookupStore,
      workspaceId,
      outboxId,
    );
    if (!auth.ok) throw new Error(auth.error.reason);
    return auth.value;
  });
}

describe("packages/application delivery drain and sweep orchestration", () => {
  test("guards against zero-sleep spin loops under clock skew, honors defaultCutoffMs: 0, and sleeps for near in-run retries", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const obId = must(parseOutboxId(randomUUID()));
    const delId = must(parseDeliveryId(randomUUID()));
    const connId = must(parseConnectionId(randomUUID()));

    let now = 100_000;
    let claimCount = 0;
    const sleeps: number[] = [];

    const effects: unknown[] = [];
    const adapterDeliveryId = randomUUID();
    const skewUow: WorkerUnitOfWorkService = {
      authorizeWorker: (w, o) => makeWorker(w, o),
      expandAdapterOutbox: () =>
        Effect.sync(() => {
          effects.push("adapter");
          return [adapterDeliveryId];
        }),
      enqueueAdapterDelivery: async (job, options) => {
        effects.push({ job, options });
      },
      expandOutbox: () => (
        effects.push("outbox"),
        Effect.succeed<ExpandOutboxOutcome>({
          kind: "expanded",
          targetCount: 1,
        })
      ),
      claimAndLoadDelivery: () =>
        Effect.sync((): ClaimedDeliveryWork => {
          claimCount += 1;
          if (claimCount > 20) {
            throw new Error("unbounded spin loop detected");
          }
          return { kind: "none", nextDueAt: new Date(now - 5) };
        }),
      completeDelivery: () =>
        Effect.succeed<CompleteDeliveryOutcome>({
          kind: "ok",
          status: "sent",
          nextAttemptAt: null,
        }),
      listDueOutbox: () => Effect.succeed([]),
    };
    const noopSender: OutboundWebhookSenderService = {
      send: () => Effect.succeed({ _tag: "HttpResponse", status: 200 }),
    };
    const skewEnv: DeliveryEnvironmentService = {
      nowMs: () => now,
      random: () => 0,
      sleep: (ms) =>
        Effect.sync(() => {
          sleeps.push(ms);
          now += ms;
        }),
      defaultCutoffMs: 35_000,
    };
    const skewLayer = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, skewUow),
      Layer.succeed(OutboundWebhookSender, noopSender),
      Layer.succeed(DeliveryEnvironment, skewEnv),
    );

    const skewResult = await Effect.runPromise(
      executeDeliveryJob({ workspaceId: wsId, outboxId: obId }).pipe(
        Effect.provide(skewLayer),
      ),
    );
    expect(effects).toEqual([
      "adapter",
      "outbox",
      {
        job: { workspaceId: wsId, adapterDeliveryId },
        options: {
          idempotencyKey: "adapter:" + adapterDeliveryId,
          retry: { maxAttempts: 1 },
        },
      },
    ]);
    expect(skewResult.stoppedBy).toBe("busy");
    expect(claimCount).toBeLessThanOrEqual(6);
    expect(sleeps.length).toBeGreaterThanOrEqual(1);
    expect(sleeps.every((ms) => ms >= 50)).toBe(true);

    let zeroClaims = 0;
    const zeroCutoffLayer = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, {
        ...skewUow,
        claimAndLoadDelivery: () =>
          Effect.sync((): ClaimedDeliveryWork => {
            zeroClaims += 1;
            return { kind: "none", nextDueAt: null };
          }),
      }),
      Layer.succeed(OutboundWebhookSender, noopSender),
      Layer.succeed(DeliveryEnvironment, {
        ...skewEnv,
        defaultCutoffMs: 0,
      }),
    );
    const zeroResult = await Effect.runPromise(
      executeDeliveryJob({ workspaceId: wsId, outboxId: obId }).pipe(
        Effect.provide(zeroCutoffLayer),
      ),
    );
    expect(zeroResult.stoppedBy).toBe("deadline");
    expect(zeroClaims).toBe(0);

    let retryNow = 200_000;
    let attemptStep = 0;
    const retrySleeps: number[] = [];
    const retryUow: WorkerUnitOfWorkService = {
      authorizeWorker: (w, o) => makeWorker(w, o),
      expandAdapterOutbox: () => Effect.succeed([]),
      expandOutbox: () =>
        Effect.succeed<ExpandOutboxOutcome>({
          kind: "expanded",
          targetCount: 1,
        }),
      claimAndLoadDelivery: () =>
        Effect.sync((): ClaimedDeliveryWork => {
          attemptStep += 1;
          if (attemptStep === 1) {
            return {
              kind: "claimed",
              deliveryId: delId,
              leaseToken: 1n,
              attempt: 1,
              connectionId: connId,
              destinationUrl: "https://hooks.example.test/retry",
              targetActive: true,
              envelopes: [],
              rawBody: "{}",
            };
          }
          if (attemptStep === 2) {
            return { kind: "none", nextDueAt: new Date(retryNow + 15_000) };
          }
          if (attemptStep === 3) {
            return {
              kind: "claimed",
              deliveryId: delId,
              leaseToken: 2n,
              attempt: 2,
              connectionId: connId,
              destinationUrl: "https://hooks.example.test/retry",
              targetActive: true,
              envelopes: [],
              rawBody: "{}",
            };
          }
          return { kind: "none", nextDueAt: null };
        }),
      completeDelivery: (_p, input: CompleteDeliveryCommand) =>
        Effect.succeed<CompleteDeliveryOutcome>(
          input.verdict.kind === "sent"
            ? { kind: "ok", status: "sent", nextAttemptAt: null }
            : {
                kind: "ok",
                status: "pending",
                nextAttemptAt: new Date(
                  retryNow + (input.retryDelayMs ?? 15_000),
                ),
              },
        ),
      listDueOutbox: () => Effect.succeed([]),
    };
    let sendCall = 0;
    const retrySender: OutboundWebhookSenderService = {
      send: () =>
        Effect.sync(() => {
          sendCall += 1;
          return sendCall === 1
            ? { _tag: "HttpResponse", status: 503 }
            : { _tag: "HttpResponse", status: 200 };
        }),
    };
    const retryLayer = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, retryUow),
      Layer.succeed(OutboundWebhookSender, retrySender),
      Layer.succeed(DeliveryEnvironment, {
        nowMs: () => retryNow,
        random: () => 0,
        sleep: (ms) =>
          Effect.sync(() => {
            retrySleeps.push(ms);
            retryNow += ms;
          }),
        defaultCutoffMs: 35_000,
      }),
    );
    const retryResult = await Effect.runPromise(
      executeDeliveryJob({ workspaceId: wsId, outboxId: obId }).pipe(
        Effect.provide(retryLayer),
      ),
    );
    expect(retryResult).toMatchObject({
      targets: 1,
      attempted: 2,
      sent: 1,
      retrying: 1,
      stoppedBy: "drained",
    });
    expect(retrySleeps).toEqual([15_000]);
  });

  test("isolates per-outbox StorageUnavailable failures during runDeliverySweep while still failing if listDueOutbox fails", async () => {
    const ws1 = must(parseWorkspaceId(randomUUID()));
    const obFail = must(parseOutboxId(randomUUID()));
    const ws2 = must(parseWorkspaceId(randomUUID()));
    const obOk = must(parseOutboxId(randomUUID()));
    const delOk = must(parseDeliveryId(randomUUID()));
    const connOk = must(parseConnectionId(randomUUID()));

    let claimedOk = false;
    const targetErrors: Array<{
      readonly target: DueOutboxItem;
      readonly error: DeliveryJobFailure;
    }> = [];

    const sweepUow: WorkerUnitOfWorkService = {
      authorizeWorker: (w, o) => makeWorker(w, o),
      expandAdapterOutbox: () => Effect.succeed([]),
      expandOutbox: (principal) =>
        principal.outboxId === obFail
          ? Effect.fail(
              new StorageUnavailable({ reason: "lock_timeout on poison row" }),
            )
          : Effect.succeed<ExpandOutboxOutcome>({
              kind: "expanded",
              targetCount: 1,
            }),
      claimAndLoadDelivery: () =>
        Effect.sync((): ClaimedDeliveryWork => {
          if (claimedOk) {
            return { kind: "none", nextDueAt: null };
          }
          claimedOk = true;
          return {
            kind: "claimed",
            deliveryId: delOk,
            leaseToken: 1n,
            attempt: 1,
            connectionId: connOk,
            destinationUrl: "https://hooks.example.test/ok",
            targetActive: true,
            envelopes: [],
            rawBody: "{}",
          };
        }),
      completeDelivery: () =>
        Effect.succeed<CompleteDeliveryOutcome>({
          kind: "ok",
          status: "sent",
          nextAttemptAt: null,
        }),
      listDueOutbox: () =>
        Effect.succeed([
          { workspaceId: ws1, outboxId: obFail },
          { workspaceId: ws2, outboxId: obOk },
        ]),
    };

    const layer = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, sweepUow),
      Layer.succeed(OutboundWebhookSender, {
        send: () => Effect.succeed({ _tag: "HttpResponse", status: 200 }),
      }),
      Layer.succeed(DeliveryEnvironment, {
        nowMs: () => 500_000,
        random: () => 0,
        sleep: () => Effect.void,
        defaultCutoffMs: 35_000,
      }),
    );

    const sweepResult = await Effect.runPromise(
      runDeliverySweep({
        onTargetError: (target, error) => {
          targetErrors.push({ target, error });
        },
      }).pipe(Effect.provide(layer)),
    );
    expect(sweepResult).toEqual({
      scanned: 2,
      processed: 1,
      sent: 1,
      retrying: 0,
      deadLettered: 0,
      staleLease: 0,
      stoppedBy: "drained",
    });
    expect(targetErrors).toHaveLength(1);
    expect(targetErrors[0]?.target.outboxId).toBe(obFail);
    expect(targetErrors[0]?.error._tag).toBe("StorageUnavailable");

    const listFailLayer = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, {
        ...sweepUow,
        listDueOutbox: () =>
          Effect.fail(new StorageUnavailable({ reason: "db unavailable" })),
      }),
      Layer.succeed(OutboundWebhookSender, {
        send: () => Effect.succeed({ _tag: "HttpResponse", status: 200 }),
      }),
      Layer.succeed(DeliveryEnvironment, {
        nowMs: () => 500_000,
        random: () => 0,
        sleep: () => Effect.void,
        defaultCutoffMs: 35_000,
      }),
    );

    const listExit = await Effect.runPromiseExit(
      runDeliverySweep().pipe(Effect.provide(listFailLayer)),
    );
    expect(listExit._tag).toBe("Failure");
  });

  test("skips in-run retry sleeps during multi-tenant runDeliverySweep so failing outboxes do not starve sibling tenants", async () => {
    const targets: DueOutboxItem[] = [];
    for (let i = 0; i < 5; i += 1) {
      targets.push({
        workspaceId: must(parseWorkspaceId(randomUUID())),
        outboxId: must(parseOutboxId(randomUUID())),
      });
    }
    const failingOutboxes = new Set(targets.slice(0, 4).map((t) => t.outboxId));
    const healthyOutbox = targets[4]?.outboxId;
    const claimedOnce = new Set<string>();
    const sleeps: number[] = [];
    let now = 800_000;

    const uow: WorkerUnitOfWorkService = {
      authorizeWorker: (w, o) => makeWorker(w, o),
      expandAdapterOutbox: () => Effect.succeed([]),
      expandOutbox: () =>
        Effect.succeed<ExpandOutboxOutcome>({
          kind: "expanded",
          targetCount: 1,
        }),
      claimAndLoadDelivery: (principal) =>
        Effect.sync((): ClaimedDeliveryWork => {
          if (!claimedOnce.has(principal.outboxId)) {
            claimedOnce.add(principal.outboxId);
            return {
              kind: "claimed",
              deliveryId: must(parseDeliveryId(randomUUID())),
              leaseToken: 1n,
              attempt: 1,
              connectionId: must(parseConnectionId(randomUUID())),
              destinationUrl: failingOutboxes.has(principal.outboxId)
                ? "https://hooks.example.test/flaky"
                : "https://hooks.example.test/healthy",
              targetActive: true,
              envelopes: [],
              rawBody: "{}",
            };
          }
          if (failingOutboxes.has(principal.outboxId)) {
            return { kind: "none", nextDueAt: new Date(now + 15_000) };
          }
          return { kind: "none", nextDueAt: null };
        }),
      completeDelivery: (_principal, input) =>
        Effect.succeed<CompleteDeliveryOutcome>(
          input.verdict.kind === "sent"
            ? { kind: "ok", status: "sent", nextAttemptAt: null }
            : {
                kind: "ok",
                status: "pending",
                nextAttemptAt: new Date(now + (input.retryDelayMs ?? 15_000)),
              },
        ),
      listDueOutbox: () => Effect.succeed(targets),
    };

    const layer = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, uow),
      Layer.succeed(OutboundWebhookSender, {
        send: (input) =>
          Effect.succeed(
            input.destinationUrl.endsWith("/healthy")
              ? { _tag: "HttpResponse", status: 200 }
              : { _tag: "HttpResponse", status: 503 },
          ),
      }),
      Layer.succeed(DeliveryEnvironment, {
        nowMs: () => now,
        random: () => 0,
        sleep: (ms) =>
          Effect.sync(() => {
            sleeps.push(ms);
            now += ms;
          }),
        defaultCutoffMs: 35_000,
      }),
    );

    const sweep = await Effect.runPromise(
      runDeliverySweep({ concurrency: 4 }).pipe(Effect.provide(layer)),
    );
    expect(sleeps).toEqual([]);
    expect(sweep).toEqual({
      scanned: 5,
      processed: 5,
      sent: 1,
      retrying: 4,
      deadLettered: 0,
      staleLease: 0,
      stoppedBy: "drained",
    });
    expect(healthyOutbox !== undefined && claimedOnce.has(healthyOutbox)).toBe(
      true,
    );
  });

  test("clamps per-attempt send budget after slow claim/payload load so completion persists before the 60s task limit", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const obId = must(parseOutboxId(randomUUID()));
    const del1 = must(parseDeliveryId(randomUUID()));
    const del2 = must(parseDeliveryId(randomUUID()));
    const connId = must(parseConnectionId(randomUUID()));

    let now = 0;
    let expandCalls = 0;
    let claimCalls = 0;
    const observedTimeouts: Array<number | undefined> = [];
    const completedAt: number[] = [];

    const slowClaimUow: WorkerUnitOfWorkService = {
      authorizeWorker: (w, o) => makeWorker(w, o),
      expandAdapterOutbox: () => Effect.succeed([]),
      expandOutbox: () =>
        Effect.sync((): ExpandOutboxOutcome => {
          expandCalls += 1;
          now = 34_999;
          return { kind: "expanded", targetCount: 1 };
        }),
      claimAndLoadDelivery: () =>
        Effect.sync((): ClaimedDeliveryWork => {
          claimCalls += 1;
          if (claimCalls === 1) {
            now += 9_800;
            return {
              kind: "claimed",
              deliveryId: del1,
              leaseToken: 1n,
              attempt: 1,
              connectionId: connId,
              destinationUrl: "https://hooks.example.test/slow",
              targetActive: true,
              envelopes: [],
              rawBody: "{}",
            };
          }
          return { kind: "none", nextDueAt: null };
        }),
      completeDelivery: () =>
        Effect.sync((): CompleteDeliveryOutcome => {
          now += 5_000;
          completedAt.push(now);
          return {
            kind: "ok",
            status: "pending",
            nextAttemptAt: new Date(now + 15_000),
          };
        }),
      listDueOutbox: () => Effect.succeed([]),
    };

    const slowSender: OutboundWebhookSenderService = {
      send: (input) =>
        Effect.sync(() => {
          observedTimeouts.push(input.timeoutMs);
          now += input.timeoutMs ?? 17_000;
          return { _tag: "Timeout", phase: "total" };
        }),
    };

    const layer1 = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, slowClaimUow),
      Layer.succeed(OutboundWebhookSender, slowSender),
      Layer.succeed(DeliveryEnvironment, {
        nowMs: () => now,
        random: () => 0,
        sleep: () => Effect.void,
        defaultCutoffMs: 35_000,
      }),
    );

    const res1 = await Effect.runPromise(
      executeDeliveryJob({ workspaceId: wsId, outboxId: obId }).pipe(
        Effect.provide(layer1),
      ),
    );
    expect(expandCalls).toBe(1);
    expect(res1.retrying).toBe(1);
    expect(observedTimeouts[0]).toBeDefined();
    expect(observedTimeouts[0] ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      8_201,
    );
    expect(completedAt[0] ?? Number.POSITIVE_INFINITY).toBeLessThan(60_000);

    let now2 = 0;
    let sendCalls2 = 0;
    const completedVerdicts2: string[] = [];
    const layer2 = Layer.mergeAll(
      Layer.succeed(WorkerUnitOfWork, {
        ...slowClaimUow,
        expandAdapterOutbox: () => Effect.succeed([]),
        expandOutbox: () =>
          Effect.sync((): ExpandOutboxOutcome => {
            now2 = 34_999;
            return { kind: "expanded", targetCount: 1 };
          }),
        claimAndLoadDelivery: () =>
          Effect.sync((): ClaimedDeliveryWork => {
            if (completedVerdicts2.length > 0) {
              return { kind: "none", nextDueAt: null };
            }
            now2 += 18_501;
            return {
              kind: "claimed",
              deliveryId: del2,
              leaseToken: 1n,
              attempt: 1,
              connectionId: connId,
              destinationUrl: "https://hooks.example.test/exhausted",
              targetActive: true,
              envelopes: [],
              rawBody: "{}",
            };
          }),
        completeDelivery: (_p, input) =>
          Effect.sync((): CompleteDeliveryOutcome => {
            completedVerdicts2.push(
              input.verdict.kind === "transient"
                ? input.verdict.code
                : input.verdict.kind,
            );
            now2 += 5_000;
            return {
              kind: "ok",
              status: "pending",
              nextAttemptAt: new Date(now2 + 15_000),
            };
          }),
      }),
      Layer.succeed(OutboundWebhookSender, {
        send: () =>
          Effect.sync(() => {
            sendCalls2 += 1;
            return { _tag: "HttpResponse", status: 200 };
          }),
      }),
      Layer.succeed(DeliveryEnvironment, {
        nowMs: () => now2,
        random: () => 0,
        sleep: () => Effect.void,
        defaultCutoffMs: 35_000,
      }),
    );

    const res2 = await Effect.runPromise(
      executeDeliveryJob({ workspaceId: wsId, outboxId: obId }).pipe(
        Effect.provide(layer2),
      ),
    );
    expect(res2.retrying).toBe(1);
    expect(sendCalls2).toBe(0);
    expect(completedVerdicts2).toEqual(["TIMEOUT"]);
    expect(now2).toBeLessThan(60_000);
  });
});
