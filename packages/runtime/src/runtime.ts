import {
  MessagingService,
  MessagingServiceLive,
  ParticipantInvocation,
  UnitOfWork,
  type ParticipantInvocationService,
} from "@nech/application";
import {
  isVerifiedPrincipal,
  type ParticipantPrincipal,
  type Result,
} from "@nech/auth";
import type { RlsDb } from "@nech/db";
import {
  StorageUnavailable,
  Unauthenticated,
  type LoadWorkspaceShellFailure,
  type PostMessageFailure,
  type SendMessage,
  type SendMessageResponse,
  type WebhookEventClaim,
  type WorkspaceShellResponse,
} from "@nech/domain";
import { Cause, Effect, Exit, Fiber, Layer, ManagedRuntime } from "effect";
import {
  decodeSend,
  decodeWorkspaceShellInput,
  encodePosted,
  encodeWorkspaceShell,
} from "./contracts";
import { makeUnitOfWorkLayer } from "./rls";

export { ParticipantInvocation, type ParticipantInvocationService };

export function makeParticipantInvocation(
  principal: ParticipantPrincipal,
): ParticipantInvocationService {
  return {
    currentPrincipal: Effect.suspend(() =>
      isVerifiedPrincipal(principal)
        ? Effect.succeed(principal)
        : Effect.fail(
            new Unauthenticated({
              reason: "unverified principal rejected at runtime boundary",
            }),
          ),
    ),
  };
}

export const currentPrincipal: Effect.Effect<
  ParticipantPrincipal,
  Unauthenticated,
  ParticipantInvocation
> = Effect.gen(function* () {
  const invocation = yield* ParticipantInvocation;
  return yield* invocation.currentPrincipal;
});

export type ProcessRuntimeServices = UnitOfWork | MessagingService;

export function createProcessLayer(
  unitOfWorkLayer: Layer.Layer<UnitOfWork>,
): Layer.Layer<ProcessRuntimeServices> {
  return Layer.provideMerge(MessagingServiceLive, unitOfWorkLayer);
}

export function createRlsProcessLayer(
  rlsDb: RlsDb,
): Layer.Layer<ProcessRuntimeServices> {
  return createProcessLayer(makeUnitOfWorkLayer(rlsDb));
}

export interface RunInvocationOptions {
  readonly signal?: AbortSignal | undefined;
}

export interface RunPostMessageOptions extends RunInvocationOptions {
  readonly webhookEvent?: WebhookEventClaim | undefined;
}

export interface NechProcessRuntime {
  readonly runWithPrincipal: <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
    options?: RunInvocationOptions,
  ) => Promise<Exit.Exit<A, E | Unauthenticated>>;
  readonly forkWithPrincipal: <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
  ) => Fiber.Fiber<A, E | Unauthenticated>;
  readonly runPostMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunPostMessageOptions,
  ) => Promise<Result<SendMessageResponse, PostMessageFailure>>;
  readonly runLoadWorkspaceShell: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<WorkspaceShellResponse, LoadWorkspaceShellFailure>>;
  readonly dispose: () => Promise<void>;
}

export function createProcessRuntime(
  layer: Layer.Layer<ProcessRuntimeServices>,
): NechProcessRuntime {
  const managed = ManagedRuntime.make(layer);

  const runWithPrincipal = async <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
    options?: RunInvocationOptions,
  ): Promise<Exit.Exit<A, E | Unauthenticated>> => {
    const signal = options?.signal;
    if (signal?.aborted) {
      return Exit.interrupt();
    }
    const scoped = effect.pipe(
      Effect.provideService(
        ParticipantInvocation,
        makeParticipantInvocation(principal),
      ),
    );
    if (signal === undefined) {
      return managed.runPromiseExit(scoped);
    }
    const fiber = managed.runFork(scoped);
    const onAbort = () => {
      void managed.runPromise(Fiber.interrupt(fiber));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal.aborted) {
        await managed.runPromise(Fiber.interrupt(fiber));
      }
      return await managed.runPromise(Fiber.await(fiber));
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  };

  return {
    runWithPrincipal,

    forkWithPrincipal: <A, E>(
      principal: ParticipantPrincipal,
      effect: Effect.Effect<
        A,
        E,
        ProcessRuntimeServices | ParticipantInvocation
      >,
    ): Fiber.Fiber<A, E | Unauthenticated> =>
      managed.runFork(
        effect.pipe(
          Effect.provideService(
            ParticipantInvocation,
            makeParticipantInvocation(principal),
          ),
        ),
      ),

    runPostMessage: async (
      principal: ParticipantPrincipal,
      rawInput: unknown,
      options?: RunPostMessageOptions,
    ): Promise<Result<SendMessageResponse, PostMessageFailure>> => {
      const webhookEvent = options?.webhookEvent;
      const program = decodeSend(rawInput).pipe(
        Effect.flatMap((command) => {
          const sendCommand: SendMessage =
            webhookEvent === undefined ? command : { ...command, webhookEvent };
          return Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.send(sendCommand);
          });
        }),
        Effect.flatMap(encodePosted),
      );
      const exit = await runWithPrincipal(principal, program, options);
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
          reason: "message execution interrupted or failed",
        }),
      };
    },

    runLoadWorkspaceShell: async (
      principal: ParticipantPrincipal,
      rawInput: unknown,
      options?: RunInvocationOptions,
    ): Promise<Result<WorkspaceShellResponse, LoadWorkspaceShellFailure>> => {
      const program = decodeWorkspaceShellInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.loadShell(query);
          }),
        ),
        Effect.flatMap(encodeWorkspaceShell),
      );
      const exit = await runWithPrincipal(principal, program, options);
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
          reason: "workspace shell execution interrupted or failed",
        }),
      };
    },

    dispose: () => managed.dispose(),
  };
}
