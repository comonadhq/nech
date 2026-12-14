import type { ParticipantPrincipal } from "@nech/auth";
import {
  Forbidden,
  type AdminUpdateParticipantProfileCommand,
  type Conflict,
  type FindAgentsQuery,
  type FindAgentsSnapshot,
  type FindKnowledgeSourcesQuery,
  type FindKnowledgeSourcesSnapshot,
  type GetParticipantQuery,
  type HandleTaken,
  type InvalidInput,
  type ParticipantProfileSnapshot,
  type ParticipantUnavailable,
  type SelfProfileSnapshot,
  type StorageUnavailable,
  type Unauthenticated,
  type UpdateParticipantProfileCommand,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import { ParticipantInvocation } from "./messaging";

export type ParticipantQueryTxFailure =
  | Unauthenticated
  | InvalidInput
  | Forbidden
  | ParticipantUnavailable
  | StorageUnavailable;

export type ParticipantMutationTxFailure =
  | InvalidInput
  | Forbidden
  | ParticipantUnavailable
  | HandleTaken
  | Conflict
  | StorageUnavailable;

export interface ParticipantProfileRepository {
  readonly getSelfProfile: () => Effect.Effect<
    ParticipantProfileSnapshot,
    ParticipantQueryTxFailure
  >;
  readonly getParticipant: (
    query: GetParticipantQuery,
  ) => Effect.Effect<ParticipantProfileSnapshot, ParticipantQueryTxFailure>;
  readonly findAgents: (
    query: FindAgentsQuery,
  ) => Effect.Effect<FindAgentsSnapshot, ParticipantQueryTxFailure>;
  readonly findKnowledgeSources: (
    query: FindKnowledgeSourcesQuery,
  ) => Effect.Effect<FindKnowledgeSourcesSnapshot, ParticipantQueryTxFailure>;
  readonly updateParticipantProfile: (
    command: UpdateParticipantProfileCommand,
  ) => Effect.Effect<ParticipantProfileSnapshot, ParticipantMutationTxFailure>;
  readonly adminUpdateParticipantProfile: (
    command: AdminUpdateParticipantProfileCommand,
  ) => Effect.Effect<ParticipantProfileSnapshot, ParticipantMutationTxFailure>;
}

export interface ParticipantProfileUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (repo: ParticipantProfileRepository) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class ParticipantProfileUnitOfWork extends Context.Service<
  ParticipantProfileUnitOfWork,
  ParticipantProfileUnitOfWorkService
>()("@nech/application/ParticipantProfileUnitOfWork") {}

export function toSelfProfileSnapshot(
  principal: ParticipantPrincipal,
  participant: ParticipantProfileSnapshot,
): SelfProfileSnapshot {
  const base = {
    workspaceId: principal.workspaceId,
    participant,
    scopes: principal.scopes,
  };
  switch (principal.kind) {
    case "human":
      return {
        ...base,
        principalKind: "human",
        credentialExpiresAt: principal.jwtExpiresAt ?? null,
      };
    case "machine":
      return {
        ...base,
        principalKind: "machine",
        credentialExpiresAt: principal.credentialExpiresAt,
      };
    case "external-contact":
      return {
        ...base,
        principalKind: "external-contact",
        credentialExpiresAt: principal.credentialExpiresAt,
      };
    default: {
      const unhandled: never = principal;
      return unhandled;
    }
  }
}

export interface ParticipantProfileServiceShape {
  readonly getSelf: () => Effect.Effect<
    SelfProfileSnapshot,
    Unauthenticated | ParticipantQueryTxFailure,
    ParticipantInvocation
  >;
  readonly get: (
    query: GetParticipantQuery,
  ) => Effect.Effect<
    ParticipantProfileSnapshot,
    Unauthenticated | ParticipantQueryTxFailure,
    ParticipantInvocation
  >;
  readonly findAgents: (
    query: FindAgentsQuery,
  ) => Effect.Effect<
    FindAgentsSnapshot,
    Unauthenticated | ParticipantQueryTxFailure,
    ParticipantInvocation
  >;
  readonly findKnowledgeSources: (
    query: FindKnowledgeSourcesQuery,
  ) => Effect.Effect<
    FindKnowledgeSourcesSnapshot,
    Unauthenticated | ParticipantQueryTxFailure,
    ParticipantInvocation
  >;
  readonly updateProfile: (
    command: UpdateParticipantProfileCommand,
  ) => Effect.Effect<
    ParticipantProfileSnapshot,
    Unauthenticated | ParticipantMutationTxFailure,
    ParticipantInvocation
  >;
  readonly adminUpdateProfile: (
    command: AdminUpdateParticipantProfileCommand,
  ) => Effect.Effect<
    ParticipantProfileSnapshot,
    Unauthenticated | ParticipantMutationTxFailure,
    ParticipantInvocation
  >;
}

export class ParticipantProfileService extends Context.Service<
  ParticipantProfileService,
  ParticipantProfileServiceShape
>()("@nech/application/ParticipantProfileService") {}

export const ParticipantProfileServiceLive: Layer.Layer<
  ParticipantProfileService,
  never,
  ParticipantProfileUnitOfWork
> = Layer.effect(
  ParticipantProfileService,
  Effect.gen(function* () {
    const uow = yield* ParticipantProfileUnitOfWork;
    return {
      getSelf: () =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          const participant = yield* uow.transaction(principal, (repo) =>
            repo.getSelfProfile(),
          );
          return toSelfProfileSnapshot(principal, participant);
        }),
      get: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (!principal.scopes.includes("knowledge:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.getParticipant(query),
          );
        }),
      findAgents: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason:
                  "external contacts cannot search the workspace directory",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.findAgents(query),
          );
        }),
      findKnowledgeSources: (query) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason:
                  "external contacts cannot search workspace knowledge sources",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:read")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:read scope" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.findKnowledgeSources(query),
          );
        }),
      updateProfile: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind === "external-contact") {
            return yield* Effect.fail(
              new Forbidden({
                reason: "external contacts cannot update participant profiles",
              }),
            );
          }
          if (!principal.scopes.includes("knowledge:write")) {
            return yield* Effect.fail(
              new Forbidden({ reason: "missing knowledge:write scope" }),
            );
          }
          if (principal.kind !== "human" && command.setHandle) {
            return yield* Effect.fail(
              new Forbidden({
                reason: "only human participants can change their own handle",
              }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.updateParticipantProfile(command),
          );
        }),
      adminUpdateProfile: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind !== "human") {
            return yield* Effect.fail(
              new Forbidden({ reason: "workspace admin access required" }),
            );
          }
          return yield* uow.transaction(principal, (repo) =>
            repo.adminUpdateParticipantProfile(command),
          );
        }),
    };
  }),
);
