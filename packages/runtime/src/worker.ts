import {
  DeliveryService,
  DeliveryServiceLive,
  WorkerUnitOfWork,
  type ScopedOutboxRecord,
  type WorkerUnitOfWorkService,
} from "@nech/application";
import {
  authorizeWorkerOutbox,
  isVerifiedPrincipal,
  type AuthFailure,
  type Result,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  loadOutboxForWorker,
  type DeliveryLoadFailure,
  type RlsDb,
} from "@nech/db";
import {
  DeliveryJobSchema,
  Forbidden,
  InvalidInput,
  OutboxUnavailable,
  parseDeliveryJobCommand,
  StorageUnavailable,
  type DeliveryJobCommand,
  type DeliveryJobFailure,
  type DeliveryJobResult,
} from "@nech/domain";
import { Cause, Effect, Exit, Layer, ManagedRuntime, Schema } from "effect";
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

function mapDeliveryLoadFailure(
  error: DeliveryLoadFailure,
): OutboxUnavailable | StorageUnavailable {
  switch (error._tag) {
    case "OutboxUnavailable":
      return new OutboxUnavailable({ reason: redactSecrets(error.reason) });
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: redactSecrets(error.reason) });
    default: {
      const unhandled: never = error;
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

    loadScopedOutbox: (principal) => {
      if (!isVerifiedPrincipal(principal)) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "unverified worker principal rejected at runtime boundary",
          }),
        );
      }
      return Effect.tryPromise({
        try: () => loadOutboxForWorker(workerDb, principal),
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
          ): Effect.Effect<
            ScopedOutboxRecord,
            OutboxUnavailable | StorageUnavailable
          > =>
            result.ok
              ? Effect.succeed({
                  workspaceId: principal.workspaceId,
                  outboxId: result.value.outboxId,
                  messageId: result.value.messageId,
                  conversationId: result.value.conversationId,
                  sequence: result.value.sequence,
                  status: result.value.status,
                })
              : Effect.fail(mapDeliveryLoadFailure(result.error)),
        ),
      );
    },
  };
}

export function makeWorkerUnitOfWorkLayer(
  workerDb: RlsDb,
): Layer.Layer<WorkerUnitOfWork> {
  return Layer.succeed(WorkerUnitOfWork, makeWorkerUnitOfWorkService(workerDb));
}

export type WorkerProcessServices = WorkerUnitOfWork | DeliveryService;

export function createWorkerLayer(
  workerDb: RlsDb,
): Layer.Layer<WorkerProcessServices> {
  return Layer.provideMerge(
    DeliveryServiceLive,
    makeWorkerUnitOfWorkLayer(workerDb),
  );
}

export interface WorkerProcessRuntime {
  readonly runDeliveryJob: (
    raw: unknown,
  ) => Promise<Result<DeliveryJobResult, DeliveryJobFailure>>;
  readonly dispose: () => Promise<void>;
}

export function createWorkerDb(
  connectionString: string,
  max: number = 4,
): RlsDb {
  return createRlsDb({ connectionString, max });
}

export function createWorkerRuntime(workerDb: RlsDb): WorkerProcessRuntime {
  const managed = ManagedRuntime.make(createWorkerLayer(workerDb));
  return {
    runDeliveryJob: async (
      raw: unknown,
    ): Promise<Result<DeliveryJobResult, DeliveryJobFailure>> => {
      const program = decodeDeliveryJob(raw).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const service = yield* DeliveryService;
            return yield* service.deliver(command);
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
    dispose: () => managed.dispose(),
  };
}
