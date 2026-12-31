import type { PolicyBudgetExceeded } from "@nech/domain";
import { chargeContactMessage, type RateLimited } from "./agent-connect";
import type {
  MessageId,
  ParticipantPrincipal,
  RequestId,
  RequestSweepWorkerPrincipal,
  WorkspaceId,
} from "@nech/auth";
import {
  Forbidden,
  REQUEST_SWEEP_BUDGET_MS,
  REQUEST_SWEEP_PAGE_SIZE,
  RequestExpired,
  validateCreateRequestParticipants,
  type AdminCancelledRequestSnapshot,
  type AdminCancelRequestCommand,
  type ClaimCapabilityMissing,
  type ClaimLeaseStale,
  type Conflict,
  type ConversationUnavailable,
  type CreatedRequestSnapshot,
  type CreateRequestCommand,
  type RequestPlanStep,
  type DueRequestRow,
  type GetRequestStatusQuery,
  type IdempotencyConflict,
  type InvalidInput,
  type InvalidTransition,
  type ListRequestsQuery,
  type ListRequestsSnapshot,
  type MessageUnavailable,
  type RenewedRequestLeaseSnapshot,
  type RenewRequestLeaseCommand,
  type RequestStatusSnapshot,
  type RequestSweepResult,
  type RequestUnavailable,
  type StorageUnavailable,
  type TransitionedRequestSnapshot,
  type TransitionRequestCommand,
  type Unauthenticated,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import { ParticipantInvocation } from "./messaging";
import { sweepDue } from "./sweep";

export type RequestMutationTxFailure =
  | RateLimited
  | InvalidInput
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | RequestUnavailable
  | InvalidTransition
  | ClaimLeaseStale
  | ClaimCapabilityMissing
  | PolicyBudgetExceeded
  | IdempotencyConflict
  | Conflict
  | StorageUnavailable;

export type RequestQueryTxFailure =
  InvalidInput | Forbidden | RequestUnavailable | StorageUnavailable;

export type TransitionRequestInput = TransitionRequestCommand;

export type RequestTransitionApiResult = TransitionedRequestSnapshot;

export type RequestTransitionOutcome =
  | {
      readonly _tag: "Transitioned";
      readonly value: TransitionedRequestSnapshot;
    }
  | {
      readonly _tag: "Expired";
      readonly requestId: RequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: RequestMutationTxFailure;
    };

export type RenewRequestLeaseOutcome =
  | {
      readonly _tag: "Renewed";
      readonly value: RenewedRequestLeaseSnapshot;
    }
  | {
      readonly _tag: "Expired";
      readonly requestId: RequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: RequestMutationTxFailure;
    };

export type AdminCancelOutcome =
  | {
      readonly _tag: "Cancelled";
      readonly value: AdminCancelledRequestSnapshot;
    }
  | {
      readonly _tag: "Expired";
      readonly requestId: RequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: RequestMutationTxFailure;
    };

export interface RequestRepository {
  readonly createBatch: (
    steps: readonly RequestPlanStep[],
  ) => Effect.Effect<
    readonly CreatedRequestSnapshot[],
    RequestMutationTxFailure
  >;
  readonly createRequest: (
    command: CreateRequestCommand,
  ) => Effect.Effect<CreatedRequestSnapshot, RequestMutationTxFailure>;
  readonly listRequests: (
    query: ListRequestsQuery,
  ) => Effect.Effect<ListRequestsSnapshot, RequestQueryTxFailure>;
  readonly getRequestStatus: (
    query: GetRequestStatusQuery,
  ) => Effect.Effect<RequestStatusSnapshot, RequestQueryTxFailure>;
  readonly getRequestOriginMessageId: (
    query: GetRequestStatusQuery,
  ) => Effect.Effect<MessageId | null, RequestQueryTxFailure>;
  readonly transitionRequest: (
    command: TransitionRequestInput,
  ) => Effect.Effect<RequestTransitionOutcome, RequestMutationTxFailure>;
  readonly renewRequestLease: (
    command: RenewRequestLeaseCommand,
  ) => Effect.Effect<RenewRequestLeaseOutcome, RequestMutationTxFailure>;
  readonly adminCancelRequest: (
    command: AdminCancelRequestCommand,
  ) => Effect.Effect<AdminCancelOutcome, RequestMutationTxFailure>;
}

export interface RequestUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (repo: RequestRepository) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class RequestUnitOfWork extends Context.Service<
  RequestUnitOfWork,
  RequestUnitOfWorkService
>()("@nech/application/RequestUnitOfWork") {}

export function mapRequestTransitionOutcome(
  outcome: RequestTransitionOutcome,
): Effect.Effect<
  RequestTransitionApiResult,
  RequestMutationTxFailure | RequestExpired
> {
  switch (outcome._tag) {
    case "Transitioned":
      return Effect.succeed(outcome.value);
    case "Expired":
      return Effect.fail(new RequestExpired({ reason: outcome.reason }));
    case "Rejected":
      return Effect.fail(outcome.error);
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function mapRenewRequestLeaseOutcome(
  outcome: RenewRequestLeaseOutcome,
): Effect.Effect<
  RenewedRequestLeaseSnapshot,
  RequestMutationTxFailure | RequestExpired
> {
  switch (outcome._tag) {
    case "Renewed":
      return Effect.succeed(outcome.value);
    case "Expired":
      return Effect.fail(new RequestExpired({ reason: outcome.reason }));
    case "Rejected":
      return Effect.fail(outcome.error);
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function mapAdminCancelOutcome(
  outcome: AdminCancelOutcome,
): Effect.Effect<
  AdminCancelledRequestSnapshot,
  RequestMutationTxFailure | RequestExpired
> {
  switch (outcome._tag) {
    case "Cancelled":
      return Effect.succeed(outcome.value);
    case "Expired":
      return Effect.fail(new RequestExpired({ reason: outcome.reason }));
    case "Rejected":
      return Effect.fail(outcome.error);
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function transitionRequest(
  input: TransitionRequestInput,
): Effect.Effect<
  RequestTransitionOutcome,
  Unauthenticated | RequestMutationTxFailure,
  ParticipantInvocation | RequestUnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    yield* chargeContactMessage(principal);
    const unitOfWork = yield* RequestUnitOfWork;
    return yield* unitOfWork.transaction(principal, (repo) =>
      repo.transitionRequest(input),
    );
  });
}

export interface RequestServiceShape {
  readonly createBatch: (
    steps: readonly RequestPlanStep[],
  ) => Effect.Effect<
    readonly CreatedRequestSnapshot[],
    Unauthenticated | RequestMutationTxFailure,
    ParticipantInvocation
  >;
  readonly create: (
    command: CreateRequestCommand,
  ) => Effect.Effect<
    CreatedRequestSnapshot,
    Unauthenticated | RequestMutationTxFailure,
    ParticipantInvocation
  >;
  readonly list: (
    query: ListRequestsQuery,
  ) => Effect.Effect<
    ListRequestsSnapshot,
    Unauthenticated | RequestQueryTxFailure,
    ParticipantInvocation
  >;
  readonly status: (
    query: GetRequestStatusQuery,
  ) => Effect.Effect<
    RequestStatusSnapshot,
    Unauthenticated | RequestQueryTxFailure,
    ParticipantInvocation
  >;
  readonly originMessageId: (
    query: GetRequestStatusQuery,
  ) => Effect.Effect<
    MessageId | null,
    Unauthenticated | RequestQueryTxFailure,
    ParticipantInvocation
  >;
  readonly transition: (
    command: TransitionRequestInput,
  ) => Effect.Effect<
    RequestTransitionApiResult,
    Unauthenticated | RequestMutationTxFailure | RequestExpired,
    ParticipantInvocation
  >;
  readonly renewLease: (
    command: RenewRequestLeaseCommand,
  ) => Effect.Effect<
    RenewedRequestLeaseSnapshot,
    Unauthenticated | RequestMutationTxFailure | RequestExpired,
    ParticipantInvocation
  >;
  readonly adminCancel: (
    command: AdminCancelRequestCommand,
  ) => Effect.Effect<
    AdminCancelledRequestSnapshot,
    Unauthenticated | RequestMutationTxFailure | RequestExpired,
    ParticipantInvocation
  >;
}

export class RequestService extends Context.Service<
  RequestService,
  RequestServiceShape
>()("@nech/application/RequestService") {}

export const RequestServiceLive: Layer.Layer<
  RequestService,
  never,
  RequestUnitOfWork
> = Layer.effect(
  RequestService,
  Effect.gen(function* () {
    const uow = yield* RequestUnitOfWork;
    const uowLayer = Layer.succeed(RequestUnitOfWork, uow);
    return {
      createBatch: (steps) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          for (const step of steps) {
            if (step.assignment.kind === "directed")
              yield* validateCreateRequestParticipants(
                principal.participantId,
                step.assignment.assigneeParticipantId,
              );
            yield* chargeContactMessage(principal);
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.createBatch(steps),
          );
        }),
      create: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* chargeContactMessage(principal);
          if (!principal.scopes.includes("requests:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing requests:write scope" }),
            );
          }
          switch (command.assignment.kind) {
            case "directed":
              yield* validateCreateRequestParticipants(
                principal.participantId,
                command.assignment.assigneeParticipantId,
              );
              break;
            case "pool":
              break;
            default: {
              const unhandled: never = command.assignment;
              return unhandled;
            }
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.createRequest(command),
          );
        }),
      list: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.listRequests(query),
          );
        }),
      status: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.getRequestStatus(query),
          );
        }),
      originMessageId: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* uow.transaction(principal, (repo) =>
            repo.getRequestOriginMessageId(query),
          );
        }),
      transition: (command) =>
        transitionRequest(command).pipe(
          Effect.flatMap(mapRequestTransitionOutcome),
          Effect.provide(uowLayer),
        ),
      renewLease: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          const outcome = yield* uow.transaction(principal, (repo) =>
            repo.renewRequestLease(command),
          );
          return yield* mapRenewRequestLeaseOutcome(outcome);
        }),
      adminCancel: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          const outcome = yield* uow.transaction(principal, (repo) =>
            repo.adminCancelRequest(command),
          );
          return yield* mapAdminCancelOutcome(outcome);
        }),
    };
  }),
);

export type ExpireRequestOutcome =
  | { readonly kind: "expired" }
  | { readonly kind: "lease_released" }
  | { readonly kind: "busy" }
  | { readonly kind: "not_due" }
  | { readonly kind: "already_terminal" }
  | { readonly kind: "forbidden" };

export interface ListDueRequestsPageInput {
  readonly afterExpiresAt?: string | undefined;
  readonly afterId?: RequestId | undefined;
  readonly limit: number;
}

export interface RequestSweepUnitOfWorkService {
  readonly listDueRequests: (
    input: ListDueRequestsPageInput,
  ) => Effect.Effect<readonly DueRequestRow[], StorageUnavailable>;
  readonly listDueRequestLeases?:
    | ((
        input: ListDueRequestsPageInput,
      ) => Effect.Effect<readonly DueRequestRow[], StorageUnavailable>)
    | undefined;
  readonly authorizeWorkerRequest: (
    workspaceId: WorkspaceId,
    requestId: RequestId,
  ) => Effect.Effect<
    RequestSweepWorkerPrincipal,
    Forbidden | StorageUnavailable
  >;
  readonly expireRequest: (
    principal: RequestSweepWorkerPrincipal,
    requestId: RequestId,
  ) => Effect.Effect<ExpireRequestOutcome, StorageUnavailable>;
}

export class RequestSweepUnitOfWork extends Context.Service<
  RequestSweepUnitOfWork,
  RequestSweepUnitOfWorkService
>()("@nech/application/RequestSweepUnitOfWork") {}

export interface RequestSweepEnvironmentService {
  readonly nowMs: () => number;
  readonly defaultPageSize: number;
  readonly defaultBudgetMs: number;
}

export class RequestSweepEnvironment extends Context.Service<
  RequestSweepEnvironment,
  RequestSweepEnvironmentService
>()("@nech/application/RequestSweepEnvironment") {}

export interface RunRequestSweepOptions {
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly onTargetError?:
    | ((target: DueRequestRow, error: Forbidden | StorageUnavailable) => void)
    | undefined;
}

export function sweepExpiredRequests(
  options?: RunRequestSweepOptions,
): Effect.Effect<
  RequestSweepResult,
  StorageUnavailable,
  RequestSweepUnitOfWork | RequestSweepEnvironment
> {
  return Effect.gen(function* () {
    const uow = yield* RequestSweepUnitOfWork;
    const env = yield* RequestSweepEnvironment;
    const pageSize = options?.pageSize ?? env.defaultPageSize;
    const budgetMs = options?.budgetMs ?? env.defaultBudgetMs;
    const deadlineMs = options?.deadlineMs ?? env.nowMs() + budgetMs;

    let scanned = 0;
    let expired = 0;
    let leaseReleased = 0;
    let busy = 0;
    let notDue = 0;
    let alreadyTerminal = 0;

    const foldOutcome = (outcome: ExpireRequestOutcome): void => {
      switch (outcome.kind) {
        case "expired":
          expired += 1;
          break;
        case "lease_released":
          leaseReleased += 1;
          break;
        case "busy":
          busy += 1;
          break;
        case "not_due":
          notDue += 1;
          break;
        case "already_terminal":
          alreadyTerminal += 1;
          break;
        case "forbidden":
          break;
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    };

    const phaseOne = yield* sweepDue<
      DueRequestRow & { readonly id: RequestId },
      RequestId,
      RequestSweepWorkerPrincipal,
      ExpireRequestOutcome
    >({
      nowMs: env.nowMs,
      deadlineMs,
      pageSize,
      listPage: (cursor) =>
        uow.listDueRequests(cursor).pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              ...row,
              id: row.requestId,
            })),
          ),
        ),
      authorize: (target) =>
        uow.authorizeWorkerRequest(target.workspaceId, target.requestId),
      expire: (principal, target) =>
        uow.expireRequest(principal, target.requestId),
      onOutcome: foldOutcome,
      onTargetError: options?.onTargetError,
    });
    scanned += phaseOne.scanned;

    if (phaseOne.stoppedBy === "deadline") {
      return {
        scanned,
        expired,
        leaseReleased,
        busy,
        notDue,
        alreadyTerminal,
        stoppedBy: "deadline",
      };
    }

    const listLeases = uow.listDueRequestLeases;
    if (listLeases === undefined) {
      return {
        scanned,
        expired,
        leaseReleased,
        busy,
        notDue,
        alreadyTerminal,
        stoppedBy: "drained",
      };
    }

    const phaseTwo = yield* sweepDue<
      DueRequestRow & { readonly id: RequestId },
      RequestId,
      RequestSweepWorkerPrincipal,
      ExpireRequestOutcome
    >({
      nowMs: env.nowMs,
      deadlineMs,
      pageSize,
      listPage: (cursor) =>
        listLeases(cursor).pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              ...row,
              id: row.requestId,
            })),
          ),
        ),
      authorize: (target) =>
        uow.authorizeWorkerRequest(target.workspaceId, target.requestId),
      expire: (principal, target) =>
        uow.expireRequest(principal, target.requestId),
      onOutcome: foldOutcome,
      onTargetError: options?.onTargetError,
    });
    scanned += phaseTwo.scanned;

    return {
      scanned,
      expired,
      leaseReleased,
      busy,
      notDue,
      alreadyTerminal,
      stoppedBy: phaseTwo.stoppedBy,
    };
  });
}

export interface RequestSweepServiceShape {
  readonly sweep: (
    options?: RunRequestSweepOptions,
  ) => Effect.Effect<RequestSweepResult, StorageUnavailable>;
}

export class RequestSweepService extends Context.Service<
  RequestSweepService,
  RequestSweepServiceShape
>()("@nech/application/RequestSweepService") {}

export const RequestSweepServiceLive: Layer.Layer<
  RequestSweepService,
  never,
  RequestSweepUnitOfWork | RequestSweepEnvironment
> = Layer.effect(
  RequestSweepService,
  Effect.gen(function* () {
    const uow = yield* RequestSweepUnitOfWork;
    const env = yield* RequestSweepEnvironment;
    const deps = Layer.merge(
      Layer.succeed(RequestSweepUnitOfWork, uow),
      Layer.succeed(RequestSweepEnvironment, env),
    );
    return {
      sweep: (options) =>
        sweepExpiredRequests(options).pipe(Effect.provide(deps)),
    };
  }),
);

export const DEFAULT_REQUEST_SWEEP_ENVIRONMENT: RequestSweepEnvironmentService =
  {
    nowMs: () => Date.now(),
    defaultPageSize: REQUEST_SWEEP_PAGE_SIZE,
    defaultBudgetMs: REQUEST_SWEEP_BUDGET_MS,
  };
