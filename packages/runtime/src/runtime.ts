import {
  MessagingService,
  MessagingServiceLive,
  ParticipantInvocation,
  UnitOfWork,
  type ParticipantInvocationService,
} from "@nech/application";
import { isVerifiedPrincipal, type ParticipantPrincipal } from "@nech/auth";
import type { RlsDb } from "@nech/db";
import { Unauthenticated } from "@nech/domain";
import { Effect, Exit, Fiber, Layer, ManagedRuntime } from "effect";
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
  readonly dispose: () => Promise<void>;
}

export function createProcessRuntime(
  layer: Layer.Layer<ProcessRuntimeServices>,
): NechProcessRuntime {
  const managed = ManagedRuntime.make(layer);

  return {
    runWithPrincipal: async <A, E>(
      principal: ParticipantPrincipal,
      effect: Effect.Effect<
        A,
        E,
        ProcessRuntimeServices | ParticipantInvocation
      >,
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
    },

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

    dispose: () => managed.dispose(),
  };
}
