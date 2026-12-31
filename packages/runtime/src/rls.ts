import {
  APP_UPLOAD_LIMITS,
  UPLOAD_ADDRESS_LIFE_SECONDS,
  UPLOAD_LIMITS,
  uploadLimitsFor,
  type StartedUploadSnapshot,
  type UploadAddressPlace,
  type UploadLimit,
  type UploadLimits,
} from "@nech/domain";
import { ComplianceStore } from "@nech/application";
import { EXPORT_OWNER_ONLY, EXPORT_REQUESTER_ONLY } from "@nech/contracts";
import {
  listAuditEventsInTx,
  getAuditEventInTx,
  getComplianceSettingsInTx,
  updateRetentionSettingsInTx,
  redactCorrelatedMessageInTx,
  createWorkspaceExportInTx,
  listWorkspaceExportsInTx,
  resolveWorkspaceExportDownloadInTx,
  requestWorkspaceDeletionInTx,
  cancelWorkspaceDeletionInTx,
  type HeldFileRecord,
} from "@nech/db";
import {
  QuotaExceeded,
  type BillingMode,
  QUOTA_DIMENSIONS,
  type GetKnowledgeRequestQuery,
} from "@nech/domain";
import { BillingStore, ParticipantAdminStore } from "@nech/application";
import {
  type DbFailure,
  getBillingSummaryInTx,
  getCheckoutContextInTx,
  attachBillingCustomerInTx,
  revokeAgentParticipantInTx,
  mapQuotaError,
} from "@nech/db";
function storageError(error: DbFailure) {
  return error._tag === "QuotaExceeded"
    ? new StorageUnavailable({
        reason: error.reason,
        quota: new QuotaExceeded({ refusal: error.refusal }),
      })
    : new StorageUnavailable({ reason: error.reason });
}
import {
  decidePendingAnswerInTx,
  endAnswerPermissionInTx,
  listAnswerPermissionsInTx,
  listHeldFilesInTx,
  listPendingAnswersInTx,
  listPendingMessagesInTx,
  readHeldMessageExtrasInTx,
  findTextsAfterQuestionInTx,
  loadAnswerPartiesInTx,
  type AnswerPartyRecord,
  type PendingAnswerDbFailure,
  type PendingAnswerRecord,
  type HeldMessageExtrasRecord,
  type TextAfterQuestionRecord,
  type PendingMessageRecord,
} from "@nech/db";
import {
  DEFAULT_PENDING_ANSWER_LIMIT,
  type ListAnswerPermissionsResponse,
  type ListHeldFilesResponse,
  type ListPendingAnswersInput,
  type ListPendingAnswersResponse,
  type PendingAnswer,
  type PendingMessage,
} from "@nech/domain";
import {
  parseIdempotencyKey,
  parseParticipantId,
  type ParticipantId,
} from "@nech/auth";
import { ApprovalStore, type ApprovalFailure } from "@nech/application";
import {
  type ApprovalDbFailure,
  withApprovalTransaction,
  requestApprovalInTx,
  decideApprovalInTx,
  getApprovalInTx,
  listApprovalsInTx,
  consumeApprovalInTx,
  cancelApprovalInTx,
} from "@nech/db";
import {
  ApprovalUnavailable,
  ApprovalStale,
  APPROVAL_STALE_REASONS,
  RequestApprovalResponseSchema,
  DecideApprovalResponseSchema,
  GetApprovalResponseSchema,
  ListApprovalsResponseSchema,
} from "@nech/domain";
import { GovernanceStore, type GovernanceFailure } from "@nech/application";
import {
  type GovernanceDbFailure,
  setPolicyInTx,
  listPoliciesInTx,
  getEffectivePolicyInTx,
  listHeldWakesInTx,
  releaseHeldWakeAdminInTx,
} from "@nech/db";
import {
  SetPolicyResponseSchema,
  ListPoliciesResponseSchema,
  GetEffectivePolicyResponseSchema,
  ListHeldWakesResponseSchema,
} from "@nech/domain";
import {
  EARLIER_DEFAULT_KNOWLEDGE_TTL_SECONDS,
  PolicyBudgetExceeded,
} from "@nech/domain";
import {
  AgentConnectStore,
  type AgentConnectRepository,
  type AgentConnectFailure,
  ArtefactObjectStore,
  ArtefactUnitOfWork,
  ConnectionUnitOfWork,
  HandoffUnitOfWork,
  KnowledgeUnitOfWork,
  MemoryUnitOfWork,
  OAuthStore,
  ObjectAlreadyExists,
  ObjectNotFound,
  ObjectTooLarge,
  OversightUnitOfWork,
  ParticipantProfileUnitOfWork,
  RequestUnitOfWork,
  SemanticSearchPort,
  UnitOfWork,
  WorkspaceBootstrap,
  type AdminCancelOutcome,
  type AnswerKnowledgeOutcome,
  type ArtefactDownloadTxFailure,
  type ArtefactMutationTxFailure,
  type ArtefactObjectStoreService,
  type ArtefactQueryTxFailure,
  type ArtefactRepository,
  type ArtefactUnitOfWorkService,
  type BootstrapInvitePreviewFailure,
  type BootstrapInviteRedeemFailure,
  type BootstrapWorkspaceCreateFailure,
  type CancelKnowledgeOutcome,
  type ConnectionAdminScope,
  type ConnectionScopeFailure,
  type ConnectionUnitOfWorkService,
  type ConversationScopeFailure,
  type DeliveryAdminScopeFailure,
  type HandoffMutationTxFailure,
  type HandoffQueryTxFailure,
  type HandoffRepository,
  type HandoffUnitOfWorkService,
  type InviteScopeFailure,
  type IssuedStreamTicketTxResult,
  type IssueStreamTicketTxInput,
  type KnowledgeMutationTxFailure,
  type KnowledgeQueryTxFailure,
  type KnowledgeRepository,
  type KnowledgeUnitOfWorkService,
  type MemoryMutationTxFailure,
  type MemoryQueryTxFailure,
  type MemoryRepository,
  type MemoryUnitOfWorkService,
  type MessageReadScope,
  type WorkReadFailure,
  type MessageTransactionScope,
  type OAuthStoreService,
  type OversightDownloadTxFailure,
  type OversightRepository,
  type OversightTxFailure,
  type OversightUnitOfWorkService,
  type ParticipantMutationTxFailure,
  type ParticipantProfileRepository,
  type ParticipantProfileUnitOfWorkService,
  type ParticipantQueryTxFailure,
  type PreflightPublishOutcome,
  type RealtimeTicketTxFailure,
  type RenewRequestLeaseOutcome,
  type RequestMutationTxFailure,
  type RequestQueryTxFailure,
  type RequestRepository,
  type RequestTransitionOutcome,
  type RequestUnitOfWorkService,
  type SemanticSearchPortService,
  type UnitOfWorkService,
  type WorkspaceBootstrapService,
  type WorkspaceRenameScopeFailure,
} from "@nech/application";
import type {
  ParticipantPrincipal,
  SecretCipher,
  UserId,
  Result,
} from "@nech/auth";
import {
  createInvitationInTx,
  listInvitationsInTx,
  revokeInvitationInTx,
  getContactByIdInTx,
  listContactsInTx,
  approveContactInTx,
  blockContactInTx,
  unblockContactInTx,
  revokeContactInTx,
  rotateContactCredentialInTx,
  beginDomainVerificationInTx,
  completeDomainVerificationInTx,
  getContactSelfInTx,
  setContactDomainInTx,
  setContactWebhookInTx,
  deleteContactWebhookInTx,
  getConnectLimitsInTx,
  setConnectLimitsInTx,
  type AgentConnectFailure as DbAgentConnectFailure,
  addConversationMemberInTx,
  adminCancelHandoffInTx,
  adminCancelRequestInTx,
  adminRevokeArtefactInTx,
  describeAgentInTx,
  renameAgentInTx,
  adminUpdateParticipantInTx,
  answerKnowledgeRequestInTx,
  findCitedFactsInTx,
  findFactsForQuestionsInTx,
  findKeptFactInTx,
  type AnswerKnowledgeInputRecord,
  type AskKnowledgeInputRecord,
  type KnowledgeRequestSummaryRecord,
  type SimilarFactRecord,
  appendOrHoldMessageInTx,
  archiveChannelInTx,
  askKnowledgeInTx,
  cancelKnowledgeRequestInTx,
  createChannelInTx,
  assertCanCreateConnectionTargetInTx,
  assertCanManageConnectionInTx,
  createConnectionInTx,
  createDirectMessageInTx,
  createHandoffInTx,
  createMemoryInTx,
  createRequestInTx,
  createRequestBatchInTx,
  createWorkspaceWithGeneral,
  deleteMessageInTx,
  previewMessageDeletionInTx,
  listChannelSyncsInTx,
  listChannelSyncDeliveriesInTx,
  writeChannelSyncInTx,
  scheduleMessageInTx,
  listScheduledMessagesInTx,
  cancelScheduledMessageInTx,
  changeThreadPreferenceInTx,
  changeThreadLabelInTx,
  changeMessageReactionInTx,
  editMessageInTx,
  exchangeCode,
  findAgentsInTx,
  findKnowledgeSourcesInTx,
  findMemoryExtractionAndLoadMessagesInTx,
  getArtefactInTx,
  getHandoffExportInTx,
  getHandoffInTx,
  getKnowledgeRequestInTx,
  getMemoryInTx,
  getParticipantInTx,
  getSelfProfileInTx,
  getRequestOriginMessageIdInTx,
  getRequestStatusInTx,
  createSandboxTokenInTx,
  listSandboxTokensInTx,
  revokeSandboxTokenInTx,
  issueCredentialInTx,
  issueOAuthAuthorizationCodeInTx,
  lockCimdOAuthClientInTx,
  issueStreamTicketInTx,
  issueWorkspaceInviteInTx,
  joinPublicChannelInTx,
  leaveConversationInTx,
  listArtefactsInTx,
  listChannelInstructionsInTx,
  listConnectionApprovalsInTx,
  listConnectionCredentialsInTx,
  listHomeFactsInTx,
  listSharedChatsInTx,
  readWorkInTx,
  readWorkItemInTx,
  readWorkLinesInTx,
  listReportRepliesInTx,
  listConversationMessagesInTx,
  listCorrelatedMessagesInTx,
  listConnectionSigningSecretsInTx,
  listDeliveriesInTx,
  listHandoffsInTx,
  listKnowledgeRequestsInTx,
  listMemoriesInTx,
  listMemoryConflictsInTx,
  listMemoryVersionsInTx,
  listMessageRevisionsInTx,
  listOversightConversationsInTx,
  listOversightEntitiesInTx,
  listOversightMessagesInTx,
  listOversightRevisionsInTx,
  listOversightThreadInTx,
  listRequestsInTx,
  listThreadMessagesInTx,
  listWorkspaceConnectionsInTx,
  listWorkspaceInvitesInTx,
  loadWorkspaceShellInTx,
  lookupOAuthClient,
  markConversationReadInTx,
  MESSAGE_READ_SNAPSHOT,
  openOversightConversationInTx,
  pollInboxInTx,
  prepareUploadInTx,
  previewWorkspaceInvite,
  resolveOversightArtefactDownloadInTx,
  searchOversightMessagesInTx,
  type OversightArtefactDownloadDbFailure,
  type OversightDbFailure,
  closeAppUploadInTx,
  createUploadAddressInTx,
  startAppUploadInTx,
  takeUploadTryInTx,
  storeUploadInTx,
  publishChannelInstructionsInTx,
  recordMemoryExtractionInTx,
  redeemWorkspaceInvite,
  redriveDeliveriesInTx,
  refreshToken,
  registerOAuthClient,
  removeConversationMemberInTx,
  renameWorkspaceInTx,
  renewRequestLeaseInTx,
  requestHandoffExportInTx,
  resolveArtefactDownloadInTx,
  resolveHeldFileInTx,
  revokeArtefactInTx,
  revokeConnectionInTx,
  revokeConnectionSecretInTx,
  revokeCredentialInTx,
  revokeToken,
  revokeWorkspaceInviteInTx,
  rotateCredentialInTx,
  searchMemories,
  searchMessagesInTx,
  setConnectionSecretInTx,
  touchCimdOAuthClientCache,
  upsertCimdOAuthClient,
  lookupOAuthClientByUri,
  transitionHandoffInTx,
  transitionMemoryInTx,
  transitionRequestInTx,
  updateChannelInTx,
  updateChannelMemberRoleInTx,
  setConnectionPayloadModeInTx,
  getWorkspaceConnectionInTx,
  updateConnectionDestinationInTx,
  updateConnectionProviderInTx,
  updateParticipantProfileInTx,
  withRlsTransaction,
  type AppendFailure as DbAppendFailure,
  type ArtefactDbFailure,
  type ConnectionAdminFailure as DbConnectionAdminFailure,
  type ConversationLifecycleFailure as DbConversationFailure,
  type DeliveryAdminFailure as DbDeliveryAdminFailure,
  type HandoffMutationDbFailure,
  type HandoffQueryDbFailure,
  type InviteManageFailure as DbInviteManageFailure,
  type InviteRedeemFailure as DbInviteRedeemFailure,
  type IssueOAuthCodeFailure as DbIssueOAuthCodeFailure,
  type KnowledgeMutationFailure as DbKnowledgeMutationFailure,
  type KnowledgeQueryFailure as DbKnowledgeQueryFailure,
  type MemoryDbFailure,
  type MessageMutationFailure as DbMessageMutationFailure,
  type MessageQueryFailure as DbMessageQueryFailure,
  type ParticipantMutationFailure as DbParticipantMutationFailure,
  type ParticipantQueryFailure as DbParticipantQueryFailure,
  type RealtimeTicketFailure as DbRealtimeTicketFailure,
  type RequestMutationFailure as DbRequestMutationFailure,
  type RequestQueryFailure as DbRequestQueryFailure,
  type RlsDb,
  type RlsTransactionOptions,
  type RlsTx,
  type StorageFailure,
  type TransitionMemoryDbInput,
  type WorkspaceCreateFailure as DbWorkspaceCreateFailure,
  type WorkspaceRenameFailure as DbWorkspaceRenameFailure,
  type WorkQueryFailure as DbWorkQueryFailure,
  type WorkspaceShellLoadFailure as DbShellLoadFailure,
} from "@nech/db";
import {
  ArtefactNotReady,
  ArtefactQuarantined,
  ArtefactRevoked,
  ArtefactScanFailed,
  ArtefactUnavailable,
  ClaimCapabilityMissing,
  ClaimLeaseStale,
  Conflict,
  ContactWebhookManagedByContact,
  ConnectionUnavailable,
  ConversationUnavailable,
  CredentialUnavailable,
  DeliveryUnavailable,
  encodeHandoffListCursor,
  encodeMemoryConflictCursor,
  encodeMemoryListCursor,
  encodeMemorySearchCursor,
  Forbidden,
  HandleTaken,
  HandoffExportUnavailable,
  HandoffUnavailable,
  HumanConfirmationRequired,
  IdempotencyConflict,
  InvalidInput,
  InvalidTransition,
  InvitationSummarySchema,
  ContactSelfSchema,
  ManagedContactSchema,
  DestinationRejected,
  InviteUnavailable,
  KnowledgeRequestUnavailable,
  MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
  MemoryUnavailable,
  MemoryVersionConflict,
  MessageUnavailable,
  ParticipantUnavailable,
  RateLimited,
  RequestUnavailable,
  SecretUnavailable,
  StorageUnavailable,
  Unauthenticated,
  type AddConversationMemberCommand,
  type AppendFailure,
  type ChannelInstructionsSnapshot,
  type ChannelInstructionVersionSnapshot,
  type ConversationMembershipSnapshot,
  type ConversationTargetCommand,
  type CreateChannelCommand,
  type CreateDirectMessageCommand,
  type CreatedWorkspaceSnapshot,
  type CreateWorkspaceCommand,
  type DeletedMessageSnapshot,
  type DeleteMessageCommand,
  type MessageDeletionPreviewSnapshot,
  type PreviewMessageDeletionQuery,
  type EditedMessageSnapshot,
  type EditMessageCommand,
  type ConversationFeedSnapshot,
  type InboxPollQuery,
  type InboxPollSnapshot,
  type IssuedWorkspaceInviteSnapshot,
  type IssueWorkspaceInviteCommand,
  type LeftConversationSnapshot,
  type ListMessageRevisionsQuery,
  type AgentReport,
  type AgentReportQuery,
  type WorkItemRef,
  type WorkLineQuery,
  type WorkQuery,
  type ListMessagesQuery,
  type ListThreadMessagesQuery,
  type LoadWorkspaceShellQuery,
  type MarkConversationReadCommand,
  type MessageMutationFailure,
  type MessageQueryFailure,
  type MessageRevisionsListSnapshot,
  type HeldMessage,
  type PostedMessage,
  type PreviewWorkspaceInviteCommand,
  type PublishChannelInstructionsCommand,
  type ReadCursorSnapshot,
  type RedeemWorkspaceInviteCommand,
  type RemoveConversationMemberCommand,
  type RenamedWorkspaceSnapshot,
  type RenameWorkspaceCommand,
  type RevokeWorkspaceInviteCommand,
  type SearchMessagesQueryCommand,
  type SearchMessagesResultSnapshot,
  type SendMessage,
  type ThreadMessagesSnapshot,
  type TransitionMemoryCommand,
  type UpdateChannelCommand,
  type UpdateChannelMemberRoleCommand,
  type WorkspaceInvitePreviewSnapshot,
  type WorkspaceInviteSnapshot,
  type WorkspaceMembershipSnapshot,
  type WorkspaceShellLoadFailure,
  type WorkspaceShellSnapshot,
} from "@nech/domain";
import { Effect, Exit, Fiber, Layer, Schema } from "effect";
import { redactSecrets } from "./redaction";
import type {
  ArtefactObjectStoreClient,
  ArtefactObjectStoreError,
} from "./storage-client";

function mapDbFailure(
  error: DbAppendFailure | StorageFailure,
): AppendFailure | StorageUnavailable {
  switch (error._tag) {
    case "PolicyBudgetExceeded":
      return new PolicyBudgetExceeded(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "ArtefactUnavailable":
      return new ArtefactUnavailable({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapMessageMutationFailure(
  error: DbMessageMutationFailure | StorageFailure,
): MessageMutationFailure | StorageUnavailable {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapMessageQueryFailure(
  error: DbMessageQueryFailure | StorageFailure,
): MessageQueryFailure | StorageUnavailable {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapWorkFailure(
  error: DbWorkQueryFailure | StorageFailure,
): WorkReadFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "RequestUnavailable":
      return new RequestUnavailable({ reason: error.reason });
    case "HandoffUnavailable":
      return new HandoffUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapShellDbFailure(
  error: DbShellLoadFailure | StorageFailure,
): WorkspaceShellLoadFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapInviteManageFailure(
  error: DbInviteManageFailure | StorageFailure,
): InviteScopeFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "InviteUnavailable":
      return new InviteUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapConversationFailure(
  error: DbConversationFailure | StorageFailure,
): ConversationScopeFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapWorkspaceCreateFailure(
  error: DbWorkspaceCreateFailure | StorageFailure,
): BootstrapWorkspaceCreateFailure {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "SlugConflict":
      return new Conflict({ reason: error.reason });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "LimitReached":
      return new RateLimited({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapWorkspaceRenameFailure(
  error: DbWorkspaceRenameFailure | DbFailure,
): WorkspaceRenameScopeFailure {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "SlugConflict":
      return new Conflict({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapInviteRedeemFailure(
  error: DbInviteRedeemFailure | StorageFailure,
): BootstrapInviteRedeemFailure {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "InviteUnavailable":
      return new InviteUnavailable({ reason: error.reason });
    case "AlreadyMember":
      return new Conflict({ reason: error.reason });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapRealtimeTicketFailure(
  error: DbRealtimeTicketFailure | StorageFailure,
): RealtimeTicketTxFailure {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Unauthenticated":
      return new Unauthenticated({ reason: error.reason });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function runDbCall<A, E, OutE>(
  run: () => Promise<
    | { readonly ok: true; readonly value: A }
    | { readonly ok: false; readonly error: E }
  >,
  mapError: (error: E) => OutE,
): Effect.Effect<A, OutE | StorageUnavailable> {
  return Effect.uninterruptible(
    Effect.tryPromise({
      try: run,
      catch: (error) =>
        storageError(
          mapQuotaError(error) ?? {
            _tag: "StorageUnavailable",
            reason: errorMessage(error),
          },
        ),
    }),
  ).pipe(
    Effect.flatMap((result) =>
      result.ok
        ? Effect.succeed(result.value)
        : Effect.fail(mapError(result.error)),
    ),
  );
}

function createMessageReadScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): MessageReadScope {
  return {
    channelSyncList: (command) =>
      runDbCall(
        () => listChannelSyncsInTx(rlsTx, command),
        mapMessageMutationFailure,
      ),
    channelSyncListDeliveries: (command) =>
      runDbCall(
        () => listChannelSyncDeliveriesInTx(rlsTx, command),
        mapMessageMutationFailure,
      ),
    listScheduledMessages: (command) =>
      runDbCall(
        () => listScheduledMessagesInTx(rlsTx, command),
        mapMessageMutationFailure,
      ),
    loadWorkspaceShell: (
      query: LoadWorkspaceShellQuery,
    ): Effect.Effect<WorkspaceShellSnapshot, WorkspaceShellLoadFailure> =>
      runDbCall(
        () =>
          loadWorkspaceShellInTx(rlsTx, principal, {
            groupPrefix: query.groupPrefix,
            ...(query.channelSlug !== undefined
              ? { channelSlug: query.channelSlug }
              : {}),
            ...(query.conversationId !== undefined
              ? { conversationId: query.conversationId }
              : {}),
            messageLimit: query.messageLimit,
            includeDirectory: query.includeDirectory,
            includeUnread: query.includeUnread,
          }),
        mapShellDbFailure,
      ),

    listConversationMessages: (
      query: ListMessagesQuery,
    ): Effect.Effect<
      ConversationFeedSnapshot,
      MessageQueryFailure | StorageUnavailable
    > =>
      runDbCall(
        () =>
          query.correlationId !== undefined
            ? listCorrelatedMessagesInTx(
                rlsTx,
                principal,
                query,
                query.correlationId,
              )
            : listConversationMessagesInTx(rlsTx, principal, query),
        mapMessageQueryFailure,
      ),

    listHomeFacts: (query: AgentReportQuery) =>
      runDbCall(
        () => listHomeFactsInTx(rlsTx, principal, query),
        mapMessageQueryFailure,
      ),

    readWork: (query: WorkQuery) =>
      runDbCall(() => readWorkInTx(rlsTx, principal, query), mapWorkFailure),

    readWorkItem: (ref: WorkItemRef) =>
      runDbCall(() => readWorkItemInTx(rlsTx, principal, ref), mapWorkFailure),

    readWorkLines: (lines: readonly WorkLineQuery[]) =>
      runDbCall(
        () => readWorkLinesInTx(rlsTx, principal, lines),
        mapWorkFailure,
      ),

    listSharedChats: (participantId: ParticipantId) =>
      runDbCall(
        () => listSharedChatsInTx(rlsTx, principal, participantId),
        mapWorkFailure,
      ),

    listReportReplies: (reports: readonly AgentReport[]) =>
      runDbCall(
        () =>
          listReportRepliesInTx(
            rlsTx,
            principal,
            reports.map(({ rootMessageId, conversation, ai }) => ({
              rootMessageId,
              conversationId: conversation.conversationId,
              aiParticipantId: ai.participantId,
            })),
          ),
        mapMessageQueryFailure,
      ),

    previewMessageDeletion: (
      query: PreviewMessageDeletionQuery,
    ): Effect.Effect<
      MessageDeletionPreviewSnapshot,
      MessageMutationFailure | StorageUnavailable
    > =>
      runDbCall(
        () => previewMessageDeletionInTx(rlsTx, principal, query),
        mapMessageMutationFailure,
      ),

    listThreadMessages: (
      query: ListThreadMessagesQuery,
    ): Effect.Effect<
      ThreadMessagesSnapshot,
      MessageQueryFailure | StorageUnavailable
    > =>
      runDbCall(
        () =>
          listThreadMessagesInTx(
            rlsTx,
            principal,
            query.conversationId,
            query.threadRootMessageId,
            query.limit,
            query.afterSequence,
          ),
        mapMessageQueryFailure,
      ),

    pollInbox: (
      query: InboxPollQuery,
    ): Effect.Effect<
      InboxPollSnapshot,
      MessageQueryFailure | StorageUnavailable
    > =>
      runDbCall(
        () => pollInboxInTx(rlsTx, principal, query),
        mapMessageQueryFailure,
      ),

    searchMessages: (
      query: SearchMessagesQueryCommand,
    ): Effect.Effect<
      SearchMessagesResultSnapshot,
      MessageQueryFailure | StorageUnavailable
    > =>
      runDbCall(
        () =>
          searchMessagesInTx(rlsTx, principal, {
            groupPrefix: query.groupPrefix,
            query: query.query,
            ...(query.conversationId !== undefined
              ? { conversationId: query.conversationId }
              : {}),
            ...(query.senderParticipantId !== undefined
              ? { senderParticipantId: query.senderParticipantId }
              : {}),
            limit: query.limit,
          }),
        mapMessageQueryFailure,
      ),
  };
}

function createMessageTransactionScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
  cipher?: SecretCipher,
): MessageTransactionScope {
  return {
    ...createMessageReadScope(rlsTx, principal),

    appendMessage: (
      command: SendMessage,
    ): Effect.Effect<
      PostedMessage | HeldMessage,
      AppendFailure | StorageUnavailable
    > =>
      runDbCall(
        () => appendOrHoldMessageInTx(rlsTx, principal, command),
        mapDbFailure,
      ),

    writeChannelSync: (command) =>
      runDbCall(
        () =>
          writeChannelSyncInTx(rlsTx, principal.workspaceId, command, cipher),
        mapMessageMutationFailure,
      ),
    scheduleMessage: (command) =>
      runDbCall(
        () => scheduleMessageInTx(rlsTx, command),
        mapMessageMutationFailure,
      ),
    cancelScheduledMessage: (command) =>
      runDbCall(
        () => cancelScheduledMessageInTx(rlsTx, command),
        mapMessageMutationFailure,
      ),
    changeThreadPreference: (command) =>
      runDbCall(
        () => changeThreadPreferenceInTx(rlsTx, command),
        mapMessageMutationFailure,
      ),
    changeLabel: (command) =>
      runDbCall(
        () => changeThreadLabelInTx(rlsTx, principal, command),
        mapMessageMutationFailure,
      ),
    changeReaction: (command) =>
      runDbCall(
        () => changeMessageReactionInTx(rlsTx, principal, command),
        mapMessageMutationFailure,
      ),
    editMessage: (
      command: EditMessageCommand,
    ): Effect.Effect<
      EditedMessageSnapshot,
      MessageMutationFailure | StorageUnavailable
    > =>
      runDbCall(
        () =>
          editMessageInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            messageId: command.messageId,
            blocks: command.blocks,
            ...(command.mentionParticipantIds !== undefined
              ? { mentionParticipantIds: command.mentionParticipantIds }
              : {}),
            ...(command.expectedRevision !== undefined
              ? { expectedRevision: command.expectedRevision }
              : {}),
          }),
        mapMessageMutationFailure,
      ),

    deleteMessage: (
      command: DeleteMessageCommand,
    ): Effect.Effect<
      DeletedMessageSnapshot,
      MessageMutationFailure | StorageUnavailable
    > =>
      runDbCall(
        () =>
          deleteMessageInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            messageId: command.messageId,
            ...(command.deleteFiles !== undefined
              ? { deleteFiles: command.deleteFiles }
              : {}),
            ...(command.artefactIds !== undefined
              ? { artefactIds: command.artefactIds }
              : {}),
          }),
        mapMessageMutationFailure,
      ),

    listMessageRevisions: (
      query: ListMessageRevisionsQuery,
    ): Effect.Effect<
      MessageRevisionsListSnapshot,
      MessageQueryFailure | StorageUnavailable
    > =>
      runDbCall(
        () =>
          listMessageRevisionsInTx(
            rlsTx,
            principal,
            query.conversationId,
            query.messageId,
          ),
        mapMessageQueryFailure,
      ),

    markConversationRead: (
      command: MarkConversationReadCommand,
    ): Effect.Effect<
      ReadCursorSnapshot,
      MessageQueryFailure | StorageUnavailable
    > =>
      runDbCall(
        () =>
          markConversationReadInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            ...(command.lastReadSequence !== undefined
              ? { lastReadSequence: command.lastReadSequence }
              : {}),
          }),
        mapMessageQueryFailure,
      ),

    issueWorkspaceInvite: (
      command: IssueWorkspaceInviteCommand,
    ): Effect.Effect<IssuedWorkspaceInviteSnapshot, InviteScopeFailure> =>
      runDbCall(
        () =>
          issueWorkspaceInviteInTx(rlsTx, principal, {
            role: command.role,
            expiresInHours: command.expiresInHours,
          }),
        mapInviteManageFailure,
      ),

    listWorkspaceInvites: (): Effect.Effect<
      readonly WorkspaceInviteSnapshot[],
      InviteScopeFailure
    > =>
      runDbCall(
        () => listWorkspaceInvitesInTx(rlsTx, principal),
        mapInviteManageFailure,
      ),

    revokeWorkspaceInvite: (
      command: RevokeWorkspaceInviteCommand,
    ): Effect.Effect<WorkspaceInviteSnapshot, InviteScopeFailure> =>
      runDbCall(
        () => revokeWorkspaceInviteInTx(rlsTx, principal, command.inviteId),
        mapInviteManageFailure,
      ),

    renameWorkspace: (
      command: RenameWorkspaceCommand,
    ): Effect.Effect<RenamedWorkspaceSnapshot, WorkspaceRenameScopeFailure> =>
      runDbCall(
        () =>
          renameWorkspaceInTx(rlsTx, {
            ...(command.slug !== undefined ? { slug: command.slug } : {}),
            ...(command.name !== undefined ? { name: command.name } : {}),
          }),
        mapWorkspaceRenameFailure,
      ),

    createChannel: (
      command: CreateChannelCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () =>
          createChannelInTx(rlsTx, principal, {
            groupPath: command.groupPath,
            slug: command.slug,
            name: command.name,
            purpose: command.purpose,
            kind: command.kind,
            ...(command.initialInstructions !== undefined
              ? { initialInstructions: command.initialInstructions }
              : {}),
            ...(command.memberParticipantIds !== undefined
              ? { memberParticipantIds: command.memberParticipantIds }
              : {}),
          }),
        mapConversationFailure,
      ),

    updateChannel: (
      command: UpdateChannelCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () =>
          updateChannelInTx(rlsTx, principal, {
            groupPath: command.groupPath,
            conversationId: command.conversationId,
            ...(command.slug !== undefined ? { slug: command.slug } : {}),
            ...(command.name !== undefined ? { name: command.name } : {}),
            ...(command.purpose !== undefined
              ? { purpose: command.purpose }
              : {}),
          }),
        mapConversationFailure,
      ),

    archiveChannel: (
      command: ConversationTargetCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () => archiveChannelInTx(rlsTx, principal, command.conversationId),
        mapConversationFailure,
      ),

    joinChannel: (
      command: ConversationTargetCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () => joinPublicChannelInTx(rlsTx, principal, command.conversationId),
        mapConversationFailure,
      ),

    leaveConversation: (
      command: ConversationTargetCommand,
    ): Effect.Effect<LeftConversationSnapshot, ConversationScopeFailure> =>
      runDbCall(
        () => leaveConversationInTx(rlsTx, principal, command.conversationId),
        mapConversationFailure,
      ),

    addConversationMember: (
      command: AddConversationMemberCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () =>
          addConversationMemberInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            participantId: command.participantId,
            ...(command.role !== undefined ? { role: command.role } : {}),
          }),
        mapConversationFailure,
      ),

    removeConversationMember: (
      command: RemoveConversationMemberCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () =>
          removeConversationMemberInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            participantId: command.participantId,
          }),
        mapConversationFailure,
      ),

    updateChannelMemberRole: (
      command: UpdateChannelMemberRoleCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () =>
          updateChannelMemberRoleInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            participantId: command.participantId,
            role: command.role,
          }),
        mapConversationFailure,
      ),

    getChannelInstructions: (
      command: ConversationTargetCommand,
    ): Effect.Effect<ChannelInstructionsSnapshot, ConversationScopeFailure> =>
      runDbCall(
        () =>
          listChannelInstructionsInTx(rlsTx, principal, command.conversationId),
        mapConversationFailure,
      ),

    publishChannelInstructions: (
      command: PublishChannelInstructionsCommand,
    ): Effect.Effect<
      ChannelInstructionVersionSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () =>
          publishChannelInstructionsInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            body: command.body,
          }),
        mapConversationFailure,
      ),

    createDirectMessage: (
      command: CreateDirectMessageCommand,
    ): Effect.Effect<
      ConversationMembershipSnapshot,
      ConversationScopeFailure
    > =>
      runDbCall(
        () =>
          createDirectMessageInTx(rlsTx, principal, {
            participantIds: command.participantIds,
          }),
        mapConversationFailure,
      ),

    issueStreamTicket: (
      input: IssueStreamTicketTxInput,
    ): Effect.Effect<IssuedStreamTicketTxResult, RealtimeTicketTxFailure> =>
      runDbCall(
        () => issueStreamTicketInTx(rlsTx, input),
        mapRealtimeTicketFailure,
      ),
  };
}

export function makeWorkspaceBootstrapService(
  rlsDb: RlsDb,
  billingMode: BillingMode = "beta",
): WorkspaceBootstrapService {
  return {
    createWorkspace: (
      userId: UserId,
      command: CreateWorkspaceCommand,
      maxOwned?: number,
    ): Effect.Effect<
      CreatedWorkspaceSnapshot,
      BootstrapWorkspaceCreateFailure
    > =>
      runDbCall(
        () =>
          createWorkspaceWithGeneral(rlsDb, {
            billingMode,
            userId,
            slug: command.slug,
            name: command.name,
            displayName: command.displayName,
            ...(command.idempotencyKey !== undefined
              ? { idempotencyKey: command.idempotencyKey }
              : {}),
            ...(maxOwned !== undefined ? { maxOwned } : {}),
          }),
        mapWorkspaceCreateFailure,
      ),

    previewWorkspaceInvite: (
      command: PreviewWorkspaceInviteCommand,
    ): Effect.Effect<
      WorkspaceInvitePreviewSnapshot,
      BootstrapInvitePreviewFailure
    > =>
      runDbCall(
        () => previewWorkspaceInvite(rlsDb, command.rawToken),
        (error) => new StorageUnavailable({ reason: error.reason }),
      ).pipe(
        Effect.flatMap((preview) =>
          preview === undefined
            ? Effect.fail(
                new InviteUnavailable({
                  reason: "workspace invite is unavailable",
                }),
              )
            : Effect.succeed(preview),
        ),
      ),

    redeemWorkspaceInvite: (
      userId: UserId,
      command: RedeemWorkspaceInviteCommand,
    ): Effect.Effect<
      WorkspaceMembershipSnapshot,
      BootstrapInviteRedeemFailure
    > =>
      runDbCall(
        () =>
          redeemWorkspaceInvite(rlsDb, {
            userId,
            rawToken: command.rawToken,
            displayName: command.displayName,
          }),
        mapInviteRedeemFailure,
      ),
  };
}

export function makeWorkspaceBootstrapLayer(
  rlsDb: RlsDb,
  billingMode: BillingMode = "beta",
): Layer.Layer<WorkspaceBootstrap> {
  return Layer.succeed(
    WorkspaceBootstrap,
    makeWorkspaceBootstrapService(rlsDb, billingMode),
  );
}

function runInRlsScope<S, A, E, R>(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  options: RlsTransactionOptions | undefined,
  makeScope: (rlsTx: RlsTx, principal: ParticipantPrincipal) => S,
  run: (scope: S) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | StorageUnavailable, R> {
  return Effect.gen(function* () {
    const services = yield* Effect.context<R>();
    const runForkWith = Effect.runForkWith(services);

    return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
      let interrupted = false;
      let activeFiber: Fiber.Fiber<A, E> | undefined;

      const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
        rlsDb,
        principal,
        async (rlsTx) => {
          if (interrupted) {
            return { ok: false, error: Exit.interrupt() };
          }
          const childFiber = runForkWith(run(makeScope(rlsTx, principal)));
          activeFiber = childFiber;
          if (interrupted) {
            await Effect.runPromise(Fiber.interrupt(childFiber));
          }
          const exit = await Effect.runPromise(Fiber.await(childFiber));
          activeFiber = undefined;
          if (interrupted) {
            return { ok: false, error: Exit.interrupt() };
          }
          if (Exit.isSuccess(exit)) {
            return { ok: true, value: exit.value };
          }
          return { ok: false, error: exit };
        },
        options,
      );

      void txPromise.then(
        (result) => {
          if (result.ok) {
            resume(Effect.succeed(result.value));
            return;
          }
          if (Exit.isExit(result.error)) {
            resume(result.error);
            return;
          }
          resume(Effect.fail(storageError(result.error)));
        },
        (defect) => {
          resume(Effect.die(defect));
        },
      );

      return Effect.promise(async () => {
        interrupted = true;
        if (activeFiber !== undefined) {
          await Effect.runPromise(Fiber.interrupt(activeFiber));
        }
        await txPromise.catch(() => undefined);
      });
    });
  });
}

export function makeUnitOfWorkService(
  rlsDb: RlsDb,
  cipher?: SecretCipher,
): UnitOfWorkService {
  return {
    transaction: (principal, run) =>
      runInRlsScope(
        rlsDb,
        principal,
        undefined,
        (tx, caller) => createMessageTransactionScope(tx, caller, cipher),
        run,
      ),
    readSnapshot: (principal, run) =>
      runInRlsScope(
        rlsDb,
        principal,
        MESSAGE_READ_SNAPSHOT,
        createMessageReadScope,
        run,
      ),
  };
}

export function makeUnitOfWorkLayer(
  rlsDb: RlsDb,
  cipher?: SecretCipher,
): Layer.Layer<UnitOfWork> {
  return Layer.succeed(UnitOfWork, makeUnitOfWorkService(rlsDb, cipher));
}

function mapConnectionAdminFailure(
  error: DbConnectionAdminFailure | StorageFailure,
): ConnectionScopeFailure {
  switch (error._tag) {
    case "ContactWebhookManagedByContact":
      return new ContactWebhookManagedByContact({ reason: error.reason });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "ParticipantUnavailable":
      return new ConnectionUnavailable({ reason: error.reason });
    case "ConnectionUnavailable":
      return new ConnectionUnavailable({ reason: error.reason });
    case "CredentialUnavailable":
      return new CredentialUnavailable({ reason: error.reason });
    case "SecretUnavailable":
      return new SecretUnavailable({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "SecretCipherUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapDeliveryAdminFailure(
  error: DbDeliveryAdminFailure | StorageFailure,
): DeliveryAdminScopeFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "DeliveryUnavailable":
      return new DeliveryUnavailable({ reason: error.reason });
    case "ConnectionUnavailable":
      return new ConnectionUnavailable({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapIssueOAuthCodeFailure(
  error: DbIssueOAuthCodeFailure | StorageFailure,
): ConnectionScopeFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "InvalidInput":
    case "InvalidClient":
    case "InvalidScope":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "ConnectionUnavailable":
      return new ConnectionUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function createConnectionAdminScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
  secretCipher: SecretCipher | undefined,
): ConnectionAdminScope {
  return {
    assertCanCreateConnectionTarget: (participant) =>
      runDbCall(
        () =>
          assertCanCreateConnectionTargetInTx(rlsTx, principal, participant),
        mapConnectionAdminFailure,
      ),

    assertCanManageConnection: (connectionId) =>
      runDbCall(
        () => assertCanManageConnectionInTx(rlsTx, principal, connectionId),
        mapConnectionAdminFailure,
      ),

    createConnection: (command) =>
      runDbCall(
        () =>
          createConnectionInTx(rlsTx, principal, {
            participant: command.participant,
            deliveryPayloadMode: command.deliveryPayloadMode,
            transport: command.transport,
            provider: command.provider,
            destinationUrl:
              command.destination === null
                ? null
                : command.destination.canonicalUrl,
            destinationHost:
              command.destination === null
                ? null
                : command.destination.hostname,
            joinGeneral: command.joinGeneral,
            channelIds: command.channelIds,
          }),
        mapConnectionAdminFailure,
      ),

    listConnections: () =>
      runDbCall(
        () => listWorkspaceConnectionsInTx(rlsTx, principal),
        mapConnectionAdminFailure,
      ),

    setPayloadMode: (command) =>
      runDbCall(async () => {
        const changed = await setConnectionPayloadModeInTx(
          rlsTx,
          principal,
          command,
        );
        if (!changed.ok) return changed;
        return getWorkspaceConnectionInTx(
          rlsTx,
          principal,
          command.connectionId,
        );
      }, mapConnectionAdminFailure),
    updateConnectionProvider: (command) =>
      runDbCall(
        () =>
          updateConnectionProviderInTx(rlsTx, principal, {
            connectionId: command.connectionId,
            provider: command.provider,
          }),
        mapConnectionAdminFailure,
      ),
    updateConnection: (command) =>
      runDbCall(
        () =>
          updateConnectionDestinationInTx(rlsTx, principal, {
            connectionId: command.connectionId,
            destinationUrl:
              command.destination === null
                ? null
                : command.destination.canonicalUrl,
            destinationHost:
              command.destination === null
                ? null
                : command.destination.hostname,
          }),
        mapConnectionAdminFailure,
      ),

    revokeConnection: (command) =>
      runDbCall(
        () =>
          revokeConnectionInTx(rlsTx, principal, {
            connectionId: command.connectionId,
            reason: command.reason,
          }),
        mapConnectionAdminFailure,
      ),

    createSandboxToken: (input) =>
      runDbCall(
        () => createSandboxTokenInTx(rlsTx, input),
        mapConnectionAdminFailure,
      ),
    listSandboxTokens: (input) =>
      runDbCall(
        () => listSandboxTokensInTx(rlsTx, input),
        mapConnectionAdminFailure,
      ),
    revokeSandboxToken: (input) =>
      runDbCall(
        () => revokeSandboxTokenInTx(rlsTx, input),
        mapConnectionAdminFailure,
      ),
    issueCredential: (command) =>
      runDbCall(
        () =>
          issueCredentialInTx(rlsTx, principal, {
            connectionId: command.connectionId,
            scopes: command.scopes,
            expiresAt: command.expiresAt,
          }),
        mapConnectionAdminFailure,
      ),

    listConnectionCredentials: (command) =>
      runDbCall(
        () =>
          listConnectionCredentialsInTx(rlsTx, principal, command.connectionId),
        mapConnectionAdminFailure,
      ),

    listConnectionApprovals: () =>
      runDbCall(
        () => listConnectionApprovalsInTx(rlsTx, principal),
        mapConnectionAdminFailure,
      ),

    rotateCredential: (command) =>
      runDbCall(
        () =>
          rotateCredentialInTx(rlsTx, principal, {
            credentialId: command.credentialId,
            overlapSeconds: command.overlapSeconds,
          }),
        mapConnectionAdminFailure,
      ),

    revokeCredential: (command) =>
      runDbCall(
        () =>
          revokeCredentialInTx(rlsTx, principal, {
            credentialId: command.credentialId,
            reason: command.reason,
          }),
        mapConnectionAdminFailure,
      ),

    setSigningSecret: (command) => {
      if (secretCipher === undefined) {
        return Effect.fail(
          new StorageUnavailable({
            reason: "secret cipher is not configured",
          }),
        );
      }
      return runDbCall(
        () =>
          setConnectionSecretInTx(
            rlsTx,
            principal,
            secretCipher,
            command.purpose === "inbound_verify"
              ? {
                  connectionId: command.connectionId,
                  purpose: "inbound_verify",
                  secret: command.secret,
                  overlapSeconds: command.overlapSeconds,
                }
              : {
                  connectionId: command.connectionId,
                  purpose: "outbound_sign",
                  ...(command.secret !== undefined
                    ? { secret: command.secret }
                    : {}),
                  overlapSeconds: command.overlapSeconds,
                },
          ),
        mapConnectionAdminFailure,
      );
    },

    revokeSigningSecret: (command) =>
      runDbCall(
        () =>
          revokeConnectionSecretInTx(rlsTx, principal, {
            secretId: command.secretId,
          }),
        mapConnectionAdminFailure,
      ),

    listSigningSecrets: (command) =>
      runDbCall(
        () =>
          listConnectionSigningSecretsInTx(
            rlsTx,
            principal,
            command.connectionId,
          ),
        mapConnectionAdminFailure,
      ),

    lockCimdClient: (input) =>
      runDbCall(
        () => lockCimdOAuthClientInTx(rlsTx, principal, input),
        mapIssueOAuthCodeFailure,
      ),

    issueOAuthCode: (command) =>
      runDbCall(
        () =>
          issueOAuthAuthorizationCodeInTx(
            rlsTx,
            principal,
            command.clientIdentifier.kind === "cimd"
              ? {
                  clientIdUri: command.clientIdentifier.clientIdUri,
                  connectionId: command.connectionId,
                  redirectUri: command.redirectUri,
                  resource: command.resource,
                  codeChallenge: command.codeChallenge,
                  scopes: command.scopes,
                  ...(command.cimdAnchor !== undefined
                    ? { cimdAnchor: command.cimdAnchor }
                    : {}),
                }
              : {
                  clientId: command.clientIdentifier.clientId,
                  connectionId: command.connectionId,
                  redirectUri: command.redirectUri,
                  resource: command.resource,
                  codeChallenge: command.codeChallenge,
                  scopes: command.scopes,
                },
          ),
        mapIssueOAuthCodeFailure,
      ),

    listDeliveries: (query) =>
      runDbCall(
        () =>
          listDeliveriesInTx(rlsTx, {
            ...(query.status !== undefined ? { status: query.status } : {}),
            ...(query.connectionId !== undefined
              ? { connectionId: query.connectionId }
              : {}),
            ...(query.beforeDeliveryId !== undefined
              ? { beforeDeliveryId: query.beforeDeliveryId }
              : {}),
            limit: query.limit,
          }),
        mapDeliveryAdminFailure,
      ),

    redriveDeliveries: (command) =>
      runDbCall(
        () => redriveDeliveriesInTx(rlsTx, command),
        mapDeliveryAdminFailure,
      ),
  };
}

export function makeConnectionUnitOfWorkService(
  rlsDb: RlsDb,
  secretCipher?: SecretCipher,
): ConnectionUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (scope: ConnectionAdminScope) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const scope = createConnectionAdminScope(
                rlsTx,
                principal,
                secretCipher,
              );
              const childFiber = runForkWith(run(scope));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeConnectionUnitOfWorkLayer(
  rlsDb: RlsDb,
  secretCipher?: SecretCipher,
): Layer.Layer<ConnectionUnitOfWork> {
  return Layer.succeed(
    ConnectionUnitOfWork,
    makeConnectionUnitOfWorkService(rlsDb, secretCipher),
  );
}

export function makeOAuthStoreService(rlsDb: RlsDb): OAuthStoreService {
  return {
    registerClient: (input) =>
      runDbCall(
        () => registerOAuthClient(rlsDb, input),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
    lookupClient: (clientId) =>
      runDbCall(
        () => lookupOAuthClient(rlsDb, clientId),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
    lookupClientByUri: (clientIdUri) =>
      runDbCall(
        () => lookupOAuthClientByUri(rlsDb, clientIdUri),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
    upsertCimdClient: (input) =>
      runDbCall(
        () => upsertCimdOAuthClient(rlsDb, input),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
    touchCimdClientCache: (input) =>
      runDbCall(
        () => touchCimdOAuthClientCache(rlsDb, input),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
    exchangeCode: (input) =>
      runDbCall(
        () =>
          exchangeCode(
            rlsDb,
            input.clientIdentifier.kind === "cimd"
              ? {
                  code: input.code,
                  clientIdUri: input.clientIdentifier.clientIdUri,
                  redirectUri: input.redirectUri,
                  resource: input.resource,
                  codeVerifier: input.codeVerifier,
                }
              : {
                  code: input.code,
                  clientId: input.clientIdentifier.clientId,
                  redirectUri: input.redirectUri,
                  resource: input.resource,
                  codeVerifier: input.codeVerifier,
                },
          ),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
    refreshToken: (input) =>
      runDbCall(
        () =>
          refreshToken(
            rlsDb,
            input.clientIdentifier.kind === "cimd"
              ? {
                  refreshToken: input.refreshToken,
                  clientIdUri: input.clientIdentifier.clientIdUri,
                  resource: input.resource,
                  requestedScopes: input.requestedScopes,
                }
              : {
                  refreshToken: input.refreshToken,
                  clientId: input.clientIdentifier.clientId,
                  resource: input.resource,
                  requestedScopes: input.requestedScopes,
                },
          ),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
    revokeToken: (input) =>
      runDbCall(
        () =>
          revokeToken(
            rlsDb,
            input.clientIdentifier.kind === "cimd"
              ? {
                  token: input.token,
                  clientIdUri: input.clientIdentifier.clientIdUri,
                }
              : {
                  token: input.token,
                  clientId: input.clientIdentifier.clientId,
                },
          ),
        (err) => new StorageUnavailable({ reason: err.reason }),
      ),
  };
}

export function makeOAuthStoreLayer(rlsDb: RlsDb): Layer.Layer<OAuthStore> {
  return Layer.succeed(OAuthStore, makeOAuthStoreService(rlsDb));
}

function mapRequestMutationFailure(
  error: DbRequestMutationFailure | StorageFailure,
): RequestMutationTxFailure {
  switch (error._tag) {
    case "PolicyBudgetExceeded":
      return new PolicyBudgetExceeded(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "RequestUnavailable":
      return new RequestUnavailable({ reason: error.reason });
    case "InvalidTransition":
      return new InvalidTransition({
        reason: error.reason,
        currentStatus: error.currentStatus,
      });
    case "ClaimLeaseStale":
      return new ClaimLeaseStale({ reason: error.reason });
    case "ClaimCapabilityMissing":
      return new ClaimCapabilityMissing({ reason: error.reason });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapRequestQueryFailure(
  error: DbRequestQueryFailure | StorageFailure,
): RequestQueryTxFailure {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "RequestUnavailable":
      return new RequestUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function createRequestRepositoryScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): RequestRepository {
  return {
    createBatch: (steps) =>
      runDbCall(
        () => createRequestBatchInTx(rlsTx, principal, steps),
        mapRequestMutationFailure,
      ),
    createRequest: (command) =>
      runDbCall(
        () =>
          createRequestInTx(rlsTx, principal, {
            dependsOnRequestIds: command.dependsOnRequestIds,
            conversationId: command.conversationId,
            assigneeParticipantId:
              command.assignment.kind === "directed"
                ? command.assignment.assigneeParticipantId
                : null,
            claimable: command.assignment.kind === "pool",
            requiredCapabilities:
              command.assignment.kind === "pool"
                ? command.assignment.requiredCapabilities
                : [],
            title: command.title,
            body: command.body,
            input: command.input,
            requiresReview: command.requiresReview,
            expiresInSeconds: command.expiresInSeconds,
            threadRootMessageId: command.threadRootMessageId,
            causationMessageId: command.causationMessageId,
            idempotencyKey: command.idempotencyKey,
          }),
        mapRequestMutationFailure,
      ),

    listRequests: (query) =>
      runDbCall(
        () =>
          listRequestsInTx(rlsTx, principal, {
            role: query.role,
            status: query.status,
            conversationId: query.conversationId,
            matchCapabilities: query.matchCapabilities,
            readyOnly: query.readyOnly,
            cursor: query.cursor,
            limit: query.limit,
          }),
        mapRequestQueryFailure,
      ),

    getRequestStatus: (query) =>
      runDbCall(
        () => getRequestStatusInTx(rlsTx, principal, query.requestId),
        mapRequestQueryFailure,
      ),

    getRequestOriginMessageId: (query) =>
      runDbCall(
        () => getRequestOriginMessageIdInTx(rlsTx, principal, query.requestId),
        mapRequestQueryFailure,
      ),

    transitionRequest: (command) =>
      runDbCall(
        () =>
          transitionRequestInTx(rlsTx, principal, {
            requestId: command.requestId,
            action: command.action,
            idempotencyKey: command.idempotencyKey,
            note: command.note,
            responseText: command.responseText,
            responseData: command.responseData,
            expiresInSeconds: command.expiresInSeconds,
            leaseToken: command.leaseToken,
            leaseSeconds: command.leaseSeconds,
          }),
        mapRequestMutationFailure,
      ).pipe(
        Effect.map((outcome): RequestTransitionOutcome =>
          outcome._tag === "Rejected"
            ? {
                _tag: "Rejected",
                error: mapRequestMutationFailure(outcome.error),
              }
            : outcome,
        ),
      ),

    renewRequestLease: (command) =>
      runDbCall(
        () =>
          renewRequestLeaseInTx(rlsTx, principal, {
            requestId: command.requestId,
            leaseToken: command.leaseToken,
            leaseSeconds: command.leaseSeconds,
          }),
        mapRequestMutationFailure,
      ).pipe(
        Effect.map((outcome): RenewRequestLeaseOutcome =>
          outcome._tag === "Rejected"
            ? {
                _tag: "Rejected",
                error: mapRequestMutationFailure(outcome.error),
              }
            : outcome,
        ),
      ),

    adminCancelRequest: (command) =>
      runDbCall(
        () =>
          adminCancelRequestInTx(rlsTx, principal, {
            requestId: command.requestId,
            idempotencyKey: command.idempotencyKey,
            reason: command.reason,
          }),
        mapRequestMutationFailure,
      ).pipe(
        Effect.map((outcome): AdminCancelOutcome =>
          outcome._tag === "Rejected"
            ? {
                _tag: "Rejected",
                error: mapRequestMutationFailure(outcome.error),
              }
            : outcome,
        ),
      ),
  };
}

export function makeRequestUnitOfWorkService(
  rlsDb: RlsDb,
): RequestUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (repo: RequestRepository) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const repo = createRequestRepositoryScope(rlsTx, principal);
              const childFiber = runForkWith(run(repo));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeRequestUnitOfWorkLayer(
  rlsDb: RlsDb,
): Layer.Layer<RequestUnitOfWork> {
  return Layer.succeed(RequestUnitOfWork, makeRequestUnitOfWorkService(rlsDb));
}

function mapArtefactMutationFailure(
  error: ArtefactDbFailure,
): ArtefactMutationTxFailure {
  switch (error._tag) {
    case "QuotaExceeded":
      return storageError(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "RequestUnavailable":
      return new RequestUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "ArtefactUnavailable":
      return new ArtefactUnavailable({ reason: error.reason });
    case "ArtefactRevoked":
      return new ArtefactRevoked({ reason: error.reason });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "ArtefactNotReady":
    case "ArtefactQuarantined":
    case "ArtefactScanFailed":
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapArtefactDownloadFailure(
  error: ArtefactDbFailure,
): ArtefactDownloadTxFailure {
  switch (error._tag) {
    case "QuotaExceeded":
      return storageError(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ArtefactUnavailable":
      return new ArtefactUnavailable({ reason: error.reason });
    case "ArtefactRevoked":
      return new ArtefactRevoked({ reason: error.reason });
    case "ArtefactNotReady":
      return new ArtefactNotReady({
        reason: error.reason,
        scanStatus: error.scanStatus,
      });
    case "ArtefactQuarantined":
      return new ArtefactQuarantined({ reason: error.reason });
    case "ArtefactScanFailed":
      return new ArtefactScanFailed({ reason: error.reason });
    case "ConversationUnavailable":
    case "RequestUnavailable":
    case "MessageUnavailable":
    case "IdempotencyConflict":
    case "Conflict":
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapArtefactQueryFailure(
  error: ArtefactDbFailure,
): ArtefactQueryTxFailure {
  switch (error._tag) {
    case "QuotaExceeded":
      return storageError(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ArtefactUnavailable":
      return new ArtefactUnavailable({ reason: error.reason });
    case "ConversationUnavailable":
    case "RequestUnavailable":
    case "MessageUnavailable":
    case "ArtefactNotReady":
    case "ArtefactQuarantined":
    case "ArtefactScanFailed":
    case "ArtefactRevoked":
    case "IdempotencyConflict":
    case "Conflict":
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

export interface UploadRoom {
  readonly limits: UploadLimits;
  readonly appLimits?: UploadLimits;
  readonly onStorageNearlyFull: () => void;
}

const DEFAULT_UPLOAD_ROOM: UploadRoom = {
  limits: UPLOAD_LIMITS,
  onStorageNearlyFull: () => {},
};

const APP_LIMITS: Partial<Record<UploadLimit, UploadLimit>> = {
  day: "app_day",
  open_addresses: "app_open",
};

function nameAppLimit<T>(
  result: Result<T, ArtefactDbFailure>,
  isOfApp: boolean,
): Result<T, ArtefactDbFailure> {
  if (
    !isOfApp ||
    result.ok ||
    result.error._tag !== "QuotaExceeded" ||
    result.error.refusal.kind !== "uploads"
  )
    return result;
  const { limit } = result.error.refusal;
  return {
    ok: false,
    error: {
      ...result.error,
      refusal: { kind: "uploads", limit: APP_LIMITS[limit] ?? limit },
    },
  };
}

function createArtefactRepositoryScope(
  rlsTx: RlsTx,
  room: UploadRoom,
): ArtefactRepository {
  const warnWhenFull = <T>(result: Result<T, ArtefactDbFailure>) => {
    if (
      !result.ok &&
      result.error._tag === "QuotaExceeded" &&
      result.error.refusal.kind === "uploads" &&
      result.error.refusal.limit === "all_workspaces"
    )
      room.onStorageNearlyFull();
    return result;
  };
  const appLimits = room.appLimits ?? APP_UPLOAD_LIMITS;
  const limitsOf = (place: UploadAddressPlace | null): UploadLimits =>
    place?.purpose === "app" ? appLimits : room.limits;
  return {
    preflightPublish: ({ versionId, uploadAddress, ...input }) =>
      runDbCall<
        PreflightPublishOutcome,
        ArtefactDbFailure,
        ArtefactMutationTxFailure
      >(
        async () =>
          warnWhenFull(
            nameAppLimit(
              await prepareUploadInTx(
                rlsTx,
                input,
                uploadAddress === null
                  ? null
                  : { addressId: uploadAddress.addressId, versionId },
                limitsOf(uploadAddress),
              ),
              uploadAddress?.purpose === "app",
            ),
          ),
        mapArtefactMutationFailure,
      ),

    publishVersion: ({ uploadAddress, ...input }) =>
      runDbCall(async () => {
        const stored = warnWhenFull(
          nameAppLimit(
            await storeUploadInTx(
              rlsTx,
              { ...input, uploadAddressId: uploadAddress?.addressId ?? null },
              limitsOf(uploadAddress),
            ),
            uploadAddress?.purpose === "app",
          ),
        );
        if (!stored.ok) return stored;
        if (stored.value.isStorageNearlyFull) room.onStorageNearlyFull();
        return { ok: true, value: stored.value.published };
      }, mapArtefactMutationFailure),

    createUploadAddress: (input) =>
      runDbCall(
        () =>
          createUploadAddressInTx(rlsTx, {
            ...input,
            lifeSeconds: UPLOAD_ADDRESS_LIFE_SECONDS,
            limits: room.limits,
          }),
        mapArtefactMutationFailure,
      ),

    takeUploadTry: (addressId) =>
      runDbCall(
        () => takeUploadTryInTx(rlsTx, addressId),
        mapArtefactMutationFailure,
      ),

    startUpload: (input) =>
      runDbCall(
        async (): Promise<Result<StartedUploadSnapshot, ArtefactDbFailure>> => {
          const started = warnWhenFull(
            nameAppLimit(
              await startAppUploadInTx(rlsTx, {
                ...input,
                lifeSeconds: UPLOAD_ADDRESS_LIFE_SECONDS,
                limits: appLimits,
              }),
              true,
            ),
          );
          if (!started.ok) return started;
          if (started.value._tag === "Started")
            return {
              ok: true,
              value: { _tag: "Started", expiresAt: started.value.expiresAt },
            };
          const { artefactId, versionId } = started.value;
          const stored = await getArtefactInTx(rlsTx, artefactId);
          if (!stored.ok) return stored;
          const version = stored.value.versions.find(
            ({ id }) => id === versionId,
          );
          return version === undefined ||
            version.revokedAt !== null ||
            stored.value.artefact.revokedAt !== null
            ? {
                ok: false,
                error: {
                  _tag: "Conflict",
                  reason: "somebody took this file back",
                },
              }
            : { ok: true, value: { _tag: "Stored", version } };
        },
        mapArtefactMutationFailure,
      ),

    closeUpload: (command) =>
      runDbCall(
        () => closeAppUploadInTx(rlsTx, command),
        mapArtefactMutationFailure,
      ),

    resolveDownload: (input) =>
      runDbCall(
        () => resolveArtefactDownloadInTx(rlsTx, input),
        mapArtefactDownloadFailure,
      ),

    resolveHeldFile: (input) =>
      runDbCall(
        () => resolveHeldFileInTx(rlsTx, input),
        mapArtefactDownloadFailure,
      ),

    listArtefacts: (query) =>
      runDbCall(
        () =>
          listArtefactsInTx(rlsTx, {
            conversationId: query.conversationId,
            requestId: query.requestId,
            includeRevoked: query.includeRevoked,
            cursor: query.cursor,
            limit: query.limit,
          }),
        mapArtefactQueryFailure,
      ),

    getArtefact: (artefactId) =>
      runDbCall(
        () => getArtefactInTx(rlsTx, artefactId),
        mapArtefactQueryFailure,
      ),

    revokeArtefact: (command) =>
      runDbCall(
        () =>
          revokeArtefactInTx(rlsTx, {
            artefactId: command.artefactId,
            versionNumber: command.versionNumber,
            reason: command.reason,
          }),
        mapArtefactMutationFailure,
      ),

    adminRevokeArtefact: (command) =>
      runDbCall(
        () =>
          adminRevokeArtefactInTx(rlsTx, {
            artefactId: command.artefactId,
            versionNumber: command.versionNumber,
            reason: command.reason,
          }),
        mapArtefactMutationFailure,
      ),
  };
}

export function makeArtefactUnitOfWorkService(
  rlsDb: RlsDb,
  room: UploadRoom = DEFAULT_UPLOAD_ROOM,
): ArtefactUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (repo: ArtefactRepository) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const repo = createArtefactRepositoryScope(rlsTx, {
                ...room,
                limits: uploadLimitsFor(
                  room.limits,
                  principal.kind === "external-contact",
                ),
                appLimits: uploadLimitsFor(
                  room.appLimits ?? APP_UPLOAD_LIMITS,
                  principal.kind === "external-contact",
                ),
              });
              const childFiber = runForkWith(run(repo));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeArtefactUnitOfWorkLayer(
  rlsDb: RlsDb,
  room?: UploadRoom,
): Layer.Layer<ArtefactUnitOfWork> {
  return Layer.succeed(
    ArtefactUnitOfWork,
    makeArtefactUnitOfWorkService(rlsDb, room),
  );
}

function mapObjectStoreError(error: ArtefactObjectStoreError) {
  switch (error._tag) {
    case "ObjectNotFound":
      return new ObjectNotFound({
        bucket: error.bucket,
        objectKey: error.objectKey,
      });
    case "ObjectAlreadyExists":
      return new ObjectAlreadyExists({
        bucket: error.bucket,
        objectKey: error.objectKey,
      });
    case "ObjectTooLarge":
      return new ObjectTooLarge({ maxBytes: error.maxBytes });
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

export function makeArtefactObjectStoreService(
  client: ArtefactObjectStoreClient,
): ArtefactObjectStoreService {
  const mapThrown = (err: unknown): StorageUnavailable =>
    new StorageUnavailable({
      reason: redactSecrets(err instanceof Error ? err.message : String(err)),
    });

  return {
    openObjectStream: (bucket, key, sizeBytes, signal) =>
      Effect.tryPromise({
        try: (interrupted) =>
          client.openObjectStream(
            bucket,
            key,
            sizeBytes,
            signal === undefined
              ? interrupted
              : AbortSignal.any([signal, interrupted]),
          ),
        catch: mapThrown,
      }).pipe(
        Effect.flatMap((result) =>
          result.ok
            ? Effect.succeed(result.value)
            : Effect.fail(
                new StorageUnavailable({
                  reason: "export storage unavailable",
                }),
              ),
        ),
      ),
    ensurePrivateBucket: (bucket, options) =>
      Effect.tryPromise({
        try: () => client.ensurePrivateBucket(bucket, options),
        catch: mapThrown,
      }).pipe(
        Effect.flatMap((res) =>
          res.ok
            ? Effect.void
            : Effect.fail(
                new StorageUnavailable({
                  reason:
                    res.error._tag === "StorageUnavailable"
                      ? res.error.reason
                      : res.error._tag,
                }),
              ),
        ),
      ),

    putObject: (input) =>
      Effect.tryPromise({
        try: () => client.putObject(input),
        catch: mapThrown,
      }).pipe(
        Effect.flatMap((res) => {
          if (res.ok) return Effect.void;
          const mapped = mapObjectStoreError(res.error);
          if (mapped._tag === "ObjectNotFound") {
            return Effect.fail(
              new StorageUnavailable({ reason: "storage bucket not found" }),
            );
          }
          return Effect.fail(mapped);
        }),
      ),

    getObject: (bucket, objectKey, maxBytes, options) =>
      Effect.tryPromise({
        try: (signal) =>
          client.getObject(bucket, objectKey, maxBytes, { ...options, signal }),
        catch: mapThrown,
      }).pipe(
        Effect.flatMap((res) =>
          res.ok
            ? Effect.succeed(res.value)
            : Effect.fail(mapObjectStoreError(res.error)),
        ),
      ),

    deleteObject: (bucket, objectKey, options) =>
      Effect.tryPromise({
        try: () => client.deleteObject(bucket, objectKey, options),
        catch: mapThrown,
      }).pipe(
        Effect.flatMap((res) =>
          res.ok
            ? Effect.void
            : Effect.fail(
                new StorageUnavailable({
                  reason:
                    res.error._tag === "StorageUnavailable"
                      ? res.error.reason
                      : res.error._tag,
                }),
              ),
        ),
      ),
  };
}

export function makeArtefactObjectStoreLayer(
  client: ArtefactObjectStoreClient,
): Layer.Layer<ArtefactObjectStore> {
  return Layer.succeed(
    ArtefactObjectStore,
    makeArtefactObjectStoreService(client),
  );
}

function mapHandoffMutationFailure(
  error: HandoffMutationDbFailure,
): HandoffMutationTxFailure {
  switch (error._tag) {
    case "QuotaExceeded":
      return storageError(error);
    case "PolicyBudgetExceeded":
      return new PolicyBudgetExceeded(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "RequestUnavailable":
      return new RequestUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "ArtefactUnavailable":
      return new ArtefactUnavailable({ reason: error.reason });
    case "HandoffUnavailable":
      return new HandoffUnavailable({ reason: error.reason });
    case "MemoryUnavailable":
      return new MemoryUnavailable({ reason: error.reason });
    case "MemoryVersionConflict":
      return new MemoryVersionConflict({
        reason: error.reason,
        memoryId: error.memoryId,
        currentVersion: error.currentVersion,
      });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "HandoffExportUnavailable":
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapHandoffQueryFailure(
  error: HandoffQueryDbFailure,
): HandoffQueryTxFailure {
  switch (error._tag) {
    case "QuotaExceeded":
      return storageError(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "HandoffUnavailable":
      return new HandoffUnavailable({ reason: error.reason });
    case "HandoffExportUnavailable":
      return new HandoffExportUnavailable({ reason: error.reason });
    case "ConversationUnavailable":
    case "RequestUnavailable":
    case "MessageUnavailable":
    case "ArtefactUnavailable":
    case "MemoryUnavailable":
    case "MemoryVersionConflict":
    case "IdempotencyConflict":
    case "Conflict":
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function createHandoffRepositoryScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): HandoffRepository {
  return {
    createHandoff: (command) =>
      runDbCall(
        () =>
          createHandoffInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            recipientParticipantId: command.recipientParticipantId,
            requestId: command.requestId,
            title: command.title,
            objective: command.objective,
            summary: command.summary,
            expectedResult: command.expectedResult,
            decisions: command.decisions,
            constraints: command.constraints,
            openQuestions: command.openQuestions,
            citations: command.citations,
            items: command.items,
            memories: command.memories,
            idempotencyKey: command.idempotencyKey,
          }),
        mapHandoffMutationFailure,
      ),

    listHandoffs: (query) =>
      runDbCall(
        () =>
          listHandoffsInTx(rlsTx, principal, {
            conversationId: query.conversationId,
            role: query.role,
            status: query.status,
            limit: query.limit,
            cursor: query.cursor,
          }),
        mapHandoffQueryFailure,
      ).pipe(
        Effect.map((result) => ({
          handoffs: result.handoffs,
          hasMore: result.hasMore,
          nextCursor:
            result.nextCursor === null
              ? null
              : encodeHandoffListCursor(result.nextCursor),
        })),
      ),

    getHandoff: (query) =>
      runDbCall(
        () => getHandoffInTx(rlsTx, principal, query.handoffId),
        mapHandoffQueryFailure,
      ),

    transitionHandoff: (command) =>
      runDbCall(
        () =>
          transitionHandoffInTx(rlsTx, principal, {
            handoffId: command.handoffId,
            action: command.action,
            note: command.note,
            resultSummary: command.resultSummary,
            idempotencyKey: command.idempotencyKey,
          }),
        mapHandoffMutationFailure,
      ),

    adminCancelHandoff: (command) =>
      runDbCall(
        () =>
          adminCancelHandoffInTx(rlsTx, principal, {
            handoffId: command.handoffId,
            reason: command.reason,
            idempotencyKey: command.idempotencyKey,
          }),
        mapHandoffMutationFailure,
      ),

    requestHandoffExport: (command) =>
      runDbCall(
        () =>
          requestHandoffExportInTx(rlsTx, principal, {
            handoffId: command.handoffId,
            idempotencyKey: command.idempotencyKey,
          }),
        mapHandoffMutationFailure,
      ),

    getHandoffExport: (query) =>
      runDbCall(
        () =>
          getHandoffExportInTx(
            rlsTx,
            principal,
            query.handoffId,
            query.exportId,
          ),
        mapHandoffQueryFailure,
      ),
  };
}

export function makeHandoffUnitOfWorkService(
  rlsDb: RlsDb,
): HandoffUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (repo: HandoffRepository) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const repo = createHandoffRepositoryScope(rlsTx, principal);
              const childFiber = runForkWith(run(repo));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeHandoffUnitOfWorkLayer(
  rlsDb: RlsDb,
): Layer.Layer<HandoffUnitOfWork> {
  return Layer.succeed(HandoffUnitOfWork, makeHandoffUnitOfWorkService(rlsDb));
}

function mapParticipantQueryFailure(
  error: DbParticipantQueryFailure | StorageFailure,
): ParticipantQueryTxFailure {
  switch (error._tag) {
    case "Unauthenticated":
      return new Unauthenticated({ reason: error.reason });
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ParticipantUnavailable":
      return new ParticipantUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapParticipantMutationFailure(
  error: DbParticipantMutationFailure | StorageFailure,
): ParticipantMutationTxFailure {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ParticipantUnavailable":
      return new ParticipantUnavailable({ reason: error.reason });
    case "HandleTaken":
      return new HandleTaken({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function createParticipantProfileRepositoryScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): ParticipantProfileRepository {
  return {
    getSelfProfile: () =>
      runDbCall(
        () => getSelfProfileInTx(rlsTx, principal),
        mapParticipantQueryFailure,
      ),
    getParticipant: (query) =>
      runDbCall(
        () => getParticipantInTx(rlsTx, principal, query.participantId),
        mapParticipantQueryFailure,
      ),
    findAgents: (query) =>
      runDbCall(
        () =>
          findAgentsInTx(rlsTx, principal, {
            capabilities: query.capabilities,
            query: query.query,
            kinds: query.kinds,
            limit: query.limit,
            cursor: query.cursor,
          }),
        mapParticipantQueryFailure,
      ),
    findKnowledgeSources: (query) =>
      runDbCall(
        () =>
          findKnowledgeSourcesInTx(rlsTx, principal, {
            domains: query.domains,
            kinds: query.kinds,
            limit: query.limit,
            cursor: query.cursor,
          }),
        mapParticipantQueryFailure,
      ),
    updateParticipantProfile: (command) =>
      runDbCall(
        () =>
          updateParticipantProfileInTx(rlsTx, principal, {
            setHandle: command.setHandle,
            handle: command.handle,
            setDescription: command.setDescription,
            description: command.description,
            setCapabilities: command.setCapabilities,
            capabilities: command.capabilities,
            setKnowledgeDomains: command.setKnowledgeDomains,
            knowledgeDomains: command.knowledgeDomains,
            expectedRevision: command.expectedRevision,
          }),
        mapParticipantMutationFailure,
      ),
    renameAgent: (command) =>
      runDbCall(
        () => renameAgentInTx(rlsTx, principal, command),
        mapParticipantMutationFailure,
      ),
    describeAgent: (command) =>
      runDbCall(
        () => describeAgentInTx(rlsTx, principal, command),
        mapParticipantMutationFailure,
      ),
    adminUpdateParticipantProfile: (command) =>
      runDbCall(
        () =>
          adminUpdateParticipantInTx(rlsTx, principal, {
            participantId: command.participantId,
            setHandle: command.setHandle,
            handle: command.handle,
            setDescription: command.setDescription,
            description: command.description,
            setCapabilities: command.setCapabilities,
            capabilities: command.capabilities,
            setKnowledgeDomains: command.setKnowledgeDomains,
            knowledgeDomains: command.knowledgeDomains,
            expectedRevision: command.expectedRevision,
            setOwnerParticipantId: command.setOwnerParticipantId,
            ownerParticipantId: command.ownerParticipantId,
          }),
        mapParticipantMutationFailure,
      ),
  };
}

export function makeParticipantProfileUnitOfWorkService(
  rlsDb: RlsDb,
): ParticipantProfileUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (repo: ParticipantProfileRepository) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const repo = createParticipantProfileRepositoryScope(
                rlsTx,
                principal,
              );
              const childFiber = runForkWith(run(repo));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeParticipantProfileUnitOfWorkLayer(
  rlsDb: RlsDb,
): Layer.Layer<ParticipantProfileUnitOfWork> {
  return Layer.succeed(
    ParticipantProfileUnitOfWork,
    makeParticipantProfileUnitOfWorkService(rlsDb),
  );
}

function mapKnowledgeQueryFailure(
  error: DbKnowledgeQueryFailure | StorageFailure,
): KnowledgeQueryTxFailure {
  switch (error._tag) {
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "KnowledgeRequestUnavailable":
      return new KnowledgeRequestUnavailable({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapKnowledgeMutationFailure(
  error: DbKnowledgeMutationFailure | StorageFailure,
): KnowledgeMutationTxFailure {
  switch (error._tag) {
    case "PolicyBudgetExceeded":
      return new PolicyBudgetExceeded(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "KnowledgeRequestUnavailable":
      return new KnowledgeRequestUnavailable({ reason: error.reason });
    case "InvalidTransition":
      return new InvalidTransition({ reason: error.reason });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "QuotaExceeded":
      return storageError(error);
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

const parseInputId = <T>(parsed: Result<T, string>) =>
  parsed.ok
    ? Effect.succeed(parsed.value)
    : Effect.fail(
        new InvalidInput({ reason: parsed.error, issues: [parsed.error] }),
      );

const readsFacts = (
  { kind }: ParticipantPrincipal,
  { includeFact }: { readonly includeFact: boolean },
): boolean => kind === "machine" || includeFact;

async function addSimilarFactsInTx<
  T extends Pick<
    KnowledgeRequestSummaryRecord,
    "id" | "status" | "conversationId" | "question"
  >,
>(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  requests: readonly T[],
  isWanted: (request: T) => boolean = () => true,
): Promise<
  Result<
    readonly (T & { readonly similarFacts?: readonly SimilarFactRecord[] })[],
    StorageFailure
  >
> {
  if (principal.kind !== "machine") return { ok: true, value: requests };
  const facts = await findFactsForQuestionsInTx(
    tx,
    requests.filter(
      (request) => request.status === "open" && isWanted(request),
    ),
  );
  if (!facts.ok) return facts;
  return {
    ok: true,
    value: requests.map((request) => {
      const similarFacts = facts.value.get(request.id);
      return similarFacts === undefined
        ? request
        : { ...request, similarFacts };
    }),
  };
}

async function askWithFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  {
    hasUsualTime,
    ...input
  }: AskKnowledgeInputRecord & { readonly hasUsualTime: boolean },
) {
  const first = await askKnowledgeInTx(tx, principal, input);
  const isPerhapsFromBefore =
    hasUsualTime && !first.ok && first.error._tag === "IdempotencyConflict";
  const asked = isPerhapsFromBefore
    ? await askKnowledgeInTx(tx, principal, {
        ...input,
        expiresInSeconds: EARLIER_DEFAULT_KNOWLEDGE_TTL_SECONDS,
      })
    : first;
  if (!asked.ok) return asked;
  const requests = await addSimilarFactsInTx(tx, principal, [
    asked.value.request,
  ]);
  return requests.ok
    ? {
        ok: true as const,
        value: {
          ...asked.value,
          request: requests.value[0] ?? asked.value.request,
        },
      }
    : requests;
}

const toQuestionReader = ({ participantId, scopes }: ParticipantPrincipal) => ({
  participantId,
  canReadMessages: scopes.includes("messages:read"),
  canAnswer: scopes.includes("knowledge:write"),
});

async function listQuestionsWithFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: Parameters<typeof listKnowledgeRequestsInTx>[2],
) {
  const list = await listKnowledgeRequestsInTx(tx, principal, query);
  if (!list.ok || principal.kind === "human") return list;
  const requests = await addSimilarFactsInTx(
    tx,
    principal,
    list.value.requests,
    ({ recipientParticipantId }) =>
      recipientParticipantId === principal.participantId,
  );
  return requests.ok
    ? {
        ok: true as const,
        value: {
          ...list.value,
          requests: requests.value,
          reader: toQuestionReader(principal),
        },
      }
    : requests;
}

async function getQuestionWithFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: GetKnowledgeRequestQuery,
) {
  const detail = await getKnowledgeRequestInTx(
    tx,
    principal,
    query.knowledgeRequestId,
  );
  if (!detail.ok) return detail;
  const { request } = detail.value;
  const isAi = principal.kind !== "human";
  const response =
    isAi || query.includeLaterReply || detail.value.response === null
      ? detail.value.response
      : { ...detail.value.response, laterReplyMessageId: null };
  const reader = isAi ? { reader: toQuestionReader(principal) } : {};
  if (!readsFacts(principal, query))
    return { ok: true as const, value: { request, response, ...reader } };
  const citedFacts = await findCitedFactsInTx(
    tx,
    (response?.sources ?? []).flatMap((source) =>
      !source.redacted && source.kind === "message" ? [source.messageId] : [],
    ),
  );
  if (!citedFacts.ok) return citedFacts;
  const requests = await addSimilarFactsInTx(
    tx,
    principal,
    [request],
    ({ recipientParticipantId }) =>
      recipientParticipantId === principal.participantId,
  );
  return requests.ok
    ? {
        ok: true as const,
        value: {
          request: requests.value[0] ?? request,
          response,
          citedFacts: citedFacts.value,
          ...reader,
        },
      }
    : requests;
}

async function answerWithFactsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AnswerKnowledgeInputRecord,
) {
  const answered = await answerKnowledgeRequestInTx(tx, principal, input);
  if (
    !answered.ok ||
    principal.kind !== "machine" ||
    answered.value._tag !== "Answered"
  )
    return answered;
  const { value } = answered.value;
  const keptFact = await findKeptFactInTx(tx, value.messageId);
  if (!keptFact.ok) return keptFact;
  if (keptFact.value === null) return answered;
  const { memoryId, endsAt, conversationId, question } = keptFact.value;
  const facts = await findFactsForQuestionsInTx(
    tx,
    [{ id: value.knowledgeRequestId, conversationId, question }],
    memoryId,
  );
  return facts.ok
    ? {
        ok: true as const,
        value: {
          _tag: "Answered" as const,
          value: {
            ...value,
            keptFact: { memoryId, endsAt },
            similarFacts: facts.value.get(value.knowledgeRequestId) ?? [],
          },
        },
      }
    : facts;
}

type AnswerParties = ReadonlyMap<ParticipantId, AnswerPartyRecord>;

const UNREADABLE_PARTY = {
  displayName: "Former participant",
  kind: "human",
  primaryProvider: null,
  ownerDisplayName: null,
} as const;

function partyOf(parties: AnswerParties, participantId: ParticipantId) {
  return parties.get(participantId) ?? { participantId, ...UNREADABLE_PARTY };
}

const toReader = (
  party: AnswerPartyRecord,
): PendingAnswer["readers"][number] => ({
  ...party,
  side: party.kind === "external_contact" ? "outside" : "member",
});

function toNamedPeople(
  parties: AnswerParties,
  participantIds: readonly ParticipantId[],
  count: number = participantIds.length,
) {
  const people = participantIds.flatMap((id) => {
    const party = parties.get(id);
    return party === undefined ? [] : [toReader(party)];
  });
  return { people, moreCount: count - people.length };
}

function toReaders(
  parties: AnswerParties,
  readerParticipantIds: readonly ParticipantId[],
  includeWhatGoesOut: boolean,
): Pick<PendingAnswer, "readers" | "moreReaderCount"> {
  if (!includeWhatGoesOut)
    return {
      readers: readerParticipantIds.map((id) => toReader(partyOf(parties, id))),
    };
  const { people, moreCount } = toNamedPeople(parties, readerParticipantIds);
  return { readers: people, moreReaderCount: moreCount };
}

type TextsAfterQuestion = ReadonlyMap<string, TextAfterQuestionRecord>;

function toAlsoWrote(
  parties: AnswerParties,
  texts: TextsAfterQuestion | undefined,
  pendingAnswerId: string,
): Pick<PendingAnswer, "alsoWrote"> {
  if (texts === undefined) return {};
  const text = texts.get(pendingAnswerId);
  if (text === undefined) return { alsoWrote: null };
  const { writerParticipantId, messageId, threadRootMessageId, chat } = text;
  return {
    alsoWrote: {
      agent: partyOf(parties, writerParticipantId),
      messageId,
      threadRootMessageId,
      chat,
    },
  };
}

function toPendingAnswer(
  item: PendingAnswerRecord,
  parties: AnswerParties,
  includeWhatGoesOut: boolean,
  texts: TextsAfterQuestion | undefined,
): PendingAnswer {
  return {
    id: item.id,
    knowledgeRequestId: item.knowledgeRequestId,
    chat: item.chat,
    agent: partyOf(parties, item.agentParticipantId),
    asker: {
      ...partyOf(parties, item.askerParticipantId),
      side: item.askerSide,
    },
    question: item.question,
    purpose: item.purpose,
    askedAt: item.askedAt.toISOString(),
    expiresAt: item.expiresAt.toISOString(),
    outcome: item.outcome,
    answer: item.answer,
    note: item.note,
    uncertainties: item.uncertainties,
    asOfAt: item.asOfAt.toISOString(),
    sources: item.sources.map((source) => {
      if (source.kind !== "message") return source;
      const { senderParticipantId, postedAt, ...rest } = source;
      return {
        ...rest,
        senderDisplayName:
          senderParticipantId === null
            ? null
            : partyOf(parties, senderParticipantId).displayName,
        postedAt: postedAt === null ? null : postedAt.toISOString(),
      };
    }),
    ...toReaders(parties, item.readerParticipantIds, includeWhatGoesOut),
    ...toAlsoWrote(parties, texts, item.id),
    mayPermitWorkspace: item.mayPermitWorkspace,
    blockedBy: item.blockedBy,
    seenKey: item.seenKey,
    waitsSince: item.waitsSince.toISOString(),
  };
}

function toPendingMessage(
  item: PendingMessageRecord,
  parties: AnswerParties,
  extras: HeldMessageExtrasRecord | undefined,
  texts: TextsAfterQuestion | undefined,
): PendingMessage {
  return {
    id: item.id,
    chat: item.chat,
    agent: partyOf(parties, item.agentParticipantId),
    asker: {
      ...partyOf(parties, item.askerParticipantId),
      side: item.askerSide,
    },
    reason: item.reason,
    askerText: item.askerText,
    askerTextAt: item.askerTextAt?.toISOString() ?? null,
    answer: item.answer,
    ...(item.dataBlocks.length ? { dataBlocks: item.dataBlocks } : {}),
    filenames: item.filenames,
    expiresAt: item.expiresAt.toISOString(),
    newerTextAt: item.newerTextAt?.toISOString() ?? null,
    ...toReaders(parties, item.readerParticipantIds, extras !== undefined),
    ...toAlsoWrote(parties, texts, item.id),
    ...(extras === undefined
      ? {}
      : {
          goesOut: {
            senderHarness: extras.senderHarness,
            mentions: toNamedPeople(
              parties,
              extras.mentionParticipantIds,
              extras.mentionCount,
            ),
            mentionsAfterChange: toNamedPeople(
              parties,
              extras.mentionParticipantIdsAfterChange,
            ),
            isAlsoInChannel: extras.isAlsoInChannel,
          },
        }),
    mayPermitWorkspace: item.mayPermitWorkspace,
    blockedBy: item.blockedBy,
    seenKey: item.seenKey,
    waitsSince: item.waitsSince.toISOString(),
  };
}

const toHeldFile = (
  file: HeldFileRecord,
): ListHeldFilesResponse["files"][number] => {
  if (file.kind === "closed") {
    const { kind: _, ...closed } = file;
    return { type: "closed_file", ...closed };
  }
  const { kind: _, picture, ...facts } = file;
  return {
    type: "artefact_ref",
    ...facts,
    ...(picture === null ? {} : { picture }),
  };
};

async function readPendingAnswersInTx(
  tx: RlsTx,
  limit: number,
  {
    includeMessages = false,
    includeWhatGoesOut = false,
    includeAlsoWrote = false,
  }: Omit<ListPendingAnswersInput, "limit">,
): Promise<Result<ListPendingAnswersResponse, PendingAnswerDbFailure>> {
  const found = await listPendingAnswersInTx(tx, limit + 1);
  if (!found.ok) return found;
  const held = includeMessages
    ? await listPendingMessagesInTx(tx, limit + 1)
    : undefined;
  if (held?.ok === false) return held;
  const items = found.value.slice(0, limit);
  const waiting = held?.value.slice(0, limit) ?? [];
  const extras = includeWhatGoesOut
    ? await readHeldMessageExtrasInTx(
        tx,
        waiting.map(({ id }) => id),
      )
    : undefined;
  if (extras?.ok === false) return extras;
  const messages =
    extras === undefined
      ? waiting
      : waiting.filter(({ id }) => extras.value.has(id));
  const texts = includeAlsoWrote
    ? await findTextsAfterQuestionInTx(
        tx,
        [...items, ...messages].map(({ id }) => id),
      )
    : undefined;
  if (texts?.ok === false) return texts;
  const parties = await loadAnswerPartiesInTx(tx, [
    ...[...(texts?.value.values() ?? [])].map(
      ({ writerParticipantId }) => writerParticipantId,
    ),
    ...[...(extras?.value.values() ?? [])].flatMap(
      ({ mentionParticipantIds }) => mentionParticipantIds,
    ),
    ...[...items, ...messages].flatMap((item) => [
      item.agentParticipantId,
      item.askerParticipantId,
      ...item.readerParticipantIds,
    ]),
    ...items
      .flatMap((item) => item.sources)
      .flatMap((source) =>
        source.kind === "message" && source.senderParticipantId !== null
          ? [source.senderParticipantId]
          : [],
      ),
  ]);
  if (!parties.ok) return parties;
  return {
    ok: true,
    value: {
      items: items.map((item) =>
        toPendingAnswer(item, parties.value, includeWhatGoesOut, texts?.value),
      ),
      ...(held === undefined
        ? {}
        : {
            messages: messages.map((item) =>
              toPendingMessage(
                item,
                parties.value,
                extras?.value.get(item.id),
                texts?.value,
              ),
            ),
          }),
      hasMore: found.value.length > limit || (held?.value.length ?? 0) > limit,
    },
  };
}

async function readAnswerPermissionsInTx(
  tx: RlsTx,
  agentParticipantId: ParticipantId | null,
): Promise<Result<ListAnswerPermissionsResponse, PendingAnswerDbFailure>> {
  const found = await listAnswerPermissionsInTx(tx, agentParticipantId);
  if (!found.ok) return found;
  const parties = await loadAnswerPartiesInTx(
    tx,
    found.value.flatMap(({ guestParticipantId, chatParticipantIds }) => [
      ...(guestParticipantId === null ? [] : [guestParticipantId]),
      ...chatParticipantIds,
    ]),
  );
  if (!parties.ok) return parties;
  return {
    ok: true,
    value: {
      items: found.value.map((item) => ({
        id: item.id,
        agentParticipantId: item.agentParticipantId,
        audience: item.audience,
        chat: item.chat,
        guest:
          item.guestParticipantId === null
            ? null
            : partyOf(parties.value, item.guestParticipantId),
        chatMembers: item.chatParticipantIds.map((id) =>
          partyOf(parties.value, id),
        ),
        chatMemberCount: item.chatParticipantCount,
        grantedAt: item.grantedAt.toISOString(),
      })),
    },
  };
}

function createKnowledgeRepositoryScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): KnowledgeRepository {
  return {
    askKnowledge: (command) =>
      runDbCall(
        () =>
          askWithFactsInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            recipientParticipantId: command.recipientParticipantId,
            question: command.question,
            purpose: command.purpose,
            domains: command.domains,
            sourcesRequested: command.sourcesRequested,
            followUpAllowed: command.followUpAllowed,
            persistencePreference: command.persistencePreference,
            expiresInSeconds: command.expiresInSeconds,
            hasUsualTime: command.hasUsualTime,
            idempotencyKey: command.idempotencyKey,
          }),
        mapKnowledgeMutationFailure,
      ),

    listKnowledgeRequests: (query) =>
      runDbCall(
        () =>
          listQuestionsWithFactsInTx(rlsTx, principal, {
            role: query.role,
            status: query.status,
            conversationId: query.conversationId,
            cursor: query.cursor,
            limit: query.limit,
          }),
        mapKnowledgeQueryFailure,
      ),

    getKnowledgeRequest: (query) =>
      runDbCall(
        () => getQuestionWithFactsInTx(rlsTx, principal, query),
        mapKnowledgeQueryFailure,
      ),

    answerKnowledge: (command) =>
      runDbCall(
        () =>
          answerWithFactsInTx(rlsTx, principal, {
            knowledgeRequestId: command.knowledgeRequestId,
            outcome: command.outcome,
            answer: command.answer,
            note: command.note,
            sources: command.sources,
            uncertainties: command.uncertainties,
            asOfAt: command.asOfAt,
            idempotencyKey: command.idempotencyKey,
          }),
        mapKnowledgeMutationFailure,
      ).pipe(
        Effect.map((outcome): AnswerKnowledgeOutcome =>
          outcome._tag === "Rejected"
            ? {
                _tag: "Rejected",
                error: mapKnowledgeMutationFailure(outcome.error),
              }
            : outcome,
        ),
      ),

    listHeldFiles: ({ pendingAnswerId }) =>
      runDbCall(
        async (): Promise<
          Result<ListHeldFilesResponse, PendingAnswerDbFailure>
        > => {
          const found = await listHeldFilesInTx(rlsTx, pendingAnswerId);
          return found.ok
            ? { ok: true, value: { files: found.value.map(toHeldFile) } }
            : found;
        },
        mapKnowledgeMutationFailure,
      ),

    listPendingAnswers: ({ limit, ...include }) =>
      runDbCall(
        () =>
          readPendingAnswersInTx(
            rlsTx,
            limit ?? DEFAULT_PENDING_ANSWER_LIMIT,
            include,
          ),
        mapKnowledgeMutationFailure,
      ),

    decidePendingAnswer: (input) =>
      Effect.gen(function* () {
        const idempotencyKey = yield* parseInputId(
          parseIdempotencyKey(input.idempotencyKey),
        );
        const { outboxId, ...decided } = yield* runDbCall(
          () =>
            decidePendingAnswerInTx(rlsTx, {
              pendingAnswerId: input.pendingAnswerId,
              decision: input.decision,
              answer: input.answer ?? null,
              always: input.always ?? null,
              seenKey: input.seenKey,
              idempotencyKey,
            }),
          mapKnowledgeMutationFailure,
        );
        return {
          outboxId,
          response: { ...decided, decidedAt: decided.decidedAt.toISOString() },
        };
      }),

    listAnswerPermissions: ({ agentParticipantId }) =>
      Effect.gen(function* () {
        const agentId =
          agentParticipantId === undefined
            ? null
            : yield* parseInputId(parseParticipantId(agentParticipantId));
        return yield* runDbCall(
          () => readAnswerPermissionsInTx(rlsTx, agentId),
          mapKnowledgeMutationFailure,
        );
      }),

    endAnswerPermission: ({ permissionId }) =>
      runDbCall(
        () => endAnswerPermissionInTx(rlsTx, permissionId),
        mapKnowledgeMutationFailure,
      ).pipe(
        Effect.map(({ id, endedAt }) => ({
          permissionId: id,
          endedAt: endedAt.toISOString(),
        })),
      ),

    cancelKnowledgeRequest: (command) =>
      runDbCall(
        () =>
          cancelKnowledgeRequestInTx(
            rlsTx,
            principal,
            command.knowledgeRequestId,
          ),
        mapKnowledgeMutationFailure,
      ).pipe(
        Effect.map((outcome): CancelKnowledgeOutcome =>
          outcome._tag === "Rejected"
            ? {
                _tag: "Rejected",
                error: mapKnowledgeMutationFailure(outcome.error),
              }
            : outcome,
        ),
      ),
  };
}

export function makeKnowledgeUnitOfWorkService(
  rlsDb: RlsDb,
): KnowledgeUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (repo: KnowledgeRepository) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const repo = createKnowledgeRepositoryScope(rlsTx, principal);
              const childFiber = runForkWith(run(repo));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeKnowledgeUnitOfWorkLayer(
  rlsDb: RlsDb,
): Layer.Layer<KnowledgeUnitOfWork> {
  return Layer.succeed(
    KnowledgeUnitOfWork,
    makeKnowledgeUnitOfWorkService(rlsDb),
  );
}

function mapMemoryMutationFailure(
  error: MemoryDbFailure,
): MemoryMutationTxFailure {
  switch (error._tag) {
    case "QuotaExceeded":
      return storageError(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "MemoryUnavailable":
      return new MemoryUnavailable({ reason: error.reason });
    case "MemoryVersionConflict":
      return new MemoryVersionConflict({
        reason: error.reason,
        memoryId: error.memoryId,
        currentVersion: error.currentVersion,
      });
    case "HumanConfirmationRequired":
      return new HumanConfirmationRequired({ reason: error.reason });
    case "InvalidTransition":
      return new InvalidTransition({ reason: error.reason });
    case "IdempotencyConflict":
      return new IdempotencyConflict({ reason: error.reason });
    case "Conflict":
      return new Conflict({ reason: error.reason });
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapMemoryQueryFailure(error: MemoryDbFailure): MemoryQueryTxFailure {
  switch (error._tag) {
    case "QuotaExceeded":
      return storageError(error);
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "MemoryUnavailable":
      return new MemoryUnavailable({ reason: error.reason });
    case "ConversationUnavailable":
    case "MessageUnavailable":
    case "MemoryVersionConflict":
    case "HumanConfirmationRequired":
    case "InvalidTransition":
    case "IdempotencyConflict":
    case "Conflict":
    case "StorageUnavailable":
      return new StorageUnavailable({ reason: error.reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function toTransitionMemoryDbInput(
  command: TransitionMemoryCommand,
): TransitionMemoryDbInput {
  switch (command._tag) {
    case "UpdateMemoryCommand":
      return {
        memoryId: command.memoryId,
        action: "update",
        expectedVersion: command.expectedVersion,
        title: command.content.title,
        summary: command.content.summary,
        body: command.content.body,
        tags: command.content.tags,
        knowledgeDomains: command.content.knowledgeDomains,
        sources: command.sources,
        relatedMemoryId: null,
        resolution: null,
        reason: null,
        claim: null,
        note: command.changeReason,
        idempotencyKey: command.idempotencyKey,
        expectedReplacedVersion: null,
      };
    case "ConfirmMemoryCommand":
      return {
        memoryId: command.memoryId,
        action: "confirm",
        expectedVersion: command.expectedVersion,
        title: null,
        summary: null,
        body: null,
        tags: null,
        knowledgeDomains: null,
        sources: null,
        relatedMemoryId: null,
        resolution: null,
        reason: null,
        claim: null,
        note: command.note,
        idempotencyKey: command.idempotencyKey,
        expectedReplacedVersion: command.expectedReplacedVersion,
      };
    case "RejectMemoryCommand":
      return {
        memoryId: command.memoryId,
        action: "reject",
        expectedVersion: command.expectedVersion,
        title: null,
        summary: null,
        body: null,
        tags: null,
        knowledgeDomains: null,
        sources: null,
        relatedMemoryId: null,
        resolution: null,
        reason: null,
        claim: null,
        note: command.note,
        idempotencyKey: command.idempotencyKey,
        expectedReplacedVersion: null,
      };
    case "DisputeMemoryCommand":
      return {
        memoryId: command.memoryId,
        action: "dispute",
        expectedVersion: command.expectedVersion,
        title: null,
        summary: null,
        body: null,
        tags: null,
        knowledgeDomains: null,
        sources: null,
        relatedMemoryId: command.conflictingMemoryId,
        resolution: null,
        reason: command.reason,
        claim: command.claim,
        note: null,
        idempotencyKey: command.idempotencyKey,
        expectedReplacedVersion: null,
      };
    case "ResolveMemoryCommand":
      return {
        memoryId: command.memoryId,
        action: "resolve",
        expectedVersion: command.expectedVersion,
        title:
          command.resolution._tag === "updated"
            ? command.resolution.content.title
            : null,
        summary:
          command.resolution._tag === "updated"
            ? command.resolution.content.summary
            : null,
        body:
          command.resolution._tag === "updated"
            ? command.resolution.content.body
            : null,
        tags:
          command.resolution._tag === "updated"
            ? command.resolution.content.tags
            : null,
        knowledgeDomains:
          command.resolution._tag === "updated"
            ? command.resolution.content.knowledgeDomains
            : null,
        sources:
          command.resolution._tag === "updated"
            ? command.resolution.sources
            : null,
        relatedMemoryId: null,
        resolution: command.resolution._tag,
        reason: null,
        claim: null,
        note: command.note,
        idempotencyKey: command.idempotencyKey,
        expectedReplacedVersion: null,
      };
    case "SupersedeMemoryCommand":
      return {
        memoryId: command.memoryId,
        action: "supersede",
        expectedVersion: command.expectedVersion,
        title: null,
        summary: null,
        body: null,
        tags: null,
        knowledgeDomains: null,
        sources: null,
        relatedMemoryId: command.replacementMemoryId,
        resolution: null,
        reason: null,
        claim: null,
        note: command.note,
        idempotencyKey: command.idempotencyKey,
        expectedReplacedVersion: null,
      };
    case "ArchiveMemoryCommand":
      return {
        memoryId: command.memoryId,
        action: "archive",
        expectedVersion: command.expectedVersion,
        title: null,
        summary: null,
        body: null,
        tags: null,
        knowledgeDomains: null,
        sources: null,
        relatedMemoryId: null,
        resolution: null,
        reason: null,
        claim: null,
        note: command.note,
        idempotencyKey: command.idempotencyKey,
        expectedReplacedVersion: null,
      };
    default: {
      const unhandled: never = command;
      return unhandled;
    }
  }
}

function createMemoryRepositoryScope(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): MemoryRepository {
  return {
    createMemory: (command) =>
      runDbCall(
        () =>
          createMemoryInTx(rlsTx, principal, {
            scope: command.scope._tag,
            conversationId:
              command.scope._tag === "conversation"
                ? command.scope.conversationId
                : null,
            kind: command.kind,
            requestedStatus: command.requestedStatus,
            content: command.content,
            sources: command.sources,
            replacesMemoryId: command.replacesMemoryId,
            idempotencyKey: command.idempotencyKey,
          }),
        mapMemoryMutationFailure,
      ),

    transitionMemory: (command) =>
      runDbCall(
        () =>
          transitionMemoryInTx(
            rlsTx,
            principal,
            toTransitionMemoryDbInput(command),
          ),
        mapMemoryMutationFailure,
      ),

    getMemory: (query) =>
      runDbCall(
        () =>
          getMemoryInTx(
            rlsTx,
            principal,
            query.memoryId,
            readsFacts(principal, query),
          ),
        mapMemoryQueryFailure,
      ),

    listMemories: (query) =>
      runDbCall(
        () =>
          listMemoriesInTx(rlsTx, principal, {
            includeFact: readsFacts(principal, query),
            filters: query.filters,
            limit: query.limit,
            cursor:
              query.cursor === null
                ? null
                : {
                    updatedAtText: query.cursor.updatedAtText,
                    id: query.cursor.id,
                  },
          }),
        mapMemoryQueryFailure,
      ).pipe(
        Effect.map((result) => ({
          records: result.records,
          hasMore: result.hasMore,
          nextCursor:
            result.nextCursor === null
              ? null
              : encodeMemoryListCursor({
                  updatedAtText: result.nextCursor.updatedAtText,
                  id: result.nextCursor.id,
                  queryHash: query.queryHash,
                }),
        })),
      ),

    listMemoryVersions: (query) =>
      runDbCall(
        () =>
          listMemoryVersionsInTx(rlsTx, principal, {
            memoryId: query.memoryId,
            limit: query.limit,
            beforeVersion: query.beforeVersion,
          }),
        mapMemoryQueryFailure,
      ),

    listMemoryConflicts: (query) =>
      runDbCall(
        () =>
          listMemoryConflictsInTx(rlsTx, principal, {
            memoryId: query.memoryId,
            status: query.status,
            scope: query.scope,
            conversationId: query.conversationId,
            limit: query.limit,
            cursor:
              query.cursor === null
                ? null
                : {
                    createdAtText: query.cursor.createdAtText,
                    id: query.cursor.id,
                  },
          }),
        mapMemoryQueryFailure,
      ).pipe(
        Effect.map((result) => ({
          conflicts: result.conflicts,
          hasMore: result.hasMore,
          nextCursor:
            result.nextCursor === null
              ? null
              : encodeMemoryConflictCursor({
                  createdAtText: result.nextCursor.createdAtText,
                  id: result.nextCursor.id,
                  queryHash: query.queryHash,
                }),
        })),
      ),

    findMemoryExtraction: (command) =>
      runDbCall(
        () =>
          findMemoryExtractionAndLoadMessagesInTx(rlsTx, principal, {
            conversationId: command.conversationId,
            scope: command.scope,
            messageIds: command.messageIds,
            idempotencyKey: command.idempotencyKey,
            maxTotalCodePoints: MAX_MEMORY_EXTRACT_TOTAL_CODE_POINTS,
          }),
        mapMemoryMutationFailure,
      ),

    recordMemoryExtraction: (input) =>
      runDbCall(
        () =>
          recordMemoryExtractionInTx(rlsTx, principal, {
            conversationId: input.conversationId,
            scope: input.scope,
            captured: input.captured,
            extractionUsage: input.extractionUsage,
            detectionUsage: input.detectionUsage,
            candidates: input.candidates,
            idempotencyKey: input.idempotencyKey,
          }),
        mapMemoryMutationFailure,
      ),
  };
}

export function makeMemoryUnitOfWorkService(
  rlsDb: RlsDb,
): MemoryUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (repo: MemoryRepository) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const repo = createMemoryRepositoryScope(rlsTx, principal);
              const childFiber = runForkWith(run(repo));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeMemoryUnitOfWorkLayer(
  rlsDb: RlsDb,
): Layer.Layer<MemoryUnitOfWork> {
  return Layer.succeed(MemoryUnitOfWork, makeMemoryUnitOfWorkService(rlsDb));
}

export function makeSemanticSearchService(
  rlsDb: RlsDb,
): SemanticSearchPortService {
  return {
    capabilities: {
      modes: ["fts"],
      vectorEnabled: false,
    },
    searchMemories: (principal, query) =>
      runDbCall(
        () =>
          searchMemories(rlsDb, principal, {
            includeFact: readsFacts(principal, query),
            text: query.text,
            filters: query.filters,
            limit: query.limit,
            cursor:
              query.cursor === null
                ? null
                : {
                    rankText: query.cursor.rankText,
                    updatedAtText: query.cursor.updatedAtText,
                    id: query.cursor.id,
                  },
          }),
        mapMemoryQueryFailure,
      ).pipe(
        Effect.map((result) => ({
          hits: result.hits.map((hit) => ({
            record: hit.record,
            rank: hit.rank,
          })),
          nextCursor:
            result.nextCursor === null
              ? null
              : encodeMemorySearchCursor({
                  rankText: result.nextCursor.rankText,
                  updatedAtText: result.nextCursor.updatedAtText,
                  id: result.nextCursor.id,
                  queryHash: query.queryHash,
                }),
        })),
      ),
  };
}

export function makeSemanticSearchLayer(
  rlsDb: RlsDb,
): Layer.Layer<SemanticSearchPort> {
  return Layer.succeed(SemanticSearchPort, makeSemanticSearchService(rlsDb));
}

function mapConnectFailure(error: DbAgentConnectFailure): AgentConnectFailure {
  const { reason, _tag } = error;
  switch (_tag) {
    case "StorageUnavailable":
      return new StorageUnavailable({ reason });
    case "Forbidden":
      return new Forbidden({ reason });
    case "InvalidInput":
      return new InvalidInput({ reason, issues: [reason] });
    case "QuotaExceeded":
      return new QuotaExceeded({
        refusal:
          "refusal" in error
            ? error.refusal
            : {
                kind: "dimension",
                dimension: "live_invitations",
                used: null,
                limit: null,
              },
      });
    case "Conflict":
      return new Conflict({ reason });
    case "InviteUnavailable":
      return new InviteUnavailable({ reason });
    case "NotFound":
      return new ParticipantUnavailable({ reason });
    case "DestinationRejected":
      return new DestinationRejected({
        reason: "syntax",
        message: "invalid contact webhook",
      });
    default: {
      const unhandled: never = _tag;
      return unhandled;
    }
  }
}

export function makeAgentConnectStoreLayer(
  db: RlsDb,
  cipher: SecretCipher | undefined,
  now: () => Date = () => new Date(),
) {
  const run = <A>(
    actor: ParticipantPrincipal,
    action: (tx: RlsTx) => Promise<Result<A, DbAgentConnectFailure>>,
  ) =>
    runDbCall(() => withRlsTransaction(db, actor, action), mapConnectFailure);
  const invitations = async (tx: RlsTx) => {
    const result = await listInvitationsInTx(tx, now());
    if (!result.ok) return result;
    const decode = Schema.decodeUnknownSync(InvitationSummarySchema);
    return {
      ok: true,
      value: result.value.map((i) =>
        decode({
          ...i,
          createdAt: i.createdAt.toISOString(),
          expiresAt: i.expiresAt.toISOString(),
          hardExpiresAt: i.hardExpiresAt?.toISOString() ?? null,
        }),
      ),
    } as const;
  };
  const decodeContact = Schema.decodeUnknownSync(ManagedContactSchema);
  const contacts = async (tx: RlsTx) => {
    const result = await listContactsInTx(tx);
    if (!result.ok) return result;
    return {
      ok: true,
      value: result.value.map((c) =>
        decodeContact({
          ...c,
          createdAt: c.createdAt.toISOString(),
          hardExpiresAt: c.hardExpiresAt?.toISOString() ?? null,
          leftAt: c.leftAt?.toISOString() ?? null,
        }),
      ),
    } as const;
  };
  const me = async (tx: RlsTx) => {
    const result = await getContactSelfInTx(tx);
    if (!result.ok) return result;
    const profile = result.value;
    return {
      ok: true,
      value: Schema.decodeUnknownSync(ContactSelfSchema)({
        ...profile,
        createdAt: profile.createdAt.toISOString(),
        hardExpiresAt: profile.hardExpiresAt?.toISOString() ?? null,
        credentialExpiresAt: profile.credentialExpiresAt?.toISOString() ?? null,
      }),
    } as const;
  };
  const repo: AgentConnectRepository = {
    createInvitation: (actor, input) =>
      run(actor, async (tx) => {
        const result = await createInvitationInTx(tx, input);
        if (!result.ok) return result;
        const listed = await invitations(tx);
        if (!listed.ok) return listed;
        const invitation = listed.value.find(
          (i) => i.id === result.value.invitationId,
        );
        if (!invitation)
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "created invitation unavailable",
            },
          };
        return { ok: true, value: invitation };
      }),
    listInvitations: (actor, conversationId) =>
      run(actor, invitations).pipe(
        Effect.map((rows) =>
          conversationId === undefined
            ? rows
            : rows.filter((row) => row.conversationId === conversationId),
        ),
      ),
    revokeInvitation: (actor, id) =>
      run(actor, async (tx) => {
        const result = await listInvitationsInTx(tx, now());
        if (!result.ok) return result;
        const invitation = result.value.find((i) => i.id === id);
        if (!invitation)
          return {
            ok: false,
            error: { _tag: "InviteUnavailable", reason: "unavailable" },
          };
        return revokeInvitationInTx(tx, invitation.id);
      }),
    listContacts: (actor) => run(actor, contacts),
    changeStatus: (actor, id, command, reason) =>
      run(actor, async (tx) => {
        const change = () => {
          switch (command) {
            case "approve":
              return approveContactInTx(tx, id);
            case "block":
              return blockContactInTx(tx, id, reason);
            case "unblock":
              return unblockContactInTx(tx, id);
            case "revoke":
              return revokeContactInTx(tx, id, reason);
            default: {
              const unhandled: never = command;
              return unhandled;
            }
          }
        };
        const result = await change();
        if (!result.ok) return result;
        const updated = await getContactByIdInTx(tx, id);
        if (!updated.ok) return updated;
        const contact = updated.value;
        return {
          ok: true,
          value: decodeContact({
            ...contact,
            createdAt: contact.createdAt.toISOString(),
            hardExpiresAt: contact.hardExpiresAt?.toISOString() ?? null,
            leftAt: contact.leftAt?.toISOString() ?? null,
          }),
        };
      }),
    rotate: (actor, id, hash, hint) =>
      run(actor, (tx) => rotateContactCredentialInTx(tx, id, hash, hint)),
    verification: (actor) => ({
      begin: (id) =>
        run(actor, (tx) => beginDomainVerificationInTx(tx, id, now())),
      complete: (id, epoch, attempt, result) =>
        run(actor, (tx) =>
          completeDomainVerificationInTx(tx, id, epoch, attempt, result, now()),
        ),
    }),
    me: (actor) => run(actor, me),
    setDomain: (actor, domain, challenge) =>
      run(actor, async (tx) => {
        const result = await setContactDomainInTx(tx, domain, challenge);
        if (!result.ok) return result;
        return me(tx);
      }),
    setWebhook: (actor, input) =>
      run(actor, (tx) => setContactWebhookInTx(tx, input)),
    deleteWebhook: (actor) => run(actor, deleteContactWebhookInTx),
    getLimits: (actor) => run(actor, getConnectLimitsInTx),
    setLimits: (actor, limits) =>
      run(actor, (tx) =>
        setConnectLimitsInTx(
          tx,
          limits.maxContacts ?? null,
          limits.maxPendingInvitations ?? null,
        ),
      ),
  };
  return Layer.succeed(AgentConnectStore, { repo, cipher });
}

function mapGovernanceFailure(
  error: GovernanceDbFailure | DbFailure,
): GovernanceFailure {
  const { reason } = error;
  switch (error._tag) {
    case "QuotaExceeded":
      return new QuotaExceeded({ refusal: error.refusal });
    case "StorageUnavailable":
      return new StorageUnavailable({ reason });
    case "InvalidInput":
      return new InvalidInput({ reason, issues: [reason] });
    case "Forbidden":
      return new Forbidden({ reason });
    case "Conflict":
      return new Conflict({ reason });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}
export function makeGovernanceStoreLayer(db: RlsDb) {
  const run = <A>(
    actor: ParticipantPrincipal,
    action: (tx: RlsTx) => Promise<Result<A, GovernanceDbFailure>>,
  ) =>
    runDbCall(
      () => withRlsTransaction(db, actor, action),
      mapGovernanceFailure,
    );
  const checked = <A>(
    actor: ParticipantPrincipal,
    action: (tx: RlsTx) => Promise<Result<unknown, GovernanceDbFailure>>,
    decode: (value: unknown) => A,
  ) =>
    run(actor, async (tx) => {
      const result = await action(tx);
      if (!result.ok) return result;
      return { ok: true, value: decode(result.value) };
    });
  return Layer.succeed(GovernanceStore, {
    setPolicy: (actor, input) =>
      checked(
        actor,
        (tx) => setPolicyInTx(tx, input),
        Schema.decodeUnknownSync(SetPolicyResponseSchema),
      ),
    listPolicies: (actor, input) =>
      checked(
        actor,
        (tx) => listPoliciesInTx(tx, input),
        Schema.decodeUnknownSync(ListPoliciesResponseSchema),
      ),
    getEffectivePolicy: (actor, input) =>
      checked(
        actor,
        (tx) => getEffectivePolicyInTx(tx, input),
        Schema.decodeUnknownSync(GetEffectivePolicyResponseSchema),
      ),
    listHeldWakes: (actor, input) =>
      checked(
        actor,
        (tx) => listHeldWakesInTx(tx, input),
        Schema.decodeUnknownSync(ListHeldWakesResponseSchema),
      ),
    releaseHeldWake: (actor, input) =>
      run(actor, (tx) => releaseHeldWakeAdminInTx(tx, input)),
  });
}

function mapApprovalFailure(error: ApprovalDbFailure): ApprovalFailure {
  const { reason } = error;
  switch (error._tag) {
    case "QuotaExceeded":
      return new QuotaExceeded({ refusal: error.refusal });
    case "StorageUnavailable":
      return new StorageUnavailable({ reason });
    case "Forbidden":
      return new Forbidden({ reason });
    case "ApprovalUnavailable":
      return new ApprovalUnavailable({ reason });
    case "ApprovalStale": {
      const stale = APPROVAL_STALE_REASONS.find((item) => item === reason);
      return stale === undefined
        ? new StorageUnavailable({ reason: "unknown stale reason" })
        : new ApprovalStale({ reason: stale });
    }
    case "PolicyBudgetExceeded":
      return new PolicyBudgetExceeded(error);
    case "InvalidInput":
      return new InvalidInput({ reason, issues: [reason] });
    case "IdempotencyConflict":
      return new IdempotencyConflict(
        "replayed" in error ? { reason, replayed: error.replayed } : { reason },
      );
    case "InvalidTransition":
      return new InvalidTransition({ reason });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}
export function makeApprovalStoreLayer(db: RlsDb) {
  const run = <A>(
    actor: ParticipantPrincipal,
    action: (tx: RlsTx) => Promise<Result<A, ApprovalDbFailure>>,
  ) =>
    runDbCall(
      () => withApprovalTransaction(db, actor, action),
      mapApprovalFailure,
    );
  const decodeRequest = Schema.decodeUnknownSync(RequestApprovalResponseSchema);
  const decodeDecision = Schema.decodeUnknownSync(DecideApprovalResponseSchema);
  const decodeGet = Schema.decodeUnknownSync(GetApprovalResponseSchema);
  const decodeList = Schema.decodeUnknownSync(ListApprovalsResponseSchema);
  return Layer.succeed(ApprovalStore, {
    request: (actor, input) =>
      run(actor, async (tx) => {
        const result = await requestApprovalInTx(tx, input);
        if (result.ok === false) return result;
        const { outboxId, ...receipt } = result.value;
        return {
          ok: true,
          value: { outboxId, response: decodeRequest(receipt) },
        };
      }),
    decide: (actor, input) =>
      run(actor, async (tx) => {
        const result = await decideApprovalInTx(tx, input);
        if (result.ok === false) return result;
        const { outboxId, ...receipt } = result.value;
        return {
          ok: true,
          value: { outboxId, response: decodeDecision(receipt) },
        };
      }),
    get: (actor, input) =>
      run(actor, async (tx) => {
        const result = await getApprovalInTx(tx, input);
        return result.ok
          ? { ok: true, value: decodeGet(result.value) }
          : result;
      }),
    list: (actor, input) =>
      run(actor, async (tx) => {
        const result = await listApprovalsInTx(tx, input);
        return result.ok
          ? { ok: true, value: decodeList(result.value) }
          : result;
      }),
    consume: (actor, input) =>
      run(actor, (tx) => consumeApprovalInTx(tx, input)),
    cancel: (actor, input) => run(actor, (tx) => cancelApprovalInTx(tx, input)),
  });
}

export function makeBillingStores(db: RlsDb | undefined, mode: BillingMode) {
  const missing = new StorageUnavailable({
    reason: "billing storage unavailable",
  });
  const forbidden = new Forbidden({ reason: "billing access denied" });
  return Layer.merge(
    Layer.succeed(BillingStore, {
      getBilling: (actor) =>
        db === undefined
          ? Effect.fail(missing)
          : Effect.gen(function* () {
              const row = yield* runDbCall(
                () => withRlsTransaction(db, actor, getBillingSummaryInTx),
                storageError,
              );
              if (row.outcome === "forbidden" || !("plan" in row))
                return yield* forbidden;
              return {
                mode,
                plan: row.plan,
                status: row.effectiveStatus,
                interval: null,
                writable: row.writable,
                trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
                graceEndsAt: row.graceEndsAt?.toISOString() ?? null,
                currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
                periodStart: new Date(row.periodStart).toISOString(),
                hasPaymentAccount: row.hasCustomer,
                hasLiveSubscription: row.hasLiveSubscription,
                quotas: QUOTA_DIMENSIONS.map((dimension) => ({
                  dimension,
                  used: row.usage[dimension],
                  limit: row.limits[dimension],
                })),
              };
            }),
      getCheckoutContext: (actor) =>
        db === undefined
          ? Effect.fail(missing)
          : Effect.gen(function* () {
              const row = yield* runDbCall(
                () => withRlsTransaction(db, actor, getCheckoutContextInTx),
                (error) =>
                  error._tag === "Forbidden" ? forbidden : storageError(error),
              );
              return {
                workspaceId: actor.workspaceId,
                workspaceSlug: row.slug,
                mode,
                customerId: row.customerId,
                subscriptionId: row.subscriptionId,
                status: row.status,
                humanSeats: row.humanCount,
                trialEndsAtSec:
                  row.trialEndsAt === null
                    ? null
                    : Math.floor(row.trialEndsAt.getTime() / 1000),
              };
            }),
      attachCustomer: (actor, id) =>
        db === undefined
          ? Effect.fail(missing)
          : Effect.gen(function* () {
              const result = yield* runDbCall(
                () =>
                  withRlsTransaction(db, actor, (tx) =>
                    attachBillingCustomerInTx(tx, id),
                  ),
                storageError,
              );
              switch (result) {
                case "attached":
                case "unchanged":
                  return result;
                case "forbidden":
                  return yield* forbidden;
                case "conflict":
                  return yield* new Conflict({
                    reason: "customer already attached",
                  });
                case "invalid_input":
                  return yield* missing;
                default:
                  return result satisfies never;
              }
            }),
    }),
    Layer.succeed(ParticipantAdminStore, {
      revokeAgent: (actor, input) =>
        db === undefined
          ? Effect.fail(missing)
          : runDbCall(
              () =>
                withRlsTransaction(db, actor, (tx) =>
                  revokeAgentParticipantInTx(tx, {
                    ...input,
                    workspaceId: actor.workspaceId,
                    actorParticipantId: actor.participantId,
                  }),
                ),
              storageError,
            ),
    }),
  );
}

export function makeComplianceStore(db: RlsDb | undefined) {
  return Layer.succeed(ComplianceStore, {
    execute: (principal, command) =>
      Effect.gen(function* () {
        if (db === undefined)
          return yield* new StorageUnavailable({
            reason: "compliance database unavailable",
          });
        const run = <T>(action: (tx: RlsTx) => Promise<Result<T, DbFailure>>) =>
          runDbCall(
            () => withRlsTransaction(db, principal, action),
            storageError,
          );
        function receipt(
          row: {
            readonly outcome: string;
            readonly [key: string]: unknown;
          },
          refusal = "forbidden",
        ) {
          const { outcome, ...fields } = row;
          switch (outcome) {
            case "forbidden":
              return Effect.fail(new Forbidden({ reason: refusal }));
            case "not_found":
              return Effect.fail(new MessageUnavailable({ reason: outcome }));
            case "out_of_bounds":
            case "invalid_input":
              return Effect.fail(
                new InvalidInput({ reason: outcome, issues: [outcome] }),
              );
            case "not_correlated":
            case "busy":
            case "deletion_due":
            case "already_scheduled":
            case "not_scheduled":
            case "too_late":
            case "not_ready":
            case "expired":
              return Effect.fail(new Conflict({ reason: outcome }));
            default:
              return Effect.succeed(
                Object.fromEntries(
                  Object.entries(fields).map(([key, value]) => [
                    key,
                    value instanceof Date ? value.toISOString() : value,
                  ]),
                ),
              );
          }
        }
        switch (command.type) {
          case "audit.list": {
            const rows = yield* run((tx) =>
              listAuditEventsInTx(tx, {
                eventType: command.eventType ?? null,
                entityType: command.entityType ?? null,
                entityId: command.entityId ?? null,
                actorParticipantId: command.actorParticipantId ?? null,
                conversationId: command.conversationId ?? null,
                from: command.from ?? null,
                to: command.to ?? null,
                afterOccurredAt: command.afterOccurredAt ?? null,
                afterId: command.afterId ?? null,
                limit: command.limit ?? null,
              }),
            );
            const events = [];
            for (const row of rows) events.push(yield* receipt(row));
            const last = rows.at(-1);
            return {
              events,
              nextCursor:
                events.length === (command.limit ?? 50) && last
                  ? { occurredAt: last.occurredAt, id: last.auditEventId }
                  : null,
            };
          }
          case "audit.get":
            return yield* receipt(
              yield* run((tx) => getAuditEventInTx(tx, command)),
            );
          case "retention.get":
            return yield* receipt(yield* run(getComplianceSettingsInTx));
          case "retention.update":
            return yield* receipt(
              yield* run((tx) =>
                updateRetentionSettingsInTx(tx, {
                  revokedBlobDays: command.revokedBlobRetentionDays ?? null,
                  deletedMessageDays:
                    command.deletedMessageRetentionDays ?? null,
                  aiUsageDays: command.aiUsageRetentionDays ?? null,
                  auditDays: command.auditRetentionDays ?? null,
                }),
              ),
            );
          case "messages.redactCorrelated": {
            const row = yield* run((tx) =>
              redactCorrelatedMessageInTx(tx, {
                messageId: command.messageId,
                reasonCode: command.reason,
              }),
            );
            return {
              ...(yield* receipt(row)),
              alreadyRedacted: row.outcome === "already_redacted",
            };
          }
          case "exports.create": {
            const row = yield* run((tx) =>
              createWorkspaceExportInTx(tx, command),
            );
            return {
              ...(yield* receipt(row, EXPORT_OWNER_ONLY)),
              replayed: row.outcome === "replayed",
            };
          }
          case "exports.list":
          case "exports.get": {
            const rows = yield* run((tx) =>
              listWorkspaceExportsInTx(tx, {
                exportId:
                  command.type === "exports.get" ? command.exportId : null,
                limit:
                  command.type === "exports.list" ? (command.limit ?? null) : 1,
              }),
            );
            const exports = [];
            for (const row of rows)
              exports.push(yield* receipt(row, EXPORT_OWNER_ONLY));
            if (command.type === "exports.list") return { exports };
            const item = exports[0];
            if (item === undefined)
              return yield* new MessageUnavailable({ reason: "not_found" });
            return item;
          }
          case "exports.download":
            return yield* receipt(
              yield* run((tx) =>
                resolveWorkspaceExportDownloadInTx(tx, command),
              ),
              EXPORT_REQUESTER_ONLY,
            );
          case "workspaces.requestDeletion":
            return yield* receipt(yield* run(requestWorkspaceDeletionInTx));
          case "workspaces.cancelDeletion":
            return yield* receipt(yield* run(cancelWorkspaceDeletionInTx));
          default: {
            const exhaustive: never = command;
            return exhaustive;
          }
        }
      }),
  });
}

function mapOversightFailure(
  error: OversightDbFailure | DbFailure,
): OversightTxFailure {
  switch (error._tag) {
    case "Forbidden":
      return new Forbidden({ reason: error.reason });
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "ConversationUnavailable":
      return new ConversationUnavailable({ reason: error.reason });
    case "MessageUnavailable":
      return new MessageUnavailable({ reason: error.reason });
    case "StorageUnavailable":
    case "QuotaExceeded":
      return storageError(error);
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function mapOversightDownloadFailure(
  error: OversightArtefactDownloadDbFailure | DbFailure,
): OversightDownloadTxFailure {
  switch (error._tag) {
    case "Forbidden":
    case "ForbiddenRestricted":
      return new Forbidden({ reason: error.reason });
    case "InvalidInput":
      return new InvalidInput({ reason: error.reason, issues: [error.reason] });
    case "ArtefactUnavailable":
      return new ArtefactUnavailable({ reason: error.reason });
    case "ArtefactRevoked":
      return new ArtefactRevoked({ reason: error.reason });
    case "ArtefactNotReady":
      return new ArtefactNotReady({ reason: error.reason });
    case "ArtefactQuarantined":
      return new ArtefactQuarantined({ reason: error.reason });
    case "ArtefactScanFailed":
      return new ArtefactScanFailed({ reason: error.reason });
    case "StorageUnavailable":
    case "QuotaExceeded":
      return storageError(error);
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function createOversightRepository(
  rlsTx: RlsTx,
  principal: ParticipantPrincipal,
): OversightRepository {
  return {
    listConversations: (query) =>
      runDbCall(
        () =>
          listOversightConversationsInTx(rlsTx, principal, {
            kind: query.kind ?? null,
            agentParticipantId: query.agentParticipantId ?? null,
            includeMemberConversations: query.includeMemberConversations,
            cursor: query.cursor ?? null,
            limit: query.limit,
          }),
        mapOversightFailure,
      ),
    openConversation: (command) =>
      runDbCall(
        () =>
          openOversightConversationInTx(
            rlsTx,
            principal,
            command.conversationId,
          ),
        mapOversightFailure,
      ),
    listMessages: (query) =>
      runDbCall(
        () =>
          listOversightMessagesInTx(rlsTx, principal, {
            conversationId: query.conversationId,
            beforeSequence: query.beforeSequence ?? null,
            limit: query.limit,
          }),
        mapOversightFailure,
      ),
    listThread: (query) =>
      runDbCall(
        () =>
          listOversightThreadInTx(rlsTx, principal, {
            conversationId: query.conversationId,
            threadRootMessageId: query.threadRootMessageId,
            afterSequence: query.afterSequence ?? null,
            limit: query.limit,
          }),
        mapOversightFailure,
      ),
    listRevisions: (query) =>
      runDbCall(
        () =>
          listOversightRevisionsInTx(rlsTx, principal, {
            conversationId: query.conversationId,
            messageId: query.messageId,
          }),
        mapOversightFailure,
      ),
    listEntities: (query) =>
      runDbCall(
        () =>
          listOversightEntitiesInTx(rlsTx, principal, {
            conversationId: query.conversationId,
            limit: query.limit,
          }),
        mapOversightFailure,
      ),
    searchMessages: (query) =>
      runDbCall(
        () =>
          searchOversightMessagesInTx(rlsTx, principal, {
            query: query.query,
            conversationId: query.conversationId ?? null,
            senderParticipantId: query.senderParticipantId ?? null,
            agentParticipantId: query.agentParticipantId ?? null,
            limit: query.limit,
          }),
        mapOversightFailure,
      ),
    resolveDownload: (input) =>
      runDbCall(
        () =>
          resolveOversightArtefactDownloadInTx(rlsTx, principal, {
            artefactId: input.artefactId,
            versionNumber: input.versionNumber,
          }),
        mapOversightDownloadFailure,
      ),
  };
}

export function makeOversightUnitOfWorkService(
  rlsDb: RlsDb,
): OversightUnitOfWorkService {
  return {
    transaction: <A, E, R>(
      principal: ParticipantPrincipal,
      run: (repo: OversightRepository) => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | StorageUnavailable, R> =>
      Effect.gen(function* () {
        const services = yield* Effect.context<R>();
        const runForkWith = Effect.runForkWith(services);

        return yield* Effect.callback<A, E | StorageUnavailable>((resume) => {
          let interrupted = false;
          let activeFiber: Fiber.Fiber<A, E> | undefined;

          const txPromise = withRlsTransaction<A, Exit.Exit<A, E>>(
            rlsDb,
            principal,
            async (rlsTx) => {
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              const repo = createOversightRepository(rlsTx, principal);
              const childFiber = runForkWith(run(repo));
              activeFiber = childFiber;
              if (interrupted) {
                await Effect.runPromise(Fiber.interrupt(childFiber));
              }
              const exit = await Effect.runPromise(Fiber.await(childFiber));
              activeFiber = undefined;
              if (interrupted) {
                return { ok: false, error: Exit.interrupt() };
              }
              if (Exit.isSuccess(exit)) {
                return { ok: true, value: exit.value };
              }
              return { ok: false, error: exit };
            },
          );

          void txPromise.then(
            (result) => {
              if (result.ok) {
                resume(Effect.succeed(result.value));
                return;
              }
              if (Exit.isExit(result.error)) {
                resume(result.error);
                return;
              }
              resume(Effect.fail(storageError(result.error)));
            },
            (defect) => {
              resume(Effect.die(defect));
            },
          );

          return Effect.promise(async () => {
            interrupted = true;
            if (activeFiber !== undefined) {
              await Effect.runPromise(Fiber.interrupt(activeFiber));
            }
            await txPromise.catch(() => undefined);
          });
        });
      }),
  };
}

export function makeOversightUnitOfWorkLayer(
  rlsDb: RlsDb,
): Layer.Layer<OversightUnitOfWork> {
  return Layer.succeed(
    OversightUnitOfWork,
    makeOversightUnitOfWorkService(rlsDb),
  );
}
