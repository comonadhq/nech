import {
  UnitOfWork,
  type MessageTransactionScope,
  type UnitOfWorkService,
} from "@nech/application";
import type { ParticipantPrincipal } from "@nech/auth";
import {
  appendMessageInTx,
  loadWorkspaceShellInTx,
  withRlsTransaction,
  type AppendFailure as DbAppendFailure,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
  type WorkspaceShellLoadFailure as DbShellLoadFailure,
} from "@nech/db";
import {
  ConversationUnavailable,
  Forbidden,
  IdempotencyConflict,
  StorageUnavailable,
  type AppendFailure,
  type LoadWorkspaceShellQuery,
  type PostedMessage,
  type SendMessage,
  type WorkspaceShellLoadFailure,
  type WorkspaceShellSnapshot,
} from "@nech/domain";
import { Effect, Exit, Fiber, Layer } from "effect";

function mapDbFailure(
  error: DbAppendFailure | StorageFailure,
): AppendFailure | StorageUnavailable {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapShellDbFailure(
  error: DbShellLoadFailure | StorageFailure,
): WorkspaceShellLoadFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createMessageTransactionScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): MessageTransactionScope {
  return {
    appendMessage: (
      command: SendMessage,
    ): Effect.Effect<PostedMessage, AppendFailure | StorageUnavailable> =>
      Effect.uninterruptible(
        Effect.tryPromise({
          try: () =>
            appendMessageInTx(rlsTx, principal, {
              conversationId: command.conversationId,
              idempotencyKey: command.idempotencyKey,
              blocks: command.blocks,
              ...(command.webhookEvent !== undefined
                ? { webhookEvent: command.webhookEvent }
                : {}),
            }),
          catch: (error) =>
            new StorageUnavailable({ reason: errorMessage(error) }),
        }),
      ).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapDbFailure(result.error)),
        ),
      ),

    loadWorkspaceShell: (
      query: LoadWorkspaceShellQuery,
    ): Effect.Effect<WorkspaceShellSnapshot, WorkspaceShellLoadFailure> =>
      Effect.uninterruptible(
        Effect.tryPromise({
          try: () =>
            loadWorkspaceShellInTx(rlsTx, principal, {
              ...(query.channelSlug !== undefined
                ? { channelSlug: query.channelSlug }
                : {}),
              messageLimit: query.messageLimit,
            }),
          catch: (error) =>
            new StorageUnavailable({ reason: errorMessage(error) }),
        }),
      ).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(mapShellDbFailure(result.error)),
        ),
      ),
  };
}

export function makeUnitOfWorkService(rlsDb: RlsDb): UnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (scope: MessageTransactionScope) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const scope = createMessageTransactionScope(rlsTx, principal);
              const childFiber = runForkWith(run(scope));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(
                Effect.fail(
                  new StorageUnavailable({ reason: result.error.reason }),
                ),
              );
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeUnitOfWorkLayer(rlsDb: RlsDb): Layer.Layer<UnitOfWork> {
  return Layer.succeed(UnitOfWork, makeUnitOfWorkService(rlsDb));
}
