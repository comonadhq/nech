import {
  ArtefactObjectStore,
  ArtefactScanEnvironment,
  ArtefactScanService,
  ArtefactScanServiceLive,
  ArtefactScanUnitOfWork,
  DeliveryEnvironment,
  DeliveryService,
  DeliveryServiceLive,
  LocalMalwareScannerLive,
  MalwareScanner,
  OutboundWebhookSender,
  RequestSweepEnvironment,
  RequestSweepService,
  RequestSweepServiceLive,
  RequestSweepUnitOfWork,
  WorkerUnitOfWork,
  type ArtefactScanEnvironmentService,
  type ArtefactScanUnitOfWorkService,
  type ClaimedDeliveryWork,
  type CompleteDeliveryOutcome,
  type DeliveryEnvironmentService,
  type ExecuteDeliveryOptions,
  type ExpandOutboxOutcome,
  type MalwareScannerService,
  type RequestSweepEnvironmentService,
  type RequestSweepUnitOfWorkService,
  type RunArtefactSweepOptions,
  type RunDeliverySweepOptions,
  type RunRequestSweepOptions,
  type WorkerUnitOfWorkService,
} from "@nech/application";
import {
  authorizeWorkerArtefactScan,
  authorizeWorkerOutbox,
  authorizeWorkerRequest,
  isVerifiedPrincipal,
  parseArtefactVersionId,
  parseWorkspaceId,
  type AuthFailure,
  type Result,
  type SecretCipher,
} from "@nech/auth";
import {
  claimArtefactScan,
  claimDeliveryInTx,
  completeArtefactScan,
  completeDelivery,
  createPgArtefactScanLookupStore,
  createPgCredentialLookupStore,
  createPgRequestSweepLookupStore,
  createRlsDb,
  expandOutbox,
  expireRequest,
  listDueArtefactWorkForWorker,
  listDueOutboxForWorker,
  listDueRequestsForWorker,
  loadDeliveryPayloadInTx,
  lookupQuarantinedBlobForPurge,
  markArtefactStorageDeleted,
  withRlsTransaction,
  type CompleteDeliveryVerdict,
  type RlsDb,
  type StorageFailure,
} from "@nech/db";
import {
  ARTEFACT_SCAN_LEASE_SECONDS,
  ARTEFACT_SCAN_SWEEP_BUDGET_MS,
  ARTEFACT_SCAN_SWEEP_PAGE_SIZE,
  DELIVERY_CLAIM_CUTOFF_MS,
  DeliveryJobSchema,
  Forbidden,
  InvalidInput,
  parseDeliveryJobCommand,
  REQUEST_SWEEP_BUDGET_MS,
  REQUEST_SWEEP_PAGE_SIZE,
  StorageUnavailable,
  UuidStringSchema,
  type ArtefactSweepResult,
  type AttemptVerdict,
  type DeliveryJobCommand,
  type DeliveryJobFailure,
  type DeliveryJobResult,
  type DeliverySweepResult,
  type RequestSweepResult,
  type ScanArtefactVersionInput,
  type ScanArtefactVersionResult,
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
import { makeArtefactObjectStoreLayer } from "./rls";
import type { ArtefactObjectStoreClient } from "./storage-client";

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

export function makeRequestSweepUnitOfWorkService(
  workerDb: RlsDb,
): RequestSweepUnitOfWorkService {
  const lookupStore = createPgRequestSweepLookupStore(workerDb);
  return {
    listDueRequests: (input) =>
      Effect.tryPromise({
        try: () =>
          listDueRequestsForWorker(workerDb, {
            afterExpiresAt: input.afterExpiresAt,
            afterId: input.afterId,
            limit: input.limit,
          }),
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

    authorizeWorkerRequest: (workspaceId, requestId) =>
      Effect.tryPromise({
        try: () => authorizeWorkerRequest(lookupStore, workspaceId, requestId),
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

    expireRequest: (principal, requestId) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => expireRequest(workerDb, principal, requestId),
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
  };
}

export function makeRequestSweepUnitOfWorkLayer(
  workerDb: RlsDb,
): Layer.Layer<RequestSweepUnitOfWork> {
  return Layer.succeed(
    RequestSweepUnitOfWork,
    makeRequestSweepUnitOfWorkService(workerDb),
  );
}

export interface CreateRequestSweepRuntimeOptions {
  readonly nowMs?: (() => number) | undefined;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export type RequestSweepProcessServices =
  RequestSweepUnitOfWork | RequestSweepEnvironment | RequestSweepService;

export function createRequestSweepLayer(
  workerDb: RlsDb,
  options?: CreateRequestSweepRuntimeOptions,
): Layer.Layer<RequestSweepProcessServices> {
  const envService: RequestSweepEnvironmentService = {
    nowMs: options?.nowMs ?? (() => Date.now()),
    defaultPageSize: options?.pageSize ?? REQUEST_SWEEP_PAGE_SIZE,
    defaultBudgetMs: options?.budgetMs ?? REQUEST_SWEEP_BUDGET_MS,
  };
  const depsLayer = Layer.merge(
    makeRequestSweepUnitOfWorkLayer(workerDb),
    Layer.succeed(RequestSweepEnvironment, envService),
  );
  return Layer.provideMerge(RequestSweepServiceLive, depsLayer);
}

export interface RequestSweepProcessRuntime {
  readonly runRequestSweep: (
    options?: RunRequestSweepOptions,
  ) => Promise<Result<RequestSweepResult, StorageUnavailable>>;
  readonly dispose: () => Promise<void>;
}

export function createRequestSweepRuntime(
  workerDb: RlsDb,
  options?: CreateRequestSweepRuntimeOptions,
): RequestSweepProcessRuntime {
  const managed = ManagedRuntime.make(
    createRequestSweepLayer(workerDb, options),
  );
  return {
    runRequestSweep: async (
      sweepOptions?: RunRequestSweepOptions,
    ): Promise<Result<RequestSweepResult, StorageUnavailable>> => {
      const effectiveOptions: RunRequestSweepOptions = {
        ...sweepOptions,
        onTargetError:
          sweepOptions?.onTargetError ??
          (options?.onWarning !== undefined
            ? (target, error) => {
                options.onWarning?.(
                  `request expiry sweep target ${target.requestId} failed (${error._tag}): ${redactSecrets(error.reason)}`,
                );
              }
            : undefined),
      };
      const program = Effect.gen(function* () {
        const service = yield* RequestSweepService;
        return yield* service.sweep(effectiveOptions);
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
          reason: "request expiry sweep failed unexpectedly",
        }),
      };
    },
    dispose: () => managed.dispose(),
  };
}

const ArtefactScanJobSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  artefactVersionId: UuidStringSchema,
});

const artefactScanJobStandardSchema = Schema.toStandardSchemaV1(
  ArtefactScanJobSchema,
  { parseOptions: { onExcessProperty: "error" } },
);

export function decodeArtefactScanJob(
  raw: unknown,
): Effect.Effect<ScanArtefactVersionInput, InvalidInput> {
  return Effect.tryPromise({
    try: () =>
      Promise.resolve(artefactScanJobStandardSchema["~standard"].validate(raw)),
    catch: () =>
      new InvalidInput({
        reason: "invalid artefact scan job payload",
        issues: ["invalid artefact scan job payload"],
      }),
  }).pipe(
    Effect.flatMap((validated) => {
      if ("issues" in validated && validated.issues !== undefined) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid artefact scan job payload",
            issues: ["invalid artefact scan job payload"],
          }),
        );
      }
      const ws = parseWorkspaceId(validated.value.workspaceId);
      const ver = parseArtefactVersionId(validated.value.artefactVersionId);
      if (!ws.ok || !ver.ok) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid artefact scan job identifiers",
            issues: ["invalid artefact scan job identifiers"],
          }),
        );
      }
      return Effect.succeed({
        workspaceId: ws.value,
        artefactVersionId: ver.value,
      });
    }),
  );
}

export function makeArtefactScanUnitOfWorkService(
  workerDb: RlsDb,
): ArtefactScanUnitOfWorkService {
  const lookupStore = createPgArtefactScanLookupStore(workerDb);
  return {
    listDueWork: (input) =>
      Effect.tryPromise({
        try: () =>
          listDueArtefactWorkForWorker(workerDb, {
            afterDueAt: input.afterDueAt,
            afterId: input.afterId,
            limit: input.limit,
          }),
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

    authorizeWorkerArtefactScan: (workspaceId, artefactVersionId) =>
      Effect.tryPromise({
        try: () =>
          authorizeWorkerArtefactScan(
            lookupStore,
            workspaceId,
            artefactVersionId,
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
            : Effect.fail(mapWorkerAuthFailure(result.error)),
        ),
      ),

    claimArtefactScan: (principal, leaseSeconds) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => claimArtefactScan(workerDb, principal, leaseSeconds),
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

    completeArtefactScan: (principal, command) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => completeArtefactScan(workerDb, principal, command),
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

    lookupQuarantinedBlobForPurge: (principal) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => lookupQuarantinedBlobForPurge(workerDb, principal),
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

    markArtefactStorageDeleted: (principal) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => markArtefactStorageDeleted(workerDb, principal),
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
  };
}

export function makeArtefactScanUnitOfWorkLayer(
  workerDb: RlsDb,
): Layer.Layer<ArtefactScanUnitOfWork> {
  return Layer.succeed(
    ArtefactScanUnitOfWork,
    makeArtefactScanUnitOfWorkService(workerDb),
  );
}

export interface CreateArtefactScanRuntimeOptions {
  readonly objectStore: ArtefactObjectStoreClient;
  readonly scanner?: MalwareScannerService | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly leaseSeconds?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export type ArtefactScanProcessServices =
  | ArtefactScanUnitOfWork
  | ArtefactObjectStore
  | MalwareScanner
  | ArtefactScanEnvironment
  | ArtefactScanService;

export function createArtefactScanLayer(
  workerDb: RlsDb,
  options: CreateArtefactScanRuntimeOptions,
): Layer.Layer<ArtefactScanProcessServices> {
  const envService: ArtefactScanEnvironmentService = {
    nowMs: options.nowMs ?? (() => Date.now()),
    leaseSeconds: options.leaseSeconds ?? ARTEFACT_SCAN_LEASE_SECONDS,
    defaultPageSize: options.pageSize ?? ARTEFACT_SCAN_SWEEP_PAGE_SIZE,
    defaultBudgetMs: options.budgetMs ?? ARTEFACT_SCAN_SWEEP_BUDGET_MS,
  };
  const scannerLayer =
    options.scanner !== undefined
      ? Layer.succeed(MalwareScanner, options.scanner)
      : LocalMalwareScannerLive;
  const depsLayer = Layer.mergeAll(
    makeArtefactScanUnitOfWorkLayer(workerDb),
    makeArtefactObjectStoreLayer(options.objectStore),
    scannerLayer,
    Layer.succeed(ArtefactScanEnvironment, envService),
  );
  return Layer.provideMerge(ArtefactScanServiceLive, depsLayer);
}

export interface ArtefactScanProcessRuntime {
  readonly runScanVersion: (
    raw: unknown,
  ) => Promise<
    Result<ScanArtefactVersionResult, InvalidInput | StorageUnavailable>
  >;
  readonly runArtefactSweep: (
    options?: RunArtefactSweepOptions,
  ) => Promise<Result<ArtefactSweepResult, StorageUnavailable>>;
  readonly dispose: () => Promise<void>;
}

export function createArtefactScanRuntime(
  workerDb: RlsDb,
  options: CreateArtefactScanRuntimeOptions,
): ArtefactScanProcessRuntime {
  const managed = ManagedRuntime.make(
    createArtefactScanLayer(workerDb, options),
  );
  return {
    runScanVersion: async (
      raw: unknown,
    ): Promise<
      Result<ScanArtefactVersionResult, InvalidInput | StorageUnavailable>
    > => {
      const program = decodeArtefactScanJob(raw).pipe(
        Effect.flatMap((input) =>
          Effect.gen(function* () {
            const service = yield* ArtefactScanService;
            return yield* service.scanVersion(input);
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
          reason: "artefact scan job failed unexpectedly",
        }),
      };
    },
    runArtefactSweep: async (
      sweepOptions?: RunArtefactSweepOptions,
    ): Promise<Result<ArtefactSweepResult, StorageUnavailable>> => {
      const effectiveOptions: RunArtefactSweepOptions = {
        ...sweepOptions,
        onTargetError:
          sweepOptions?.onTargetError ??
          (options.onWarning !== undefined
            ? (target, error) => {
                options.onWarning?.(
                  `artefact sweep target ${target.artefactVersionId} failed (${error._tag}): ${redactSecrets(error.reason)}`,
                );
              }
            : undefined),
      };
      const program = Effect.gen(function* () {
        const service = yield* ArtefactScanService;
        return yield* service.sweep(effectiveOptions);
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
          reason: "artefact scan sweep failed unexpectedly",
        }),
      };
    },
    dispose: () => managed.dispose(),
  };
}
