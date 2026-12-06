import type { ParticipantPrincipal } from "@nech/auth";
import type {
  AppendFailure,
  LoadWorkspaceShellQuery,
  PostedMessage,
  SendFailure,
  SendMessage,
  StorageUnavailable,
  Unauthenticated,
  WorkspaceShellLoadFailure,
  WorkspaceShellSnapshot,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";

export interface ParticipantInvocationService {
  readonly currentPrincipal: Effect.Effect<
    ParticipantPrincipal,
    Unauthenticated
  >;
}

export class ParticipantInvocation extends Context.Service<
  ParticipantInvocation,
  ParticipantInvocationService
>()("@nech/application/ParticipantInvocation") {}

export interface MessageTransactionScope {
  readonly appendMessage: (
    command: SendMessage,
  ) => Effect.Effect<PostedMessage, AppendFailure | StorageUnavailable>;
  readonly loadWorkspaceShell: (
    query: LoadWorkspaceShellQuery,
  ) => Effect.Effect<WorkspaceShellSnapshot, WorkspaceShellLoadFailure>;
}

export interface UnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (scope: MessageTransactionScope) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class UnitOfWork extends Context.Service<
  UnitOfWork,
  UnitOfWorkService
>()("@nech/application/UnitOfWork") {}

export function sendMessage(
  command: SendMessage,
): Effect.Effect<
  PostedMessage,
  SendFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.appendMessage(command),
    );
  });
}

export function loadWorkspaceShell(
  query: LoadWorkspaceShellQuery,
): Effect.Effect<
  WorkspaceShellSnapshot,
  Unauthenticated | WorkspaceShellLoadFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.loadWorkspaceShell(query),
    );
  });
}

export interface MessagingServiceShape {
  readonly send: (
    command: SendMessage,
  ) => Effect.Effect<PostedMessage, SendFailure, ParticipantInvocation>;
  readonly loadShell: (
    query: LoadWorkspaceShellQuery,
  ) => Effect.Effect<
    WorkspaceShellSnapshot,
    Unauthenticated | WorkspaceShellLoadFailure,
    ParticipantInvocation
  >;
}

export class MessagingService extends Context.Service<
  MessagingService,
  MessagingServiceShape
>()("@nech/application/MessagingService") {}

export const MessagingServiceLive: Layer.Layer<
  MessagingService,
  never,
  UnitOfWork
> = Layer.effect(
  MessagingService,
  Effect.gen(function* () {
    const unitOfWork = yield* UnitOfWork;
    return {
      send: (command) =>
        sendMessage(command).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      loadShell: (query) =>
        loadWorkspaceShell(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
    };
  }),
);
