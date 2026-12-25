import type { UserId } from "@nech/auth";
import type {
  AddConversationMemberCommand,
  ChannelInstructionsSnapshot,
  ChannelInstructionVersionSnapshot,
  Conflict,
  ConversationMembershipSnapshot,
  ConversationTargetCommand,
  CreateChannelCommand,
  CreateDirectMessageCommand,
  CreatedWorkspaceSnapshot,
  CreateWorkspaceCommand,
  Forbidden,
  IdempotencyConflict,
  InvalidInput,
  InviteUnavailable,
  IssuedWorkspaceInviteSnapshot,
  IssueWorkspaceInviteCommand,
  LeftConversationSnapshot,
  PreviewWorkspaceInviteCommand,
  PublishChannelInstructionsCommand,
  RateLimited,
  RedeemWorkspaceInviteCommand,
  RemoveConversationMemberCommand,
  RenamedWorkspaceSnapshot,
  RenameWorkspaceCommand,
  RevokeWorkspaceInviteCommand,
  StorageUnavailable,
  Unauthenticated,
  UpdateChannelCommand,
  UpdateChannelMemberRoleCommand,
  WorkspaceInvitePreviewSnapshot,
  WorkspaceInviteSnapshot,
  WorkspaceMembershipSnapshot,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import {
  ParticipantInvocation,
  UnitOfWork,
  type ConversationScopeFailure,
  type InviteScopeFailure,
  type MessageTransactionScope,
  type WorkspaceRenameScopeFailure,
} from "./messaging";

export type BootstrapWorkspaceCreateFailure =
  | InvalidInput
  | Conflict
  | IdempotencyConflict
  | RateLimited
  | StorageUnavailable;

export type BootstrapInvitePreviewFailure =
  InviteUnavailable | StorageUnavailable;

export type BootstrapInviteRedeemFailure =
  InvalidInput | InviteUnavailable | Conflict | Forbidden | StorageUnavailable;

export interface WorkspaceBootstrapService {
  readonly createWorkspace: (
    userId: UserId,
    command: CreateWorkspaceCommand,
    maxOwned?: number,
  ) => Effect.Effect<CreatedWorkspaceSnapshot, BootstrapWorkspaceCreateFailure>;
  readonly previewWorkspaceInvite: (
    command: PreviewWorkspaceInviteCommand,
  ) => Effect.Effect<
    WorkspaceInvitePreviewSnapshot,
    BootstrapInvitePreviewFailure
  >;
  readonly redeemWorkspaceInvite: (
    userId: UserId,
    command: RedeemWorkspaceInviteCommand,
  ) => Effect.Effect<WorkspaceMembershipSnapshot, BootstrapInviteRedeemFailure>;
}

export class WorkspaceBootstrap extends Context.Service<
  WorkspaceBootstrap,
  WorkspaceBootstrapService
>()("@nech/application/WorkspaceBootstrap") {}

function runInTenantTx<A, E>(
  run: (scope: MessageTransactionScope) => Effect.Effect<A, E>,
): Effect.Effect<
  A,
  Unauthenticated | E | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, run);
  });
}

export interface WorkspaceServiceShape {
  readonly issueInvite: (
    command: IssueWorkspaceInviteCommand,
  ) => Effect.Effect<
    IssuedWorkspaceInviteSnapshot,
    Unauthenticated | InviteScopeFailure,
    ParticipantInvocation
  >;
  readonly listInvites: () => Effect.Effect<
    readonly WorkspaceInviteSnapshot[],
    Unauthenticated | InviteScopeFailure,
    ParticipantInvocation
  >;
  readonly revokeInvite: (
    command: RevokeWorkspaceInviteCommand,
  ) => Effect.Effect<
    WorkspaceInviteSnapshot,
    Unauthenticated | InviteScopeFailure,
    ParticipantInvocation
  >;
  readonly rename: (
    command: RenameWorkspaceCommand,
  ) => Effect.Effect<
    RenamedWorkspaceSnapshot,
    Unauthenticated | WorkspaceRenameScopeFailure,
    ParticipantInvocation
  >;
  readonly createChannel: (
    command: CreateChannelCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly updateChannel: (
    command: UpdateChannelCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly archiveChannel: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly joinChannel: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly leaveConversation: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<
    LeftConversationSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly addConversationMember: (
    command: AddConversationMemberCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly removeConversationMember: (
    command: RemoveConversationMemberCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly updateChannelMemberRole: (
    command: UpdateChannelMemberRoleCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly getChannelInstructions: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<
    ChannelInstructionsSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly publishChannelInstructions: (
    command: PublishChannelInstructionsCommand,
  ) => Effect.Effect<
    ChannelInstructionVersionSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
  readonly createDirectMessage: (
    command: CreateDirectMessageCommand,
  ) => Effect.Effect<
    ConversationMembershipSnapshot,
    Unauthenticated | ConversationScopeFailure,
    ParticipantInvocation
  >;
}

export class WorkspaceService extends Context.Service<
  WorkspaceService,
  WorkspaceServiceShape
>()("@nech/application/WorkspaceService") {}

export const WorkspaceServiceLive: Layer.Layer<
  WorkspaceService,
  never,
  UnitOfWork
> = Layer.effect(
  WorkspaceService,
  Effect.gen(function* () {
    const unitOfWork = yield* UnitOfWork;
    const withUow = <A, E>(
      run: (scope: MessageTransactionScope) => Effect.Effect<A, E>,
    ) => runInTenantTx(run).pipe(Effect.provideService(UnitOfWork, unitOfWork));

    return {
      issueInvite: (command) =>
        withUow((tx) => tx.issueWorkspaceInvite(command)),
      listInvites: () => withUow((tx) => tx.listWorkspaceInvites()),
      revokeInvite: (command) =>
        withUow((tx) => tx.revokeWorkspaceInvite(command)),
      rename: (command) => withUow((tx) => tx.renameWorkspace(command)),
      createChannel: (command) => withUow((tx) => tx.createChannel(command)),
      updateChannel: (command) => withUow((tx) => tx.updateChannel(command)),
      archiveChannel: (command) => withUow((tx) => tx.archiveChannel(command)),
      joinChannel: (command) => withUow((tx) => tx.joinChannel(command)),
      leaveConversation: (command) =>
        withUow((tx) => tx.leaveConversation(command)),
      addConversationMember: (command) =>
        withUow((tx) => tx.addConversationMember(command)),
      removeConversationMember: (command) =>
        withUow((tx) => tx.removeConversationMember(command)),
      updateChannelMemberRole: (command) =>
        withUow((tx) => tx.updateChannelMemberRole(command)),
      getChannelInstructions: (command) =>
        withUow((tx) => tx.getChannelInstructions(command)),
      publishChannelInstructions: (command) =>
        withUow((tx) => tx.publishChannelInstructions(command)),
      createDirectMessage: (command) =>
        withUow((tx) => tx.createDirectMessage(command)),
    };
  }),
);
