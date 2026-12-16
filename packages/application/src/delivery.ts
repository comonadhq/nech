import type {
  ConnectionId,
  ConnectionSecretId,
  DeliveryId,
  DeliveryWorkerPrincipal,
  OutboxId,
  WorkspaceId,
} from "@nech/auth";
import {
  enqueueAdapterDeliveries,
  type EnqueueAdapterDelivery,
} from "./adapters";
import {
  type ConnectionTransport,
  classifyAttemptOutcome,
  computeRetryDelayMs,
  DELIVERY_CLAIM_CUTOFF_MS,
  DELIVERY_COMPLETE_RESERVE_MS,
  DELIVERY_TASK_MAX_DURATION_SECONDS,
  Forbidden,
  OutboxUnavailable,
  type AttemptVerdict,
  type DeliveryAttemptOutcome,
  type DeliveryJobCommand,
  type DeliveryJobFailure,
  type DeliveryJobResult,
  type DeliveryStatus,
  type DeliveryStopReason,
  type DeliverySweepResult,
  StorageUnavailable,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";

export interface DeliveryEnvelopeSnapshot {
  readonly secretId: ConnectionSecretId;
  readonly version: number;
  readonly keyId: string;
  readonly iv: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}

export type ExpandOutboxOutcome =
  | {
      readonly kind: "expanded" | "already_expanded";
      readonly targetCount: number;
    }
  | { readonly kind: "busy" | "not_found" | "forbidden" };

export type ClaimedDeliveryWork =
  | {
      readonly kind: "target_revoked";
      readonly deliveryId: DeliveryId;
      readonly leaseToken: bigint;
      readonly attempt: number;
    }
  | {
      readonly kind: "claimed";
      readonly deliveryId: DeliveryId;
      readonly leaseToken: bigint;
      readonly attempt: number;
      readonly connectionId: ConnectionId;
      readonly destinationUrl: string | null;
      readonly targetActive: boolean;
      readonly envelopes: readonly DeliveryEnvelopeSnapshot[];
      readonly transport?: ConnectionTransport | undefined;
      readonly rawBody: string;
    }
  | { readonly kind: "dead_lettered"; readonly deliveryId: DeliveryId }
  | { readonly kind: "none"; readonly nextDueAt: Date | null }
  | { readonly kind: "busy" | "not_found" | "forbidden" };

export interface CompleteDeliveryCommand {
  readonly deliveryId: DeliveryId;
  readonly leaseToken: bigint;
  readonly verdict: AttemptVerdict;
  readonly retryDelayMs: number | null;
  readonly startedAt: Date;
}

export type CompleteDeliveryOutcome =
  | {
      readonly kind: "ok";
      readonly status: DeliveryStatus;
      readonly nextAttemptAt: Date | null;
    }
  | { readonly kind: "stale_lease" | "forbidden" };

export interface DueOutboxItem {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
}

export interface WorkerUnitOfWorkService {
  readonly authorizeWorker: (
    workspaceId: WorkspaceId,
    outboxId: OutboxId,
  ) => Effect.Effect<DeliveryWorkerPrincipal, Forbidden | StorageUnavailable>;
  readonly expandAdapterOutbox: (
    principal: DeliveryWorkerPrincipal,
  ) => Effect.Effect<readonly string[], StorageUnavailable>;
  readonly enqueueAdapterDelivery?: EnqueueAdapterDelivery;
  readonly expandOutbox: (
    principal: DeliveryWorkerPrincipal,
  ) => Effect.Effect<ExpandOutboxOutcome, StorageUnavailable>;
  readonly claimAndLoadDelivery: (
    principal: DeliveryWorkerPrincipal,
  ) => Effect.Effect<ClaimedDeliveryWork, StorageUnavailable>;
  readonly completeDelivery: (
    principal: DeliveryWorkerPrincipal,
    input: CompleteDeliveryCommand,
  ) => Effect.Effect<CompleteDeliveryOutcome, StorageUnavailable>;
  readonly listDueOutbox: (
    limit: number,
  ) => Effect.Effect<readonly DueOutboxItem[], StorageUnavailable>;
}

export class WorkerUnitOfWork extends Context.Service<
  WorkerUnitOfWork,
  WorkerUnitOfWorkService
>()("@nech/application/WorkerUnitOfWork") {}

export interface OutboundWebhookSendInput {
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly deliveryId: DeliveryId;
  readonly destinationUrl: string;
  readonly envelopes: readonly DeliveryEnvelopeSnapshot[];
  readonly transport?: ConnectionTransport | undefined;
  readonly rawBody: string;
  readonly timeoutMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
}

export interface OutboundWebhookSenderService {
  readonly send: (
    input: OutboundWebhookSendInput,
  ) => Effect.Effect<DeliveryAttemptOutcome>;
}

export class OutboundWebhookSender extends Context.Service<
  OutboundWebhookSender,
  OutboundWebhookSenderService
>()("@nech/application/OutboundWebhookSender") {}

export interface DeliveryEnvironmentService {
  readonly nowMs: () => number;
  readonly random: () => number;
  readonly sleep: (ms: number) => Effect.Effect<void>;
  readonly defaultCutoffMs: number;
}

export class DeliveryEnvironment extends Context.Service<
  DeliveryEnvironment,
  DeliveryEnvironmentService
>()("@nech/application/DeliveryEnvironment") {}

export interface ExecuteDeliveryOptions {
  readonly deadlineMs?: number | undefined;
  readonly hardDeadlineMs?: number | undefined;
  readonly sleepForRetry?: boolean | undefined;
}

export interface RunDeliverySweepOptions {
  readonly limit?: number | undefined;
  readonly concurrency?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly hardDeadlineMs?: number | undefined;
  readonly onTargetError?:
    ((target: DueOutboxItem, error: DeliveryJobFailure) => void) | undefined;
}

const SKEW_RETRY_SLEEP_MS = 50;
const MAX_SKEW_RETRIES = 5;

function resolveDefaultCutoffMs(value: number): number {
  return Number.isFinite(value) && value >= 0
    ? value
    : DELIVERY_CLAIM_CUTOFF_MS;
}

export function executeDeliveryJob(
  command: DeliveryJobCommand,
  options?: ExecuteDeliveryOptions,
): Effect.Effect<
  DeliveryJobResult,
  DeliveryJobFailure,
  WorkerUnitOfWork | OutboundWebhookSender | DeliveryEnvironment
> {
  return Effect.gen(function* () {
    const workerUow = yield* WorkerUnitOfWork;
    const sender = yield* OutboundWebhookSender;
    const env = yield* DeliveryEnvironment;
    const runStartedMs = env.nowMs();
    const deadlineMs =
      options?.deadlineMs ??
      runStartedMs + resolveDefaultCutoffMs(env.defaultCutoffMs);
    const sendDeadlineMs =
      options?.hardDeadlineMs ??
      runStartedMs +
        DELIVERY_TASK_MAX_DURATION_SECONDS * 1_000 -
        DELIVERY_COMPLETE_RESERVE_MS;
    const sleepForRetry = options?.sleepForRetry ?? true;

    const principal = yield* workerUow.authorizeWorker(
      command.workspaceId,
      command.outboxId,
    );

    const ids = yield* workerUow.expandAdapterOutbox(principal);
    const expanded = yield* workerUow.expandOutbox(principal);
    const enqueue = workerUow.enqueueAdapterDelivery;
    if (ids.length > 0 && enqueue)
      yield* Effect.tryPromise({
        try: () =>
          enqueueAdapterDeliveries(
            ids.map((adapterDeliveryId) => ({
              workspaceId: command.workspaceId,
              adapterDeliveryId,
            })),
            enqueue,
          ),
        catch: () =>
          new StorageUnavailable({ reason: "adapter enqueue failed" }),
      });
    let targets: number;
    switch (expanded.kind) {
      case "forbidden":
        return yield* Effect.fail(
          new Forbidden({ reason: "worker principal denied outbox expansion" }),
        );
      case "not_found":
        return yield* Effect.fail(
          new OutboxUnavailable({ reason: "outbox event was not found" }),
        );
      case "busy":
        return {
          workspaceId: command.workspaceId,
          outboxId: command.outboxId,
          targets: 0,
          attempted: 0,
          sent: 0,
          retrying: 0,
          deadLettered: 0,
          staleLease: 0,
          stoppedBy: "busy",
        };
      case "expanded":
      case "already_expanded":
        targets = expanded.targetCount;
        break;
      default: {
        const unhandledExpanded: never = expanded;
        return unhandledExpanded;
      }
    }
    let attempted = 0;
    let sent = 0;
    let retrying = 0;
    let deadLettered = 0;
    let staleLease = 0;
    let consecutiveSkewNones = 0;
    let stoppedBy: DeliveryStopReason = "drained";

    if (targets === 0) {
      return {
        workspaceId: command.workspaceId,
        outboxId: command.outboxId,
        targets: 0,
        attempted: 0,
        sent: 0,
        retrying: 0,
        deadLettered: 0,
        staleLease: 0,
        stoppedBy: "drained",
      };
    }

    while (true) {
      if (env.nowMs() >= deadlineMs) {
        stoppedBy = "deadline";
        break;
      }

      const claimed = yield* workerUow.claimAndLoadDelivery(principal);
      switch (claimed.kind) {
        case "forbidden":
          return yield* Effect.fail(
            new Forbidden({ reason: "worker principal denied delivery claim" }),
          );
        case "not_found":
          return yield* Effect.fail(
            new OutboxUnavailable({ reason: "outbox event was not found" }),
          );
        case "busy":
          stoppedBy = "busy";
          break;
        case "dead_lettered":
          consecutiveSkewNones = 0;
          deadLettered += 1;
          continue;
        case "none": {
          if (sleepForRetry && claimed.nextDueAt !== null) {
            const nextDueMs = claimed.nextDueAt.getTime();
            const nowMs = env.nowMs();
            if (nextDueMs <= nowMs && nowMs < deadlineMs) {
              consecutiveSkewNones += 1;
              if (consecutiveSkewNones > MAX_SKEW_RETRIES) {
                stoppedBy = "busy";
                break;
              }
              yield* env.sleep(
                Math.min(deadlineMs - nowMs, SKEW_RETRY_SLEEP_MS),
              );
              continue;
            }
            if (nextDueMs < deadlineMs) {
              consecutiveSkewNones = 0;
              yield* env.sleep(nextDueMs - nowMs);
              continue;
            }
          }
          stoppedBy = "drained";
          break;
        }
        case "target_revoked":
        case "claimed": {
          consecutiveSkewNones = 0;
          attempted += 1;
          const startedAtMs = env.nowMs();
          const startedAt = new Date(startedAtMs);
          const remainingSendMs = sendDeadlineMs - startedAtMs;
          const outcome: DeliveryAttemptOutcome =
            claimed.kind === "target_revoked" ||
            !claimed.targetActive ||
            claimed.destinationUrl === null
              ? { _tag: "TargetRevoked" }
              : remainingSendMs <= 0
                ? { _tag: "Timeout", phase: "total" }
                : yield* sender.send({
                    workspaceId: command.workspaceId,
                    connectionId: claimed.connectionId,
                    deliveryId: claimed.deliveryId,
                    destinationUrl: claimed.destinationUrl,
                    envelopes: claimed.envelopes,
                    transport: claimed.transport,
                    rawBody: claimed.rawBody,
                    timeoutMs: remainingSendMs,
                    deadlineMs: sendDeadlineMs,
                  });

          const verdict = classifyAttemptOutcome(outcome);
          const retryDelayMs =
            verdict.kind === "transient"
              ? computeRetryDelayMs(claimed.attempt, env.random())
              : null;

          const completed = yield* workerUow.completeDelivery(principal, {
            deliveryId: claimed.deliveryId,
            leaseToken: claimed.leaseToken,
            verdict,
            retryDelayMs,
            startedAt,
          });
          switch (completed.kind) {
            case "forbidden":
              return yield* Effect.fail(
                new Forbidden({
                  reason: "worker principal denied delivery completion",
                }),
              );
            case "stale_lease":
              staleLease += 1;
              continue;
            case "ok":
              switch (completed.status) {
                case "sent":
                  sent += 1;
                  break;
                case "pending":
                  retrying += 1;
                  break;
                case "dead_letter":
                  deadLettered += 1;
                  break;
                case "leased":
                  break;
                default: {
                  const unhandledStatus: never = completed.status;
                  return unhandledStatus;
                }
              }
              continue;
            default: {
              const unhandledComplete: never = completed;
              return unhandledComplete;
            }
          }
        }
        default: {
          const unhandledClaim: never = claimed;
          return unhandledClaim;
        }
      }
      break;
    }

    return {
      workspaceId: command.workspaceId,
      outboxId: command.outboxId,
      targets,
      attempted,
      sent,
      retrying,
      deadLettered,
      staleLease,
      stoppedBy,
    };
  });
}

export function runDeliverySweep(
  options?: RunDeliverySweepOptions,
): Effect.Effect<
  DeliverySweepResult,
  StorageUnavailable,
  WorkerUnitOfWork | OutboundWebhookSender | DeliveryEnvironment
> {
  return Effect.gen(function* () {
    const workerUow = yield* WorkerUnitOfWork;
    const env = yield* DeliveryEnvironment;
    const limit = options?.limit ?? 100;
    const concurrency = Math.max(1, options?.concurrency ?? 4);
    const runStartedMs = env.nowMs();
    const deadlineMs =
      options?.deadlineMs ??
      runStartedMs + resolveDefaultCutoffMs(env.defaultCutoffMs);
    const sendDeadlineMs =
      options?.hardDeadlineMs ??
      runStartedMs +
        DELIVERY_TASK_MAX_DURATION_SECONDS * 1_000 -
        DELIVERY_COMPLETE_RESERVE_MS;

    const due = yield* workerUow.listDueOutbox(limit);
    let processed = 0;
    let sent = 0;
    let retrying = 0;
    let deadLettered = 0;
    let staleLease = 0;
    let hitDeadline = false;

    yield* Effect.forEach(
      due,
      (target) =>
        Effect.gen(function* () {
          if (env.nowMs() >= deadlineMs) {
            hitDeadline = true;
            return;
          }
          const result = yield* executeDeliveryJob(target, {
            deadlineMs,
            hardDeadlineMs: sendDeadlineMs,
            sleepForRetry: false,
          }).pipe(
            Effect.catch((error) => {
              options?.onTargetError?.(target, error);
              return Effect.succeed<DeliveryJobResult | undefined>(undefined);
            }),
          );
          if (result === undefined) {
            return;
          }
          processed += 1;
          sent += result.sent;
          retrying += result.retrying;
          deadLettered += result.deadLettered;
          staleLease += result.staleLease;
          if (result.stoppedBy === "deadline") {
            hitDeadline = true;
          }
        }),
      { concurrency },
    );

    return {
      scanned: due.length,
      processed,
      sent,
      retrying,
      deadLettered,
      staleLease,
      stoppedBy: hitDeadline ? "deadline" : "drained",
    };
  });
}

export interface DeliveryServiceShape {
  readonly deliver: (
    command: DeliveryJobCommand,
    options?: ExecuteDeliveryOptions,
  ) => Effect.Effect<DeliveryJobResult, DeliveryJobFailure>;
  readonly sweep: (
    options?: RunDeliverySweepOptions,
  ) => Effect.Effect<DeliverySweepResult, StorageUnavailable>;
}

export class DeliveryService extends Context.Service<
  DeliveryService,
  DeliveryServiceShape
>()("@nech/application/DeliveryService") {}

export const DeliveryServiceLive: Layer.Layer<
  DeliveryService,
  never,
  WorkerUnitOfWork | OutboundWebhookSender | DeliveryEnvironment
> = Layer.effect(
  DeliveryService,
  Effect.gen(function* () {
    const workerUow = yield* WorkerUnitOfWork;
    const sender = yield* OutboundWebhookSender;
    const env = yield* DeliveryEnvironment;
    return {
      deliver: (command, options) =>
        executeDeliveryJob(command, options).pipe(
          Effect.provideService(WorkerUnitOfWork, workerUow),
          Effect.provideService(OutboundWebhookSender, sender),
          Effect.provideService(DeliveryEnvironment, env),
        ),
      sweep: (options) =>
        runDeliverySweep(options).pipe(
          Effect.provideService(WorkerUnitOfWork, workerUow),
          Effect.provideService(OutboundWebhookSender, sender),
          Effect.provideService(DeliveryEnvironment, env),
        ),
    };
  }),
);
