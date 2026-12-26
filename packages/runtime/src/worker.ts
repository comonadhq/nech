import { hasStorageForInTx } from "@nech/db";
import { UPLOAD_LIMITS } from "@nech/domain";
import type { DeliveryNotifier } from "./runtime";
import {
  releaseDueHeldWakes,
  sweepExpiredApprovals,
  type ApprovalSweepResult,
  type HeldWakeSweepResult,
} from "@nech/application";
import {
  authorizeWorkerApprovalExpiry,
  authorizeWorkerHeldWake,
} from "@nech/auth";
import {
  createPgApprovalLookupStore,
  createPgHeldWakeLookupStore,
  expireApprovalInTx,
  listDueApprovals,
  listDueHeldWakes,
  releaseHeldWakeInTx,
} from "@nech/db";
import {
  ArtefactObjectStore,
  ArtefactScanEnvironment,
  ArtefactScanService,
  ArtefactScanServiceLive,
  ArtefactScanUnitOfWork,
  DeliveryEnvironment,
  DeliveryService,
  DeliveryServiceLive,
  HandoffExportEnvironment,
  HandoffExportService,
  HandoffExportServiceLive,
  HandoffExportUnitOfWork,
  KnowledgeSweepEnvironment,
  KnowledgeSweepService,
  KnowledgeSweepServiceLive,
  KnowledgeSweepUnitOfWork,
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
  type HandoffExportEnvironmentService,
  type HandoffExportUnitOfWorkService,
  type KnowledgeSweepEnvironmentService,
  type KnowledgeSweepUnitOfWorkService,
  type MalwareScannerService,
  type RequestSweepEnvironmentService,
  type RequestSweepUnitOfWorkService,
  type RunArtefactSweepOptions,
  type RunDeliverySweepOptions,
  type RunHandoffExportSweepOptions,
  type RunKnowledgeSweepOptions,
  type RunRequestSweepOptions,
  type WorkerUnitOfWorkService,
} from "@nech/application";
import {
  authorizeWorkerArtefactScan,
  authorizeWorkerHandoffExport,
  authorizeWorkerKnowledgeExpiry,
  authorizeWorkerOutbox,
  authorizeWorkerRequest,
  isVerifiedPrincipal,
  parseArtefactVersionId,
  parseHandoffExportId,
  parseWorkspaceId,
  type AuthFailure,
  type Result,
  type SecretCipher,
} from "@nech/auth";
import {
  claimArtefactScan,
  claimDeliveryInTx,
  claimHandoffExport,
  completeArtefactScan,
  completeDelivery,
  completeHandoffExport,
  createPgArtefactScanLookupStore,
  createPgCredentialLookupStore,
  createPgHandoffExportLookupStore,
  createPgKnowledgeExpiryLookupStore,
  createPgRequestSweepLookupStore,
  createRlsDb,
  expandOutbox,
  expandAdapterOutbox,
  endDuePendingMessagesForWorker,
  expireKnowledgeRequest,
  expireRequest,
  listDueArtefactWorkForWorker,
  listDueHandoffExportsForWorker,
  listDueKnowledgeRequestsForWorker,
  listDueOutboxForWorker,
  listDueRequestLeasesForWorker,
  listDueRequestsForWorker,
  loadDeliveryPayloadInTx,
  loadHandoffExportContext,
  lookupQuarantinedBlobForPurge,
  markArtefactStorageDeleted,
  withRlsTransaction,
  type CompleteDeliveryVerdict,
  type RlsDb,
  type StorageFailure,
  type DbFailure,
} from "@nech/db";
import {
  ARTEFACT_SCAN_LEASE_SECONDS,
  ARTEFACT_SCAN_SWEEP_BUDGET_MS,
  ARTEFACT_SCAN_SWEEP_PAGE_SIZE,
  DELIVERY_CLAIM_CUTOFF_MS,
  DeliveryJobSchema,
  Forbidden,
  HANDOFF_EXPORT_LEASE_SECONDS,
  HANDOFF_EXPORT_SWEEP_BUDGET_MS,
  HANDOFF_EXPORT_SWEEP_PAGE_SIZE,
  InvalidInput,
  KNOWLEDGE_SWEEP_BUDGET_MS,
  KNOWLEDGE_SWEEP_PAGE_SIZE,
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
  type ExportHandoffZipInput,
  type ExportHandoffZipResult,
  type HandoffExportSweepResult,
  type KnowledgeSweepResult,
  type RequestSweepResult,
  type ScanArtefactVersionInput,
  type ScanArtefactVersionResult,
} from "@nech/domain";
import { Cause, Effect, Exit, Layer, ManagedRuntime, Schema } from "effect";
import {
  encodeDeliveryBody,
  buildDeliveryWebhookBody,
  buildPointerWakeWebhookBody,
  makeOutboundWebhookSender,
  type OutboundWebhookSigner,
  type PinnedDeliveryTransport,
} from "./delivery-sender";
import type { ResolveDestinationOptions, SendPinnedOptions } from "./egress";
import {
  expandAndDeliverMcpEventsForOutbox,
  runMcpEventsSweep,
  type McpEventsWorkerDeps,
} from "./mcp-events-worker";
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
    case "ContactInactive":
    case "RateLimited":
      return new Forbidden({ reason: "worker access denied" });
    case "AuthUnavailable":
      return new StorageUnavailable({ reason: redactSecrets(error.reason) });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapStorageFailure(error: DbFailure): StorageUnavailable {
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

let enqueueAdapter: WorkerUnitOfWorkService["enqueueAdapterDelivery"];
export function registerAdapterQueue(
  enqueue: NonNullable<WorkerUnitOfWorkService["enqueueAdapterDelivery"]>,
) {
  enqueueAdapter = enqueue;
}
export function makeWorkerUnitOfWorkService(
  workerDb: RlsDb,
  loadPayload = loadDeliveryPayloadInTx,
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

    ...(enqueueAdapter ? { enqueueAdapterDelivery: enqueueAdapter } : {}),
    expandAdapterOutbox: (principal) =>
      Effect.tryPromise({
        try: async () => {
          const result = await expandAdapterOutbox(workerDb, principal);
          if (result.ok === false) throw Error("adapter expansion failed");
          return result.value;
        },
        catch: () =>
          new StorageUnavailable({ reason: "adapter expansion failed" }),
      }),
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
                  const payload = await loadPayload(
                    tx,
                    claimVal.delivery.deliveryId,
                    claimVal.delivery.leaseToken,
                  );
                  if (!payload.ok) return payload;
                  if (payload.value === null) {
                    return { ok: true, value: { kind: "busy" } };
                  }
                  const loaded = payload.value;
                  let rawBody: string;
                  switch (loaded.mode) {
                    case "inactive":
                      return {
                        ok: true,
                        value: {
                          kind: "target_revoked",
                          deliveryId: claimVal.delivery.deliveryId,
                          leaseToken: claimVal.delivery.leaseToken,
                          attempt: claimVal.delivery.attempt,
                        },
                      };
                    case "pointer":
                      rawBody = buildPointerWakeWebhookBody(loaded.record);
                      break;
                    case "full": {
                      const built = buildDeliveryWebhookBody(
                        principal.workspaceId,
                        loaded.record,
                      );
                      if (!built.ok)
                        return {
                          ok: false,
                          error: {
                            _tag: "StorageUnavailable",
                            reason: built.reason,
                          },
                        };
                      rawBody = built.rawBody;
                      break;
                    }
                    default: {
                      const unhandled: never = loaded;
                      return unhandled;
                    }
                  }
                  return {
                    ok: true,
                    value: {
                      kind: "claimed",
                      deliveryId: claimVal.delivery.deliveryId,
                      leaseToken: claimVal.delivery.leaseToken,
                      attempt: claimVal.delivery.attempt,
                      connectionId: loaded.record.connectionId,
                      destinationUrl: loaded.record.destinationUrl,
                      targetActive: loaded.record.targetActive,
                      envelopes: loaded.record.envelopes,
                      transport: loaded.record.transport,
                      rawBody: encodeDeliveryBody(
                        loaded.record.transport,
                        loaded.record,
                        rawBody,
                      ),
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
  loadPayload = loadDeliveryPayloadInTx,
): Layer.Layer<WorkerUnitOfWork> {
  return Layer.succeed(
    WorkerUnitOfWork,
    makeWorkerUnitOfWorkService(workerDb, loadPayload),
  );
}

export interface CreateWorkerRuntimeOptions {
  readonly loadPayload?: typeof loadDeliveryPayloadInTx;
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
    makeWorkerUnitOfWorkLayer(workerDb, options.loadPayload),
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
  return createRlsDb({ connectionString, max, knownParameterTypes: false });
}

export function createWorkerRuntime(
  workerDb: RlsDb,
  options: CreateWorkerRuntimeOptions,
): WorkerProcessRuntime {
  const managed = ManagedRuntime.make(createWorkerLayer(workerDb, options));
  const mcpDeps: McpEventsWorkerDeps = {
    cipher: options.cipher,
    sign: options.sign,
    deliver: options.deliver,
    egressOptions: options.egressOptions,
    nowMs: options.nowMs,
    onWarning: options.onWarning,
  };
  return {
    runDeliveryJob: async (
      raw: unknown,
      jobOptions?: ExecuteDeliveryOptions,
    ): Promise<Result<DeliveryJobResult, DeliveryJobFailure>> => {
      const program = decodeDeliveryJob(raw).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const service = yield* DeliveryService;
            const value = yield* service.deliver(command, jobOptions);
            return { command, value };
          }),
        ),
      );
      const exit = await managed.runPromiseExit(program);
      if (Exit.isSuccess(exit)) {
        await expandAndDeliverMcpEventsForOutbox(
          workerDb,
          exit.value.command.workspaceId,
          exit.value.command.outboxId,
          mcpDeps,
        );
        return { ok: true, value: exit.value.value };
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
        await runMcpEventsSweep(workerDb, mcpDeps, {
          limit: sweepOptions?.limit,
        });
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

    listDueRequestLeases: (input) =>
      Effect.tryPromise({
        try: () =>
          listDueRequestLeasesForWorker(workerDb, {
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
  readonly missingObject?: "retry" | "fail";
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
    missingObject: options.missingObject ?? "retry",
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

const HandoffExportJobSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  handoffExportId: UuidStringSchema,
});

const handoffExportJobStandardSchema = Schema.toStandardSchemaV1(
  HandoffExportJobSchema,
  { parseOptions: { onExcessProperty: "error" } },
);

export function decodeHandoffExportJob(
  raw: unknown,
): Effect.Effect<ExportHandoffZipInput, InvalidInput> {
  return Effect.tryPromise({
    try: () =>
      Promise.resolve(
        handoffExportJobStandardSchema["~standard"].validate(raw),
      ),
    catch: () =>
      new InvalidInput({
        reason: "invalid handoff export job payload",
        issues: ["invalid handoff export job payload"],
      }),
  }).pipe(
    Effect.flatMap((validated) => {
      if ("issues" in validated && validated.issues !== undefined) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid handoff export job payload",
            issues: ["invalid handoff export job payload"],
          }),
        );
      }
      const ws = parseWorkspaceId(validated.value.workspaceId);
      const exp = parseHandoffExportId(validated.value.handoffExportId);
      if (!ws.ok || !exp.ok) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid handoff export job identifiers",
            issues: ["invalid handoff export job identifiers"],
          }),
        );
      }
      return Effect.succeed({
        workspaceId: ws.value,
        handoffExportId: exp.value,
      });
    }),
  );
}

export function makeHandoffExportUnitOfWorkService(
  workerDb: RlsDb,
  bytesInAllWorkspaces: number = UPLOAD_LIMITS.bytesInAllWorkspaces,
): HandoffExportUnitOfWorkService {
  const lookupStore = createPgHandoffExportLookupStore(workerDb);
  return {
    listDueExports: (input) =>
      Effect.tryPromise({
        try: () =>
          listDueHandoffExportsForWorker(workerDb, {
            before: input.before,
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

    authorizeWorkerHandoffExport: (workspaceId, handoffExportId) =>
      Effect.tryPromise({
        try: () =>
          authorizeWorkerHandoffExport(
            lookupStore,
            workspaceId,
            handoffExportId,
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

    claimHandoffExport: (principal, leaseSeconds) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => claimHandoffExport(workerDb, principal, leaseSeconds),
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

    loadHandoffExportContext: (principal, leaseToken) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => loadHandoffExportContext(workerDb, principal, leaseToken),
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

    hasStorageFor: (principal, bytes) =>
      Effect.promise(() =>
        withRlsTransaction(workerDb, principal, (tx) =>
          hasStorageForInTx(tx, bytes, bytesInAllWorkspaces),
        ),
      ).pipe(
        Effect.flatMap((result) => {
          if (result.ok) return Effect.succeed(true);
          return result.error._tag === "QuotaExceeded"
            ? Effect.succeed(false)
            : Effect.fail(
                new StorageUnavailable({ reason: "storage limit unavailable" }),
              );
        }),
      ),

    completeHandoffExport: (principal, command) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => completeHandoffExport(workerDb, principal, command),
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

export function makeHandoffExportUnitOfWorkLayer(
  workerDb: RlsDb,
): Layer.Layer<HandoffExportUnitOfWork> {
  return Layer.succeed(
    HandoffExportUnitOfWork,
    makeHandoffExportUnitOfWorkService(workerDb),
  );
}

export interface CreateHandoffExportRuntimeOptions {
  readonly objectStore: ArtefactObjectStoreClient;
  readonly nowMs?: (() => number) | undefined;
  readonly leaseSeconds?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export type HandoffExportProcessServices =
  | HandoffExportUnitOfWork
  | ArtefactObjectStore
  | HandoffExportEnvironment
  | HandoffExportService;

export function createHandoffExportLayer(
  workerDb: RlsDb,
  options: CreateHandoffExportRuntimeOptions,
): Layer.Layer<HandoffExportProcessServices> {
  const envService: HandoffExportEnvironmentService = {
    nowMs: options.nowMs ?? (() => Date.now()),
    leaseSeconds: options.leaseSeconds ?? HANDOFF_EXPORT_LEASE_SECONDS,
    defaultPageSize: options.pageSize ?? HANDOFF_EXPORT_SWEEP_PAGE_SIZE,
    defaultBudgetMs: options.budgetMs ?? HANDOFF_EXPORT_SWEEP_BUDGET_MS,
  };
  const depsLayer = Layer.mergeAll(
    makeHandoffExportUnitOfWorkLayer(workerDb),
    makeArtefactObjectStoreLayer(options.objectStore),
    Layer.succeed(HandoffExportEnvironment, envService),
  );
  return Layer.provideMerge(HandoffExportServiceLive, depsLayer);
}

export interface HandoffExportProcessRuntime {
  readonly runExportZip: (
    raw: unknown,
  ) => Promise<
    Result<ExportHandoffZipResult, InvalidInput | StorageUnavailable>
  >;
  readonly runExportSweep: (
    options?: RunHandoffExportSweepOptions,
  ) => Promise<Result<HandoffExportSweepResult, StorageUnavailable>>;
  readonly dispose: () => Promise<void>;
}

export function createHandoffExportRuntime(
  workerDb: RlsDb,
  options: CreateHandoffExportRuntimeOptions,
): HandoffExportProcessRuntime {
  const managed = ManagedRuntime.make(
    createHandoffExportLayer(workerDb, options),
  );
  return {
    runExportZip: async (
      raw: unknown,
    ): Promise<
      Result<ExportHandoffZipResult, InvalidInput | StorageUnavailable>
    > => {
      const program = decodeHandoffExportJob(raw).pipe(
        Effect.flatMap((input) =>
          Effect.gen(function* () {
            const service = yield* HandoffExportService;
            return yield* service.exportZip(input);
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
          reason: "handoff export job failed unexpectedly",
        }),
      };
    },
    runExportSweep: async (
      sweepOptions?: RunHandoffExportSweepOptions,
    ): Promise<Result<HandoffExportSweepResult, StorageUnavailable>> => {
      const effectiveOptions: RunHandoffExportSweepOptions = {
        ...sweepOptions,
        onTargetError:
          sweepOptions?.onTargetError ??
          (options.onWarning !== undefined
            ? (target, error) => {
                options.onWarning?.(
                  `handoff export sweep target ${target.handoffExportId} failed (${error._tag}): ${redactSecrets(error.reason)}`,
                );
              }
            : undefined),
      };
      const program = Effect.gen(function* () {
        const service = yield* HandoffExportService;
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
          reason: "handoff export sweep failed unexpectedly",
        }),
      };
    },
    dispose: () => managed.dispose(),
  };
}

export function makeKnowledgeSweepUnitOfWorkService(
  workerDb: RlsDb,
): KnowledgeSweepUnitOfWorkService {
  const lookupStore = createPgKnowledgeExpiryLookupStore(workerDb);
  return {
    listDueKnowledgeRequests: (input) =>
      Effect.tryPromise({
        try: () =>
          listDueKnowledgeRequestsForWorker(workerDb, {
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

    authorizeWorkerKnowledgeExpiry: (workspaceId, knowledgeRequestId) =>
      Effect.tryPromise({
        try: () =>
          authorizeWorkerKnowledgeExpiry(
            lookupStore,
            workspaceId,
            knowledgeRequestId,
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

    expireKnowledgeRequest: (principal, knowledgeRequestId) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () =>
          expireKnowledgeRequest(workerDb, principal, knowledgeRequestId),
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

    endDueMessages: (limit) =>
      Effect.tryPromise({
        try: () => endDuePendingMessagesForWorker(workerDb, limit),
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
            : Effect.fail(
                new StorageUnavailable({ reason: result.error._tag }),
              ),
        ),
      ),
  };
}

export function makeKnowledgeSweepUnitOfWorkLayer(
  workerDb: RlsDb,
): Layer.Layer<KnowledgeSweepUnitOfWork> {
  return Layer.succeed(
    KnowledgeSweepUnitOfWork,
    makeKnowledgeSweepUnitOfWorkService(workerDb),
  );
}

export interface CreateKnowledgeSweepRuntimeOptions {
  readonly nowMs?: (() => number) | undefined;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export type KnowledgeSweepProcessServices =
  KnowledgeSweepUnitOfWork | KnowledgeSweepEnvironment | KnowledgeSweepService;

export function createKnowledgeSweepLayer(
  workerDb: RlsDb,
  options?: CreateKnowledgeSweepRuntimeOptions,
): Layer.Layer<KnowledgeSweepProcessServices> {
  const envService: KnowledgeSweepEnvironmentService = {
    nowMs: options?.nowMs ?? (() => Date.now()),
    defaultPageSize: options?.pageSize ?? KNOWLEDGE_SWEEP_PAGE_SIZE,
    defaultBudgetMs: options?.budgetMs ?? KNOWLEDGE_SWEEP_BUDGET_MS,
  };
  const depsLayer = Layer.merge(
    makeKnowledgeSweepUnitOfWorkLayer(workerDb),
    Layer.succeed(KnowledgeSweepEnvironment, envService),
  );
  return Layer.provideMerge(KnowledgeSweepServiceLive, depsLayer);
}

export interface KnowledgeSweepProcessRuntime {
  readonly runKnowledgeSweep: (
    options?: RunKnowledgeSweepOptions,
  ) => Promise<Result<KnowledgeSweepResult, StorageUnavailable>>;
  readonly dispose: () => Promise<void>;
}

export function createKnowledgeSweepRuntime(
  workerDb: RlsDb,
  options?: CreateKnowledgeSweepRuntimeOptions,
): KnowledgeSweepProcessRuntime {
  const managed = ManagedRuntime.make(
    createKnowledgeSweepLayer(workerDb, options),
  );
  return {
    runKnowledgeSweep: async (
      sweepOptions?: RunKnowledgeSweepOptions,
    ): Promise<Result<KnowledgeSweepResult, StorageUnavailable>> => {
      const effectiveOptions: RunKnowledgeSweepOptions = {
        ...sweepOptions,
        onTargetError:
          sweepOptions?.onTargetError ??
          (options?.onWarning !== undefined
            ? (target, error) => {
                options.onWarning?.(
                  `knowledge expiry sweep target ${target.knowledgeRequestId} failed (${error._tag}): ${redactSecrets(error.reason)}`,
                );
              }
            : undefined),
      };
      const program = Effect.gen(function* () {
        const service = yield* KnowledgeSweepService;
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
          reason: "knowledge expiry sweep failed unexpectedly",
        }),
      };
    },
    dispose: () => managed.dispose(),
  };
}

export interface CreateHeldWakeReleaseRuntimeOptions {
  readonly deliveryNotifier: DeliveryNotifier;
  readonly nowMs?: (() => number) | undefined;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}
export interface HeldWakeReleaseProcessRuntime {
  readonly runHeldWakeRelease: () => Promise<
    Result<HeldWakeSweepResult, StorageUnavailable>
  >;
  readonly dispose: () => Promise<void>;
}
export function createHeldWakeReleaseRuntime(
  workerDb: RlsDb,
  options: CreateHeldWakeReleaseRuntimeOptions,
): HeldWakeReleaseProcessRuntime {
  const lookup = createPgHeldWakeLookupStore(workerDb);
  const managed = ManagedRuntime.make(Layer.empty);
  const unavailable = (error: unknown) =>
    new StorageUnavailable({
      reason: redactSecrets(
        error instanceof Error ? error.message : String(error),
      ),
    });
  const program = releaseDueHeldWakes({
    nowMs: options.nowMs ?? Date.now,
    pageSize: options.pageSize,
    budgetMs: options.budgetMs,
    onWarning: (message) =>
      (options.onWarning ?? console.warn)(redactSecrets(message)),
    listPage: (cursor) =>
      Effect.tryPromise({
        try: () => listDueHeldWakes(workerDb, cursor),
        catch: unavailable,
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapStorageFailure(result.error)),
        ),
      ),
    authorize: (target) =>
      Effect.tryPromise({
        try: () =>
          authorizeWorkerHeldWake(lookup, target.workspaceId, target.id),
        catch: unavailable,
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapWorkerAuthFailure(result.error)),
        ),
      ),
    release: (actor) =>
      Effect.tryPromise({
        try: () =>
          withRlsTransaction(workerDb, actor, (tx) =>
            releaseHeldWakeInTx(tx, actor.heldWakeId),
          ),
        catch: unavailable,
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(
                new StorageUnavailable({
                  reason: redactSecrets(result.error.reason),
                }),
              ),
        ),
      ),
    enqueue: (workspaceId, outboxId) =>
      Effect.tryPromise({
        try: () =>
          options.deliveryNotifier({
            workspaceId,
            outboxId,
            idempotencyKey: `outbox:${outboxId}`,
          }),
        catch: () =>
          new StorageUnavailable({
            reason: `delivery notification deferred to outbox sweep for ${outboxId}`,
          }),
      }),
  });
  return {
    runHeldWakeRelease: async () => {
      const exit = await managed.runPromiseExit(program);
      if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
      const failure = Cause.findFail(exit.cause);
      return {
        ok: false,
        error:
          failure._tag === "Success"
            ? failure.success.error
            : new StorageUnavailable({
                reason: "held wake release failed unexpectedly",
              }),
      };
    },
    dispose: () => managed.dispose(),
  };
}

export interface CreateApprovalSweepRuntimeOptions {
  readonly nowMs?: (() => number) | undefined;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}
export interface ApprovalSweepProcessRuntime {
  readonly runApprovalSweep: () => Promise<
    Result<ApprovalSweepResult, StorageUnavailable>
  >;
  readonly dispose: () => Promise<void>;
}
export function createApprovalSweepRuntime(
  workerDb: RlsDb,
  options: CreateApprovalSweepRuntimeOptions = {},
): ApprovalSweepProcessRuntime {
  const lookup = createPgApprovalLookupStore(workerDb);
  const managed = ManagedRuntime.make(Layer.empty);
  const unavailable = (error: unknown) =>
    new StorageUnavailable({
      reason: redactSecrets(
        error instanceof Error ? error.message : String(error),
      ),
    });
  const program = sweepExpiredApprovals({
    nowMs: options.nowMs ?? Date.now,
    pageSize: options.pageSize,
    budgetMs: options.budgetMs,
    onWarning: (message) =>
      (options.onWarning ?? console.warn)(redactSecrets(message)),
    listPage: (cursor) =>
      Effect.tryPromise({
        try: () => listDueApprovals(workerDb, cursor),
        catch: unavailable,
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapStorageFailure(result.error)),
        ),
      ),
    authorize: (target) =>
      Effect.tryPromise({
        try: () =>
          authorizeWorkerApprovalExpiry(lookup, target.workspaceId, target.id),
        catch: unavailable,
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapWorkerAuthFailure(result.error)),
        ),
      ),
    expire: (actor) =>
      Effect.tryPromise({
        try: () =>
          withRlsTransaction(workerDb, actor, (tx) =>
            expireApprovalInTx(tx, actor.approvalId),
          ),
        catch: unavailable,
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(
                new StorageUnavailable({
                  reason: redactSecrets(result.error.reason),
                }),
              ),
        ),
      ),
  });
  return {
    runApprovalSweep: async () => {
      const exit = await managed.runPromiseExit(program);
      if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
      const failure = Cause.findFail(exit.cause);
      return {
        ok: false,
        error:
          failure._tag === "Success"
            ? failure.success.error
            : new StorageUnavailable({
                reason: "approval expiry sweep failed unexpectedly",
              }),
      };
    },
    dispose: () => managed.dispose(),
  };
}
