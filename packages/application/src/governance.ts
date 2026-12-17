import type { QuotaExceeded } from "@nech/domain";
import type {
  HeldWakeId,
  HeldWakeWorkerPrincipal,
  WorkspaceId,
} from "@nech/auth";
import { sweepDue, type SweepCursor } from "./sweep";
import type { ParticipantPrincipal, OutboxId } from "@nech/auth";
import {
  Forbidden,
  type Conflict,
  type InvalidInput,
  type ConversationUnavailable,
  type StorageUnavailable,
  type Unauthenticated,
  type SetPolicyInput,
  type SetPolicyResponse,
  type ListPoliciesInput,
  type ListPoliciesResponse,
  type GetEffectivePolicyInput,
  type GetEffectivePolicyResponse,
  type ListHeldWakesInput,
  type ListHeldWakesResponse,
  type ReleaseHeldWakeInput,
  type ReleaseHeldWakeResponse,
} from "@nech/domain";
import { Context, Effect } from "effect";
import { ParticipantInvocation } from "./messaging";

export type GovernanceFailure =
  | QuotaExceeded
  | Forbidden
  | Conflict
  | InvalidInput
  | ConversationUnavailable
  | StorageUnavailable
  | Unauthenticated;
export type ReleaseResult = ReleaseHeldWakeResponse & {
  readonly outboxId: OutboxId | null;
};
type Operation<I, O> = (
  actor: ParticipantPrincipal,
  input: I,
) => Effect.Effect<O, GovernanceFailure>;
export class GovernanceStore extends Context.Service<
  GovernanceStore,
  {
    readonly setPolicy: Operation<SetPolicyInput, SetPolicyResponse>;
    readonly listPolicies: Operation<ListPoliciesInput, ListPoliciesResponse>;
    readonly getEffectivePolicy: Operation<
      GetEffectivePolicyInput,
      GetEffectivePolicyResponse
    >;
    readonly listHeldWakes: Operation<
      ListHeldWakesInput,
      ListHeldWakesResponse
    >;
    readonly releaseHeldWake: Operation<ReleaseHeldWakeInput, ReleaseResult>;
  }
>()("@nech/application/GovernanceStore") {}

function humanOperation<I, O>(
  operation: (store: typeof GovernanceStore.Service) => Operation<I, O>,
) {
  return (input: I) =>
    Effect.gen(function* () {
      const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
      if (principal.kind !== "human")
        return yield* Effect.fail(
          new Forbidden({ reason: "human participant session required" }),
        );
      return yield* operation(yield* GovernanceStore)(principal, input);
    });
}
export const setPolicy = humanOperation((store) => store.setPolicy);
export const listPolicies = humanOperation((store) => store.listPolicies);
export const listHeldWakes = humanOperation((store) => store.listHeldWakes);
export const releaseHeldWake = humanOperation((store) => store.releaseHeldWake);
export function getEffectivePolicy(input: GetEffectivePolicyInput) {
  return Effect.gen(function* () {
    const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
    if (!principal.scopes.includes("messages:read"))
      return yield* Effect.fail(
        new Forbidden({ reason: "missing messages:read scope" }),
      );
    return yield* (yield* GovernanceStore).getEffectivePolicy(principal, input);
  });
}

export const HELD_WAKE_SWEEP_PAGE_SIZE = 200;
export const HELD_WAKE_SWEEP_BUDGET_MS = 45000;
export interface HeldWakeTarget {
  readonly id: HeldWakeId;
  readonly workspaceId: WorkspaceId;
  readonly expiresAtCursor: string;
}
export interface HeldWakeSweepOptions {
  readonly nowMs: () => number;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly listPage: (
    cursor: SweepCursor<HeldWakeId>,
  ) => Effect.Effect<readonly HeldWakeTarget[], StorageUnavailable>;
  readonly authorize: (
    target: HeldWakeTarget,
  ) => Effect.Effect<HeldWakeWorkerPrincipal, Forbidden | StorageUnavailable>;
  readonly release: (
    actor: HeldWakeWorkerPrincipal,
  ) => Effect.Effect<ReleaseResult, StorageUnavailable>;
  readonly enqueue: (
    workspaceId: WorkspaceId,
    outboxId: OutboxId,
  ) => Effect.Effect<void, StorageUnavailable>;
  readonly onWarning?: (message: string) => void;
}
export function releaseDueHeldWakes(options: HeldWakeSweepOptions) {
  return Effect.gen(function* () {
    const counts = {
      released: 0,
      dropped: 0,
      held: 0,
      busy: 0,
      missing: 0,
      failed: 0,
    };
    const summary = yield* sweepDue<
      HeldWakeTarget,
      HeldWakeId,
      HeldWakeWorkerPrincipal,
      ReleaseResult
    >({
      nowMs: options.nowMs,
      deadlineMs:
        options.nowMs() +
        Math.min(
          options.budgetMs ?? HELD_WAKE_SWEEP_BUDGET_MS,
          HELD_WAKE_SWEEP_BUDGET_MS,
        ),
      pageSize: Math.min(
        options.pageSize ?? HELD_WAKE_SWEEP_PAGE_SIZE,
        HELD_WAKE_SWEEP_PAGE_SIZE,
      ),
      listPage: options.listPage,
      authorize: options.authorize,
      expire: (actor) =>
        options
          .release(actor)
          .pipe(
            Effect.tap((result) =>
              result.outcome === "released"
                ? options
                    .enqueue(actor.workspaceId, result.outboxId)
                    .pipe(
                      Effect.catch((error) =>
                        Effect.sync(() => options.onWarning?.(error.reason)),
                      ),
                    )
                : Effect.void,
            ),
          ),
      onOutcome: (result) => {
        counts[result.outcome]++;
      },
      onTargetError: (target, error) => {
        counts.failed++;
        options.onWarning?.(`held wake ${target.id} failed: ${error.reason}`);
      },
    });
    return { ...summary, ...counts };
  });
}
export type HeldWakeSweepResult = Effect.Success<
  ReturnType<typeof releaseDueHeldWakes>
>;
