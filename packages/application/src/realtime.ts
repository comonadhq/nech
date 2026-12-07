import { generateStreamTicket } from "@nech/auth";
import {
  Forbidden,
  type ConversationUnavailable,
  type InvalidInput,
  type IssuedStreamTicketSnapshot,
  type IssueStreamTicketCommand,
  type StorageUnavailable,
  type Unauthenticated,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import { ParticipantInvocation, UnitOfWork } from "./messaging";

export type RealtimeTicketScopeFailure =
  InvalidInput | Forbidden | ConversationUnavailable | StorageUnavailable;

export interface RealtimeServiceShape {
  readonly issueStreamTicket: (
    command: IssueStreamTicketCommand,
  ) => Effect.Effect<
    IssuedStreamTicketSnapshot,
    Unauthenticated | RealtimeTicketScopeFailure,
    ParticipantInvocation
  >;
}

export class RealtimeService extends Context.Service<
  RealtimeService,
  RealtimeServiceShape
>()("@nech/application/RealtimeService") {}

export const RealtimeServiceLive: Layer.Layer<
  RealtimeService,
  never,
  UnitOfWork
> = Layer.effect(
  RealtimeService,
  Effect.gen(function* () {
    const unitOfWork = yield* UnitOfWork;
    return {
      issueStreamTicket: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind !== "human") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "stream tickets are issued only for human participants",
              }),
            );
          }
          const generated = generateStreamTicket();
          const issued = yield* unitOfWork.transaction(principal, (tx) =>
            tx.issueStreamTicket({
              tokenHash: generated.tokenHash,
              conversationId: command.conversationId,
              streamExpiresAt: principal.jwtExpiresAt ?? null,
            }),
          );
          return {
            ticket: generated.rawToken,
            expiresAt: issued.expiresAt,
            streamExpiresAt: issued.streamExpiresAt,
            conversationId: command.conversationId,
          };
        }),
    };
  }),
);
