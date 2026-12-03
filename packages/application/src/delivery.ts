import type { OutboxId, WorkerPrincipal, WorkspaceId } from "@nech/auth";
import type {
  DeliveryJobCommand,
  DeliveryJobFailure,
  DeliveryJobResult,
  Forbidden,
  OutboxUnavailable,
  StorageUnavailable,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";

export interface ScopedOutboxRecord {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
  readonly messageId: string;
  readonly conversationId: string;
  readonly sequence: bigint;
  readonly status: string;
}

export interface WorkerUnitOfWorkService {
  readonly authorizeWorker: (
    workspaceId: WorkspaceId,
    outboxId: OutboxId,
  ) => Effect.Effect<WorkerPrincipal, Forbidden | StorageUnavailable>;
  readonly loadScopedOutbox: (
    principal: WorkerPrincipal,
  ) => Effect.Effect<
    ScopedOutboxRecord,
    OutboxUnavailable | StorageUnavailable
  >;
}

export class WorkerUnitOfWork extends Context.Service<
  WorkerUnitOfWork,
  WorkerUnitOfWorkService
>()("@nech/application/WorkerUnitOfWork") {}

export function executeDeliveryJob(
  command: DeliveryJobCommand,
): Effect.Effect<DeliveryJobResult, DeliveryJobFailure, WorkerUnitOfWork> {
  return Effect.gen(function* () {
    const workerUow = yield* WorkerUnitOfWork;
    const principal = yield* workerUow.authorizeWorker(
      command.workspaceId,
      command.outboxId,
    );
    const record = yield* workerUow.loadScopedOutbox(principal);
    return {
      workspaceId: record.workspaceId,
      outboxId: record.outboxId,
      messageId: record.messageId,
      conversationId: record.conversationId,
      sequence: record.sequence.toString(),
      status: record.status,
    };
  });
}

export interface DeliveryServiceShape {
  readonly deliver: (
    command: DeliveryJobCommand,
  ) => Effect.Effect<DeliveryJobResult, DeliveryJobFailure>;
}

export class DeliveryService extends Context.Service<
  DeliveryService,
  DeliveryServiceShape
>()("@nech/application/DeliveryService") {}

export const DeliveryServiceLive: Layer.Layer<
  DeliveryService,
  never,
  WorkerUnitOfWork
> = Layer.effect(
  DeliveryService,
  Effect.gen(function* () {
    const workerUow = yield* WorkerUnitOfWork;
    return {
      deliver: (command) =>
        executeDeliveryJob(command).pipe(
          Effect.provideService(WorkerUnitOfWork, workerUow),
        ),
    };
  }),
);
