import {
  authorizeWorkerOutbox,
  isVerifiedPrincipal,
  parseOutboxId,
  parseWorkspaceId,
  type AuthFailure,
  type OutboxId,
  type WorkerPrincipal,
  type WorkspaceId,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  loadOutboxForWorker,
  type DeliveryLoadFailure,
  type PendingDeliveryRecord,
  type RlsDb,
} from "@nech/db";
import {
  Forbidden,
  InvalidInput,
  StorageUnavailable,
  UuidStringSchema,
} from "@nech/domain";
import { redactSecrets } from "@nech/runtime";
import { task } from "@trigger.dev/sdk";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  ManagedRuntime,
  Schema,
} from "effect";

export const DeliveryJobSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  outboxId: UuidStringSchema,
});

export type DeliveryJobInput = Schema.Schema.Type<typeof DeliveryJobSchema>;

export interface DeliveryJobCommand {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
}

export interface DeliveryJobResult {
  readonly workspaceId: string;
  readonly outboxId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly sequence: string;
  readonly status: string;
}

export class OutboxUnavailable extends Data.TaggedError("OutboxUnavailable")<{
  readonly reason: string;
}> {}

export type DeliveryJobFailure =
  InvalidInput | Forbidden | OutboxUnavailable | StorageUnavailable;

export interface WorkerInvocationService {
  readonly currentWorkerPrincipal: Effect.Effect<WorkerPrincipal, Forbidden>;
}

export class WorkerInvocation extends Context.Service<
  WorkerInvocation,
  WorkerInvocationService
>()("@nech/worker/WorkerInvocation") {}

export interface WorkerAuthorityService {
  readonly authorizeDeliveryJob: (
    workspaceId: WorkspaceId,
    outboxId: OutboxId,
  ) => Effect.Effect<WorkerPrincipal, Forbidden | StorageUnavailable>;
  readonly loadOutbox: (
    principal: WorkerPrincipal,
  ) => Effect.Effect<
    PendingDeliveryRecord,
    OutboxUnavailable | StorageUnavailable
  >;
}

export class WorkerAuthority extends Context.Service<
  WorkerAuthority,
  WorkerAuthorityService
>()("@nech/worker/WorkerAuthority") {}

const deliveryJobStandardSchema = Schema.toStandardSchemaV1(DeliveryJobSchema, {
  parseOptions: { onExcessProperty: "error" },
});

export function decodeDeliveryJob(
  raw: unknown,
): Effect.Effect<DeliveryJobCommand, InvalidInput> {
  return Effect.promise(async () =>
    deliveryJobStandardSchema["~standard"].validate(raw),
  ).pipe(
    Effect.flatMap((validated) => {
      if (validated.issues !== undefined) {
        const sanitized = validated.issues.map((issue) =>
          issue.message === "Expected no excess property"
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
      const parsedWorkspace = parseWorkspaceId(validated.value.workspaceId);
      const parsedOutbox = parseOutboxId(validated.value.outboxId);
      if (!parsedWorkspace.ok || !parsedOutbox.ok) {
        return Effect.fail(
          new InvalidInput({
            reason: "invalid DeliveryJob identifiers",
            issues: ["invalid DeliveryJob identifiers"],
          }),
        );
      }
      return Effect.succeed({
        workspaceId: parsedWorkspace.value,
        outboxId: parsedOutbox.value,
      });
    }),
  );
}

export function makeWorkerInvocation(
  principal: WorkerPrincipal,
): WorkerInvocationService {
  return {
    currentWorkerPrincipal: Effect.suspend(() =>
      isVerifiedPrincipal(principal)
        ? Effect.succeed(principal)
        : Effect.fail(
            new Forbidden({
              reason: "unverified worker principal rejected",
            }),
          ),
    ),
  };
}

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

export function makeWorkerAuthorityLayer(
  workerDb: RlsDb,
): Layer.Layer<WorkerAuthority> {
  const lookupStore = createPgCredentialLookupStore(workerDb);
  return Layer.succeed(WorkerAuthority, {
    authorizeDeliveryJob: (workspaceId, outboxId) =>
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

    loadOutbox: (principal) =>
      Effect.tryPromise({
        try: () => loadOutboxForWorker(workerDb, principal),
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
            : Effect.fail(mapDeliveryLoadFailure(result.error)),
        ),
      ),
  });
}

export function executeDeliveryJob(
  raw: unknown,
): Effect.Effect<DeliveryJobResult, DeliveryJobFailure, WorkerAuthority> {
  return Effect.gen(function* () {
    const command = yield* decodeDeliveryJob(raw);
    const authority = yield* WorkerAuthority;
    const principal = yield* authority.authorizeDeliveryJob(
      command.workspaceId,
      command.outboxId,
    );

    const record = yield* Effect.gen(function* () {
      const invocation = yield* WorkerInvocation;
      const verified = yield* invocation.currentWorkerPrincipal;
      return yield* authority.loadOutbox(verified);
    }).pipe(
      Effect.provideService(WorkerInvocation, makeWorkerInvocation(principal)),
    );

    return {
      workspaceId: principal.workspaceId,
      outboxId: record.outboxId,
      messageId: record.messageId,
      conversationId: record.conversationId,
      sequence: record.sequence.toString(),
      status: record.status,
    };
  });
}

export interface WorkerProcessRuntime {
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, WorkerAuthority>,
  ) => Promise<Exit.Exit<A, E>>;
  readonly runDeliveryJob: (
    raw: unknown,
  ) => Promise<Exit.Exit<DeliveryJobResult, DeliveryJobFailure>>;
  readonly dispose: () => Promise<void>;
}

export function createWorkerDb(
  connectionString: string,
  max: number = 4,
): RlsDb {
  return createRlsDb({ connectionString, max });
}

export function createWorkerRuntime(workerDb: RlsDb): WorkerProcessRuntime {
  const managed = ManagedRuntime.make(makeWorkerAuthorityLayer(workerDb));
  return {
    run: (effect) => managed.runPromiseExit(effect),
    runDeliveryJob: (raw) => managed.runPromiseExit(executeDeliveryJob(raw)),
    dispose: () => managed.dispose(),
  };
}

let sharedTaskRuntime: WorkerProcessRuntime | undefined;

function getOrCreateTaskRuntime(): WorkerProcessRuntime {
  if (sharedTaskRuntime !== undefined) {
    return sharedTaskRuntime;
  }
  const workerDbUrl = process.env.WORKER_DATABASE_URL;
  if (workerDbUrl === undefined || workerDbUrl.trim() === "") {
    throw new Error(
      "WORKER_DATABASE_URL is required for apps/worker (nech_worker_runtime)",
    );
  }
  const db = createRlsDb({ connectionString: workerDbUrl, max: 4 });
  sharedTaskRuntime = createWorkerRuntime(db);
  return sharedTaskRuntime;
}

export const deliverMessageTask = task({
  id: "deliver-message",
  run: async (payload: DeliveryJobInput): Promise<DeliveryJobResult> => {
    const runtime = getOrCreateTaskRuntime();
    const exit = await runtime.runDeliveryJob(payload);
    if (Exit.isSuccess(exit)) {
      return exit.value;
    }
    const failure = Cause.findFail(exit.cause);
    if (failure._tag === "Success") {
      throw new Error(
        `${failure.success.error._tag}: ${redactSecrets(failure.success.error.reason)}`,
      );
    }
    throw new Error("DeliveryJob failed unexpectedly");
  },
});
