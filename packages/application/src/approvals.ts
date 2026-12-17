import type { QuotaExceeded } from "@nech/domain";
import type {
  ApprovalExpiryWorkerPrincipal,
  ApprovalId,
  OutboxId,
  ParticipantPrincipal,
  WorkspaceId,
} from "@nech/auth";
import { sweepDue, type SweepCursor } from "./sweep";
import {
  Forbidden,
  parametersSha256,
  type ApprovalStale,
  type ApprovalUnavailable,
  type InvalidInput,
  type InvalidTransition,
  type PolicyBudgetExceeded,
  type IdempotencyConflict,
  type Unauthenticated,
  type StorageUnavailable,
  type ContactRateLimited,
  type RequestApprovalInput,
  type RequestApprovalResponse,
  type GetApprovalInput,
  type GetApprovalResponse,
  type ListApprovalsInput,
  type ListApprovalsResponse,
  type DecideApprovalInput,
  type DecideApprovalResponse,
  type ConsumeApprovalInput,
  type ConsumeApprovalResponse,
  type CancelApprovalInput,
  type CancelApprovalResponse,
} from "@nech/domain";
import { Context, Effect } from "effect";
import { chargeContactMessage } from "./agent-connect";
import { ParticipantInvocation } from "./messaging";

export type ApprovalFailure =
  | QuotaExceeded
  | ApprovalStale
  | ApprovalUnavailable
  | Forbidden
  | InvalidInput
  | InvalidTransition
  | PolicyBudgetExceeded
  | IdempotencyConflict
  | Unauthenticated
  | StorageUnavailable
  | ContactRateLimited;
type Operation<I, O> = (
  actor: ParticipantPrincipal,
  input: I,
) => Effect.Effect<O, ApprovalFailure>;
export interface ApprovalMessage<T> {
  readonly response: T;
  readonly outboxId: OutboxId | null;
}
type RequestCommand = Omit<RequestApprovalInput, "expiresInSeconds"> & {
  readonly parametersSha256: string;
  readonly expiresInSeconds: number | null;
};
type ConsumeCommand = Omit<ConsumeApprovalInput, "parameters"> & {
  readonly parametersSha256: string;
};

export class ApprovalStore extends Context.Service<
  ApprovalStore,
  {
    readonly request: Operation<
      RequestCommand,
      ApprovalMessage<RequestApprovalResponse>
    >;
    readonly get: Operation<GetApprovalInput, GetApprovalResponse>;
    readonly list: Operation<ListApprovalsInput, ListApprovalsResponse>;
    readonly decide: Operation<
      DecideApprovalInput,
      ApprovalMessage<DecideApprovalResponse>
    >;
    readonly consume: Operation<ConsumeCommand, ConsumeApprovalResponse>;
    readonly cancel: Operation<CancelApprovalInput, CancelApprovalResponse>;
  }
>()("@nech/application/ApprovalStore") {}

function approvalOperation<I, O>(
  access: "approvals:read" | "approvals:write" | "human",
  run: (
    store: typeof ApprovalStore.Service,
    principal: ParticipantPrincipal,
    input: I,
  ) => Effect.Effect<O, ApprovalFailure>,
) {
  return (input: I) =>
    Effect.gen(function* () {
      const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
      if (
        access === "human"
          ? principal.kind !== "human"
          : principal.scopes.includes(access) === false
      )
        return yield* Effect.fail(
          new Forbidden({
            reason:
              access === "human"
                ? "human participant session required"
                : "missing " + access + " scope",
          }),
        );
      return yield* run(yield* ApprovalStore, principal, input);
    });
}
export const requestApproval = approvalOperation(
  "approvals:write",
  (store, principal, input: RequestApprovalInput) =>
    Effect.gen(function* () {
      yield* chargeContactMessage(principal);
      return yield* store.request(principal, {
        ...input,
        expiresInSeconds: input.expiresInSeconds ?? null,
        parametersSha256: parametersSha256(input.parameters),
      });
    }),
);
export const decideApproval = approvalOperation(
  "human",
  (store, principal, input: DecideApprovalInput) =>
    store.decide(principal, input),
);
export const consumeApproval = approvalOperation(
  "approvals:write",
  (store, principal, { parameters, ...input }: ConsumeApprovalInput) =>
    store.consume(principal, {
      ...input,
      parametersSha256: parametersSha256(parameters),
    }),
);
export const cancelApproval = approvalOperation(
  "approvals:write",
  (store, principal, input: CancelApprovalInput) =>
    store.cancel(principal, input),
);
export const getApproval = approvalOperation(
  "approvals:read",
  (store, principal, input: GetApprovalInput) => store.get(principal, input),
);
export const listApprovals = approvalOperation(
  "approvals:read",
  (store, principal, input: ListApprovalsInput) => store.list(principal, input),
);

export const APPROVAL_SWEEP_PAGE_SIZE = 200;
export const APPROVAL_SWEEP_BUDGET_MS = 45000;
export type ApprovalSweepOutcome = "expired" | "not_due" | "busy" | "missing";
export interface ApprovalTarget {
  readonly id: ApprovalId;
  readonly workspaceId: WorkspaceId;
  readonly expiresAtCursor: string;
}
export interface ApprovalSweepOptions {
  readonly nowMs: () => number;
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly listPage: (
    cursor: SweepCursor<ApprovalId>,
  ) => Effect.Effect<readonly ApprovalTarget[], StorageUnavailable>;
  readonly authorize: (
    target: ApprovalTarget,
  ) => Effect.Effect<
    ApprovalExpiryWorkerPrincipal,
    Forbidden | StorageUnavailable
  >;
  readonly expire: (
    actor: ApprovalExpiryWorkerPrincipal,
  ) => Effect.Effect<ApprovalSweepOutcome, StorageUnavailable>;
  readonly onWarning?: (message: string) => void;
}
export function sweepExpiredApprovals(options: ApprovalSweepOptions) {
  return Effect.gen(function* () {
    const counts = {
      expired: 0,
      notDue: 0,
      busy: 0,
      missing: 0,
      failed: 0,
    };
    const summary = yield* sweepDue<
      ApprovalTarget,
      ApprovalId,
      ApprovalExpiryWorkerPrincipal,
      ApprovalSweepOutcome
    >({
      nowMs: options.nowMs,
      deadlineMs:
        options.nowMs() +
        Math.min(
          options.budgetMs ?? APPROVAL_SWEEP_BUDGET_MS,
          APPROVAL_SWEEP_BUDGET_MS,
        ),
      pageSize: Math.min(
        options.pageSize ?? APPROVAL_SWEEP_PAGE_SIZE,
        APPROVAL_SWEEP_PAGE_SIZE,
      ),
      listPage: options.listPage,
      authorize: options.authorize,
      expire: options.expire,
      onOutcome: (outcome) => {
        switch (outcome) {
          case "expired":
            counts.expired++;
            return;
          case "not_due":
            counts.notDue++;
            return;
          case "busy":
            counts.busy++;
            return;
          case "missing":
            counts.missing++;
            return;
          default: {
            const unhandled: never = outcome;
            return unhandled;
          }
        }
      },
      onTargetError: (target, error) => {
        counts.failed++;
        options.onWarning?.(`approval ${target.id} failed: ${error.reason}`);
      },
    });
    return { ...summary, ...counts };
  });
}
export type ApprovalSweepResult = Effect.Success<
  ReturnType<typeof sweepExpiredApprovals>
>;
