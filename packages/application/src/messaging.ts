import { chargeContactMessage } from "./agent-connect";
import type {
  ConversationId,
  ParticipantId,
  MessageId,
  ParticipantPrincipal,
} from "@nech/auth";
import {
  addReportHistories,
  classifyAgentReport,
  pageAgentReports,
  selectWaitingItems,
  type AgentReportConversation,
  type AgentReport,
  type AgentReportFactsSnapshot,
  type AgentReportListing,
  type AgentReportQuery,
  type HandoffUnavailable,
  type RequestUnavailable,
  type TaskReplies,
  type HeldTextsSnapshot,
  type WaitingItemsSnapshot,
  type WorkItemDetail,
  type WorkItemRef,
  type WorkLineQuery,
  type WorkLineTexts,
  type WorkQuery,
  type WorkSnapshot,
} from "@nech/domain";
import { Forbidden, InvalidInput } from "@nech/domain";
import type {
  AddConversationMemberCommand,
  AppendFailure,
  ChannelInstructionsSnapshot,
  ChannelInstructionVersionSnapshot,
  Conflict,
  ConversationFeedSnapshot,
  ConversationMembershipSnapshot,
  ConversationTargetCommand,
  ConversationUnavailable,
  CreateChannelCommand,
  CreateDirectMessageCommand,
  DeletedMessageSnapshot,
  DeleteMessageCommand,
  EditedMessageSnapshot,
  ChannelSyncListResponse,
  ChannelSyncListInput,
  ChannelSyncListDeliveriesInput,
  ChannelSyncListDeliveriesResponse,
  ChannelSyncWrite,
  ChannelSyncReceipt,
  ScheduleMessage,
  ScheduleMessageResponse,
  ListScheduledMessagesInput,
  ListScheduledMessagesResponse,
  CancelScheduledMessageInput,
  CancelScheduledMessageResponse,
  ChangeThreadPreference,
  ThreadPreference,
  ChangeThreadLabel,
  LabelChange,
  ChangeMessageReaction,
  ReactionChange,
  EditMessageCommand,
  InboxPollQuery,
  InboxPollSnapshot,
  InviteUnavailable,
  IssuedWorkspaceInviteSnapshot,
  IssueWorkspaceInviteCommand,
  LeftConversationSnapshot,
  ListMessageRevisionsQuery,
  ListMessagesQuery,
  ListThreadMessagesQuery,
  LoadWorkspaceShellQuery,
  MarkConversationReadCommand,
  MessageDeletionPreviewSnapshot,
  MessageMutationFailure,
  MessageQueryFailure,
  MessageRevisionsListSnapshot,
  HeldMessage,
  PostedMessage,
  PreviewMessageDeletionQuery,
  PublishChannelInstructionsCommand,
  ReadCursorSnapshot,
  RemoveConversationMemberCommand,
  RenamedWorkspaceSnapshot,
  RenameWorkspaceCommand,
  RevokeWorkspaceInviteCommand,
  SearchMessagesQueryCommand,
  SearchMessagesResultSnapshot,
  SendFailure,
  SendMessage,
  StorageUnavailable,
  ThreadMessagesSnapshot,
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

export type WorkspaceRenameScopeFailure =
  InvalidInput | Forbidden | Conflict | StorageUnavailable;

export type ConversationScopeFailure =
  | Forbidden
  | ConversationUnavailable
  | Conflict
  | InvalidInput
  | StorageUnavailable;

export type RealtimeTicketTxFailure =
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | StorageUnavailable;

export interface IssueStreamTicketTxInput {
  readonly tokenHash: string;
  readonly conversationId: ConversationId | null;
  readonly streamExpiresAt: Date | null;
  readonly includeOversight?: boolean | undefined;
}

export interface IssuedStreamTicketTxResult {
  readonly expiresAt: Date;
  readonly streamExpiresAt: Date;
  readonly includeOversight: boolean;
}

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

export type WorkReadFailure =
  Forbidden | RequestUnavailable | HandoffUnavailable | StorageUnavailable;

export interface MessageReadScope {
  readonly channelSyncListDeliveries: (
    input: ChannelSyncListDeliveriesInput,
  ) => Effect.Effect<
    ChannelSyncListDeliveriesResponse,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly channelSyncList: (
    input: ChannelSyncListInput,
  ) => Effect.Effect<
    ChannelSyncListResponse,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly listScheduledMessages: (
    command: ListScheduledMessagesInput,
  ) => Effect.Effect<
    ListScheduledMessagesResponse,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly loadWorkspaceShell: (
    query: LoadWorkspaceShellQuery,
  ) => Effect.Effect<WorkspaceShellSnapshot, WorkspaceShellLoadFailure>;
  readonly listConversationMessages: (
    query: ListMessagesQuery,
  ) => Effect.Effect<
    ConversationFeedSnapshot,
    MessageQueryFailure | StorageUnavailable
  >;
  readonly listThreadMessages: (
    query: ListThreadMessagesQuery,
  ) => Effect.Effect<
    ThreadMessagesSnapshot,
    MessageQueryFailure | StorageUnavailable
  >;
  readonly previewMessageDeletion: (
    query: PreviewMessageDeletionQuery,
  ) => Effect.Effect<
    MessageDeletionPreviewSnapshot,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly listHomeFacts: (query: AgentReportQuery) => Effect.Effect<
    {
      readonly tasks: AgentReportFactsSnapshot;
      readonly items: WaitingItemsSnapshot;
      readonly held: HeldTextsSnapshot;
    },
    MessageQueryFailure | StorageUnavailable
  >;
  readonly readWork: (
    query: WorkQuery,
  ) => Effect.Effect<WorkSnapshot, WorkReadFailure>;
  readonly readWorkLines: (
    lines: readonly WorkLineQuery[],
  ) => Effect.Effect<WorkLineTexts, WorkReadFailure>;
  readonly readWorkItem: (
    ref: WorkItemRef,
  ) => Effect.Effect<WorkItemDetail, WorkReadFailure>;
  readonly listSharedChats: (
    participantId: ParticipantId,
  ) => Effect.Effect<readonly AgentReportConversation[], WorkReadFailure>;
  readonly listReportReplies: (
    reports: readonly AgentReport[],
  ) => Effect.Effect<
    ReadonlyMap<MessageId, TaskReplies>,
    MessageQueryFailure | StorageUnavailable
  >;
  readonly pollInbox: (
    query: InboxPollQuery,
  ) => Effect.Effect<
    InboxPollSnapshot,
    MessageQueryFailure | StorageUnavailable
  >;
  readonly searchMessages: (
    query: SearchMessagesQueryCommand,
  ) => Effect.Effect<
    SearchMessagesResultSnapshot,
    MessageQueryFailure | StorageUnavailable
  >;
}

export interface MessageTransactionScope extends MessageReadScope {
  readonly writeChannelSync: (
    input: ChannelSyncWrite,
  ) => Effect.Effect<
    ChannelSyncReceipt,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly cancelScheduledMessage: (
    command: CancelScheduledMessageInput,
  ) => Effect.Effect<
    CancelScheduledMessageResponse,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly scheduleMessage: (
    command: ScheduleMessage,
  ) => Effect.Effect<
    ScheduleMessageResponse,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly appendMessage: (
    command: SendMessage,
  ) => Effect.Effect<
    PostedMessage | HeldMessage,
    AppendFailure | StorageUnavailable
  >;
  readonly changeThreadPreference: (
    command: ChangeThreadPreference,
  ) => Effect.Effect<
    ThreadPreference,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly changeLabel: (
    command: ChangeThreadLabel,
  ) => Effect.Effect<LabelChange, MessageMutationFailure | StorageUnavailable>;
  readonly changeReaction: (
    command: ChangeMessageReaction,
  ) => Effect.Effect<
    ReactionChange,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly editMessage: (
    command: EditMessageCommand,
  ) => Effect.Effect<
    EditedMessageSnapshot,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly deleteMessage: (
    command: DeleteMessageCommand,
  ) => Effect.Effect<
    DeletedMessageSnapshot,
    MessageMutationFailure | StorageUnavailable
  >;
  readonly listMessageRevisions: (
    query: ListMessageRevisionsQuery,
  ) => Effect.Effect<
    MessageRevisionsListSnapshot,
    MessageQueryFailure | StorageUnavailable
  >;
  readonly markConversationRead: (
    command: MarkConversationReadCommand,
  ) => Effect.Effect<
    ReadCursorSnapshot,
    MessageQueryFailure | StorageUnavailable
  >;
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
  readonly renameWorkspace: (
    command: RenameWorkspaceCommand,
  ) => Effect.Effect<RenamedWorkspaceSnapshot, WorkspaceRenameScopeFailure>;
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
  readonly issueStreamTicket: (
    input: IssueStreamTicketTxInput,
  ) => Effect.Effect<IssuedStreamTicketTxResult, RealtimeTicketTxFailure>;
}

export interface UnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (scope: MessageTransactionScope) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
  readonly readSnapshot: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (scope: MessageReadScope) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class UnitOfWork extends Context.Service<
  UnitOfWork,
  UnitOfWorkService
>()("@nech/application/UnitOfWork") {}

export function sendMessage(
  command: SendMessage,
): Effect.Effect<
  PostedMessage | HeldMessage,
  SendFailure,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    if (command.senderHarness !== undefined && principal.kind !== "machine") {
      return yield* Effect.fail(
        new InvalidInput({
          reason:
            "senderHarness is only allowed for machine agent or service principals",
          issues: [
            "senderHarness is only allowed for machine agent or service principals",
          ],
        }),
      );
    }
    yield* chargeContactMessage(principal);
    if (
      command.artefactVersionIds !== undefined &&
      command.artefactVersionIds.length > 0 &&
      !principal.scopes.includes("artefacts:read")
    ) {
      return yield* Effect.fail(
        new Forbidden({ reason: "missing artefacts:read scope" }),
      );
    }
    const unitOfWork = yield* UnitOfWork;
    const { causationId, correlationId, ...message } = command;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.appendMessage({
        ...message,
        ...(causationId === undefined ? {} : { causationId }),
        ...(correlationId === undefined ? {} : { correlationId }),
      }),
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
    return yield* unitOfWork.readSnapshot(principal, (scope) =>
      scope.loadWorkspaceShell(query),
    );
  });
}

export function listConversationMessages(
  query: ListMessagesQuery,
): Effect.Effect<
  ConversationFeedSnapshot,
  Unauthenticated | MessageQueryFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.readSnapshot(principal, (scope) =>
      scope.listConversationMessages(query),
    );
  });
}

export function listAgentReports(
  query: AgentReportQuery,
  now: Date,
): Effect.Effect<
  AgentReportListing,
  Unauthenticated | MessageQueryFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    const viewer = {
      participantId: principal.participantId,
      observedAt: query.cursor?.observedAt ?? now,
    };
    return yield* unitOfWork.readSnapshot(principal, (scope) =>
      Effect.gen(function* () {
        const { tasks, items, held } = yield* scope.listHomeFacts(query);
        const page = pageAgentReports(
          tasks.facts.map((fact) => classifyAgentReport(fact, viewer)),
          query,
          viewer,
          selectWaitingItems(items.facts, viewer),
          held.texts,
        );
        return {
          ...(query.includeSteps
            ? addReportHistories(
                page,
                tasks.facts,
                yield* scope.listReportReplies(page.reports),
              )
            : page),
          hasOlderReports:
            tasks.hasOlderReports || items.hasMoreItems || held.hasMoreTexts,
          isReadOnly: items.isReadOnly,
        };
      }),
    );
  });
}

export function editMessage(
  command: EditMessageCommand,
): Effect.Effect<
  EditedMessageSnapshot,
  Unauthenticated | MessageMutationFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.editMessage(command),
    );
  });
}

export function deleteMessage(
  command: DeleteMessageCommand,
): Effect.Effect<
  DeletedMessageSnapshot,
  Unauthenticated | MessageMutationFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.deleteMessage(command),
    );
  });
}

export function previewMessageDeletion(
  query: PreviewMessageDeletionQuery,
): Effect.Effect<
  MessageDeletionPreviewSnapshot,
  Unauthenticated | MessageMutationFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.readSnapshot(principal, (scope) =>
      scope.previewMessageDeletion(query),
    );
  });
}

export function listThreadMessages(
  query: ListThreadMessagesQuery,
): Effect.Effect<
  ThreadMessagesSnapshot,
  Unauthenticated | MessageQueryFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.readSnapshot(principal, (scope) =>
      scope.listThreadMessages(query),
    );
  });
}

export function listMessageRevisions(
  query: ListMessageRevisionsQuery,
): Effect.Effect<
  MessageRevisionsListSnapshot,
  Unauthenticated | MessageQueryFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.listMessageRevisions(query),
    );
  });
}

export function searchMessages(
  query: SearchMessagesQueryCommand,
): Effect.Effect<
  SearchMessagesResultSnapshot,
  Unauthenticated | MessageQueryFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.readSnapshot(principal, (scope) =>
      scope.searchMessages(query),
    );
  });
}

export function markConversationRead(
  command: MarkConversationReadCommand,
): Effect.Effect<
  ReadCursorSnapshot,
  Unauthenticated | MessageQueryFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.transaction(principal, (tx) =>
      tx.markConversationRead(command),
    );
  });
}

export function pollInbox(
  query: InboxPollQuery,
): Effect.Effect<
  InboxPollSnapshot,
  Unauthenticated | MessageQueryFailure | StorageUnavailable,
  ParticipantInvocation | UnitOfWork
> {
  return Effect.gen(function* () {
    const invocation = yield* ParticipantInvocation;
    const principal = yield* invocation.currentPrincipal;
    const unitOfWork = yield* UnitOfWork;
    return yield* unitOfWork.readSnapshot(principal, (scope) =>
      scope.pollInbox(query),
    );
  });
}

export interface MessagingServiceShape {
  readonly writeChannelSync: (
    input: ChannelSyncWrite,
  ) => Effect.Effect<
    ChannelSyncReceipt,
    MessageMutationFailure | StorageUnavailable | Unauthenticated,
    ParticipantInvocation
  >;
  readonly channelSyncListDeliveries: (
    input: ChannelSyncListDeliveriesInput,
  ) => Effect.Effect<
    ChannelSyncListDeliveriesResponse,
    MessageMutationFailure | StorageUnavailable | Unauthenticated,
    ParticipantInvocation
  >;
  readonly channelSyncList: (
    input: ChannelSyncListInput,
  ) => Effect.Effect<
    ChannelSyncListResponse,
    MessageMutationFailure | StorageUnavailable | Unauthenticated,
    ParticipantInvocation
  >;
  readonly scheduleMessage: (
    command: ScheduleMessage,
  ) => Effect.Effect<
    ScheduleMessageResponse,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly listScheduledMessages: (
    command: ListScheduledMessagesInput,
  ) => Effect.Effect<
    ListScheduledMessagesResponse,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly cancelScheduledMessage: (
    command: CancelScheduledMessageInput,
  ) => Effect.Effect<
    CancelScheduledMessageResponse,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly send: (
    command: SendMessage,
  ) => Effect.Effect<
    PostedMessage | HeldMessage,
    SendFailure,
    ParticipantInvocation
  >;
  readonly changeThreadPreference: (
    command: ChangeThreadPreference,
  ) => Effect.Effect<
    ThreadPreference,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly changeLabel: (
    command: ChangeThreadLabel,
  ) => Effect.Effect<
    LabelChange,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly changeReaction: (
    command: ChangeMessageReaction,
  ) => Effect.Effect<
    ReactionChange,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly edit: (
    command: EditMessageCommand,
  ) => Effect.Effect<
    EditedMessageSnapshot,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly delete: (
    command: DeleteMessageCommand,
  ) => Effect.Effect<
    DeletedMessageSnapshot,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly previewDeletion: (
    query: PreviewMessageDeletionQuery,
  ) => Effect.Effect<
    MessageDeletionPreviewSnapshot,
    Unauthenticated | MessageMutationFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly list: (
    query: ListMessagesQuery,
  ) => Effect.Effect<
    ConversationFeedSnapshot,
    Unauthenticated | MessageQueryFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly listReports: (
    query: AgentReportQuery,
    now: Date,
  ) => Effect.Effect<
    AgentReportListing,
    Unauthenticated | MessageQueryFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly listThread: (
    query: ListThreadMessagesQuery,
  ) => Effect.Effect<
    ThreadMessagesSnapshot,
    Unauthenticated | MessageQueryFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly listRevisions: (
    query: ListMessageRevisionsQuery,
  ) => Effect.Effect<
    MessageRevisionsListSnapshot,
    Unauthenticated | MessageQueryFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly search: (
    query: SearchMessagesQueryCommand,
  ) => Effect.Effect<
    SearchMessagesResultSnapshot,
    Unauthenticated | MessageQueryFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly markRead: (
    command: MarkConversationReadCommand,
  ) => Effect.Effect<
    ReadCursorSnapshot,
    Unauthenticated | MessageQueryFailure | StorageUnavailable,
    ParticipantInvocation
  >;
  readonly pollInbox: (
    query: InboxPollQuery,
  ) => Effect.Effect<
    InboxPollSnapshot,
    Unauthenticated | MessageQueryFailure | StorageUnavailable,
    ParticipantInvocation
  >;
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
      channelSyncList: (input) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.readSnapshot(principal, (tx) =>
            tx.channelSyncList(input),
          );
        }),
      channelSyncListDeliveries: (input) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.readSnapshot(principal, (tx) =>
            tx.channelSyncListDeliveries(input),
          );
        }),
      writeChannelSync: (input) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.transaction(principal, (tx) =>
            tx.writeChannelSync(input),
          );
        }),
      scheduleMessage: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.transaction(principal, (tx) =>
            tx.scheduleMessage(command),
          );
        }),
      listScheduledMessages: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.readSnapshot(principal, (tx) =>
            tx.listScheduledMessages(command),
          );
        }),
      cancelScheduledMessage: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.transaction(principal, (tx) =>
            tx.cancelScheduledMessage(command),
          );
        }),
      changeThreadPreference: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.transaction(principal, (tx) =>
            tx.changeThreadPreference(command),
          );
        }),
      changeLabel: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.transaction(principal, (tx) =>
            tx.changeLabel(command),
          );
        }),
      changeReaction: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          return yield* unitOfWork.transaction(principal, (tx) =>
            tx.changeReaction(command),
          );
        }),
      edit: (command) =>
        editMessage(command).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      delete: (command) =>
        deleteMessage(command).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      previewDeletion: (query) =>
        previewMessageDeletion(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      list: (query) =>
        listConversationMessages(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      listReports: (query, now) =>
        listAgentReports(query, now).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      listThread: (query) =>
        listThreadMessages(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      listRevisions: (query) =>
        listMessageRevisions(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      search: (query) =>
        searchMessages(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      markRead: (command) =>
        markConversationRead(command).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
      pollInbox: (query) =>
        pollInbox(query).pipe(Effect.provideService(UnitOfWork, unitOfWork)),
      loadShell: (query) =>
        loadWorkspaceShell(query).pipe(
          Effect.provideService(UnitOfWork, unitOfWork),
        ),
    };
  }),
);
