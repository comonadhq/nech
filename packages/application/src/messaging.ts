import type { ParticipantPrincipal } from "@nech/auth";
import type {
  AddConversationMemberCommand,
  AppendFailure,
  ChannelInstructionsSnapshot,
  ChannelInstructionVersionSnapshot,
  Conflict,
  ConversationMembershipSnapshot,
  ConversationTargetCommand,
  ConversationUnavailable,
  CreateChannelCommand,
  CreateDirectMessageCommand,
  Forbidden,
  InvalidInput,
  InviteUnavailable,
  IssuedWorkspaceInviteSnapshot,
  IssueWorkspaceInviteCommand,
  LeftConversationSnapshot,
  LoadWorkspaceShellQuery,
  PostedMessage,
  PublishChannelInstructionsCommand,
  RemoveConversationMemberCommand,
  RevokeWorkspaceInviteCommand,
  SendFailure,
  SendMessage,
  StorageUnavailable,
  Unauthenticated,
  UpdateChannelCommand,
  UpdateChannelMemberRoleCommand,
  WorkspaceInviteSnapshot,
  WorkspaceShellLoadFailure,
  WorkspaceShellSnapshot,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";

export type InviteScopeFailure =
  Forbidden | InviteUnavailable | StorageUnavailable;

export type ConversationScopeFailure =
  | Forbidden
  | ConversationUnavailable
  | Conflict
  | InvalidInput
  | StorageUnavailable;

export interface ParticipantInvocationService {
  readonly currentPrincipal: Effect.Effect<
    ParticipantPrincipal,
    Unauthenticated
  >;
}

export class ParticipantInvocation extends Context.Service<
  ParticipantInvocation,
  ParticipantInvocationService
>()("@nech/application/ParticipantInvocation") {}

export interface MessageTransactionScope {
  readonly appendMessage: (
    command: SendMessage,
  ) => Effect.Effect<PostedMessage, AppendFailure | StorageUnavailable>;
  readonly loadWorkspaceShell: (
    query: LoadWorkspaceShellQuery,
  ) => Effect.Effect<WorkspaceShellSnapshot, WorkspaceShellLoadFailure>;
  readonly issueWorkspaceInvite: (
    command: IssueWorkspaceInviteCommand,
  ) => Effect.Effect<IssuedWorkspaceInviteSnapshot, InviteScopeFailure>;
  readonly listWorkspaceInvites: () => Effect.Effect<
    readonly WorkspaceInviteSnapshot[],
    InviteScopeFailure
  >;
  readonly revokeWorkspaceInvite: (
    command: RevokeWorkspaceInviteCommand,
  ) => Effect.Effect<WorkspaceInviteSnapshot, InviteScopeFailure>;
  readonly createChannel: (
    command: CreateChannelCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
  readonly updateChannel: (
    command: UpdateChannelCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
  readonly archiveChannel: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
  readonly joinChannel: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
  readonly leaveConversation: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<LeftConversationSnapshot, ConversationScopeFailure>;
  readonly addConversationMember: (
    command: AddConversationMemberCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
  readonly removeConversationMember: (
    command: RemoveConversationMemberCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
  readonly updateChannelMemberRole: (
    command: UpdateChannelMemberRoleCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
  readonly getChannelInstructions: (
    command: ConversationTargetCommand,
  ) => Effect.Effect<ChannelInstructionsSnapshot, ConversationScopeFailure>;
  readonly publishChannelInstructions: (
    command: PublishChannelInstructionsCommand,
  ) => Effect.Effect<
    ChannelInstructionVersionSnapshot,
    ConversationScopeFailure
  >;
  readonly createDirectMessage: (
    command: CreateDirectMessageCommand,
  ) => Effect.Effect<ConversationMembershipSnapshot, ConversationScopeFailure>;
}

export interface UnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (scope: MessageTransactionScope) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class UnitOfWork extends Context.Service<
  UnitOfWork,
  UnitOfWorkService
>()("@nech/application/UnitOfWork") {}

export function sendMessage(
  command: SendMessage,
): Effect.Effect<
  PostedMessage,
  SendFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.appendMessage(command),
    );
  });
}

export function loadWorkspaceShell(
  query: LoadWorkspaceShellQuery,
): Effect.Effect<
  WorkspaceShellSnapshot,
  Unauthenticated | WorkspaceShellLoadFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.loadWorkspaceShell(query),
    );
  });
}

export interface MessagingServiceShape {
  readonly send: (
    command: SendMessage,
  ) => Effect.Effect<PostedMessage, SendFailure, ParticipantInvocation>;
  readonly loadShell: (
    query: LoadWorkspaceShellQuery,
  ) => Effect.Effect<
    WorkspaceShellSnapshot,
    Unauthenticated | WorkspaceShellLoadFailure,
    ParticipantInvocation
  >;
}

export class MessagingService extends Context.Service<
  MessagingService,
  MessagingServiceShape
>()("@nech/application/MessagingService") {}

export const MessagingServiceLive: Layer.Layer<
  MessagingService,
  never,
  UnitOfWork
> = Layer.effect(
  MessagingService,
  Effect.gen(function* () {
    const unitOfWork = yield* UnitOfWork;
    return {
      send: (command) =>
        sendMessage(command).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      loadShell: (query) =>
        loadWorkspaceShell(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
    };
  }),
);
