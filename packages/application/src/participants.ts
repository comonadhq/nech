import type { ParticipantPrincipal } from "@nech/auth";
import {
  Forbidden,
  type DescribeAgentCommand,
  type RenameAgentCommand,
  type AdminUpdateParticipantProfileCommand,
  type Conflict,
  type FindAgentsQuery,
  type FindAgentsSnapshot,
  type FindKnowledgeSourcesQuery,
  type FindKnowledgeSourcesSnapshot,
  type GetParticipantQuery,
  type HandleTaken,
  type InvalidInput,
  type AdminUpdatedParticipantSnapshot,
  type ParticipantProfileSnapshot,
  ParticipantUnavailable,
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
  readonly renameAgent: (
    command: RenameAgentCommand,
  ) => Effect.Effect<ParticipantProfileSnapshot, ParticipantMutationTxFailure>;
  readonly describeAgent: (
    command: DescribeAgentCommand,
  ) => Effect.Effect<ParticipantProfileSnapshot, ParticipantMutationTxFailure>;
  readonly adminUpdateParticipantProfile: (
    command: AdminUpdateParticipantProfileCommand,
  ) => Effect.Effect<
    AdminUpdatedParticipantSnapshot,
    ParticipantMutationTxFailure
  >;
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
        ...(principal.sandbox ? { sandbox: principal.sandbox } : {}),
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
  readonly renameAgent: (
    command: RenameAgentCommand,
  ) => Effect.Effect<
    ParticipantProfileSnapshot,
    Unauthenticated | ParticipantMutationTxFailure,
    ParticipantInvocation
  >;
  readonly describeAgent: (
    command: DescribeAgentCommand,
  ) => Effect.Effect<
    ParticipantProfileSnapshot,
    Unauthenticated | ParticipantMutationTxFailure,
    ParticipantInvocation
  >;
  readonly adminUpdateProfile: (
    command: AdminUpdateParticipantProfileCommand,
  ) => Effect.Effect<
    AdminUpdatedParticipantSnapshot,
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
      renameAgent: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind !== "human" || principal.authMode !== "jwt")
            return yield* new Forbidden({ reason: "Human JWT required" });
          return yield* uow.transaction(principal, (repo) =>
            repo.renameAgent(command),
          );
        }),
      describeAgent: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind !== "human" || principal.authMode !== "jwt")
            return yield* new Forbidden({ reason: "Human JWT required" });
          return yield* uow.transaction(principal, (repo) =>
            repo.describeAgent(command),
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

import type {
  RevokeAgentInput,
  RevokeAgentResult,
} from "../../domain/src/participant-profiles";
export class ParticipantAdminStore extends Context.Service<
  ParticipantAdminStore,
  {
    revokeAgent: (
      actor: ParticipantPrincipal,
      input: RevokeAgentInput,
    ) => Effect.Effect<
      | RevokeAgentResult
      | { outcome: "not_found" | "not_agent" | "forbidden" | "invalid_input" },
      StorageUnavailable
    >;
  }
>()("@nech/application/ParticipantAdminStore") {}
export function revokeAgent(input: RevokeAgentInput) {
  return Effect.gen(function* () {
    const actor = yield* (yield* ParticipantInvocation).currentPrincipal;
    if (actor.kind !== "human")
      return yield* new Forbidden({ reason: "human required" });
    const result = yield* (yield* ParticipantAdminStore).revokeAgent(
      actor,
      input,
    );
    switch (result.outcome) {
      case "revoked":
      case "already_revoked":
        return result;
      case "not_found":
        return yield* new ParticipantUnavailable({
          reason: "participant not found",
        });
      case "not_agent":
      case "forbidden":
      case "invalid_input":
        return yield* new Forbidden({ reason: "agent revocation denied" });
      default:
        return result satisfies never;
    }
  });
}
