import type { ParticipantId } from "@nech/auth";
import {
  findWorkLines,
  openWorkItem,
  selectWorkItems,
  type AgentReportConversation,
  type OpenWorkItem,
  type Unauthenticated,
  type WorkItemRef,
  type WorkPageAnswer,
  type WorkQuery,
} from "@nech/domain";
import { Effect } from "effect";
import {
  ParticipantInvocation,
  UnitOfWork,
  type WorkReadFailure,
} from "./messaging";

export type WorkFailure = Unauthenticated | WorkReadFailure;

export function readWork(
  query: WorkQuery,
  now: Date,
): Effect.Effect<
  WorkPageAnswer,
  WorkFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
    return yield* (yield* UnitOfWork).readSnapshot(principal, (scope) =>
      Effect.gen(function* () {
        const page = selectWorkItems(yield* scope.readWork(query), query, {
          participantId: principal.participantId,
          observedAt: now,
        });
        const lineTexts = yield* scope.readWorkLines(findWorkLines(page));
        return { page, lineTexts };
      }),
    );
  });
}

export function readWorkItem(
  ref: WorkItemRef,
  now: Date,
): Effect.Effect<
  OpenWorkItem,
  WorkFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
    const detail = yield* (yield* UnitOfWork).readSnapshot(principal, (scope) =>
      scope.readWorkItem(ref),
    );
    return openWorkItem(detail, {
      participantId: principal.participantId,
      observedAt: now,
    });
  });
}

export function listSharedChats(
  participantId: ParticipantId,
): Effect.Effect<
  readonly AgentReportConversation[],
  WorkFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const principal = yield* (yield* ParticipantInvocation).currentPrincipal;
    return yield* (yield* UnitOfWork).readSnapshot(principal, (scope) =>
      scope.listSharedChats(participantId),
    );
  });
}
