import type {
  KnowledgeExpiryWorkerPrincipal,
  KnowledgeRequestId,
  ParticipantPrincipal,
  WorkspaceId,
} from "@nech/auth";
import {
  Forbidden,
  InvalidInput,
  KNOWLEDGE_SWEEP_BUDGET_MS,
  KNOWLEDGE_SWEEP_PAGE_SIZE,
  KnowledgeRequestExpired,
  type AnsweredKnowledgeSnapshot,
  type AnswerKnowledgeCommand,
  type AskedKnowledgeSnapshot,
  type AskKnowledgeCommand,
  type CancelledKnowledgeSnapshot,
  type CancelKnowledgeRequestCommand,
  type Conflict,
  type ConversationUnavailable,
  type DueKnowledgeRequestRow,
  type GetKnowledgeRequestQuery,
  type IdempotencyConflict,
  type InvalidTransition,
  type KnowledgeRequestDetailSnapshot,
  type KnowledgeRequestUnavailable,
  type KnowledgeSweepResult,
  type ListKnowledgeRequestsQuery,
  type ListKnowledgeRequestsSnapshot,
  type StorageUnavailable,
  type Unauthenticated,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import { ParticipantInvocation } from "./messaging";
import { sweepDue } from "./sweep";

export type KnowledgeMutationTxFailure =
  | InvalidInput
  | Forbidden
  | ConversationUnavailable
  | KnowledgeRequestUnavailable
  | InvalidTransition
  | IdempotencyConflict
  | Conflict
  | StorageUnavailable;

export type KnowledgeQueryTxFailure =
  InvalidInput | Forbidden | KnowledgeRequestUnavailable | StorageUnavailable;

export type AnswerKnowledgeOutcome =
  | {
      readonly _tag: "Answered";
      readonly value: AnsweredKnowledgeSnapshot;
    }
  | {
      readonly _tag: "Expired";
      readonly knowledgeRequestId: KnowledgeRequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: KnowledgeMutationTxFailure;
    };

export type CancelKnowledgeOutcome =
  | {
      readonly _tag: "Cancelled";
      readonly value: CancelledKnowledgeSnapshot;
    }
  | {
      readonly _tag: "Expired";
      readonly knowledgeRequestId: KnowledgeRequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: KnowledgeMutationTxFailure;
    };

export interface KnowledgeRepository {
  readonly askKnowledge: (
    command: AskKnowledgeCommand,
  ) => Effect.Effect<AskedKnowledgeSnapshot, KnowledgeMutationTxFailure>;
  readonly listKnowledgeRequests: (
    query: ListKnowledgeRequestsQuery,
  ) => Effect.Effect<ListKnowledgeRequestsSnapshot, KnowledgeQueryTxFailure>;
  readonly getKnowledgeRequest: (
    query: GetKnowledgeRequestQuery,
  ) => Effect.Effect<KnowledgeRequestDetailSnapshot, KnowledgeQueryTxFailure>;
  readonly answerKnowledge: (
    command: AnswerKnowledgeCommand,
  ) => Effect.Effect<AnswerKnowledgeOutcome, StorageUnavailable>;
  readonly cancelKnowledgeRequest: (
    command: CancelKnowledgeRequestCommand,
  ) => Effect.Effect<CancelKnowledgeOutcome, StorageUnavailable>;
}

export interface KnowledgeUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (repo: KnowledgeRepository) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class KnowledgeUnitOfWork extends Context.Service<
  KnowledgeUnitOfWork,
  KnowledgeUnitOfWorkService
>()("@nech/application/KnowledgeUnitOfWork") {}

export function mapAnswerKnowledgeOutcome(
  outcome: AnswerKnowledgeOutcome,
): Effect.Effect<
  AnsweredKnowledgeSnapshot,
  KnowledgeMutationTxFailure | KnowledgeRequestExpired
> {
  switch (outcome._tag) {
    case "Answered":
      return Effect.succeed(outcome.value);
    case "Expired":
      return Effect.fail(
        new KnowledgeRequestExpired({ reason: outcome.reason }),
      );
    case "Rejected":
      return Effect.fail(outcome.error);
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function mapCancelKnowledgeOutcome(
  outcome: CancelKnowledgeOutcome,
): Effect.Effect<
  CancelledKnowledgeSnapshot,
  KnowledgeMutationTxFailure | KnowledgeRequestExpired
> {
  switch (outcome._tag) {
    case "Cancelled":
      return Effect.succeed(outcome.value);
    case "Expired":
      return Effect.fail(
        new KnowledgeRequestExpired({ reason: outcome.reason }),
      );
    case "Rejected":
      return Effect.fail(outcome.error);
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export interface KnowledgeServiceShape {
  readonly ask: (
    command: AskKnowledgeCommand,
  ) => Effect.Effect<
    AskedKnowledgeSnapshot,
    Unauthenticated | KnowledgeMutationTxFailure,
    ParticipantInvocation
  >;
  readonly list: (
    query: ListKnowledgeRequestsQuery,
  ) => Effect.Effect<
    ListKnowledgeRequestsSnapshot,
    Unauthenticated | KnowledgeQueryTxFailure,
    ParticipantInvocation
  >;
  readonly get: (
    query: GetKnowledgeRequestQuery,
  ) => Effect.Effect<
    KnowledgeRequestDetailSnapshot,
    Unauthenticated | KnowledgeQueryTxFailure,
    ParticipantInvocation
  >;
  readonly answer: (
    command: AnswerKnowledgeCommand,
  ) => Effect.Effect<
    AnsweredKnowledgeSnapshot,
    Unauthenticated | KnowledgeMutationTxFailure | KnowledgeRequestExpired,
    ParticipantInvocation
  >;
  readonly cancel: (
    command: CancelKnowledgeRequestCommand,
  ) => Effect.Effect<
    CancelledKnowledgeSnapshot,
    Unauthenticated | KnowledgeMutationTxFailure | KnowledgeRequestExpired,
    ParticipantInvocation
  >;
}

export class KnowledgeService extends Context.Service<
  KnowledgeService,
  KnowledgeServiceShape
>()("@nech/application/KnowledgeService") {}

export const KnowledgeServiceLive: Layer.Layer<
  KnowledgeService,
  never,
  KnowledgeUnitOfWork
> = Layer.effect(
  KnowledgeService,
  Effect.gen(function* () {
    const uow = yield* KnowledgeUnitOfWork;
    return {
      ask: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "external contacts cannot ask knowledge requests",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:write scope" }),
            );
          }
          if (principal.participantId === command.recipientParticipantId) {
            return yield* Effect.fail(
              new InvalidInput({
                reason: "recipientParticipantId must differ from requester",
                issues: ["recipientParticipantId must differ from requester"],
              }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.askKnowledge(command),
          );
        }),
      list: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "external contacts cannot access knowledge requests",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.listKnowledgeRequests(query),
          );
        }),
      get: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "external contacts cannot access knowledge requests",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.getKnowledgeRequest(query),
          );
        }),
      answer: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "external contacts cannot answer knowledge requests",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:write scope" }),
            );
          }
          const outcome = yield* uow.transaction(principal, (repo) =>
            repo.answerKnowledge(command),
          );
          return yield* mapAnswerKnowledgeOutcome(outcome);
        }),
      cancel: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "external contacts cannot cancel knowledge requests",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:write scope" }),
            );
          }
          const outcome = yield* uow.transaction(principal, (repo) =>
            repo.cancelKnowledgeRequest(command),
          );
          return yield* mapCancelKnowledgeOutcome(outcome);
        }),
    };
  }),
);

export type ExpireKnowledgeRequestOutcome =
  | { readonly kind: "expired" }
  | { readonly kind: "busy" }
  | { readonly kind: "not_due" }
  | { readonly kind: "already_terminal" }
  | { readonly kind: "forbidden" };

export interface ListDueKnowledgeRequestsPageInput {
  readonly afterExpiresAt?: string | undefined;
  readonly afterId?: KnowledgeRequestId | undefined;
  readonly limit: number;
}

export interface KnowledgeSweepUnitOfWorkService {
  readonly listDueKnowledgeRequests: (
    input: ListDueKnowledgeRequestsPageInput,
  ) => Effect.Effect<readonly DueKnowledgeRequestRow[], StorageUnavailable>;
  readonly authorizeWorkerKnowledgeExpiry: (
    workspaceId: WorkspaceId,
    knowledgeRequestId: KnowledgeRequestId,
  ) => Effect.Effect<
    KnowledgeExpiryWorkerPrincipal,
    Forbidden | StorageUnavailable
  >;
  readonly expireKnowledgeRequest: (
    principal: KnowledgeExpiryWorkerPrincipal,
    knowledgeRequestId: KnowledgeRequestId,
  ) => Effect.Effect<ExpireKnowledgeRequestOutcome, StorageUnavailable>;
}

export class KnowledgeSweepUnitOfWork extends Context.Service<
  KnowledgeSweepUnitOfWork,
  KnowledgeSweepUnitOfWorkService
>()("@nech/application/KnowledgeSweepUnitOfWork") {}

export interface KnowledgeSweepEnvironmentService {
  readonly nowMs: () => number;
  readonly defaultPageSize: number;
  readonly defaultBudgetMs: number;
}

export class KnowledgeSweepEnvironment extends Context.Service<
  KnowledgeSweepEnvironment,
  KnowledgeSweepEnvironmentService
>()("@nech/application/KnowledgeSweepEnvironment") {}

export interface RunKnowledgeSweepOptions {
  readonly pageSize?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
  readonly onTargetError?:
    | ((
        target: DueKnowledgeRequestRow,
        error: Forbidden | StorageUnavailable,
      ) => void)
    | undefined;
}

export function sweepExpiredKnowledgeRequests(
  options?: RunKnowledgeSweepOptions,
): Effect.Effect<
  KnowledgeSweepResult,
  StorageUnavailable,
  KnowledgeSweepUnitOfWork | KnowledgeSweepEnvironment
> {
  return Effect.gen(function* () {
    const uow = yield* KnowledgeSweepUnitOfWork;
    const env = yield* KnowledgeSweepEnvironment;
    const pageSize = options?.pageSize ?? env.defaultPageSize;
    const budgetMs = options?.budgetMs ?? env.defaultBudgetMs;
    const deadlineMs = options?.deadlineMs ?? env.nowMs() + budgetMs;

    let expired = 0;
    let busy = 0;
    let notDue = 0;
    let alreadyTerminal = 0;

    const summary = yield* sweepDue<
      DueKnowledgeRequestRow & { readonly id: KnowledgeRequestId },
      KnowledgeRequestId,
      KnowledgeExpiryWorkerPrincipal,
      ExpireKnowledgeRequestOutcome
    >({
      nowMs: env.nowMs,
      deadlineMs,
      pageSize,
      listPage: (cursor) =>
        uow.listDueKnowledgeRequests(cursor).pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              ...row,
              id: row.knowledgeRequestId,
            })),
          ),
        ),
      authorize: (target) =>
        uow.authorizeWorkerKnowledgeExpiry(
          target.workspaceId,
          target.knowledgeRequestId,
        ),
      expire: (principal, target) =>
        uow.expireKnowledgeRequest(principal, target.knowledgeRequestId),
      onOutcome: (outcome) => {
        switch (outcome.kind) {
          case "expired":
            expired += 1;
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
      },
      onTargetError: options?.onTargetError,
    });

    return {
      scanned: summary.scanned,
      expired,
      busy,
      notDue,
      alreadyTerminal,
      stoppedBy: summary.stoppedBy,
    };
  });
}

export interface KnowledgeSweepServiceShape {
  readonly sweep: (
    options?: RunKnowledgeSweepOptions,
  ) => Effect.Effect<KnowledgeSweepResult, StorageUnavailable>;
}

export class KnowledgeSweepService extends Context.Service<
  KnowledgeSweepService,
  KnowledgeSweepServiceShape
>()("@nech/application/KnowledgeSweepService") {}

export const KnowledgeSweepServiceLive: Layer.Layer<
  KnowledgeSweepService,
  never,
  KnowledgeSweepUnitOfWork | KnowledgeSweepEnvironment
> = Layer.effect(
  KnowledgeSweepService,
  Effect.gen(function* () {
    const uow = yield* KnowledgeSweepUnitOfWork;
    const env = yield* KnowledgeSweepEnvironment;
    const deps = Layer.merge(
      Layer.succeed(KnowledgeSweepUnitOfWork, uow),
      Layer.succeed(KnowledgeSweepEnvironment, env),
    );
    return {
      sweep: (options) =>
        sweepExpiredKnowledgeRequests(options).pipe(Effect.provide(deps)),
    };
  }),
);

export const DEFAULT_KNOWLEDGE_SWEEP_ENVIRONMENT: KnowledgeSweepEnvironmentService =
  {
    nowMs: () => Date.now(),
    defaultPageSize: KNOWLEDGE_SWEEP_PAGE_SIZE,
    defaultBudgetMs: KNOWLEDGE_SWEEP_BUDGET_MS,
  };
