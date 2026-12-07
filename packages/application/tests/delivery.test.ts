import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  authorizeWorkerOutbox,
  parseConnectionId,
  parseDeliveryId,
  parseOutboxId,
  parseWorkspaceId,
  type CredentialLookupStore,
  type OutboxId,
  type WorkerPrincipal,
  type WorkspaceId,
} from "@nech/auth";
import { Effect, Layer } from "effect";
import {
  DeliveryEnvironment,
  executeDeliveryJob,
  OutboundWebhookSender,
  WorkerUnitOfWork,
  type ClaimedDeliveryWork,
  type CompleteDeliveryCommand,
  type CompleteDeliveryOutcome,
  type DeliveryEnvironmentService,
  type ExpandOutboxOutcome,
  type OutboundWebhookSenderService,
  type WorkerUnitOfWorkService,
} from "../src";

function must<T>(
  res:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

const workerLookupStore: CredentialLookupStore = {
  lookupCredentialByHash: async () => ({ ok: true, value: undefined }),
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
): Effect.Effect<WorkerPrincipal> {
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

    const skewUow: WorkerUnitOfWorkService = {
      authorizeWorker: (w, o) => makeWorker(w, o),
      expandOutbox: () =>
        Effect.succeed<ExpandOutboxOutcome>({
          kind: "expanded",
          targetCount: 1,
        }),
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
});
