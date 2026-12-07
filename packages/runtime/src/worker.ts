import {
  DeliveryEnvironment,
  DeliveryService,
  DeliveryServiceLive,
  OutboundWebhookSender,
  WorkerUnitOfWork,
  type ClaimedDeliveryWork,
  type CompleteDeliveryOutcome,
  type DeliveryEnvironmentService,
  type ExecuteDeliveryOptions,
  type ExpandOutboxOutcome,
  type RunDeliverySweepOptions,
  type WorkerUnitOfWorkService,
} from "@nech/application";
import {
  authorizeWorkerOutbox,
  isVerifiedPrincipal,
  type AuthFailure,
  type Result,
  type SecretCipher,
} from "@nech/auth";
import {
  claimDeliveryInTx,
  completeDelivery,
  createPgCredentialLookupStore,
  createRlsDb,
  expandOutbox,
  listDueOutboxForWorker,
  loadDeliveryPayloadInTx,
  withRlsTransaction,
  type CompleteDeliveryVerdict,
  type RlsDb,
  type StorageFailure,
} from "@nech/db";
import {
  DELIVERY_CLAIM_CUTOFF_MS,
  DeliveryJobSchema,
  Forbidden,
  InvalidInput,
  parseDeliveryJobCommand,
  StorageUnavailable,
  type AttemptVerdict,
  type DeliveryJobCommand,
  type DeliveryJobFailure,
  type DeliveryJobResult,
  type DeliverySweepResult,
} from "@nech/domain";
import { Cause, Effect, Exit, Layer, ManagedRuntime, Schema } from "effect";
import {
  buildDeliveryWebhookBody,
  makeOutboundWebhookSender,
  type OutboundWebhookSigner,
  type PinnedDeliveryTransport,
} from "./delivery-sender";
import type { ResolveDestinationOptions, SendPinnedOptions } from "./egress";
import { redactSecrets, UNEXPECTED_EXCESS_PROPERTY_MESSAGE } from "./redaction";

const deliveryJobStandardSchema = Schema.toStandardSchemaV1(DeliveryJobSchema, {
  parseOptions: { onExcessProperty: "error" },
});

function mapWorkerAuthFailure(
  error: AuthFailure,
): Forbidden | StorageUnavailable {
  switch (error._tag) {
    case "Forbidden":
    case "Unauthenticated":
      return new Forbidden({ reason: redactSecrets(error.reason) });
    case "AuthUnavailable":
      return new StorageUnavailable({ reason: redactSecrets(error.reason) });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapStorageFailure(error: StorageFailure): StorageUnavailable {
  return new StorageUnavailable({ reason: redactSecrets(error.reason) });
}

function toCompleteVerdict(
  verdict: AttemptVerdict,
  retryDelayMs: number | null,
): CompleteDeliveryVerdict {
  switch (verdict.kind) {
    case "sent":
      return { verdict: "sent", httpStatus: verdict.httpStatus };
    case "transient":
      return {
        verdict: "transient",
        failureCode: verdict.code,
        httpStatus: verdict.httpStatus,
        retryDelayMs: retryDelayMs ?? 15_000,
      };
    case "terminal":
      return {
        verdict: "terminal",
        failureCode: verdict.code,
        httpStatus: verdict.httpStatus,
      };
    default: {
      const unhandled: never = verdict;
      return unhandled;
    }
  }
}

export function decodeDeliveryJob(
  raw: unknown,
): Effect.Effect<DeliveryJobCommand, InvalidInput> {
  return Effect.promise(async () =>
    deliveryJobStandardSchema["~standard"].validate(raw),
  ).pipe(
    Effect.flatMap((validated) => {
      if (validated.issues !== undefined) {
        const sanitized = validated.issues.map((issue) =>
          issue.message === UNEXPECTED_EXCESS_PROPERTY_MESSAGE
            ? "DeliveryJob accepts only workspaceId and outboxId"
            : redactSecrets(issue.message),
        );
        return Effect.fail(
          new InvalidInput({
            reason: sanitized[0] ?? "invalid DeliveryJob payload",
            issues: sanitized,
          }),
        );
      }
      return parseDeliveryJobCommand(validated.value);
    }),
  );
}

export function makeWorkerUnitOfWorkService(
  workerDb: RlsDb,
): WorkerUnitOfWorkService {
  const lookupStore = createPgCredentialLookupStore(workerDb);
  return {
    authorizeWorker: (workspaceId, outboxId) =>
      Effect.tryPromise({
        try: () => authorizeWorkerOutbox(lookupStore, workspaceId, outboxId),
        catch: (error) =>
          new StorageUnavailable({
            reason: redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
          }),
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapWorkerAuthFailure(result.error)),
        ),
      ),

    expandOutbox: (principal) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => expandOutbox(workerDb, principal, principal.outboxId),
        catch: (error) =>
          new StorageUnavailable({
            reason: redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
          }),
      }).pipe(
        Effect.flatMap(
          (result): Effect.Effect<ExpandOutboxOutcome, StorageUnavailable> => {
            if (!result.ok) {
              return Effect.fail(mapStorageFailure(result.error));
            }
            const value = result.value;
            switch (value.kind) {
              case "expanded":
              case "already_expanded":
                return Effect.succeed({
                  kind: value.kind,
                  targetCount: value.targetCount,
                });
              case "busy":
              case "not_found":
              case "forbidden":
                return Effect.succeed({ kind: value.kind });
              default: {
                const unhandled: never = value;
                return unhandled;
              }
            }
          },
        ),
      );
    },

    claimAndLoadDelivery: (principal) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () =>
          withRlsTransaction<ClaimedDeliveryWork, StorageFailure>(
            workerDb,
            principal,
            async (tx) => {
              const claimed = await claimDeliveryInTx(tx, principal.outboxId);
              if (!claimed.ok) return claimed;
              const claimVal = claimed.value;
              switch (claimVal.kind) {
                case "busy":
                case "not_found":
                case "forbidden":
                  return { ok: true, value: { kind: claimVal.kind } };
                case "none":
                  return {
                    ok: true,
                    value: { kind: "none", nextDueAt: claimVal.nextDueAt },
                  };
                case "dead_lettered":
                  return {
                    ok: true,
                    value: {
                      kind: "dead_lettered",
                      deliveryId: claimVal.deliveryId,
                    },
                  };
                case "claimed": {
                  const payload = await loadDeliveryPayloadInTx(
                    tx,
                    claimVal.delivery.deliveryId,
                    claimVal.delivery.leaseToken,
                  );
                  if (!payload.ok) return payload;
                  if (payload.value === null) {
                    return { ok: true, value: { kind: "busy" } };
                  }
                  const built = buildDeliveryWebhookBody(
                    principal.workspaceId,
                    payload.value,
                  );
                  if (!built.ok) {
                    return {
                      ok: false,
                      error: {
                        _tag: "StorageUnavailable",
                        reason: built.reason,
                      },
                    };
                  }
                  return {
                    ok: true,
                    value: {
                      kind: "claimed",
                      deliveryId: claimVal.delivery.deliveryId,
                      leaseToken: claimVal.delivery.leaseToken,
                      attempt: claimVal.delivery.attempt,
                      connectionId: payload.value.connectionId,
                      destinationUrl: payload.value.destinationUrl,
                      targetActive: payload.value.targetActive,
                      envelopes: payload.value.envelopes,
                      rawBody: built.rawBody,
                    },
                  };
                }
                default: {
                  const unhandled: never = claimVal;
                  return unhandled;
                }
              }
            },
          ),
        catch: (error) =>
          new StorageUnavailable({
            reason: redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
          }),
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapStorageFailure(result.error)),
        ),
      );
    },

    completeDelivery: (principal, input) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () =>
          completeDelivery(workerDb, principal, {
            deliveryId: input.deliveryId,
            leaseToken: input.leaseToken,
            outcome: toCompleteVerdict(input.verdict, input.retryDelayMs),
            startedAt: input.startedAt,
          }),
        catch: (error) =>
          new StorageUnavailable({
            reason: redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
          }),
      }).pipe(
        Effect.flatMap(
          (
            result,
          ): Effect.Effect<CompleteDeliveryOutcome, StorageUnavailable> => {
            if (!result.ok) {
              return Effect.fail(mapStorageFailure(result.error));
            }
            const value = result.value;
            switch (value.kind) {
              case "stale_lease":
              case "forbidden":
                return Effect.succeed({ kind: value.kind });
              case "ok":
                return Effect.succeed({
                  kind: "ok",
                  status: value.status,
                  nextAttemptAt: value.nextAttemptAt,
                });
              default: {
                const unhandled: never = value;
                return unhandled;
              }
            }
          },
        ),
      );
    },

    listDueOutbox: (limit) =>
      Effect.tryPromise({
        try: () => listDueOutboxForWorker(workerDb, limit),
        catch: (error) =>
          new StorageUnavailable({
            reason: redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
          }),
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapStorageFailure(result.error)),
        ),
      ),
  };
}

export function makeWorkerUnitOfWorkLayer(
  workerDb: RlsDb,
): Layer.Layer<WorkerUnitOfWork> {
  return Layer.succeed(WorkerUnitOfWork, makeWorkerUnitOfWorkService(workerDb));
}

export interface CreateWorkerRuntimeOptions {
  readonly cipher: SecretCipher;
  readonly sign: OutboundWebhookSigner;
  readonly deliver?: PinnedDeliveryTransport | undefined;
  readonly egressOptions?:
    (ResolveDestinationOptions & SendPinnedOptions) | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly random?: (() => number) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly cutoffMs?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export type WorkerProcessServices =
  | WorkerUnitOfWork
  | OutboundWebhookSender
  | DeliveryEnvironment
  | DeliveryService;

export function createWorkerLayer(
  workerDb: RlsDb,
  options: CreateWorkerRuntimeOptions,
): Layer.Layer<WorkerProcessServices> {
  const nowMs = options.nowMs ?? (() => Date.now());
  const random = options.random ?? (() => Math.random());
  const sleepFn =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, Math.max(0, ms));
      }));
  const envService: DeliveryEnvironmentService = {
    nowMs,
    random,
    sleep: (ms) => Effect.promise(() => sleepFn(ms)),
    defaultCutoffMs: options.cutoffMs ?? DELIVERY_CLAIM_CUTOFF_MS,
  };
  const senderAdapter = makeOutboundWebhookSender({
    cipher: options.cipher,
    sign: options.sign,
    deliver: options.deliver,
    egressOptions: options.egressOptions,
    nowMs,
    onWarning: options.onWarning,
  });

  const depsLayer = Layer.mergeAll(
    makeWorkerUnitOfWorkLayer(workerDb),
    Layer.succeed(OutboundWebhookSender, senderAdapter),
    Layer.succeed(DeliveryEnvironment, envService),
  );
  return Layer.provideMerge(DeliveryServiceLive, depsLayer);
}

export interface WorkerProcessRuntime {
  readonly runDeliveryJob: (
    raw: unknown,
    options?: ExecuteDeliveryOptions,
  ) => Promise<Result<DeliveryJobResult, DeliveryJobFailure>>;
  readonly runDeliverySweep: (
    options?: RunDeliverySweepOptions,
  ) => Promise<Result<DeliverySweepResult, StorageUnavailable>>;
  readonly dispose: () => Promise<void>;
}

export function createWorkerDb(
  connectionString: string,
  max: number = 4,
): RlsDb {
  return createRlsDb({ connectionString, max });
}

export function createWorkerRuntime(
  workerDb: RlsDb,
  options: CreateWorkerRuntimeOptions,
): WorkerProcessRuntime {
  const managed = ManagedRuntime.make(createWorkerLayer(workerDb, options));
  return {
    runDeliveryJob: async (
      raw: unknown,
      jobOptions?: ExecuteDeliveryOptions,
    ): Promise<Result<DeliveryJobResult, DeliveryJobFailure>> => {
      const program = decodeDeliveryJob(raw).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const service = yield* DeliveryService;
            return yield* service.deliver(command, jobOptions);
          }),
        ),
      );
      const exit = await managed.runPromiseExit(program);
      if (Exit.isSuccess(exit)) {
        return { ok: true, value: exit.value };
      }
      const failure = Cause.findFail(exit.cause);
      if (failure._tag === "Success") {
        return { ok: false, error: failure.success.error };
      }
      return {
        ok: false,
        error: new StorageUnavailable({
          reason: "worker delivery failed unexpectedly",
        }),
      };
    },
    runDeliverySweep: async (
      sweepOptions?: RunDeliverySweepOptions,
    ): Promise<Result<DeliverySweepResult, StorageUnavailable>> => {
      const effectiveSweepOptions: RunDeliverySweepOptions = {
        ...sweepOptions,
        onTargetError:
          sweepOptions?.onTargetError ??
          (options.onWarning !== undefined
            ? (target, error) => {
                options.onWarning?.(
                  `delivery sweep target ${target.outboxId} failed (${error._tag}): ${redactSecrets(error.reason)}`,
                );
              }
            : undefined),
      };
      const program = Effect.gen(function* () {
        const service = yield* DeliveryService;
        return yield* service.sweep(effectiveSweepOptions);
      });
      const exit = await managed.runPromiseExit(program);
      if (Exit.isSuccess(exit)) {
        return { ok: true, value: exit.value };
      }
      const failure = Cause.findFail(exit.cause);
      if (failure._tag === "Success") {
        return { ok: false, error: failure.success.error };
      }
      return {
        ok: false,
        error: new StorageUnavailable({
          reason: "worker delivery sweep failed unexpectedly",
        }),
      };
    },
    dispose: () => managed.dispose(),
  };
}
