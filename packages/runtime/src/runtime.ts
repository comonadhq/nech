import { isRecord } from "./redaction";
import { MAX_EXPORT_ARCHIVE_BYTES } from "@nech/domain";
import {
  executeCompliance,
  ComplianceStore,
  type ComplianceCommand,
  type ComplianceFailure,
} from "@nech/application";
import { makeComplianceStore } from "./rls";
import {
  BillingPort,
  BillingSettings,
  BillingStore,
  ParticipantAdminStore,
  getBilling,
  listPlans,
  createCheckout,
  createPortal,
  revokeAgent,
  type BillingFailure,
} from "@nech/application";
import {
  QuotaExceeded,
  refusalForOutsider,
  type ParticipantUnavailable,
} from "@nech/domain";
import { makeBillingStores } from "./rls";
import { makeBillingLayer, type BillingLayerOptions } from "./billing-adapter";
class BillingEvents extends Context.Service<
  BillingEvents,
  {
    apply: (
      input: store.BillingWebhookInput,
    ) => ReturnType<typeof store.applyBillingWebhookEvent>;
  }
>()("BillingEvents") {}
import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  adapterActor,
  adapterOutcome,
  createAdapterCode,
  mayClaimAdapterEvent,
  type AdapterFailure,
} from "@nech/application";
import {
  COMMIT_OUTCOME_UNKNOWN,
  TELEGRAM_REPLIES_OFF,
  TELEGRAM_TOKEN_REPLACED,
} from "@nech/contracts";
import {
  Forbidden,
  telegramBotAccount,
  type AdapterEventClaim,
  type OAuthClientIdentifier,
} from "@nech/domain";
import {
  parseAdapterId,
  type AdapterSecretPurpose,
  type JwtHumanPrincipal,
} from "@nech/auth";
import * as store from "@nech/db";
import {
  ApprovalStore,
  type ApprovalFailure,
  type ApprovalMessage,
  requestApproval,
  getApproval,
  listApprovals,
  consumeApproval,
  cancelApproval,
  decideApproval,
  GovernanceStore,
  type GovernanceFailure,
  setPolicy,
  listPolicies,
  getEffectivePolicy,
  listHeldWakes,
  releaseHeldWake,
} from "@nech/application";
import { makeApprovalStoreLayer, makeGovernanceStoreLayer } from "./rls";
import {
  AgentConnectStore,
  Invitations,
  InvitationsLive,
  Contacts,
  ContactsLive,
  ContactSelf,
  ContactSelfLive,
  ConnectLimits,
  ConnectLimitsLive,
  type AgentConnectFailure,
  type DomainVerificationPort,
  ContactBudget,
  RateLimited,
  ArtefactObjectStore,
  ArtefactService,
  measurePart,
  ArtefactServiceLive,
  ArtefactUnitOfWork,
  ConnectionService,
  ConnectionServiceLive,
  ConnectionUnitOfWork,
  DestinationResolver,
  HandoffService,
  HandoffServiceLive,
  HandoffUnitOfWork,
  InternalAiPort,
  KnowledgeService,
  KnowledgeServiceLive,
  KnowledgeUnitOfWork,
  MemoryService,
  MemoryServiceLive,
  MemoryUnitOfWork,
  listSharedChats,
  MessagingService,
  MessagingServiceLive,
  readWork,
  readWorkItem,
  type WorkFailure,
  OAuthService,
  OAuthServiceLive,
  OAuthStore,
  CimdMetadataPort,
  OversightService,
  OversightServiceLive,
  OversightUnitOfWork,
  ParticipantInvocation,
  ParticipantProfileService,
  ParticipantProfileServiceLive,
  ParticipantProfileUnitOfWork,
  RealtimeService,
  RealtimeServiceLive,
  RequestService,
  RequestServiceLive,
  RequestUnitOfWork,
  SemanticSearchPort,
  UnitOfWork,
  WorkspaceBootstrap,
  WorkspaceService,
  WorkspaceServiceLive,
  type AiModelService,
  type DownloadedArtefactPayload,
  type PictureMaker,
  type ShownPicture,
  type OAuthAuthorizeValidationOutcome,
  type OAuthAuthorizeValidationRequest,
  type OAuthRegisterClientOutcome,
  type OAuthRegisterInput,
  type OAuthTokenExchangeOutcome,
  type ParticipantInvocationService,
} from "@nech/application";
import {
  parseContactId,
  isVerifiedPrincipal,
  parseArtefactId,
  type ArtefactVersionId,
  type HandoffExportId,
  type OutboxId,
  type ParticipantPrincipal,
  type Result,
  type SecretCipher,
  type UserId,
  type WorkspaceId,
  createUploadAddressTokens,
  openUploadAddress,
  type OpenedUploadAddress,
  type UploadAddressTokens,
} from "@nech/auth";
import {
  lookupUploadAddress,
  previewInvitation,
  leaveAsContact,
  redeemInvitation,
  createPgCredentialLookupStore,
  type RlsDb,
} from "@nech/db";
import {
  CallbackEndpointError,
  computeMcpRefreshBeforeMs,
  ConversationUnavailable,
  deriveMcpEventSubscriptionId,
  listMcpEventDefinitions,
  MCP_EVENT_VERIFICATION_CACHE_MAX_ENTRIES,
  MCP_EVENT_VERIFICATION_CACHE_TTL_MS,
  MCP_EVENT_VERIFICATION_MAX_RESPONSE_BYTES,
  MCP_EVENT_VERIFICATION_TIMEOUT_MS,
  parseMcpEventSubscribeParams,
  parseMcpEventUnsubscribeParams,
  requiredScopeForMcpEvent,
  type McpEventCatalogItem,
  type OutputEncodingFailure,
  type ArtefactNotAPicture,
  type PictureSize,
  buildPublishArtefactCommand,
  declaredTypeOfFilename,
  describeUploadAddress,
  parseCloseUploadCommand,
  parseCreateUploadAddressCommand,
  parseStartUploadCommand,
  type CloseUploadResponse,
  type StartUploadResponse,
  type CreateUploadAddressResponse,
  type UploadAddressPlace,
  type OnUploadPart,
  InvalidInput,
  MAX_ARTEFACT_UPLOAD_BYTES,
  StorageUnavailable,
  Unauthenticated,
  type AdminCancelRequestResponse,
  type AdminRevokeArtefactResponse,
  type DescribeAgentResponse,
  type RenameAgentResponse,
  type AdminUpdateParticipantProfileResponse,
  type AnswerKnowledgeResponse,
  type ApproveOAuthResponse,
  type OversightConversationView,
  type OversightListConversationsResponse,
  type OversightListEntitiesResponse,
  type OversightListMessagesResponse,
  type OversightListRevisionsResponse,
  type OversightListThreadResponse,
  type OversightOpenCommand,
  type OversightOperationFailure,
  type OversightSearchMessagesResponse,
  type ArtefactOperationFailure,
  type AskKnowledgeResponse,
  type CancelKnowledgeRequestResponse,
  type ClaimRequestResponse,
  type ConnectionAdminDomainFailure,
  type ConversationLifecycleDomainFailure,
  type ConversationMembershipResponse,
  type CreateConnectionResponse,
  type CreateHandoffResponse,
  type CreateRequestBatchResponse,
  type CreateRequestResponse,
  type CreateWorkspaceResponse,
  type RenameWorkspaceResponse,
  type DeleteMessageResponse,
  type PreviewMessageDeletionResponse,
  type DeliveryAdminDomainFailure,
  type DestinationPolicyOptions,
  parseScheduleMessage,
  type ChannelSyncListResponse,
  type ChannelSyncListDeliveriesResponse,
  type ChannelSyncReceipt,
  type ScheduleMessageResponse,
  type ListScheduledMessagesResponse,
  type CancelScheduledMessageResponse,
  type ThreadPreferenceResponse,
  type ThreadAction,
  parseThreadPreference,
  type SetThreadLabelResponse,
  type RemoveThreadLabelResponse,
  type ReactToMessageResponse,
  type UnreactToMessageResponse,
  parseThreadLabel,
  parseMessageReaction,
  type EditMessageResponse,
  type ExportHandoffResponse,
  type ExtractMemoriesResponse,
  type FindAgentsResponse,
  type FindKnowledgeSourcesResponse,
  type GetArtefactResponse,
  type ViewArtefactFailure,
  type ViewArtefactResponse,
  type GetChannelInstructionsResponse,
  type GetHandoffExportResponse,
  type GetHandoffResponse,
  type GetKnowledgeRequestResponse,
  type GetMemoryResponse,
  type GetParticipantResponse,
  type GetSelfProfileResponse,
  type GetRequestStatusResponse,
  type HandoffOperationFailure,
  type InboxPollResponse,
  type InviteManageDomainFailure,
  type InvitePreviewDomainFailure,
  type InviteRedeemDomainFailure,
  type CreateSandboxTokenResponse,
  type ListSandboxTokensResponse,
  type RevokeSandboxTokenResponse,
  type IssueCredentialResponse,
  type IssueStreamTicketFailure,
  type IssueStreamTicketResponse,
  type IssueWorkspaceInviteResponse,
  type KnowledgeOperationFailure,
  type LeaveConversationResponse,
  type ListArtefactsResponse,
  type ListConnectionApprovalsResponse,
  type ListConnectionCredentialsResponse,
  type ListConnectionsResponse,
  type ListDeliveriesResponse,
  type ListHandoffsResponse,
  type ListKnowledgeRequestsResponse,
  type ListMemoriesResponse,
  type ListMemoryConflictsResponse,
  type ListMemoryVersionsResponse,
  type ListMessageRevisionsResponse,
  type ListRequestsResponse,
  type ListSigningSecretsResponse,
  type ListAgentReportsResponse,
  type ListWorkChatsResponse,
  type OpenWorkItemResponse,
  type ReadWorkResponse,
  type ListMessagesResponse,
  type ListThreadMessagesResponse,
  type ListWorkspaceInvitesResponse,
  type LoadWorkspaceShellFailure,
  type MarkConversationReadResponse,
  type MemoryOperationFailure,
  type MemorySearchResponse,
  type MemoryWriteResponse,
  type MessageOperationFailure,
  type ParticipantProfileFailure,
  type PostMessageFailure,
  type PreviewWorkspaceInviteResponse,
  type PublishArtefactResponse,
  type PublishChannelInstructionsResponse,
  type RedeemWorkspaceInviteResponse,
  type RedriveDeliveriesResponse,
  type RenewRequestLeaseResponse,
  type RequestOperationFailure,
  type RevokeArtefactResponse,
  type RevokeConnectionResponse,
  type RevokeCredentialResponse,
  type RevokeSigningSecretResponse,
  type RevokeWorkspaceInviteResponse,
  type RotateCredentialResponse,
  type SearchMessagesResponse,
  type SendMessage,
  type SendMessageResponse,
  type SetSigningSecretResponse,
  type TransitionHandoffCommand,
  type TransitionHandoffResponse,
  type TransitionMemoryCommand,
  type TransitionRequestCommand,
  type TransitionRequestResponse,
  type UpdateConnectionResponse,
  type UpdateParticipantProfileResponse,
  type UploadArtefactMetadataInput,
  type WebhookEventClaim,
  type WorkspaceCreateDomainFailure,
  type WorkspaceRenameDomainFailure,
  type WorkspaceShellResponse,
} from "@nech/domain";
import { makeDomainVerificationLayer } from "./domain-verification";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  ManagedRuntime,
} from "effect";
import {
  decodeAcceptHandoffInput,
  decodeAcceptRequestInput,
  decodeAddConversationMemberInput,
  decodeAdminCancelHandoffInput,
  decodeAdminCancelRequestInput,
  decodeAdminRevokeArtefactInput,
  decodeDescribeAgentInput,
  decodeRenameAgentInput,
  decodeAdminUpdateParticipantProfileInput,
  requestApprovalContract,
  getApprovalContract,
  listApprovalsContract,
  consumeApprovalContract,
  cancelApprovalContract,
  decideApprovalContract,
  decidePendingAnswerContract,
  endAnswerPermissionContract,
  listAnswerPermissionsContract,
  listHeldFilesContract,
  listPendingAnswersContract,
  setPolicyContract,
  listAuditEventsContract,
  getAuditEventContract,
  getRetentionContract,
  updateRetentionContract,
  redactCorrelatedContract,
  createWorkspaceExportContract,
  listWorkspaceExportsContract,
  getWorkspaceExportContract,
  requestWorkspaceDeletionContract,
  cancelWorkspaceDeletionContract,
  getBillingContract,
  listBillingPlansContract,
  createBillingCheckoutContract,
  createBillingPortalContract,
  revokeAgentContract,
  listAdaptersContract,
  setAdapterContract,
  setAdapterCredentialContract,
  listAdapterBindingsContract,
  revokeAdapterBindingContract,
  listAvailableAdaptersContract,
  listMyAdapterBindingsContract,
  bindMyEmailAdapterContract,
  createMyAdapterLinkCodeContract,
  revokeMyAdapterBindingContract,
  listPoliciesContract,
  getEffectivePolicyContract,
  listHeldWakesContract,
  releaseHeldWakeContract,
  createInvitationContract,
  listInvitationsContract,
  revokeInvitationContract,
  listContactsContract,
  approveContactContract,
  blockContactContract,
  unblockContactContract,
  revokeContactContract,
  rotateContactCredentialContract,
  verifyContactDomainContract,
  getContactSelfContract,
  setContactWebhookContract,
  deleteContactWebhookContract,
  setContactDomainContract,
  getConnectLimitsContract,
  setConnectLimitsContract,
  type ContractBridge,
  decodeAnswerKnowledgeInput,
  decodeApproveOAuthInput,
  decodeArchiveChannelInput,
  decodeArchiveMemoryInput,
  decodeAskHandoffClarificationInput,
  decodeAskKnowledgeInput,
  decodeAskRequestInput,
  decodeCancelHandoffInput,
  decodeCancelKnowledgeRequestInput,
  decodeCancelRequestInput,
  decodeClaimRequestInput,
  decodeCompleteHandoffInput,
  decodeCompleteRequestInput,
  decodeConfirmMemoryInput,
  decodeCreateChannelInput,
  decodeCreateConnectionInput,
  decodeCreateDirectMessageInput,
  decodeCreateHandoffInput,
  decodeCreateMemoryInput,
  decodeCreateRequestBatchInput,
  decodeCreateRequestInput,
  decodeCreateWorkspaceInput,
  decodeRenameWorkspaceInput,
  decodeDeclineHandoffInput,
  decodeDeclineRequestInput,
  decodeDeleteMessageInput,
  decodePreviewMessageDeletionInput,
  decodeDisputeMemoryInput,
  channelSyncCreateContract,
  channelSyncListContract,
  channelSyncUpdateContract,
  channelSyncSetCredentialsContract,
  channelSyncListDeliveriesContract,
  channelSyncApproveDeliveryContract,
  channelSyncRejectDeliveryContract,
  scheduleMessageContract,
  listScheduledMessagesContract,
  cancelScheduledMessageContract,
  snoozeContract,
  unsnoozeContract,
  followThreadContract,
  unfollowThreadContract,
  setThreadLabelContract,
  removeThreadLabelContract,
  reactToMessageContract,
  unreactToMessageContract,
  decodeEditMessageInput,
  decodeExportHandoffInput,
  decodeExtractMemoriesInput,
  decodeFailRequestInput,
  decodeFindAgentsInput,
  decodeFindKnowledgeSourcesInput,
  decodeGetArtefactInput,
  decodeViewArtefactInput,
  encodeViewArtefact,
  decodeGetChannelInstructionsInput,
  decodeGetHandoffExportInput,
  decodeGetHandoffInput,
  decodeGetKnowledgeRequestInput,
  decodeGetMemoryInput,
  decodeGetParticipantInput,
  decodeGetRequestStatusInput,
  decodeGetSelfProfileInput,
  decodeInboxWaitInput,
  decodeInboxPollInput,
  createSandboxTokenContract,
  listSandboxTokensContract,
  revokeSandboxTokenContract,
  decodeIssueCredentialInput,
  decodeIssueStreamTicketInput,
  decodeIssueWorkspaceInviteInput,
  decodeJoinChannelInput,
  decodeLeaveConversationInput,
  decodeListArtefactsInput,
  decodeListConnectionCredentialsInput,
  decodeListDeliveriesInput,
  decodeListHandoffsInput,
  decodeListKnowledgeRequestsInput,
  decodeListMemoriesInput,
  decodeListMemoryConflictsInput,
  decodeListMemoryVersionsInput,
  decodeListMessageRevisionsInput,
  decodeListAgentReportsInput,
  decodeListWorkChatsInput,
  decodeOpenWorkItemInput,
  decodeReadWorkInput,
  decodeListMessagesInput,
  decodeListRequestsInput,
  decodeListSigningSecretsInput,
  decodeListThreadMessagesInput,
  decodeMarkConversationReadInput,
  decodePreviewWorkspaceInviteInput,
  decodeProvideHandoffClarificationInput,
  decodeProvideRequestInput,
  decodePublishArtefactInput,
  decodePublishChannelInstructionsInput,
  decodeRedeemWorkspaceInviteInput,
  decodeRedriveDeliveriesInput,
  decodeRejectMemoryInput,
  decodeReleaseRequestInput,
  decodeRemoveConversationMemberInput,
  decodeRenewRequestLeaseInput,
  decodeResolveMemoryInput,
  decodeRespondToRequestInput,
  decodeReturnHandoffResultInput,
  decodeReturnRequestInput,
  decodeRevokeArtefactInput,
  decodeRevokeConnectionInput,
  decodeRevokeCredentialInput,
  decodeRevokeSigningSecretInput,
  decodeRevokeWorkspaceInviteInput,
  decodeRotateCredentialInput,
  decodeSearchMemoriesInput,
  decodeSearchMessagesInput,
  decodeSend,
  decodeSetSigningSecretInput,
  decodeSupersedeMemoryInput,
  decodeUpdateChannelInput,
  decodeUpdateChannelMemberRoleInput,
  decodeUpdateConnectionInput,
  decodeUpdateMemoryInput,
  decodeUpdateParticipantProfileInput,
  decodeWorkspaceShellInput,
  encodeAdminCancelRequest,
  encodeDescribeAgent,
  encodeRenameAgent,
  encodeAdminUpdateParticipantProfile,
  encodeAnswerKnowledge,
  encodeApproveOAuth,
  encodeAskKnowledge,
  encodeCancelKnowledgeRequest,
  encodeChannelInstructions,
  encodeClaimRequest,
  encodeConnectionApprovalsList,
  encodeConnectionCredentialsList,
  encodeConnectionsList,
  encodeConversationMembership,
  encodeCreatedConnection,
  encodeCreatedWorkspace,
  encodeRenamedWorkspace,
  encodeCreateHandoff,
  encodeCreateRequestBatch,
  encodeCreateRequest,
  encodeDeletedMessage,
  encodeMessageDeletionPreview,
  encodeEditedMessage,
  encodeExportHandoff,
  encodeExtractMemories,
  encodeFindAgents,
  encodeFindKnowledgeSources,
  encodeGetArtefact,
  encodeGetHandoff,
  encodeGetHandoffExport,
  encodeGetKnowledgeRequest,
  encodeGetMemory,
  encodeGetParticipant,
  encodeGetRequestStatus,
  encodeGetSelfProfile,
  encodeInboxPoll,
  encodeIssuedCredential,
  encodeIssuedStreamTicket,
  encodeIssuedWorkspaceInvite,
  encodeLeftConversation,
  encodeListArtefacts,
  encodeListDeliveries,
  encodeListHandoffs,
  encodeListKnowledgeRequests,
  encodeListMemories,
  encodeListMemoryConflicts,
  encodeListMemoryVersions,
  encodeListMessageRevisions,
  encodeListAgentReports,
  encodeListWorkChats,
  encodeOpenWorkItem,
  encodeReadWork,
  encodeListMessages,
  encodeListRequests,
  encodeListSigningSecrets,
  encodeListThreadMessages,
  encodeMarkConversationRead,
  encodeMemoryWrite,
  encodePosted,
  encodePreviewWorkspaceInvite,
  encodePublishedArtefact,
  encodePublishedChannelInstruction,
  encodeRedeemWorkspaceInvite,
  encodeRedriveDeliveries,
  encodeRenewRequestLease,
  encodeRevokedArtefact,
  encodeRevokedConnection,
  encodeRevokedCredential,
  encodeRevokedSigningSecret,
  encodeRevokedWorkspaceInvite,
  encodeRotatedCredential,
  encodeSearchMemories,
  encodeSearchMessages,
  encodeSetSigningSecret,
  encodeTransitionHandoff,
  encodeTransitionRequest,
  encodeUpdatedConnection,
  encodeUpdateParticipantProfile,
  encodeWorkspaceInvitesList,
  encodeWorkspaceShell,
  decodeOversightGetConversationCommand,
  decodeOversightListConversationsCommand,
  decodeOversightListEntitiesCommand,
  decodeOversightListMessagesCommand,
  decodeOversightListRevisionsCommand,
  decodeOversightListThreadCommand,
  decodeOversightSearchMessagesCommand,
  oversightGetConversationContract,
  oversightListConversationsContract,
  oversightListEntitiesContract,
  oversightListMessagesContract,
  oversightListRevisionsContract,
  oversightListThreadContract,
  oversightSearchMessagesContract,
  listConnectionApprovalsContract,
  listConnectionsContract,
  listWorkspaceInvitesContract,
  closeUploadContract,
  createUploadAddressContract,
  startUploadContract,
} from "./contracts";
import {
  readTelegramBot,
  setTelegramWebhook,
  type TelegramProviderOptions,
} from "./telegram-bot";
import { makeInternalAiLayer } from "./ai-adapter";
import type {
  OutboundWebhookSignedHeaders,
  OutboundWebhookSigner,
  PinnedDeliveryTransport,
} from "./delivery-sender";
import {
  deliverToStoredDestination,
  makeDestinationResolverLayer,
  type DnsLookupFn,
  type EgressFailure,
  type EgressPolicy,
  type ResolveDestinationOptions,
  type SendPinnedOptions,
} from "./egress";
import {
  createLocalRateLimiter,
  type RateBudget,
  type SharedRateLimitPort,
} from "./rate-limit";
import { redactSecrets } from "./redaction";
import { makeCimdMetadataLayer } from "./cimd-fetcher";
import {
  makeAgentConnectStoreLayer,
  makeArtefactObjectStoreLayer,
  makeArtefactUnitOfWorkLayer,
  type UploadRoom,
  makeConnectionUnitOfWorkLayer,
  makeHandoffUnitOfWorkLayer,
  makeKnowledgeUnitOfWorkLayer,
  makeMemoryUnitOfWorkLayer,
  makeOAuthStoreLayer,
  makeOversightUnitOfWorkLayer,
  makeParticipantProfileUnitOfWorkLayer,
  makeRequestUnitOfWorkLayer,
  makeSemanticSearchLayer,
  makeUnitOfWorkLayer,
  makeWorkspaceBootstrapLayer,
} from "./rls";
import { PictureMakerLive } from "./picture-maker";
import type { ArtefactObjectStoreClient } from "./storage-client";

export { ParticipantInvocation, type ParticipantInvocationService };

export function makeParticipantInvocation(
  principal: ParticipantPrincipal,
): ParticipantInvocationService {
  return {
    currentPrincipal: Effect.suspend(() =>
      isVerifiedPrincipal(principal)
        ? Effect.succeed(principal)
        : Effect.fail(
            new Unauthenticated({
              reason: "unverified principal rejected at runtime boundary",
            }),
          ),
    ),
  };
}

export const currentPrincipal: Effect.Effect<
  ParticipantPrincipal,
  Unauthenticated,
  ParticipantInvocation
> = Effect.gen(function* () {
  const invocation = yield* ParticipantInvocation;
  return yield* invocation.currentPrincipal;
});

interface PublicConnectMethods {
  readonly previewInvitation: (
    hash: string,
  ) => ReturnType<typeof previewInvitation>;
  readonly redeemInvitation: (
    input: Parameters<typeof redeemInvitation>[1],
  ) => ReturnType<typeof redeemInvitation>;
  readonly leaveAsContact: (
    tokenHash: string,
  ) => ReturnType<typeof leaveAsContact>;
  readonly openUploadAddress: (
    rawToken: string,
    graceSeconds: number,
  ) => ReturnType<typeof openUploadAddress>;
}
class PublicConnect extends Context.Service<
  PublicConnect,
  PublicConnectMethods
>()("@nech/runtime/PublicConnect") {}
class AdapterStore extends Context.Service<
  AdapterStore,
  {
    db?: RlsDb;
    cipher?: SecretCipher | undefined;
    telegram?: TelegramProviderOptions | undefined;
  }
>()("AdapterStore") {}
type AdapterWork<T> = (
  tx: store.RlsTx,
  actor: JwtHumanPrincipal,
  cipher: SecretCipher | undefined,
) => Promise<T>;
class McpEventsStore extends Context.Service<
  McpEventsStore,
  {
    readonly db?: RlsDb | undefined;
    readonly cipher?: SecretCipher | undefined;
    readonly egressPolicy?: EgressPolicy | undefined;
    readonly dnsLookup?: DnsLookupFn | undefined;
  }
>()("@nech/runtime/McpEventsStore") {}

export interface McpEventsRuntimeOptions {
  readonly deliver?: PinnedDeliveryTransport | undefined;
  readonly sign?: OutboundWebhookSigner | undefined;
  readonly egressOptions?:
    (ResolveDestinationOptions & SendPinnedOptions) | undefined;
  readonly rateLimiter?: SharedRateLimitPort | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly verifyTimeoutMs?: number | undefined;
  readonly verifyMaxResponseBytes?: number | undefined;
  readonly verifyCacheTtlMs?: number | undefined;
  readonly verifyCacheMaxEntries?: number | undefined;
  readonly verifyOwnerRateLimit?: RateBudget | undefined;
  readonly verifyHostRateLimit?: RateBudget | undefined;
}

export type McpEventsListResponse = {
  readonly events: readonly McpEventCatalogItem[];
};

export type McpEventsSubscribeResponse = {
  readonly id: string;
  readonly refreshBefore: string;
  readonly cursor: null;
  readonly truncated: false;
};

export type McpEventsUnsubscribeResponse = Readonly<Record<string, never>>;

export type McpEventsFailure =
  | InvalidInput
  | Forbidden
  | Unauthenticated
  | ConversationUnavailable
  | QuotaExceeded
  | RateLimited
  | CallbackEndpointError
  | StorageUnavailable
  | { readonly _tag: "McpSubscriptionCapReached"; readonly reason: string };

const DEFAULT_MCP_VERIFY_OWNER_BUDGET: RateBudget = {
  name: "mcp-events-verify-owner",
  maxRequests: 12,
  windowMs: 60_000,
};

const DEFAULT_MCP_VERIFY_HOST_BUDGET: RateBudget = {
  name: "mcp-events-verify-host",
  maxRequests: 30,
  windowMs: 60_000,
};

function defaultSignMcpWebhook(
  keys: readonly [Buffer, ...Buffer[]],
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): OutboundWebhookSignedHeaders {
  const payload = `${webhookId}.${timestampSec}.${rawBody}`;
  const sigs = keys.map(
    (key) =>
      `v1,${createHmac("sha256", key).update(payload, "utf8").digest("base64")}`,
  );
  return {
    "webhook-id": webhookId,
    "webhook-timestamp": String(timestampSec),
    "webhook-signature": sigs.join(" "),
  };
}

function mapVerificationEgressFailure(
  error: EgressFailure,
): CallbackEndpointError {
  switch (error._tag) {
    case "RedirectRefused":
      return new CallbackEndpointError({ reason: "redirect_refused" });
    case "ResponseBodyTooLarge":
      return new CallbackEndpointError({ reason: "response_too_large" });
    case "DestinationRejected":
      return new CallbackEndpointError({ reason: "destination_rejected" });
    case "EgressTimeout":
      return new CallbackEndpointError({ reason: "timeout" });
    case "EgressDnsError":
      return new CallbackEndpointError({ reason: "dns_failure" });
    case "EgressTransportError":
      return new CallbackEndpointError({ reason: "transport_error" });
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

export type WorkOperationFailure =
  WorkFailure | InvalidInput | OutputEncodingFailure | QuotaExceeded;

export type ProcessRuntimeServices =
  | ComplianceStore
  | BillingStore
  | BillingSettings
  | BillingPort
  | ParticipantAdminStore
  | BillingEvents
  | AdapterStore
  | McpEventsStore
  | ApprovalStore
  | GovernanceStore
  | PublicConnect
  | Invitations
  | Contacts
  | ContactSelf
  | ConnectLimits
  | ContactBudget
  | UnitOfWork
  | WorkspaceBootstrap
  | ConnectionUnitOfWork
  | DestinationResolver
  | OAuthStore
  | CimdMetadataPort
  | RequestUnitOfWork
  | ArtefactUnitOfWork
  | ArtefactObjectStore
  | PictureMaker
  | HandoffUnitOfWork
  | ParticipantProfileUnitOfWork
  | KnowledgeUnitOfWork
  | MemoryUnitOfWork
  | SemanticSearchPort
  | InternalAiPort
  | MessagingService
  | WorkspaceService
  | RealtimeService
  | ConnectionService
  | OAuthService
  | RequestService
  | ArtefactService
  | HandoffService
  | ParticipantProfileService
  | KnowledgeService
  | MemoryService
  | OversightUnitOfWork
  | OversightService;

const unavailableBootstrapLayer: Layer.Layer<WorkspaceBootstrap> =
  Layer.succeed(WorkspaceBootstrap, {
    createWorkspace: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "workspace bootstrap service unavailable",
        }),
      ),
    previewWorkspaceInvite: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "workspace bootstrap service unavailable",
        }),
      ),
    redeemWorkspaceInvite: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "workspace bootstrap service unavailable",
        }),
      ),
  });

const unavailableConnectionUnitOfWorkLayer: Layer.Layer<ConnectionUnitOfWork> =
  Layer.succeed(ConnectionUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "connection unit of work service unavailable",
        }),
      ),
  });

const unavailableOAuthStoreLayer: Layer.Layer<OAuthStore> = Layer.succeed(
  OAuthStore,
  {
    registerClient: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
    lookupClient: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
    lookupClientByUri: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
    upsertCimdClient: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
    touchCimdClientCache: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
    exchangeCode: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
    refreshToken: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
    revokeToken: () =>
      Effect.fail(
        new StorageUnavailable({ reason: "oauth store service unavailable" }),
      ),
  },
);

const unavailableRequestUnitOfWorkLayer: Layer.Layer<RequestUnitOfWork> =
  Layer.succeed(RequestUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "request unit of work service unavailable",
        }),
      ),
  });

const unavailableArtefactUnitOfWorkLayer: Layer.Layer<ArtefactUnitOfWork> =
  Layer.succeed(ArtefactUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "artefact unit of work service unavailable",
        }),
      ),
  });

const unavailableArtefactObjectStoreLayer: Layer.Layer<ArtefactObjectStore> =
  Layer.succeed(ArtefactObjectStore, {
    ensurePrivateBucket: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "artefact object store not configured",
        }),
      ),
    putObject: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "artefact object store not configured",
        }),
      ),
    getObject: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "artefact object store not configured",
        }),
      ),
    deleteObject: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "artefact object store not configured",
        }),
      ),
  });

const unavailableHandoffUnitOfWorkLayer: Layer.Layer<HandoffUnitOfWork> =
  Layer.succeed(HandoffUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "handoff unit of work service unavailable",
        }),
      ),
  });

const unavailableParticipantProfileUnitOfWorkLayer: Layer.Layer<ParticipantProfileUnitOfWork> =
  Layer.succeed(ParticipantProfileUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "participant profile unit of work service unavailable",
        }),
      ),
  });

const unavailableKnowledgeUnitOfWorkLayer: Layer.Layer<KnowledgeUnitOfWork> =
  Layer.succeed(KnowledgeUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "knowledge unit of work service unavailable",
        }),
      ),
  });

const unavailableMemoryUnitOfWorkLayer: Layer.Layer<MemoryUnitOfWork> =
  Layer.succeed(MemoryUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "memory unit of work service unavailable",
        }),
      ),
  });

const unavailableOversightUnitOfWorkLayer: Layer.Layer<OversightUnitOfWork> =
  Layer.succeed(OversightUnitOfWork, {
    transaction: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "oversight unit of work service unavailable",
        }),
      ),
  });

const unavailableSemanticSearchLayer: Layer.Layer<SemanticSearchPort> =
  Layer.succeed(SemanticSearchPort, {
    capabilities: {
      modes: ["fts"],
      vectorEnabled: false,
    },
    searchMemories: () =>
      Effect.fail(
        new StorageUnavailable({
          reason: "semantic search service unavailable",
        }),
      ),
  });

export function makeContactBudgetLayer(
  rlsDb: RlsDb,
  now: () => Date = () => new Date(),
) {
  const store = createPgCredentialLookupStore(rlsDb);
  return Layer.succeed(ContactBudget, {
    now,
    consume: (principal, bucket, instant) =>
      Effect.gen(function* () {
        const result = yield* Effect.tryPromise({
          try: () =>
            store.consumeContactBudget(
              principal.workspaceId,
              principal.contactId,
              bucket,
              instant,
            ),
          catch: () =>
            new StorageUnavailable({ reason: "contact budget failed" }),
        });
        if (!result.ok)
          return yield* Effect.fail(
            new StorageUnavailable({ reason: "contact budget unavailable" }),
          );
        if (result.value._tag === "Denied")
          return yield* Effect.fail(
            new RateLimited({ retryAfterMs: result.value.retryAfterMs }),
          );
      }),
  });
}
const unavailableConnect = () =>
  Effect.fail(new StorageUnavailable({ reason: "agent connect unavailable" }));
const unavailableApproval = () =>
  Effect.fail(new StorageUnavailable({ reason: "approval store unavailable" }));
const unavailableApprovalStore = Layer.succeed(ApprovalStore, {
  request: unavailableApproval,
  get: unavailableApproval,
  list: unavailableApproval,
  consume: unavailableApproval,
  cancel: unavailableApproval,
  decide: unavailableApproval,
});
const unavailableGovernance = () =>
  Effect.fail(new StorageUnavailable({ reason: "governance unavailable" }));
const unavailableGovernanceStore = Layer.succeed(GovernanceStore, {
  setPolicy: unavailableGovernance,
  listPolicies: unavailableGovernance,
  getEffectivePolicy: unavailableGovernance,
  listHeldWakes: unavailableGovernance,
  releaseHeldWake: unavailableGovernance,
});
const unavailableStore = Layer.succeed(AgentConnectStore, {
  cipher: undefined,
  repo: {
    createInvitation: unavailableConnect,
    listInvitations: unavailableConnect,
    revokeInvitation: unavailableConnect,
    listContacts: unavailableConnect,
    changeStatus: unavailableConnect,
    rotate: unavailableConnect,
    verification: () => ({
      begin: unavailableConnect,
      complete: unavailableConnect,
    }),
    me: unavailableConnect,
    setWebhook: unavailableConnect,
    deleteWebhook: unavailableConnect,
    setDomain: unavailableConnect,
    getLimits: unavailableConnect,
    setLimits: unavailableConnect,
  },
});
const publicUnavailable = async () => ({
  ok: false as const,
  error: {
    _tag: "StorageUnavailable" as const,
    reason: "agent connect unavailable",
  },
});
export interface CreateRlsProcessLayerOptions {
  readonly billing?: BillingLayerOptions;
  readonly domainVerificationLayer?: Layer.Layer<DomainVerificationPort>;
  readonly cimdMetadataLayer?: Layer.Layer<CimdMetadataPort>;
  readonly now?: () => Date;
  readonly secretCipher?: SecretCipher | undefined;
  readonly egressPolicy?: EgressPolicy | undefined;
  readonly dnsLookup?: DnsLookupFn | undefined;
  readonly artefactObjectStore?: ArtefactObjectStoreClient | undefined;
  readonly aiModel?: AiModelService | undefined;
  readonly aiTimeoutMs?: number | undefined;
  readonly telegram?: TelegramProviderOptions | undefined;
  readonly uploadRoom?: UploadRoom | undefined;
}

export function createProcessLayer(
  unitOfWorkLayer: Layer.Layer<UnitOfWork>,
  bootstrapLayer: Layer.Layer<WorkspaceBootstrap> = unavailableBootstrapLayer,
  connectionUnitOfWorkLayer: Layer.Layer<ConnectionUnitOfWork> = unavailableConnectionUnitOfWorkLayer,
  destinationResolverLayer: Layer.Layer<DestinationResolver> = makeDestinationResolverLayer(),
  oauthStoreLayer: Layer.Layer<OAuthStore> = unavailableOAuthStoreLayer,
  requestUnitOfWorkLayer: Layer.Layer<RequestUnitOfWork> = unavailableRequestUnitOfWorkLayer,
  artefactUnitOfWorkLayer: Layer.Layer<ArtefactUnitOfWork> = unavailableArtefactUnitOfWorkLayer,
  artefactObjectStoreLayer: Layer.Layer<ArtefactObjectStore> = unavailableArtefactObjectStoreLayer,
  handoffUnitOfWorkLayer: Layer.Layer<HandoffUnitOfWork> = unavailableHandoffUnitOfWorkLayer,
  participantProfileUnitOfWorkLayer: Layer.Layer<ParticipantProfileUnitOfWork> = unavailableParticipantProfileUnitOfWorkLayer,
  knowledgeUnitOfWorkLayer: Layer.Layer<KnowledgeUnitOfWork> = unavailableKnowledgeUnitOfWorkLayer,
  memoryUnitOfWorkLayer: Layer.Layer<MemoryUnitOfWork> = unavailableMemoryUnitOfWorkLayer,
  semanticSearchLayer: Layer.Layer<SemanticSearchPort> = unavailableSemanticSearchLayer,
  internalAiLayer: Layer.Layer<InternalAiPort> = makeInternalAiLayer(),
  contactBudgetLayer: Layer.Layer<ContactBudget> = Layer.succeed(
    ContactBudget,
    {
      now: () => new Date(),
      consume: () =>
        Effect.fail(
          new StorageUnavailable({ reason: "contact budget unavailable" }),
        ),
    },
  ),
  connectStore: Layer.Layer<AgentConnectStore> = unavailableStore,
  verificationLayer: Layer.Layer<DomainVerificationPort> = makeDomainVerificationLayer(),
  publicMethods: PublicConnectMethods = {
    previewInvitation: publicUnavailable,
    redeemInvitation: publicUnavailable,
    leaveAsContact: publicUnavailable,
    openUploadAddress: async () => ({
      ok: false,
      error: {
        _tag: "AuthUnavailable",
        reason: "upload addresses are not configured",
      },
    }),
  },
  governanceStore: Layer.Layer<GovernanceStore> = unavailableGovernanceStore,
  approvalStore: Layer.Layer<ApprovalStore> = unavailableApprovalStore,
  adapterStore: Layer.Layer<AdapterStore> = Layer.succeed(AdapterStore, {}),
  billing: BillingLayerOptions = {
    provider: "offline",
    mode: "beta",
    webOrigin: "http://localhost:3700",
  },
  billingDb?: RlsDb,
  mcpEventsStore: Layer.Layer<McpEventsStore> = Layer.succeed(
    McpEventsStore,
    {},
  ),
  oversightUnitOfWorkLayer: Layer.Layer<OversightUnitOfWork> = unavailableOversightUnitOfWorkLayer,
  cimdMetadataLayer: Layer.Layer<CimdMetadataPort> = makeCimdMetadataLayer(),
): Layer.Layer<ProcessRuntimeServices> {
  const connectServices = Layer.provide(
    Layer.mergeAll(
      InvitationsLive,
      ContactsLive,
      ContactSelfLive,
      ConnectLimitsLive,
    ),
    Layer.mergeAll(connectStore, verificationLayer, destinationResolverLayer),
  );
  const tenantServices = Layer.mergeAll(
    MessagingServiceLive,
    WorkspaceServiceLive,
    RealtimeServiceLive,
  );
  const connectionDeps = Layer.merge(
    connectionUnitOfWorkLayer,
    destinationResolverLayer,
  );
  const connectionServices = Layer.provideMerge(
    ConnectionServiceLive,
    connectionDeps,
  );
  const oauthDeps = Layer.mergeAll(
    oauthStoreLayer,
    connectionUnitOfWorkLayer,
    cimdMetadataLayer,
  );
  const oauthServices = Layer.provideMerge(OAuthServiceLive, oauthDeps);
  const requestServices = Layer.provideMerge(
    RequestServiceLive,
    requestUnitOfWorkLayer,
  );
  const artefactDeps = Layer.mergeAll(
    artefactUnitOfWorkLayer,
    artefactObjectStoreLayer,
    PictureMakerLive,
  );
  const artefactServices = Layer.provideMerge(
    ArtefactServiceLive,
    artefactDeps,
  );
  const handoffServices = Layer.provideMerge(
    HandoffServiceLive,
    handoffUnitOfWorkLayer,
  );
  const participantProfileServices = Layer.provideMerge(
    ParticipantProfileServiceLive,
    participantProfileUnitOfWorkLayer,
  );
  const knowledgeServices = Layer.provideMerge(
    KnowledgeServiceLive,
    knowledgeUnitOfWorkLayer,
  );
  const memoryDeps = Layer.mergeAll(
    memoryUnitOfWorkLayer,
    semanticSearchLayer,
    internalAiLayer,
  );
  const memoryServices = Layer.provideMerge(MemoryServiceLive, memoryDeps);
  const oversightDeps = Layer.merge(
    oversightUnitOfWorkLayer,
    artefactObjectStoreLayer,
  );
  const oversightServices = Layer.provideMerge(
    OversightServiceLive,
    oversightDeps,
  );
  return Layer.mergeAll(
    Layer.provideMerge(tenantServices, unitOfWorkLayer),
    bootstrapLayer,
    contactBudgetLayer,
    connectServices,
    governanceStore,
    approvalStore,
    adapterStore,
    mcpEventsStore,
    makeComplianceStore(billingDb),
    makeBillingStores(billingDb, billing.mode),
    makeBillingLayer(billing),
    Layer.succeed(BillingEvents, {
      apply: async (input) =>
        billingDb === undefined
          ? {
              ok: false,
              error: {
                _tag: "StorageUnavailable",
                reason: "billing storage unavailable",
              },
            }
          : store.applyBillingWebhookEvent(billingDb, input),
    }),
    Layer.succeed(PublicConnect, publicMethods),
    connectionServices,
    oauthServices,
    requestServices,
    artefactServices,
    handoffServices,
    participantProfileServices,
    knowledgeServices,
    memoryServices,
    oversightServices,
  );
}

export function createRlsProcessLayer(
  rlsDb: RlsDb,
  options?: CreateRlsProcessLayerOptions,
): Layer.Layer<ProcessRuntimeServices> {
  return createProcessLayer(
    makeUnitOfWorkLayer(rlsDb, options?.secretCipher),
    makeWorkspaceBootstrapLayer(rlsDb, options?.billing?.mode),
    makeConnectionUnitOfWorkLayer(rlsDb, options?.secretCipher),
    makeDestinationResolverLayer({
      allowLoopback: options?.egressPolicy?.allowLoopback,
      lookup: options?.dnsLookup,
    }),
    makeOAuthStoreLayer(rlsDb),
    makeRequestUnitOfWorkLayer(rlsDb),
    makeArtefactUnitOfWorkLayer(rlsDb, options?.uploadRoom),
    options?.artefactObjectStore !== undefined
      ? makeArtefactObjectStoreLayer(options.artefactObjectStore)
      : unavailableArtefactObjectStoreLayer,
    makeHandoffUnitOfWorkLayer(rlsDb),
    makeParticipantProfileUnitOfWorkLayer(rlsDb),
    makeKnowledgeUnitOfWorkLayer(rlsDb),
    makeMemoryUnitOfWorkLayer(rlsDb),
    makeSemanticSearchLayer(rlsDb),
    makeInternalAiLayer({
      model: options?.aiModel,
      timeoutMs: options?.aiTimeoutMs,
    }),
    makeContactBudgetLayer(rlsDb, options?.now),
    makeAgentConnectStoreLayer(rlsDb, options?.secretCipher, options?.now),
    options?.domainVerificationLayer,
    {
      previewInvitation: (hash) => previewInvitation(rlsDb, hash),
      redeemInvitation: (input) => redeemInvitation(rlsDb, input),
      leaveAsContact: (tokenHash) => leaveAsContact(rlsDb, tokenHash),
      openUploadAddress: (rawToken, graceSeconds) =>
        openUploadAddress(
          (hash, grace) => lookupUploadAddress(rlsDb, hash, grace),
          rawToken,
          graceSeconds,
        ),
    },
    makeGovernanceStoreLayer(rlsDb),
    makeApprovalStoreLayer(rlsDb),
    Layer.succeed(AdapterStore, {
      db: rlsDb,
      cipher: options?.secretCipher,
      telegram: options?.telegram,
    }),
    options?.billing,
    rlsDb,
    Layer.succeed(McpEventsStore, {
      db: rlsDb,
      cipher: options?.secretCipher,
      egressPolicy: options?.egressPolicy,
      dnsLookup: options?.dnsLookup,
    }),
    makeOversightUnitOfWorkLayer(rlsDb),
    options?.cimdMetadataLayer ??
      makeCimdMetadataLayer({
        lookup: options?.dnsLookup,
        ca: options?.egressPolicy?.ca,
        now: options?.now,
      }),
  );
}

export interface RunInvocationOptions {
  readonly signal?: AbortSignal | undefined;
}

export interface RunPostMessageOptions extends RunInvocationOptions {
  readonly adapterEvent?: AdapterEventClaim;
  readonly webhookEvent?: WebhookEventClaim | undefined;
}

export interface RunCreateWorkspaceOptions extends RunInvocationOptions {
  readonly maxOwned?: number | undefined;
}

type TenantOperation<
  C extends { readonly encodeOutput: (value: never) => unknown },
  E = AgentConnectFailure,
> = (
  principal: ParticipantPrincipal,
  rawInput: unknown,
  options?: RunInvocationOptions,
) => Promise<
  Result<Parameters<C["encodeOutput"]>[0], E | OutputEncodingFailure>
>;
export interface NechProcessRuntime extends PublicConnectMethods {
  readonly uploadAddressTokens: UploadAddressTokens;
  readonly runListAuditEvents: TenantOperation<
    typeof listAuditEventsContract,
    ComplianceFailure
  >;
  readonly runOversightListConversations: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<OversightListConversationsResponse, OversightOperationFailure>
  >;
  readonly runOversightGetConversation: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<OversightConversationView, OversightOperationFailure>>;
  readonly runOversightListMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<OversightListMessagesResponse, OversightOperationFailure>
  >;
  readonly runOversightListThread: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<OversightListThreadResponse, OversightOperationFailure>>;
  readonly runOversightListRevisions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<OversightListRevisionsResponse, OversightOperationFailure>
  >;
  readonly runOversightListEntities: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<OversightListEntitiesResponse, OversightOperationFailure>
  >;
  readonly runOversightSearchMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<OversightSearchMessagesResponse, OversightOperationFailure>
  >;
  readonly runOversightDownloadArtefact: (
    principal: ParticipantPrincipal,
    input: {
      readonly artefactId: string;
      readonly versionNumber?: number | undefined;
    },
    options?: RunInvocationOptions,
  ) => Promise<Result<DownloadedArtefactPayload, ArtefactOperationFailure>>;
  readonly runGetAuditEvent: TenantOperation<
    typeof getAuditEventContract,
    ComplianceFailure
  >;
  readonly runGetRetention: TenantOperation<
    typeof getRetentionContract,
    ComplianceFailure
  >;
  readonly runUpdateRetention: TenantOperation<
    typeof updateRetentionContract,
    ComplianceFailure
  >;
  readonly runRedactCorrelated: TenantOperation<
    typeof redactCorrelatedContract,
    ComplianceFailure
  >;
  readonly runCreateWorkspaceExport: TenantOperation<
    typeof createWorkspaceExportContract,
    ComplianceFailure
  >;
  readonly runListWorkspaceExports: TenantOperation<
    typeof listWorkspaceExportsContract,
    ComplianceFailure
  >;
  readonly runGetWorkspaceExport: TenantOperation<
    typeof getWorkspaceExportContract,
    ComplianceFailure
  >;
  readonly runRequestWorkspaceDeletion: TenantOperation<
    typeof requestWorkspaceDeletionContract,
    ComplianceFailure
  >;
  readonly runCancelWorkspaceDeletion: TenantOperation<
    typeof cancelWorkspaceDeletionContract,
    ComplianceFailure
  >;
  readonly runGetBilling: TenantOperation<
    typeof getBillingContract,
    InvalidInput | Unauthenticated | BillingFailure | ParticipantUnavailable
  >;
  readonly runListBillingPlans: TenantOperation<
    typeof listBillingPlansContract,
    InvalidInput | Unauthenticated | BillingFailure | ParticipantUnavailable
  >;
  readonly runCreateBillingCheckout: TenantOperation<
    typeof createBillingCheckoutContract,
    InvalidInput | Unauthenticated | BillingFailure | ParticipantUnavailable
  >;
  readonly runCreateBillingPortal: TenantOperation<
    typeof createBillingPortalContract,
    InvalidInput | Unauthenticated | BillingFailure | ParticipantUnavailable
  >;
  readonly runRevokeAgentParticipant: TenantOperation<
    typeof revokeAgentContract,
    InvalidInput | Unauthenticated | BillingFailure | ParticipantUnavailable
  >;
  readonly runApplyBillingWebhookEvent: BillingEvents["Service"]["apply"];
  readonly runRequestApproval: TenantOperation<
    typeof requestApprovalContract,
    ApprovalFailure
  >;
  readonly runGetApproval: TenantOperation<
    typeof getApprovalContract,
    ApprovalFailure
  >;
  readonly runListApprovals: TenantOperation<
    typeof listApprovalsContract,
    ApprovalFailure
  >;
  readonly runConsumeApproval: TenantOperation<
    typeof consumeApprovalContract,
    ApprovalFailure
  >;
  readonly runCancelApproval: TenantOperation<
    typeof cancelApprovalContract,
    ApprovalFailure
  >;
  readonly runDecideApproval: (
    principal: ParticipantPrincipal,
    input: unknown,
    options?: RunInvocationOptions & { adapterEvent?: AdapterEventClaim },
  ) => ReturnType<
    TenantOperation<typeof decideApprovalContract, ApprovalFailure>
  >;
  readonly runListHeldFiles: TenantOperation<
    typeof listHeldFilesContract,
    KnowledgeOperationFailure
  >;
  readonly runListPendingAnswers: TenantOperation<
    typeof listPendingAnswersContract,
    KnowledgeOperationFailure
  >;
  readonly runDecidePendingAnswer: TenantOperation<
    typeof decidePendingAnswerContract,
    KnowledgeOperationFailure
  >;
  readonly runListAnswerPermissions: TenantOperation<
    typeof listAnswerPermissionsContract,
    KnowledgeOperationFailure
  >;
  readonly runEndAnswerPermission: TenantOperation<
    typeof endAnswerPermissionContract,
    KnowledgeOperationFailure
  >;
  readonly runSetPolicy: TenantOperation<
    typeof setPolicyContract,
    GovernanceFailure
  >;
  readonly runListAdapters: TenantOperation<
    typeof listAdaptersContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runSetAdapter: TenantOperation<
    typeof setAdapterContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runSetAdapterCredential: TenantOperation<
    typeof setAdapterCredentialContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runListAdapterBindings: TenantOperation<
    typeof listAdapterBindingsContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runRevokeAdapterBinding: TenantOperation<
    typeof revokeAdapterBindingContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runListAvailableAdapters: TenantOperation<
    typeof listAvailableAdaptersContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runListMyAdapterBindings: TenantOperation<
    typeof listMyAdapterBindingsContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runBindMyEmailAdapter: TenantOperation<
    typeof bindMyEmailAdapterContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runCreateMyAdapterLinkCode: TenantOperation<
    typeof createMyAdapterLinkCodeContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runRevokeMyAdapterBinding: TenantOperation<
    typeof revokeMyAdapterBindingContract,
    AdapterFailure | InvalidInput | Unauthenticated
  >;
  readonly runListPolicies: TenantOperation<
    typeof listPoliciesContract,
    GovernanceFailure
  >;
  readonly runGetEffectivePolicy: TenantOperation<
    typeof getEffectivePolicyContract,
    GovernanceFailure
  >;
  readonly runListHeldWakes: TenantOperation<
    typeof listHeldWakesContract,
    GovernanceFailure
  >;
  readonly runReleaseHeldWake: TenantOperation<
    typeof releaseHeldWakeContract,
    GovernanceFailure
  >;
  readonly runCreateInvitation: TenantOperation<
    typeof createInvitationContract
  >;
  readonly runListInvitations: TenantOperation<typeof listInvitationsContract>;
  readonly runRevokeInvitation: TenantOperation<
    typeof revokeInvitationContract
  >;
  readonly runListContacts: TenantOperation<typeof listContactsContract>;
  readonly runApproveContact: TenantOperation<typeof approveContactContract>;
  readonly runBlockContact: TenantOperation<typeof blockContactContract>;
  readonly runUnblockContact: TenantOperation<typeof unblockContactContract>;
  readonly runRevokeContact: TenantOperation<typeof revokeContactContract>;
  readonly runRotateContactCredential: TenantOperation<
    typeof rotateContactCredentialContract
  >;
  readonly runVerifyContactDomain: TenantOperation<
    typeof verifyContactDomainContract
  >;
  readonly runGetContactSelf: TenantOperation<typeof getContactSelfContract>;
  readonly runSetContactWebhook: TenantOperation<
    typeof setContactWebhookContract
  >;
  readonly runDeleteContactWebhook: TenantOperation<
    typeof deleteContactWebhookContract
  >;
  readonly runSetContactDomain: TenantOperation<
    typeof setContactDomainContract
  >;
  readonly runGetConnectLimits: TenantOperation<
    typeof getConnectLimitsContract
  >;
  readonly runSetConnectLimits: TenantOperation<
    typeof setConnectLimitsContract
  >;
  readonly runWithPrincipal: <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
    options?: RunInvocationOptions,
  ) => Promise<Exit.Exit<A, E | Unauthenticated>>;
  readonly forkWithPrincipal: <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
  ) => Fiber.Fiber<A, E | Unauthenticated>;
  readonly runPostMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunPostMessageOptions,
  ) => Promise<Result<SendMessageResponse, PostMessageFailure>>;
  readonly runChannelSyncCreate: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ChannelSyncReceipt, MessageOperationFailure>>;
  readonly runChannelSyncList: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ChannelSyncListResponse, MessageOperationFailure>>;
  readonly runChannelSyncUpdate: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ChannelSyncReceipt, MessageOperationFailure>>;
  readonly runChannelSyncSetCredentials: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ChannelSyncReceipt, MessageOperationFailure>>;
  readonly runChannelSyncListDeliveries: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ChannelSyncListDeliveriesResponse, MessageOperationFailure>
  >;
  readonly runChannelSyncApproveDelivery: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ChannelSyncReceipt, MessageOperationFailure>>;
  readonly runChannelSyncRejectDelivery: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ChannelSyncReceipt, MessageOperationFailure>>;
  readonly runScheduleMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ScheduleMessageResponse, MessageOperationFailure>>;
  readonly runListScheduledMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListScheduledMessagesResponse, MessageOperationFailure>>;
  readonly runCancelScheduledMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<CancelScheduledMessageResponse, MessageOperationFailure>>;
  readonly runThreadPreference: (
    principal: ParticipantPrincipal,
    action: "snooze" | ThreadAction,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ThreadPreferenceResponse, MessageOperationFailure>>;
  readonly runSetThreadLabel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<SetThreadLabelResponse, MessageOperationFailure>>;
  readonly runRemoveThreadLabel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RemoveThreadLabelResponse, MessageOperationFailure>>;
  readonly runReactToMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ReactToMessageResponse, MessageOperationFailure>>;
  readonly runUnreactToMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<UnreactToMessageResponse, MessageOperationFailure>>;
  readonly runEditMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<EditMessageResponse, MessageOperationFailure>>;
  readonly runDeleteMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<DeleteMessageResponse, MessageOperationFailure>>;
  readonly runPreviewMessageDeletion: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<PreviewMessageDeletionResponse, MessageOperationFailure>>;
  readonly runListAgentReports: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListAgentReportsResponse, MessageOperationFailure>>;
  readonly runReadWork: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ReadWorkResponse, WorkOperationFailure>>;
  readonly runReadWorkItem: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<OpenWorkItemResponse, WorkOperationFailure>>;
  readonly runListWorkChats: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListWorkChatsResponse, WorkOperationFailure>>;
  readonly runListMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListMessagesResponse, MessageOperationFailure>>;
  readonly runListCorrelatedMessages: (
    principal: ParticipantPrincipal,
    rawInput: { conversationId: string; correlationId: string; limit: number },
    options?: RunInvocationOptions,
  ) => Promise<Result<ListMessagesResponse, MessageOperationFailure>>;
  readonly runListThreadMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListThreadMessagesResponse, MessageOperationFailure>>;
  readonly runListMessageRevisions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListMessageRevisionsResponse, MessageOperationFailure>>;
  readonly runSearchMessages: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<SearchMessagesResponse, MessageOperationFailure>>;
  readonly runMarkConversationRead: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MarkConversationReadResponse, MessageOperationFailure>>;
  readonly runCheckInboxWait: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<
      InboxPollResponse & { readonly recheckAfterMs?: number },
      MessageOperationFailure
    >
  >;
  readonly runPollInbox: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<InboxPollResponse, MessageOperationFailure>>;
  readonly runLoadWorkspaceShell: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<WorkspaceShellResponse, LoadWorkspaceShellFailure>>;
  readonly runCreateWorkspace: (
    userId: UserId,
    rawInput: unknown,
    options?: RunCreateWorkspaceOptions,
  ) => Promise<Result<CreateWorkspaceResponse, WorkspaceCreateDomainFailure>>;
  readonly runRenameWorkspace: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RenameWorkspaceResponse, WorkspaceRenameDomainFailure>>;
  readonly runPreviewWorkspaceInvite: (
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<PreviewWorkspaceInviteResponse, InvitePreviewDomainFailure>
  >;
  readonly runRedeemWorkspaceInvite: (
    userId: UserId,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<RedeemWorkspaceInviteResponse, InviteRedeemDomainFailure>
  >;
  readonly runIssueWorkspaceInvite: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<IssueWorkspaceInviteResponse, InviteManageDomainFailure>>;
  readonly runListWorkspaceInvites: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListWorkspaceInvitesResponse, InviteManageDomainFailure>>;
  readonly runRevokeWorkspaceInvite: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<RevokeWorkspaceInviteResponse, InviteManageDomainFailure>
  >;
  readonly runCreateChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runUpdateChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runArchiveChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runJoinChannel: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runLeaveConversation: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<LeaveConversationResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runAddConversationMember: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runRemoveConversationMember: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runUpdateChannelMemberRole: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runGetChannelInstructions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<GetChannelInstructionsResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runPublishChannelInstructions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<
      PublishChannelInstructionsResponse,
      ConversationLifecycleDomainFailure
    >
  >;
  readonly runCreateDirectMessage: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ConversationMembershipResponse, ConversationLifecycleDomainFailure>
  >;
  readonly runIssueStreamTicket: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<IssueStreamTicketResponse, IssueStreamTicketFailure>>;
  readonly runCreateConnection: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<CreateConnectionResponse, ConnectionAdminDomainFailure>>;
  readonly runListConnections: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListConnectionsResponse, ConnectionAdminDomainFailure>>;
  readonly runUpdateConnection: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<UpdateConnectionResponse, ConnectionAdminDomainFailure>>;
  readonly runRevokeConnection: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RevokeConnectionResponse, ConnectionAdminDomainFailure>>;
  readonly runCreateSandboxToken: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<CreateSandboxTokenResponse, ConnectionAdminDomainFailure>
  >;
  readonly runListSandboxTokens: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListSandboxTokensResponse, ConnectionAdminDomainFailure>>;
  readonly runRevokeSandboxToken: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<RevokeSandboxTokenResponse, ConnectionAdminDomainFailure>
  >;
  readonly runIssueCredential: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<IssueCredentialResponse, ConnectionAdminDomainFailure>>;
  readonly runListConnectionCredentials: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ListConnectionCredentialsResponse, ConnectionAdminDomainFailure>
  >;
  readonly runListConnectionApprovals: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ListConnectionApprovalsResponse, ConnectionAdminDomainFailure>
  >;
  readonly runRotateCredential: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RotateCredentialResponse, ConnectionAdminDomainFailure>>;
  readonly runRevokeCredential: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RevokeCredentialResponse, ConnectionAdminDomainFailure>>;
  readonly runSetSigningSecret: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<SetSigningSecretResponse, ConnectionAdminDomainFailure>>;
  readonly runRevokeSigningSecret: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<RevokeSigningSecretResponse, ConnectionAdminDomainFailure>
  >;
  readonly runListSigningSecrets: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ListSigningSecretsResponse, ConnectionAdminDomainFailure>
  >;
  readonly runApproveOAuth: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    canonicalResource: string,
    options?: RunInvocationOptions & {
      readonly checkUncachedCimdFetchRateLimit?:
        (() => Promise<number>) | undefined;
    },
  ) => Promise<Result<ApproveOAuthResponse, ConnectionAdminDomainFailure>>;
  readonly runOAuthRegisterClient: (
    input: OAuthRegisterInput,
    options?: RunInvocationOptions,
  ) => Promise<Result<OAuthRegisterClientOutcome, StorageUnavailable>>;
  readonly runOAuthValidateAuthorize: (
    input: OAuthAuthorizeValidationRequest,
    options?: RunInvocationOptions,
  ) => Promise<Result<OAuthAuthorizeValidationOutcome, StorageUnavailable>>;
  readonly runOAuthExchangeCode: (
    input: {
      readonly code: string;
      readonly clientIdentifier: OAuthClientIdentifier;
      readonly redirectUri: string;
      readonly resource: string | undefined;
      readonly canonicalResource: string;
      readonly codeVerifier: string;
    },
    options?: RunInvocationOptions,
  ) => Promise<Result<OAuthTokenExchangeOutcome, StorageUnavailable>>;
  readonly runOAuthRefreshToken: (
    input: {
      readonly refreshToken: string;
      readonly clientIdentifier: OAuthClientIdentifier;
      readonly resource: string | undefined;
      readonly canonicalResource: string;
      readonly scope: string | undefined;
    },
    options?: RunInvocationOptions,
  ) => Promise<Result<OAuthTokenExchangeOutcome, StorageUnavailable>>;
  readonly runOAuthRevokeToken: (
    input: {
      readonly token: string;
      readonly clientIdentifier: OAuthClientIdentifier;
    },
    options?: RunInvocationOptions,
  ) => Promise<
    Result<
      | { readonly _tag: "Ok" }
      | { readonly _tag: "InvalidClient"; readonly reason: string },
      StorageUnavailable
    >
  >;
  readonly runListDeliveries: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListDeliveriesResponse, DeliveryAdminDomainFailure>>;
  readonly runRedriveDeliveries: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RedriveDeliveriesResponse, DeliveryAdminDomainFailure>>;
  readonly runCreateRequestBatch: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<CreateRequestBatchResponse, RequestOperationFailure>>;
  readonly runCreateRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<CreateRequestResponse, RequestOperationFailure>>;
  readonly runListRequests: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListRequestsResponse, RequestOperationFailure>>;
  readonly runGetRequestStatus: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetRequestStatusResponse, RequestOperationFailure>>;
  readonly runGetRequestOriginMessageId: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<string | null, RequestOperationFailure>>;
  readonly runHasIdempotentMessage: (
    principal: ParticipantPrincipal,
    input: {
      readonly conversationId: string;
      readonly idempotencyKey: string;
    },
    options?: RunInvocationOptions,
  ) => Promise<Result<boolean, Unauthenticated | StorageUnavailable>>;
  readonly runAcceptRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runDeclineRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runAskRequestInput: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runProvideRequestInput: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runRespondToRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runCompleteRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runReturnRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runFailRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runCancelRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runAdminCancelRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<AdminCancelRequestResponse, RequestOperationFailure>>;
  readonly runPublishArtefact: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<PublishArtefactResponse, ArtefactOperationFailure>>;
  readonly runUploadArtefact: (
    principal: ParticipantPrincipal,
    metadata: UploadArtefactMetadataInput,
    bytes: Uint8Array,
    options?: RunInvocationOptions,
  ) => Promise<Result<PublishArtefactResponse, ArtefactOperationFailure>>;
  readonly runCreateUploadAddress: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<CreateUploadAddressResponse, ArtefactOperationFailure>>;
  readonly runStartUpload: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<StartUploadResponse, ArtefactOperationFailure>>;
  readonly runCloseUpload: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<CloseUploadResponse, ArtefactOperationFailure>>;
  readonly runTakeUploadTry: (
    address: OpenedUploadAddress,
    options?: RunInvocationOptions,
  ) => Promise<Result<true, ArtefactOperationFailure>>;
  readonly runUploadToAddress: (
    address: OpenedUploadAddress,
    filename: string | null,
    bytes: Uint8Array,
    options?: RunInvocationOptions & { readonly onPart?: OnUploadPart },
  ) => Promise<Result<PublishArtefactResponse, ArtefactOperationFailure>>;
  readonly runListArtefacts: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListArtefactsResponse, ArtefactOperationFailure>>;
  readonly runGetArtefact: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetArtefactResponse, ArtefactOperationFailure>>;
  readonly runDownloadWorkspaceExport: (
    principal: ParticipantPrincipal,
    exportId: string,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<
      { stream: ReadableStream<Uint8Array>; sha256: string },
      ComplianceFailure
    >
  >;
  readonly runDownloadArtefact: (
    principal: ParticipantPrincipal,
    input: {
      readonly artefactId: string;
      readonly versionNumber?: number | undefined;
      readonly pendingAnswerId?: string | undefined;
    },
    options?: RunInvocationOptions,
  ) => Promise<Result<DownloadedArtefactPayload, ArtefactOperationFailure>>;
  readonly runViewArtefact: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ViewArtefactResponse, ViewArtefactFailure>>;
  readonly runShowPicture: (
    principal: ParticipantPrincipal,
    input: {
      readonly artefactId: string;
      readonly versionNumber: number | null;
      readonly pendingAnswerId?: string | undefined;
      readonly size: PictureSize;
      readonly knownTag: string | null;
    },
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ShownPicture, ArtefactOperationFailure | ArtefactNotAPicture>
  >;
  readonly runRevokeArtefact: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RevokeArtefactResponse, ArtefactOperationFailure>>;
  readonly runAdminRevokeArtefact: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<AdminRevokeArtefactResponse, ArtefactOperationFailure>>;
  readonly runCreateHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<CreateHandoffResponse, HandoffOperationFailure>>;
  readonly runListHandoffs: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListHandoffsResponse, HandoffOperationFailure>>;
  readonly runGetHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetHandoffResponse, HandoffOperationFailure>>;
  readonly runAcceptHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runAskHandoffClarification: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runProvideHandoffClarification: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runReturnHandoffResult: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runCompleteHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runDeclineHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runCancelHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runAdminCancelHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>>;
  readonly runExportHandoff: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ExportHandoffResponse, HandoffOperationFailure>>;
  readonly runGetHandoffExport: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetHandoffExportResponse, HandoffOperationFailure>>;
  readonly runGetSelfProfile: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetSelfProfileResponse, ParticipantProfileFailure>>;
  readonly runGetParticipant: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetParticipantResponse, ParticipantProfileFailure>>;
  readonly runFindAgents: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<FindAgentsResponse, ParticipantProfileFailure>>;
  readonly runFindKnowledgeSources: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<FindKnowledgeSourcesResponse, ParticipantProfileFailure>>;
  readonly runUpdateParticipantProfile: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<UpdateParticipantProfileResponse, ParticipantProfileFailure>
  >;
  readonly runRenameAgent: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RenameAgentResponse, ParticipantProfileFailure>>;
  readonly runDescribeAgent: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<DescribeAgentResponse, ParticipantProfileFailure>>;
  readonly runAdminUpdateParticipantProfile: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<AdminUpdateParticipantProfileResponse, ParticipantProfileFailure>
  >;
  readonly runClaimRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ClaimRequestResponse, RequestOperationFailure>>;
  readonly runRenewRequestLease: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<RenewRequestLeaseResponse, RequestOperationFailure>>;
  readonly runReleaseRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<TransitionRequestResponse, RequestOperationFailure>>;
  readonly runAskKnowledge: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<AskKnowledgeResponse, KnowledgeOperationFailure>>;
  readonly runListKnowledgeRequests: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<ListKnowledgeRequestsResponse, KnowledgeOperationFailure>
  >;
  readonly runGetKnowledgeRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetKnowledgeRequestResponse, KnowledgeOperationFailure>>;
  readonly runAnswerKnowledge: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<AnswerKnowledgeResponse, KnowledgeOperationFailure>>;
  readonly runCancelKnowledgeRequest: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<
    Result<CancelKnowledgeRequestResponse, KnowledgeOperationFailure>
  >;
  readonly runCreateMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runListMemories: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListMemoriesResponse, MemoryOperationFailure>>;
  readonly runGetMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<GetMemoryResponse, MemoryOperationFailure>>;
  readonly runSearchMemories: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemorySearchResponse, MemoryOperationFailure>>;
  readonly runUpdateMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runConfirmMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runRejectMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runDisputeMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runResolveMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runSupersedeMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runArchiveMemory: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<MemoryWriteResponse, MemoryOperationFailure>>;
  readonly runListMemoryVersions: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListMemoryVersionsResponse, MemoryOperationFailure>>;
  readonly runListMemoryConflicts: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ListMemoryConflictsResponse, MemoryOperationFailure>>;
  readonly runExtractMemories: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<ExtractMemoriesResponse, MemoryOperationFailure>>;
  readonly runMcpEventsList: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<McpEventsListResponse, McpEventsFailure>>;
  readonly runMcpEventsSubscribe: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<McpEventsSubscribeResponse, McpEventsFailure>>;
  readonly runMcpEventsUnsubscribe: (
    principal: ParticipantPrincipal,
    rawInput: unknown,
    options?: RunInvocationOptions,
  ) => Promise<Result<McpEventsUnsubscribeResponse, McpEventsFailure>>;
  readonly dispose: () => Promise<void>;
}

function exitToResult<A, E>(
  exit: Exit.Exit<A, E>,
  fallbackMessage: string,
): Result<A, E | StorageUnavailable> {
  if (Exit.isSuccess(exit)) {
    return { ok: true, value: exit.value };
  }
  const failure = Cause.findFail(exit.cause);
  if (failure._tag === "Success") {
    return { ok: false, error: failure.success.error };
  }
  return {
    ok: false,
    error: new StorageUnavailable({ reason: fallbackMessage }),
  };
}

export interface DeliveryEnqueueNotification {
  readonly workspaceId: WorkspaceId;
  readonly outboxId: OutboxId;
  readonly idempotencyKey: string;
}

export type DeliveryNotifier = (
  notification: DeliveryEnqueueNotification,
  signal?: AbortSignal,
) => Promise<void>;

const DEFAULT_DELIVERY_NOTIFY_TIMEOUT_MS = 3_000;
const DEFAULT_MAX_IN_FLIGHT_DELIVERY_NOTIFICATIONS = 16;

export interface ArtefactScanNotification {
  readonly workspaceId: WorkspaceId;
  readonly artefactVersionId: ArtefactVersionId;
  readonly idempotencyKey: string;
}

export type ArtefactScanNotifier = (
  notification: ArtefactScanNotification,
  signal?: AbortSignal,
) => Promise<void>;

export interface HandoffExportNotification {
  readonly workspaceId: WorkspaceId;
  readonly handoffExportId: HandoffExportId;
  readonly idempotencyKey: string;
}

export type HandoffExportNotifier = (
  notification: HandoffExportNotification,
  signal?: AbortSignal,
) => Promise<void>;

export interface CreateProcessRuntimeOptions {
  readonly publicApiOrigin?: string;
  readonly publicConnectOrigin?: string;
  readonly webOrigin?: string;
  readonly uploadAddressTokens?: UploadAddressTokens | undefined;
  readonly destinationPolicy?: DestinationPolicyOptions | undefined;
  readonly deliveryNotifier?: DeliveryNotifier | undefined;
  readonly artefactScanNotifier?: ArtefactScanNotifier | undefined;
  readonly handoffExportNotifier?: HandoffExportNotifier | undefined;
  readonly deliveryNotifyTimeoutMs?: number | undefined;
  readonly maxInFlightDeliveryNotifications?: number | undefined;
  readonly onDeliveryNotifyError?: ((reason: string) => void) | undefined;
  readonly onArtefactScanNotifyError?: ((reason: string) => void) | undefined;
  readonly onHandoffExportNotifyError?: ((reason: string) => void) | undefined;
  readonly mcpEvents?: McpEventsRuntimeOptions | undefined;
}

function withoutNumbers({ refusal }: QuotaExceeded): QuotaExceeded {
  return new QuotaExceeded({
    refusal:
      refusal.kind === "dimension"
        ? { ...refusal, used: null, limit: null }
        : refusal,
  });
}

export function createProcessRuntime(
  layer: Layer.Layer<ProcessRuntimeServices>,
  runtimeOptions?: CreateProcessRuntimeOptions,
): NechProcessRuntime {
  const managed = ManagedRuntime.make(layer);
  const destinationPolicy = runtimeOptions?.destinationPolicy;
  const deliveryNotifier = runtimeOptions?.deliveryNotifier;
  const artefactScanNotifier = runtimeOptions?.artefactScanNotifier;
  const handoffExportNotifier = runtimeOptions?.handoffExportNotifier;
  const deliveryNotifyTimeoutMs =
    runtimeOptions?.deliveryNotifyTimeoutMs !== undefined &&
    Number.isFinite(runtimeOptions.deliveryNotifyTimeoutMs) &&
    runtimeOptions.deliveryNotifyTimeoutMs > 0
      ? runtimeOptions.deliveryNotifyTimeoutMs
      : DEFAULT_DELIVERY_NOTIFY_TIMEOUT_MS;
  const maxInFlightDeliveryNotifications =
    runtimeOptions?.maxInFlightDeliveryNotifications !== undefined &&
    Number.isSafeInteger(runtimeOptions.maxInFlightDeliveryNotifications) &&
    runtimeOptions.maxInFlightDeliveryNotifications >= 1
      ? runtimeOptions.maxInFlightDeliveryNotifications
      : DEFAULT_MAX_IN_FLIGHT_DELIVERY_NOTIFICATIONS;
  const onDeliveryNotifyError = runtimeOptions?.onDeliveryNotifyError;
  const onArtefactScanNotifyError =
    runtimeOptions?.onArtefactScanNotifyError ?? onDeliveryNotifyError;
  const onHandoffExportNotifyError =
    runtimeOptions?.onHandoffExportNotifyError ?? onDeliveryNotifyError;
  const mcpEventsOpts = runtimeOptions?.mcpEvents;
  const mcpEventsNowMs = mcpEventsOpts?.nowMs ?? (() => Date.now());
  const mcpEventsVerifyCache = new Map<string, number>();
  const mcpEventsVerifyCacheTtlMs =
    mcpEventsOpts?.verifyCacheTtlMs ?? MCP_EVENT_VERIFICATION_CACHE_TTL_MS;
  const mcpEventsVerifyCacheMaxEntries =
    mcpEventsOpts?.verifyCacheMaxEntries ??
    MCP_EVENT_VERIFICATION_CACHE_MAX_ENTRIES;
  const mcpEventsVerifyTimeoutMs =
    mcpEventsOpts?.verifyTimeoutMs ?? MCP_EVENT_VERIFICATION_TIMEOUT_MS;
  const mcpEventsVerifyMaxResponseBytes =
    mcpEventsOpts?.verifyMaxResponseBytes ??
    MCP_EVENT_VERIFICATION_MAX_RESPONSE_BYTES;
  const mcpEventsRateLimiter: SharedRateLimitPort =
    mcpEventsOpts?.rateLimiter ?? createLocalRateLimiter({ maxEntries: 4_096 });
  const mcpEventsOwnerBudget =
    mcpEventsOpts?.verifyOwnerRateLimit ?? DEFAULT_MCP_VERIFY_OWNER_BUDGET;
  const mcpEventsHostBudget =
    mcpEventsOpts?.verifyHostRateLimit ?? DEFAULT_MCP_VERIFY_HOST_BUDGET;
  const mcpEventsSign = mcpEventsOpts?.sign ?? defaultSignMcpWebhook;
  const activeNotifyControllers = new Set<AbortController>();

  const runEffect = async <A, E>(
    effect: Effect.Effect<A, E, ProcessRuntimeServices>,
    options?: RunInvocationOptions,
  ): Promise<Exit.Exit<A, E>> => {
    const signal = options?.signal;
    if (signal?.aborted) {
      return Exit.interrupt();
    }
    if (signal === undefined) {
      return managed.runPromiseExit(effect);
    }
    const fiber = managed.runFork(effect);
    const onAbort = () => {
      void managed.runPromise(Fiber.interrupt(fiber));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal.aborted) {
        await managed.runPromise(Fiber.interrupt(fiber));
      }
      return await managed.runPromise(Fiber.await(fiber));
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  };

  const runWithPrincipal = async <A, E>(
    principal: ParticipantPrincipal,
    effect: Effect.Effect<A, E, ProcessRuntimeServices | ParticipantInvocation>,
    options?: RunInvocationOptions,
  ): Promise<Exit.Exit<A, E | Unauthenticated>> => {
    const scoped = effect.pipe(
      Effect.provideService(
        ParticipantInvocation,
        makeParticipantInvocation(principal),
      ),
    );
    return runEffect(scoped, options);
  };

  const runUnmetered = async <A, E>(
    principal: ParticipantPrincipal,
    program: Effect.Effect<
      A,
      E,
      ProcessRuntimeServices | ParticipantInvocation
    >,
    fallbackMessage: string,
    options?: RunInvocationOptions,
  ): Promise<Result<A, E | Unauthenticated | StorageUnavailable>> => {
    const exit = await runWithPrincipal(principal, program, options);
    const result = exitToResult(exit, fallbackMessage);
    if (
      principal.kind === "human" ||
      result.ok ||
      !(result.error instanceof StorageUnavailable) ||
      result.error.quota === undefined
    )
      return result;
    return {
      ok: false,
      error: new StorageUnavailable({
        reason: "quota exceeded",
        quota: withoutNumbers(result.error.quota),
      }),
    };
  };
  const runUpload = (
    principal: ParticipantPrincipal,
    metadata: UploadArtefactMetadataInput,
    bytes: Uint8Array,
    uploadAddress: UploadAddressPlace | null,
    options?: RunInvocationOptions & { readonly onPart?: OnUploadPart },
  ) => {
    const onPart = options?.onPart ?? (() => {});
    const program = Effect.suspend(() =>
      buildPublishArtefactCommand(metadata, bytes, MAX_ARTEFACT_UPLOAD_BYTES),
    ).pipe(
      measurePart("check", onPart),
      Effect.flatMap((command) =>
        Effect.gen(function* () {
          const artefacts = yield* ArtefactService;
          return yield* artefacts.publish(
            { ...command, uploadAddress },
            onPart,
          );
        }),
      ),
      Effect.tap((published) =>
        !published.replayed
          ? enqueueArtefactScanNotification({
              workspaceId: principal.workspaceId,
              artefactVersionId: published.version.id,
              idempotencyKey: `artefact-scan:${published.version.id}`,
            })
          : Effect.void,
      ),
      Effect.flatMap(encodePublishedArtefact),
    );
    return runTenant(principal, program, COMMIT_OUTCOME_UNKNOWN, options);
  };
  const runTenant = async <A, E>(
    principal: ParticipantPrincipal,
    program: Effect.Effect<
      A,
      E,
      ProcessRuntimeServices | ParticipantInvocation
    >,
    fallbackMessage: string,
    options?: RunInvocationOptions,
  ): Promise<
    Result<A, E | Unauthenticated | StorageUnavailable | QuotaExceeded>
  > => {
    const result = await runUnmetered(
      principal,
      program,
      fallbackMessage,
      options,
    );
    if (result.ok) return result;
    const refused =
      result.error instanceof StorageUnavailable
        ? result.error.quota
        : result.error instanceof QuotaExceeded
          ? result.error
          : undefined;
    if (refused === undefined) return result;
    return {
      ok: false,
      error:
        principal.kind === "external-contact"
          ? new QuotaExceeded({ refusal: refusalForOutsider(refused.refusal) })
          : refused,
    };
  };
  function inboxRead(
    decode: typeof decodeInboxPollInput,
  ): NechProcessRuntime["runCheckInboxWait"] {
    return (principal, rawInput, options) => {
      const program = Effect.gen(function* () {
        const query = yield* decode(rawInput);
        const messaging = yield* MessagingService;
        const snapshot = yield* messaging.pollInbox(query);
        const page = yield* encodeInboxPoll(snapshot);
        return snapshot.recheckAfterMs === undefined
          ? page
          : { ...page, recheckAfterMs: snapshot.recheckAfterMs };
      });
      return runTenant(
        principal,
        program,
        "inbox read interrupted or failed",
        options,
      );
    };
  }
  const enqueuePostCommitNotification = <N>(
    label: string,
    notifier:
      ((notification: N, signal: AbortSignal) => Promise<void>) | undefined,
    onError: ((reason: string) => void) | undefined,
    notification: N,
  ): Effect.Effect<void> => {
    if (notifier === undefined) {
      return Effect.void;
    }
    return Effect.suspend(() => {
      if (activeNotifyControllers.size >= maxInFlightDeliveryNotifications) {
        onError?.(`${label} concurrency limit reached; deferred to sweeper`);
        return Effect.void;
      }
      const controller = new AbortController();
      activeNotifyControllers.add(controller);
      return Effect.forkDetach(
        Effect.tryPromise({
          try: async () => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeoutPromise = new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => {
                controller.abort();
                reject(
                  new Error(
                    `${label} timed out after ${deliveryNotifyTimeoutMs}ms`,
                  ),
                );
              }, deliveryNotifyTimeoutMs);
            });
            const notifyPromise = Promise.resolve().then(() =>
              notifier(notification, controller.signal),
            );
            notifyPromise
              .catch(() => undefined)
              .finally(() => {
                activeNotifyControllers.delete(controller);
              });
            try {
              await Promise.race([notifyPromise, timeoutPromise]);
            } finally {
              if (timer !== undefined) {
                clearTimeout(timer);
              }
            }
          },
          catch: (error) =>
            redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
        }).pipe(
          Effect.catch((redacted) =>
            Effect.sync(() => {
              onError?.(redacted);
            }),
          ),
        ),
      ).pipe(Effect.asVoid);
    });
  };

  const enqueueDeliveryNotification = (
    notification: DeliveryEnqueueNotification,
  ): Effect.Effect<void> =>
    enqueuePostCommitNotification(
      "delivery notification",
      deliveryNotifier,
      onDeliveryNotifyError,
      notification,
    );

  const enqueueArtefactScanNotification = (
    notification: ArtefactScanNotification,
  ): Effect.Effect<void> =>
    enqueuePostCommitNotification(
      "artefact scan notification",
      artefactScanNotifier,
      onArtefactScanNotifyError,
      notification,
    );

  const enqueueHandoffExportNotification = (
    notification: HandoffExportNotification,
  ): Effect.Effect<void> =>
    enqueuePostCommitNotification(
      "handoff export notification",
      handoffExportNotifier,
      onHandoffExportNotifyError,
      notification,
    );

  const runHandoffTransition = (
    principal: ParticipantPrincipal,
    decoded: Effect.Effect<TransitionHandoffCommand, HandoffOperationFailure>,
    options?: RunInvocationOptions,
  ): Promise<Result<TransitionHandoffResponse, HandoffOperationFailure>> => {
    const program = decoded.pipe(
      Effect.flatMap((command) =>
        Effect.gen(function* () {
          const handoffs = yield* HandoffService;
          return yield* handoffs.transition(command);
        }),
      ),
      Effect.tap((transitioned) =>
        !transitioned.replayed && transitioned.outboxId !== null
          ? enqueueDeliveryNotification({
              workspaceId: principal.workspaceId,
              outboxId: transitioned.outboxId,
              idempotencyKey: `outbox:${transitioned.outboxId}`,
            })
          : Effect.void,
      ),
      Effect.flatMap(encodeTransitionHandoff),
    );
    return runTenant(
      principal,
      program,
      "handoff transition interrupted or failed",
      options,
    );
  };

  const runRequestTransition = (
    principal: ParticipantPrincipal,
    decoded: Effect.Effect<TransitionRequestCommand, RequestOperationFailure>,
    options?: RunInvocationOptions,
  ): Promise<Result<TransitionRequestResponse, RequestOperationFailure>> => {
    const program = decoded.pipe(
      Effect.flatMap((command) =>
        Effect.gen(function* () {
          const requests = yield* RequestService;
          return yield* requests.transition(command);
        }),
      ),
      Effect.tap((transitioned) =>
        !transitioned.replayed && transitioned.outboxId !== null
          ? enqueueDeliveryNotification({
              workspaceId: principal.workspaceId,
              outboxId: transitioned.outboxId,
              idempotencyKey: `outbox:${transitioned.outboxId}`,
            })
          : Effect.void,
      ),
      Effect.flatMap((transitioned) => encodeTransitionRequest(transitioned)),
    );
    return runTenant(
      principal,
      program,
      "request transition interrupted or failed",
      options,
    );
  };

  const runMemoryTransition = (
    principal: ParticipantPrincipal,
    decoded: Effect.Effect<TransitionMemoryCommand, MemoryOperationFailure>,
    options?: RunInvocationOptions,
  ): Promise<Result<MemoryWriteResponse, MemoryOperationFailure>> => {
    const program = decoded.pipe(
      Effect.flatMap((command) =>
        Effect.gen(function* () {
          const memories = yield* MemoryService;
          return yield* memories.transition(command);
        }),
      ),
      Effect.flatMap(encodeMemoryWrite),
    );
    return runTenant(
      principal,
      program,
      "memory transition interrupted or failed",
      options,
    );
  };

  const publicApiOrigin = new URL(
    runtimeOptions?.publicApiOrigin ?? "https://api.nech.ai",
  ).origin;
  const webOrigin = runtimeOptions?.webOrigin ?? "http://localhost:3700";
  const uploadAddressTokens =
    runtimeOptions?.uploadAddressTokens ?? createUploadAddressTokens();
  const publicConnectOrigin = new URL(
    runtimeOptions?.publicConnectOrigin ?? publicApiOrigin,
  ).origin;
  const readContactId = (value: string) => {
    const id = parseContactId(value);
    return id.ok
      ? Effect.succeed(id.value)
      : Effect.fail(new InvalidInput({ reason: id.error, issues: [id.error] }));
  };
  const operation =
    <I, O, E>(
      contract: ContractBridge<I, O>,
      call: (
        input: I,
      ) => Effect.Effect<O, E, ProcessRuntimeServices | ParticipantInvocation>,
    ) =>
    (
      principal: ParticipantPrincipal,
      input: unknown,
      options?: RunInvocationOptions,
    ) =>
      runUnmetered(
        principal,
        contract
          .decodeInput(input)
          .pipe(Effect.flatMap(call), Effect.flatMap(contract.encodeOutput)),
        contract.name + " failed",
        options,
      );
  function complianceOperation<I, O>(
    contract: ContractBridge<I, O>,
    command: (input: I) => ComplianceCommand,
  ) {
    return operation(contract, (input) =>
      Effect.gen(function* () {
        const raw = yield* executeCompliance(command(input));
        const checked = yield* Effect.promise(async () =>
          contract.outputStandardSchema["~standard"].validate(raw),
        );
        if (checked.issues !== undefined)
          return yield* new StorageUnavailable({
            reason: "invalid compliance response",
          });
        return checked.value;
      }),
    );
  }
  const outOfRange = new StorageUnavailable({
    reason: "adapter binding id out of range",
  });
  function bindingReceipt(
    rows: Awaited<ReturnType<typeof store.listAdapterBindings>>,
  ) {
    const bindings = [];
    for (const row of rows) {
      const summary = store.toBindingSummary(row);
      if (summary === undefined) return outOfRange;
      bindings.push(summary);
    }
    return { bindings };
  }
  function adapterTransaction<T>(
    admin: boolean,
    run: AdapterWork<Result<T, AdapterFailure>>,
  ) {
    return Effect.gen(function* () {
      const actor = yield* adapterActor();
      const { db, cipher } = yield* AdapterStore;
      if (db === undefined)
        return yield* Effect.fail(
          new StorageUnavailable({ reason: "adapter storage unavailable" }),
        );
      const result = yield* Effect.tryPromise({
        try: () =>
          store.withRlsTransaction<T, AdapterFailure>(db, actor, async (tx) => {
            if (admin) {
              const check = await store.isWorkspaceAdminInTx(tx);
              if (check.ok === false) throw Error("Admin lookup failed");
              if (check.value === false)
                return {
                  ok: false,
                  error: new Forbidden({
                    reason: "workspace administrator required",
                  }),
                };
            }
            return run(tx, actor, cipher);
          }),
        catch: () =>
          new StorageUnavailable({ reason: "adapter storage failure" }),
      });
      if (result.ok === false)
        return yield* Effect.fail(
          result.error._tag === "QuotaExceeded"
            ? new QuotaExceeded({ refusal: result.error.refusal })
            : result.error._tag === "StorageUnavailable"
              ? new StorageUnavailable({ reason: result.error.reason })
              : result.error,
        );
      return result.value;
    });
  }
  function adapterCall<I, O>(
    contract: ContractBridge<I, O>,
    admin: boolean,
    work: AdapterWork<object>,
  ) {
    return adapterTransaction<O>(admin, async (tx, actor, cipher) => {
      const data = await work(tx, actor, cipher);
      if (data === outOfRange) return { ok: false, error: outOfRange };
      if ("outcome" in data && typeof data.outcome === "string") {
        const error = adapterOutcome(data.outcome);
        if (error) return { ok: false, error };
      }
      const output =
        "outcome" in data && Object.keys(data).length > 1
          ? Object.fromEntries(
              Object.entries(data).filter(([key]) => key !== "outcome"),
            )
          : data;
      const parsed =
        await contract.outputStandardSchema["~standard"].validate(output);
      if (parsed.issues)
        return {
          ok: false,
          error: new StorageUnavailable({ reason: "invalid adapter receipt" }),
        };
      return { ok: true, value: parsed.value };
    });
  }
  function adapterOperation<I, O>(
    contract: ContractBridge<I, O>,
    admin: boolean,
    prepare: (input: I) => AdapterWork<object>,
  ) {
    return operation(contract, (input) =>
      adapterCall(contract, admin, prepare(input)),
    );
  }
  function sealAdapterSecret(
    cipher: SecretCipher | undefined,
    actor: JwtHumanPrincipal,
    adapter: string,
    purpose: AdapterSecretPurpose,
    secret: string,
  ) {
    const id = parseAdapterId(adapter);
    if (id.ok === false || cipher === undefined)
      throw Error("Adapter cipher unavailable");
    const secretId = randomUUID();
    const sealed = cipher.sealAdapter(Buffer.from(secret), {
      workspaceId: actor.workspaceId,
      adapterId: id.value,
      purpose,
      secretId,
    });
    if (sealed.ok === false) throw Error("Adapter seal failed");
    return { secretId, envelope: sealed.value };
  }
  const readPresentBot = (adapter: string) =>
    adapterTransaction(true, async (tx, actor, cipher) => {
      const { outcome, present } = await store.readTelegramBotInTx(tx, adapter);
      const error = adapterOutcome(outcome);
      if (error) return { ok: false, error };
      if (present === null || present.account !== null)
        return { ok: true, value: present };
      const id = parseAdapterId(adapter);
      if (id.ok === false || cipher === undefined)
        throw Error("Adapter cipher unavailable");
      const token = cipher.openAdapter(present.envelope, {
        workspaceId: actor.workspaceId,
        adapterId: id.value,
        purpose: "telegram_bot_token",
        secretId: present.secretId,
      });
      return {
        ok: true,
        value: {
          secretId: present.secretId,
          account: token.ok ? telegramBotAccount(token.value.toString()) : null,
        },
      };
    });
  const saveTelegramBot = (adapterId: string, token: string) =>
    Effect.gen(function* () {
      const compared = yield* readPresentBot(adapterId);
      const account = telegramBotAccount(token);
      if (account === null)
        return yield* Effect.fail(
          new InvalidInput({
            reason:
              "A Telegram bot token has a number, a colon and a secret. Copy the whole token from BotFather.",
            issues: [],
          }),
        );
      const { telegram = {} } = yield* AdapterStore;
      const bot = yield* Effect.promise(() =>
        readTelegramBot(telegram, token, account),
      );
      switch (bot.kind) {
        case "unknown_token":
          return yield* Effect.fail(
            new InvalidInput({
              reason:
                "Telegram does not know this bot token. Copy the present token from BotFather.",
              issues: [],
            }),
          );
        case "unavailable":
          return yield* Effect.fail({ _tag: "TelegramUnavailable" } as const);
        case "found":
          break;
        default: {
          const unreachable: never = bot;
          return unreachable;
        }
      }
      const { username } = bot;
      const secret = randomBytes(32).toString("base64url");
      return yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const savedId = yield* adapterTransaction(
            true,
            async (tx, actor, cipher) => {
              const seal = (purpose: AdapterSecretPurpose, value: string) =>
                sealAdapterSecret(cipher, actor, adapterId, purpose, value);
              const sealed = seal("telegram_bot_token", token);
              const error = adapterOutcome(
                await store.setTelegramBotInTx(tx, adapterId, {
                  account,
                  username,
                  compared,
                  token: sealed,
                  webhookToken: seal("telegram_secret_token", secret),
                }),
              );
              return error
                ? { ok: false, error }
                : { ok: true, value: sealed.secretId };
            },
          );
          const accepted = yield* Effect.promise(() =>
            setTelegramWebhook(telegram, token, {
              url: publicApiOrigin + "/adapters/telegram/" + adapterId,
              secret,
            }),
          );
          const newest = yield* readPresentBot(adapterId).pipe(
            Effect.match({
              onFailure: () => false,
              onSuccess: (present) => present?.secretId === savedId,
            }),
          );
          if (!newest) return { outcome: TELEGRAM_TOKEN_REPLACED };
          return { outcome: accepted ? "ok" : TELEGRAM_REPLIES_OFF };
        }),
      );
    });
  const notifyOutbox = <T>(
    workspaceId: WorkspaceId,
    { outboxId, response }: ApprovalMessage<T>,
  ) =>
    (outboxId === null
      ? Effect.void
      : enqueueDeliveryNotification({
          workspaceId,
          outboxId,
          idempotencyKey: "outbox:" + outboxId,
        })
    ).pipe(Effect.as(response));
  return {
    runListAuditEvents: complianceOperation(
      listAuditEventsContract,
      (input) => ({ type: "audit.list", ...input }),
    ),
    runGetAuditEvent: complianceOperation(getAuditEventContract, (input) => ({
      type: "audit.get",
      ...input,
    })),
    runGetRetention: complianceOperation(getRetentionContract, (input) => ({
      type: "retention.get",
      ...input,
    })),
    runUpdateRetention: complianceOperation(
      updateRetentionContract,
      (input) => ({ type: "retention.update", ...input }),
    ),
    runRedactCorrelated: complianceOperation(
      redactCorrelatedContract,
      (input) => ({ type: "messages.redactCorrelated", ...input }),
    ),
    runCreateWorkspaceExport: complianceOperation(
      createWorkspaceExportContract,
      (input) => ({ type: "exports.create", ...input }),
    ),
    runListWorkspaceExports: complianceOperation(
      listWorkspaceExportsContract,
      (input) => ({ type: "exports.list", ...input }),
    ),
    runGetWorkspaceExport: complianceOperation(
      getWorkspaceExportContract,
      (input) => ({ type: "exports.get", ...input }),
    ),
    runRequestWorkspaceDeletion: complianceOperation(
      requestWorkspaceDeletionContract,
      (input) => ({ type: "workspaces.requestDeletion", ...input }),
    ),
    runCancelWorkspaceDeletion: complianceOperation(
      cancelWorkspaceDeletionContract,
      (input) => ({ type: "workspaces.cancelDeletion", ...input }),
    ),
    runGetBilling: operation(getBillingContract, getBilling),
    runListBillingPlans: operation(listBillingPlansContract, listPlans),
    runCreateBillingCheckout: operation(
      createBillingCheckoutContract,
      createCheckout,
    ),
    runCreateBillingPortal: operation(
      createBillingPortalContract,
      createPortal,
    ),
    runRevokeAgentParticipant: operation(revokeAgentContract, revokeAgent),
    runApplyBillingWebhookEvent: async (input) =>
      (await managed.runPromise(BillingEvents)).apply(input),
    runRequestApproval: (principal, input, options) =>
      runTenant(
        principal,
        requestApprovalContract.decodeInput(input).pipe(
          Effect.flatMap(requestApproval),
          Effect.flatMap((message) =>
            notifyOutbox(principal.workspaceId, message),
          ),
          Effect.flatMap(requestApprovalContract.encodeOutput),
        ),
        "request approval failed",
        options,
      ),
    runGetApproval: operation(getApprovalContract, getApproval),
    runListApprovals: operation(listApprovalsContract, listApprovals),
    runConsumeApproval: operation(consumeApprovalContract, consumeApproval),
    runCancelApproval: operation(cancelApprovalContract, cancelApproval),
    runDecideApproval: (principal, input, options) =>
      runTenant(
        principal,
        decideApprovalContract.decodeInput(input).pipe(
          Effect.flatMap((input) =>
            mayClaimAdapterEvent(principal, options?.adapterEvent)
              ? decideApproval(
                  options?.adapterEvent
                    ? { ...input, adapterEvent: options.adapterEvent }
                    : input,
                )
              : Effect.fail(new Forbidden({ reason: "invalid adapter claim" })),
          ),
          Effect.flatMap((message) =>
            notifyOutbox(principal.workspaceId, message),
          ),
          Effect.flatMap(decideApprovalContract.encodeOutput),
        ),
        "decide approval failed",
        options,
      ),
    runListHeldFiles: operation(listHeldFilesContract, (input) =>
      Effect.flatMap(KnowledgeService, (knowledge) =>
        knowledge.listHeldFiles(input),
      ),
    ),
    runListPendingAnswers: operation(listPendingAnswersContract, (input) =>
      Effect.flatMap(KnowledgeService, (knowledge) =>
        knowledge.listPendingAnswers(input),
      ),
    ),
    runDecidePendingAnswer: operation(decidePendingAnswerContract, (input) =>
      Effect.gen(function* () {
        const { workspaceId } = yield* (yield* ParticipantInvocation)
          .currentPrincipal;
        const knowledge = yield* KnowledgeService;
        return yield* notifyOutbox(
          workspaceId,
          yield* knowledge.decidePendingAnswer(input),
        );
      }),
    ),
    runListAnswerPermissions: operation(
      listAnswerPermissionsContract,
      (input) =>
        Effect.flatMap(KnowledgeService, (knowledge) =>
          knowledge.listAnswerPermissions(input),
        ),
    ),
    runEndAnswerPermission: operation(endAnswerPermissionContract, (input) =>
      Effect.flatMap(KnowledgeService, (knowledge) =>
        knowledge.endAnswerPermission(input),
      ),
    ),
    runSetPolicy: operation(setPolicyContract, setPolicy),
    runListAdapters: adapterOperation(
      listAdaptersContract,
      true,
      () => async (tx) => ({ adapters: await store.listAdapters(tx) }),
    ),
    runSetAdapter: adapterOperation(
      setAdapterContract,
      true,
      (input) => async (tx) => store.setAdapter(tx, input),
    ),
    runSetAdapterCredential: operation(
      setAdapterCredentialContract,
      ({ adapterId, purpose, secret }) =>
        purpose === "telegram_bot_token"
          ? saveTelegramBot(adapterId, secret)
          : adapterCall(
              setAdapterCredentialContract,
              true,
              async (tx, actor, cipher) => {
                if (purpose === "telegram_secret_token")
                  return { outcome: "made_by_nech" };
                const sealed = sealAdapterSecret(
                  cipher,
                  actor,
                  adapterId,
                  purpose,
                  secret,
                );
                return store.setAdapterCredential(
                  tx,
                  adapterId,
                  purpose,
                  sealed.secretId,
                  sealed.envelope,
                );
              },
            ),
    ),
    runListAdapterBindings: adapterOperation(
      listAdapterBindingsContract,
      true,
      (input) => async (tx) =>
        bindingReceipt(await store.listAdapterBindings(tx, input.adapterId)),
    ),
    runRevokeAdapterBinding: adapterOperation(
      revokeAdapterBindingContract,
      true,
      (input) => async (tx) => store.revokeAdapterBinding(tx, input.bindingId),
    ),
    runListAvailableAdapters: adapterOperation(
      listAvailableAdaptersContract,
      false,
      () => async (tx) => ({ adapters: await store.listAvailableAdapters(tx) }),
    ),
    runListMyAdapterBindings: adapterOperation(
      listMyAdapterBindingsContract,
      false,
      () => async (tx, actor) =>
        bindingReceipt(
          await store.listMyAdapterBindings(tx, actor.participantId),
        ),
    ),
    runBindMyEmailAdapter: adapterOperation(
      bindMyEmailAdapterContract,
      false,
      (input) => async (tx, actor) =>
        actor.verifiedEmail !== undefined &&
        actor.verifiedEmail === input.email.trim().toLowerCase()
          ? store.bindMyEmailAdapter(tx, input.adapterId, input.email)
          : { outcome: "forbidden" },
    ),
    runCreateMyAdapterLinkCode: adapterOperation(
      createMyAdapterLinkCodeContract,
      false,
      (input) => async (tx) => {
        const { code, hash } = createAdapterCode();
        return {
          ...(await store.createMyAdapterLinkCode(tx, input.adapterId, hash)),
          code,
        };
      },
    ),
    runRevokeMyAdapterBinding: adapterOperation(
      revokeMyAdapterBindingContract,
      false,
      (input) => async (tx, actor) =>
        store.revokeMyAdapterBinding(tx, input.bindingId, actor.participantId),
    ),
    runListPolicies: operation(listPoliciesContract, listPolicies),
    runGetEffectivePolicy: operation(
      getEffectivePolicyContract,
      getEffectivePolicy,
    ),
    runListHeldWakes: operation(listHeldWakesContract, listHeldWakes),
    runReleaseHeldWake: (principal, input, options) =>
      runTenant(
        principal,
        releaseHeldWakeContract.decodeInput(input).pipe(
          Effect.flatMap(releaseHeldWake),
          Effect.tap((result) =>
            result.outcome === "released"
              ? enqueueDeliveryNotification({
                  workspaceId: principal.workspaceId,
                  outboxId: result.outboxId,
                  idempotencyKey: `outbox:${result.outboxId}`,
                })
              : Effect.void,
          ),
          Effect.flatMap(releaseHeldWakeContract.encodeOutput),
        ),
        "held wake release failed",
        options,
      ),
    runCreateInvitation: operation(createInvitationContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Invitations;
        return yield* service.create(input, publicConnectOrigin);
      }),
    ),
    runListInvitations: operation(listInvitationsContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Invitations;
        return yield* service.list(input.conversationId);
      }),
    ),
    runRevokeInvitation: operation(revokeInvitationContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Invitations;
        return yield* service.revoke(input.invitationId);
      }),
    ),
    runListContacts: operation(listContactsContract, () =>
      Effect.gen(function* () {
        const service = yield* Contacts;
        return yield* service.list();
      }),
    ),
    runApproveContact: operation(approveContactContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Contacts;
        return yield* service.approve(yield* readContactId(input.contactId));
      }),
    ),
    runBlockContact: operation(blockContactContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Contacts;
        return yield* service.block(
          yield* readContactId(input.contactId),
          input.reason,
        );
      }),
    ),
    runUnblockContact: operation(unblockContactContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Contacts;
        return yield* service.unblock(yield* readContactId(input.contactId));
      }),
    ),
    runRevokeContact: operation(revokeContactContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Contacts;
        return yield* service.revoke(
          yield* readContactId(input.contactId),
          input.reason,
        );
      }),
    ),
    runRotateContactCredential: operation(
      rotateContactCredentialContract,
      (input) =>
        Effect.gen(function* () {
          const service = yield* Contacts;
          return yield* service.rotateCredential(
            yield* readContactId(input.contactId),
          );
        }),
    ),
    runVerifyContactDomain: operation(verifyContactDomainContract, (input) =>
      Effect.gen(function* () {
        const service = yield* Contacts;
        return yield* service.verifyDomain(
          yield* readContactId(input.contactId),
        );
      }),
    ),
    runGetContactSelf: operation(getContactSelfContract, () =>
      Effect.gen(function* () {
        const service = yield* ContactSelf;
        return yield* service.me();
      }),
    ),
    runSetContactWebhook: operation(setContactWebhookContract, (input) =>
      Effect.gen(function* () {
        const service = yield* ContactSelf;
        return yield* service.setWebhook(input.url);
      }),
    ),
    runDeleteContactWebhook: operation(deleteContactWebhookContract, () =>
      Effect.gen(function* () {
        const service = yield* ContactSelf;
        return yield* service.deleteWebhook();
      }),
    ),
    runSetContactDomain: operation(setContactDomainContract, (input) =>
      Effect.gen(function* () {
        const service = yield* ContactSelf;
        return yield* service.setDomain(input.domain);
      }),
    ),
    runGetConnectLimits: operation(getConnectLimitsContract, () =>
      Effect.gen(function* () {
        const service = yield* ConnectLimits;
        return yield* service.get();
      }),
    ),
    runSetConnectLimits: operation(setConnectLimitsContract, (input) =>
      Effect.gen(function* () {
        const service = yield* ConnectLimits;
        return yield* service.set(input);
      }),
    ),
    previewInvitation: async (hash) =>
      (await managed.runPromise(PublicConnect)).previewInvitation(hash),
    redeemInvitation: async (input) =>
      (await managed.runPromise(PublicConnect)).redeemInvitation(input),
    leaveAsContact: async (tokenHash) =>
      (await managed.runPromise(PublicConnect)).leaveAsContact(tokenHash),
    openUploadAddress: async (rawToken, graceSeconds) =>
      (await managed.runPromise(PublicConnect)).openUploadAddress(
        rawToken,
        graceSeconds,
      ),
    uploadAddressTokens,
    runWithPrincipal,

    forkWithPrincipal: <A, E>(
      principal: ParticipantPrincipal,
      effect: Effect.Effect<
        A,
        E,
        ProcessRuntimeServices | ParticipantInvocation
      >,
    ): Fiber.Fiber<A, E | Unauthenticated> =>
      managed.runFork(
        effect.pipe(
          Effect.provideService(
            ParticipantInvocation,
            makeParticipantInvocation(principal),
          ),
        ),
      ),

    runPostMessage: (principal, rawInput, options) => {
      const webhookEvent = options?.webhookEvent;
      const program = decodeSend(rawInput).pipe(
        Effect.flatMap((command) => {
          if (mayClaimAdapterEvent(principal, options?.adapterEvent) === false)
            return Effect.fail(
              new Forbidden({ reason: "invalid adapter claim" }),
            );
          const sendCommand: SendMessage = {
            ...command,
            webhookEvent,
            ...(options?.adapterEvent
              ? { adapterEvent: options.adapterEvent }
              : {}),
          };
          return Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.send(sendCommand);
          });
        }),
        Effect.tap((posted) =>
          posted.waitsForPerson === true || posted.outboxId === undefined
            ? Effect.void
            : enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: posted.outboxId,
                idempotencyKey: `outbox:${posted.outboxId}`,
              }),
        ),
        Effect.flatMap(encodePosted),
      );
      return runTenant(
        principal,
        program,
        "message execution interrupted or failed",
        options,
      );
    },

    runChannelSyncCreate: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* channelSyncCreateContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.writeChannelSync({
            op: "create",
            input,
          });
          return yield* channelSyncCreateContract.encodeOutput(result);
        }),
        "Channel sync failed",
        options,
      ),
    runChannelSyncList: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* channelSyncListContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.channelSyncList(input);
          return yield* channelSyncListContract.encodeOutput(result);
        }),
        "Channel sync failed",
        options,
      ),
    runChannelSyncUpdate: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* channelSyncUpdateContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.writeChannelSync({
            op: "update",
            input,
          });
          return yield* channelSyncUpdateContract.encodeOutput(result);
        }),
        "Channel sync failed",
        options,
      ),
    runChannelSyncSetCredentials: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input =
            yield* channelSyncSetCredentialsContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.writeChannelSync({
            op: "setCredentials",
            input,
          });
          return yield* channelSyncSetCredentialsContract.encodeOutput(result);
        }),
        "Channel sync failed",
        options,
      ),
    runChannelSyncListDeliveries: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input =
            yield* channelSyncListDeliveriesContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.channelSyncListDeliveries(input);
          return yield* channelSyncListDeliveriesContract.encodeOutput(result);
        }),
        "Channel sync failed",
        options,
      ),
    runChannelSyncApproveDelivery: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input =
            yield* channelSyncApproveDeliveryContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.writeChannelSync({
            op: "approveDelivery",
            input,
          });
          return yield* channelSyncApproveDeliveryContract.encodeOutput(result);
        }),
        "Channel sync failed",
        options,
      ),
    runChannelSyncRejectDelivery: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input =
            yield* channelSyncRejectDeliveryContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.writeChannelSync({
            op: "rejectDelivery",
            input,
          });
          return yield* channelSyncRejectDeliveryContract.encodeOutput(result);
        }),
        "Channel sync failed",
        options,
      ),
    runScheduleMessage: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* scheduleMessageContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.scheduleMessage(
            yield* parseScheduleMessage(input, Date.now()),
          );
          return yield* scheduleMessageContract.encodeOutput(result);
        }),
        "Schedule a message failed",
        options,
      ),
    runListScheduledMessages: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input =
            yield* listScheduledMessagesContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.listScheduledMessages(input);
          return yield* listScheduledMessagesContract.encodeOutput(result);
        }),
        "List scheduled messages failed",
        options,
      ),
    runCancelScheduledMessage: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input =
            yield* cancelScheduledMessageContract.decodeInput(rawInput);
          const messaging = yield* MessagingService;
          const result = yield* messaging.cancelScheduledMessage(input);
          return yield* cancelScheduledMessageContract.encodeOutput(result);
        }),
        "Cancel a scheduled message failed",
        options,
      ),
    runThreadPreference: (principal, action, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const contract = {
            snooze: snoozeContract,
            unsnooze: unsnoozeContract,
            follow: followThreadContract,
            unfollow: unfollowThreadContract,
          }[action];
          const command = yield* parseThreadPreference(
            action === "snooze"
              ? { action, ...(yield* snoozeContract.decodeInput(rawInput)) }
              : { action, ...(yield* contract.decodeInput(rawInput)) },
            Date.now(),
          );
          const messaging = yield* MessagingService;
          const result = yield* messaging.changeThreadPreference(command);
          return yield* contract.encodeOutput({
            threadRootMessageId: command.threadRootMessageId,
            following: result.following,
            snoozedUntil: result.snoozedUntil,
          });
        }),
        "thread preference change interrupted or failed",
        options,
      ),
    runSetThreadLabel: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* setThreadLabelContract.decodeInput(rawInput);
          const command = yield* parseThreadLabel(input);
          const messaging = yield* MessagingService;
          const result = yield* messaging.changeLabel(command);
          return yield* setThreadLabelContract.encodeOutput({
            messageId: command.messageId,
            key: input.key,
            value: input.value,
            changed: result.changed,
            labels: result.labels,
          });
        }),
        "set thread label interrupted or failed",
        options,
      ),
    runRemoveThreadLabel: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* removeThreadLabelContract.decodeInput(rawInput);
          const command = yield* parseThreadLabel(input);
          const messaging = yield* MessagingService;
          const result = yield* messaging.changeLabel(command);
          return yield* removeThreadLabelContract.encodeOutput({
            messageId: command.messageId,
            key: input.key,
            removed: result.changed,
            labels: result.labels,
          });
        }),
        "remove thread label interrupted or failed",
        options,
      ),
    runReactToMessage: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* reactToMessageContract.decodeInput(rawInput);
          const command = yield* parseMessageReaction(input, "add");
          const messaging = yield* MessagingService;
          const result = yield* messaging.changeReaction(command);
          return yield* reactToMessageContract.encodeOutput({
            messageId: command.messageId,
            reaction: command.reaction,
            added: result.changed,
            reactions: result.reactions,
          });
        }),
        "reaction add interrupted or failed",
        options,
      ),
    runUnreactToMessage: (principal, rawInput, options) =>
      runTenant(
        principal,
        Effect.gen(function* () {
          const input = yield* unreactToMessageContract.decodeInput(rawInput);
          const command = yield* parseMessageReaction(input, "remove");
          const messaging = yield* MessagingService;
          const result = yield* messaging.changeReaction(command);
          return yield* unreactToMessageContract.encodeOutput({
            messageId: command.messageId,
            reaction: command.reaction,
            removed: result.changed,
            reactions: result.reactions,
          });
        }),
        "reaction remove interrupted or failed",
        options,
      ),
    runEditMessage: (principal, rawInput, options) => {
      const program = decodeEditMessageInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.edit(command);
          }),
        ),
        Effect.flatMap(encodeEditedMessage),
      );
      return runTenant(
        principal,
        program,
        "message edit interrupted or failed",
        options,
      );
    },

    runDeleteMessage: (principal, rawInput, options) => {
      const program = decodeDeleteMessageInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.delete(command);
          }),
        ),
        Effect.flatMap(encodeDeletedMessage),
      );
      return runTenant(
        principal,
        program,
        "message delete interrupted or failed",
        options,
      );
    },

    runPreviewMessageDeletion: (principal, rawInput, options) => {
      const program = decodePreviewMessageDeletionInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.previewDeletion(query);
          }),
        ),
        Effect.flatMap(encodeMessageDeletionPreview),
      );
      return runTenant(
        principal,
        program,
        "message deletion preview interrupted or failed",
        options,
      );
    },

    runListAgentReports: (principal, rawInput, options) => {
      const now = new Date();
      const program = decodeListAgentReportsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.listReports(query, now);
          }),
        ),
        Effect.flatMap(encodeListAgentReports),
      );
      return runTenant(
        principal,
        program,
        "report listing interrupted or failed",
        options,
      );
    },

    runReadWork: (principal, rawInput, options) => {
      const now = new Date();
      return runTenant(
        principal,
        decodeReadWorkInput(rawInput).pipe(
          Effect.flatMap((query) => readWork(query, now)),
          Effect.flatMap(encodeReadWork),
        ),
        "work listing interrupted or failed",
        options,
      );
    },

    runReadWorkItem: (principal, rawInput, options) => {
      const now = new Date();
      return runTenant(
        principal,
        decodeOpenWorkItemInput(rawInput).pipe(
          Effect.flatMap((ref) => readWorkItem(ref, now)),
          Effect.flatMap(encodeOpenWorkItem),
        ),
        "work item read interrupted or failed",
        options,
      );
    },

    runListWorkChats: (principal, rawInput, options) =>
      runTenant(
        principal,
        decodeListWorkChatsInput(rawInput).pipe(
          Effect.flatMap(listSharedChats),
          Effect.flatMap(encodeListWorkChats),
        ),
        "work chat listing interrupted or failed",
        options,
      ),

    runListMessages: (principal, rawInput, options) => {
      const program = decodeListMessagesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.list(query);
          }),
        ),
        Effect.flatMap(encodeListMessages),
      );
      return runTenant(
        principal,
        program,
        "message listing interrupted or failed",
        options,
      );
    },

    runListCorrelatedMessages: (principal, rawInput, options) => {
      const program = decodeListMessagesInput({
        conversationId: rawInput.conversationId,
        limit: rawInput.limit,
      }).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.list({
              ...query,
              correlationId: rawInput.correlationId,
            });
          }),
        ),
        Effect.flatMap(encodeListMessages),
      );
      return runTenant(
        principal,
        program,
        "message listing interrupted or failed",
        options,
      );
    },

    runListThreadMessages: (principal, rawInput, options) => {
      const program = decodeListThreadMessagesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.listThread(query);
          }),
        ),
        Effect.flatMap(encodeListThreadMessages),
      );
      return runTenant(
        principal,
        program,
        "thread listing interrupted or failed",
        options,
      );
    },

    runListMessageRevisions: (principal, rawInput, options) => {
      const program = decodeListMessageRevisionsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.listRevisions(query);
          }),
        ),
        Effect.flatMap(encodeListMessageRevisions),
      );
      return runTenant(
        principal,
        program,
        "message revision listing interrupted or failed",
        options,
      );
    },

    runSearchMessages: (principal, rawInput, options) => {
      const program = decodeSearchMessagesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.search(query);
          }),
        ),
        Effect.flatMap(encodeSearchMessages),
      );
      return runTenant(
        principal,
        program,
        "message search interrupted or failed",
        options,
      );
    },

    runMarkConversationRead: (principal, rawInput, options) => {
      const program = decodeMarkConversationReadInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.markRead(command);
          }),
        ),
        Effect.flatMap(encodeMarkConversationRead),
      );
      return runTenant(
        principal,
        program,
        "mark conversation read interrupted or failed",
        options,
      );
    },

    runCheckInboxWait: inboxRead(decodeInboxWaitInput),
    runPollInbox: inboxRead(decodeInboxPollInput),

    runLoadWorkspaceShell: (principal, rawInput, options) => {
      const program = decodeWorkspaceShellInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const messaging = yield* MessagingService;
            return yield* messaging.loadShell(query);
          }),
        ),
        Effect.flatMap(encodeWorkspaceShell),
      );
      return runUnmetered(
        principal,
        program,
        "workspace shell execution interrupted or failed",
        options,
      );
    },

    runCreateWorkspace: async (userId, rawInput, options) => {
      const program = decodeCreateWorkspaceInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const bootstrap = yield* WorkspaceBootstrap;
            return yield* bootstrap.createWorkspace(
              userId,
              command,
              options?.maxOwned,
            );
          }),
        ),
        Effect.flatMap(encodeCreatedWorkspace),
      );
      const exit = await runEffect(program, options);
      return exitToResult(exit, "workspace creation interrupted or failed");
    },

    runRenameWorkspace: (principal, rawInput, options) => {
      const program = decodeRenameWorkspaceInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.rename(command);
          }),
        ),
        Effect.flatMap(encodeRenamedWorkspace),
      );
      return runTenant(
        principal,
        program,
        "workspace rename interrupted or failed",
        options,
      );
    },

    runPreviewWorkspaceInvite: async (rawInput, options) => {
      const program = decodePreviewWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const bootstrap = yield* WorkspaceBootstrap;
            return yield* bootstrap.previewWorkspaceInvite(command);
          }),
        ),
        Effect.flatMap(encodePreviewWorkspaceInvite),
      );
      const exit = await runEffect(program, options);
      return exitToResult(exit, "invite preview interrupted or failed");
    },

    runRedeemWorkspaceInvite: async (userId, rawInput, options) => {
      const program = decodeRedeemWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const bootstrap = yield* WorkspaceBootstrap;
            return yield* bootstrap.redeemWorkspaceInvite(userId, command);
          }),
        ),
        Effect.flatMap(encodeRedeemWorkspaceInvite),
      );
      const exit = await runEffect(program, options);
      return exitToResult(exit, "invite redemption interrupted or failed");
    },

    runIssueWorkspaceInvite: (principal, rawInput, options) => {
      const program = decodeIssueWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.issueInvite(command);
          }),
        ),
        Effect.flatMap(encodeIssuedWorkspaceInvite),
      );
      return runTenant(
        principal,
        program,
        "invite issuance interrupted or failed",
        options,
      );
    },

    runListWorkspaceInvites: (principal, rawInput, options) => {
      const program = listWorkspaceInvitesContract.decodeInput(rawInput).pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.listInvites();
          }),
        ),
        Effect.flatMap(encodeWorkspaceInvitesList),
      );
      return runTenant(
        principal,
        program,
        "invite listing interrupted or failed",
        options,
      );
    },

    runRevokeWorkspaceInvite: (principal, rawInput, options) => {
      const program = decodeRevokeWorkspaceInviteInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.revokeInvite(command);
          }),
        ),
        Effect.flatMap(encodeRevokedWorkspaceInvite),
      );
      return runTenant(
        principal,
        program,
        "invite revocation interrupted or failed",
        options,
      );
    },

    runCreateChannel: (principal, rawInput, options) => {
      const program = decodeCreateChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.createChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel creation interrupted or failed",
        options,
      );
    },

    runUpdateChannel: (principal, rawInput, options) => {
      const program = decodeUpdateChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.updateChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel update interrupted or failed",
        options,
      );
    },

    runArchiveChannel: (principal, rawInput, options) => {
      const program = decodeArchiveChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.archiveChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel archive interrupted or failed",
        options,
      );
    },

    runJoinChannel: (principal, rawInput, options) => {
      const program = decodeJoinChannelInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.joinChannel(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "channel join interrupted or failed",
        options,
      );
    },

    runLeaveConversation: (principal, rawInput, options) => {
      const program = decodeLeaveConversationInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.leaveConversation(command);
          }),
        ),
        Effect.flatMap(encodeLeftConversation),
      );
      return runTenant(
        principal,
        program,
        "conversation leave interrupted or failed",
        options,
      );
    },

    runAddConversationMember: (principal, rawInput, options) => {
      const program = decodeAddConversationMemberInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.addConversationMember(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "member addition interrupted or failed",
        options,
      );
    },

    runRemoveConversationMember: (principal, rawInput, options) => {
      const program = decodeRemoveConversationMemberInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.removeConversationMember(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "member removal interrupted or failed",
        options,
      );
    },

    runUpdateChannelMemberRole: (principal, rawInput, options) => {
      const program = decodeUpdateChannelMemberRoleInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.updateChannelMemberRole(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "member role update interrupted or failed",
        options,
      );
    },

    runGetChannelInstructions: (principal, rawInput, options) => {
      const program = decodeGetChannelInstructionsInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.getChannelInstructions(command);
          }),
        ),
        Effect.flatMap(encodeChannelInstructions),
      );
      return runTenant(
        principal,
        program,
        "channel instructions lookup interrupted or failed",
        options,
      );
    },

    runPublishChannelInstructions: (principal, rawInput, options) => {
      const program = decodePublishChannelInstructionsInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.publishChannelInstructions(command);
          }),
        ),
        Effect.flatMap(encodePublishedChannelInstruction),
      );
      return runTenant(
        principal,
        program,
        "channel instructions publish interrupted or failed",
        options,
      );
    },

    runCreateDirectMessage: (principal, rawInput, options) => {
      const program = decodeCreateDirectMessageInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const workspaces = yield* WorkspaceService;
            return yield* workspaces.createDirectMessage(command);
          }),
        ),
        Effect.flatMap(encodeConversationMembership),
      );
      return runTenant(
        principal,
        program,
        "direct message creation interrupted or failed",
        options,
      );
    },

    runIssueStreamTicket: (principal, rawInput, options) => {
      const program = decodeIssueStreamTicketInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const realtime = yield* RealtimeService;
            return yield* realtime.issueStreamTicket(command);
          }),
        ),
        Effect.flatMap(encodeIssuedStreamTicket),
      );
      return runUnmetered(
        principal,
        program,
        "stream ticket issuance interrupted or failed",
        options,
      );
    },

    runCreateConnection: (principal, rawInput, options) => {
      const program = decodeCreateConnectionInput(
        rawInput,
        destinationPolicy,
      ).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.createConnection(command);
          }),
        ),
        Effect.flatMap(encodeCreatedConnection),
      );
      return runTenant(
        principal,
        program,
        "connection creation interrupted or failed",
        options,
      );
    },

    runListConnections: (principal, rawInput, options) => {
      const program = listConnectionsContract.decodeInput(rawInput).pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.listConnections();
          }),
        ),
        Effect.flatMap(encodeConnectionsList),
      );
      return runTenant(
        principal,
        program,
        "connection listing interrupted or failed",
        options,
      );
    },

    runUpdateConnection: (principal, rawInput, options) => {
      const program = decodeUpdateConnectionInput(
        rawInput,
        destinationPolicy,
      ).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.updateConnection(command);
          }),
        ),
        Effect.flatMap(encodeUpdatedConnection),
      );
      return runTenant(
        principal,
        program,
        "connection update interrupted or failed",
        options,
      );
    },

    runRevokeConnection: (principal, rawInput, options) => {
      const program = decodeRevokeConnectionInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.revokeConnection(command);
          }),
        ),
        Effect.flatMap(encodeRevokedConnection),
      );
      return runTenant(
        principal,
        program,
        "connection revocation interrupted or failed",
        options,
      );
    },

    runCreateSandboxToken: (principal, rawInput, options) =>
      runTenant(
        principal,
        createSandboxTokenContract.decodeInput(rawInput).pipe(
          Effect.flatMap((input) =>
            Effect.gen(function* () {
              const service = yield* ConnectionService;
              return yield* service.createSandboxToken(input);
            }),
          ),
          Effect.flatMap((value) =>
            createSandboxTokenContract.encodeOutput(value),
          ),
        ),
        "sandbox token operation interrupted or failed",
        options,
      ),
    runListSandboxTokens: (principal, rawInput, options) =>
      runTenant(
        principal,
        listSandboxTokensContract.decodeInput(rawInput).pipe(
          Effect.flatMap((input) =>
            Effect.gen(function* () {
              const service = yield* ConnectionService;
              return yield* service.listSandboxTokens(input);
            }),
          ),
          Effect.flatMap((value) =>
            listSandboxTokensContract.encodeOutput(value),
          ),
        ),
        "sandbox token operation interrupted or failed",
        options,
      ),
    runRevokeSandboxToken: (principal, rawInput, options) =>
      runTenant(
        principal,
        revokeSandboxTokenContract.decodeInput(rawInput).pipe(
          Effect.flatMap((input) =>
            Effect.gen(function* () {
              const service = yield* ConnectionService;
              return yield* service.revokeSandboxToken(input);
            }),
          ),
          Effect.flatMap((value) =>
            revokeSandboxTokenContract.encodeOutput(value),
          ),
        ),
        "sandbox token operation interrupted or failed",
        options,
      ),
    runIssueCredential: (principal, rawInput, options) => {
      const program = decodeIssueCredentialInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.issueCredential(command);
          }),
        ),
        Effect.flatMap(encodeIssuedCredential),
      );
      return runTenant(
        principal,
        program,
        "credential issuance interrupted or failed",
        options,
      );
    },

    runListConnectionCredentials: (principal, rawInput, options) => {
      const program = decodeListConnectionCredentialsInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.listConnectionCredentials(command);
          }),
        ),
        Effect.flatMap(encodeConnectionCredentialsList),
      );
      return runTenant(
        principal,
        program,
        "credential listing interrupted or failed",
        options,
      );
    },

    runListConnectionApprovals: (principal, rawInput, options) => {
      const program = listConnectionApprovalsContract
        .decodeInput(rawInput)
        .pipe(
          Effect.flatMap(() =>
            Effect.gen(function* () {
              const connections = yield* ConnectionService;
              const observedAt = new Date();
              const approvals = yield* connections.listConnectionApprovals();
              return { approvals, observedAt };
            }),
          ),
          Effect.flatMap(encodeConnectionApprovalsList),
        );
      return runTenant(
        principal,
        program,
        "client approval listing interrupted or failed",
        options,
      );
    },

    runRotateCredential: (principal, rawInput, options) => {
      const program = decodeRotateCredentialInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.rotateCredential(command);
          }),
        ),
        Effect.flatMap(encodeRotatedCredential),
      );
      return runTenant(
        principal,
        program,
        "credential rotation interrupted or failed",
        options,
      );
    },

    runRevokeCredential: (principal, rawInput, options) => {
      const program = decodeRevokeCredentialInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.revokeCredential(command);
          }),
        ),
        Effect.flatMap(encodeRevokedCredential),
      );
      return runTenant(
        principal,
        program,
        "credential revocation interrupted or failed",
        options,
      );
    },

    runSetSigningSecret: (principal, rawInput, options) => {
      const program = decodeSetSigningSecretInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.setSigningSecret(command);
          }),
        ),
        Effect.flatMap(encodeSetSigningSecret),
      );
      return runTenant(
        principal,
        program,
        "signing secret update interrupted or failed",
        options,
      );
    },

    runRevokeSigningSecret: (principal, rawInput, options) => {
      const program = decodeRevokeSigningSecretInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.revokeSigningSecret(command);
          }),
        ),
        Effect.flatMap(encodeRevokedSigningSecret),
      );
      return runTenant(
        principal,
        program,
        "signing secret revocation interrupted or failed",
        options,
      );
    },

    runListSigningSecrets: (principal, rawInput, options) => {
      const program = decodeListSigningSecretsInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.listSigningSecrets(command);
          }),
        ),
        Effect.flatMap(encodeListSigningSecrets),
      );
      return runTenant(
        principal,
        program,
        "signing secret metadata listing interrupted or failed",
        options,
      );
    },

    runApproveOAuth: (principal, rawInput, canonicalResource, options) => {
      const program = decodeApproveOAuthInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const oauth = yield* OAuthService;
            return yield* oauth.approveAuthorization(
              command,
              canonicalResource,
              options?.checkUncachedCimdFetchRateLimit !== undefined
                ? {
                    checkUncachedCimdFetchRateLimit:
                      options.checkUncachedCimdFetchRateLimit,
                  }
                : undefined,
            );
          }),
        ),
        Effect.flatMap(encodeApproveOAuth),
      );
      return runTenant(
        principal,
        program,
        "OAuth approval interrupted or failed",
        options,
      );
    },

    runOAuthRegisterClient: async (input, options) => {
      const program = Effect.gen(function* () {
        const oauth = yield* OAuthService;
        return yield* oauth.registerClient(input);
      });
      const exit = await runEffect(program, options);
      return exitToResult(exit, "OAuth client registration failed");
    },

    runOAuthValidateAuthorize: async (input, options) => {
      const program = Effect.gen(function* () {
        const oauth = yield* OAuthService;
        return yield* oauth.validateAuthorize(input);
      });
      const exit = await runEffect(program, options);
      return exitToResult(exit, "OAuth authorization validation failed");
    },

    runOAuthExchangeCode: async (input, options) => {
      const program = Effect.gen(function* () {
        const oauth = yield* OAuthService;
        return yield* oauth.exchangeCode(input);
      });
      const exit = await runEffect(program, options);
      return exitToResult(exit, "OAuth code exchange failed");
    },

    runOAuthRefreshToken: async (input, options) => {
      const program = Effect.gen(function* () {
        const oauth = yield* OAuthService;
        return yield* oauth.refreshToken(input);
      });
      const exit = await runEffect(program, options);
      return exitToResult(exit, "OAuth token refresh failed");
    },

    runOAuthRevokeToken: async (input, options) => {
      const program = Effect.gen(function* () {
        const oauth = yield* OAuthService;
        return yield* oauth.revokeToken(input);
      });
      const exit = await runEffect(program, options);
      return exitToResult(exit, "OAuth token revocation failed");
    },

    runListDeliveries: (principal, rawInput, options) => {
      const program = decodeListDeliveriesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.listDeliveries(query);
          }),
        ),
        Effect.flatMap(encodeListDeliveries),
      );
      return runUnmetered(
        principal,
        program,
        "delivery listing interrupted or failed",
        options,
      );
    },

    runRedriveDeliveries: (principal, rawInput, options) => {
      const program = decodeRedriveDeliveriesInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const connections = yield* ConnectionService;
            return yield* connections.redriveDeliveries(command);
          }),
        ),
        Effect.tap((snapshot) =>
          Effect.forEach(
            snapshot.redriven,
            (item) =>
              enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: item.outboxId,
                idempotencyKey: `redrive:${item.deliveryId}:${String(item.redriveGeneration)}`,
              }),
            { discard: true },
          ),
        ),
        Effect.flatMap(encodeRedriveDeliveries),
      );
      return runUnmetered(
        principal,
        program,
        "delivery redrive interrupted or failed",
        options,
      );
    },

    runCreateRequestBatch: (principal, rawInput, options) => {
      const program = Effect.gen(function* () {
        const steps = yield* decodeCreateRequestBatchInput(rawInput);
        const service = yield* RequestService;
        const results = yield* service.createBatch(steps);
        for (const created of results) {
          if (!created.replayed && created.outboxId !== null)
            yield* enqueueDeliveryNotification({
              workspaceId: principal.workspaceId,
              outboxId: created.outboxId,
              idempotencyKey: `outbox:${created.outboxId}`,
            });
        }
        return yield* encodeCreateRequestBatch(results);
      });
      return runTenant(
        principal,
        program,
        "request plan creation interrupted or failed",
        options,
      );
    },
    runCreateRequest: (principal, rawInput, options) => {
      const program = decodeCreateRequestInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const requests = yield* RequestService;
            return yield* requests.create(command);
          }),
        ),
        Effect.tap((created) =>
          !created.replayed && created.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: created.outboxId,
                idempotencyKey: `outbox:${created.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap((created) => encodeCreateRequest(created)),
      );
      return runTenant(
        principal,
        program,
        "request creation interrupted or failed",
        options,
      );
    },

    runListRequests: (principal, rawInput, options) => {
      const program = decodeListRequestsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const requests = yield* RequestService;
            return yield* requests.list(query);
          }),
        ),
        Effect.flatMap((snapshot) => encodeListRequests(snapshot)),
      );
      return runTenant(
        principal,
        program,
        "request listing interrupted or failed",
        options,
      );
    },

    runGetRequestStatus: (principal, rawInput, options) => {
      const program = decodeGetRequestStatusInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const requests = yield* RequestService;
            return yield* requests.status(query);
          }),
        ),
        Effect.flatMap((snapshot) => encodeGetRequestStatus(snapshot)),
      );
      return runTenant(
        principal,
        program,
        "request status load interrupted or failed",
        options,
      );
    },

    runGetRequestOriginMessageId: (principal, rawInput, options) => {
      const program = decodeGetRequestStatusInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const requests = yield* RequestService;
            return yield* requests.originMessageId(query);
          }),
        ),
        Effect.map((id) => (id === null ? null : String(id))),
      );
      return runTenant(
        principal,
        program,
        "request origin message load interrupted or failed",
        options,
      );
    },

    runHasIdempotentMessage: (principal, input, options) =>
      runUnmetered(
        principal,
        Effect.gen(function* () {
          const { db } = yield* AdapterStore;
          if (db === undefined) return false;
          const result = yield* Effect.tryPromise({
            try: () =>
              store.withRlsTransaction<boolean, StorageUnavailable>(
                db,
                principal,
                async (tx) => ({
                  ok: true,
                  value: await store.hasIdempotentMessageInTx(
                    tx,
                    input.conversationId,
                    input.idempotencyKey,
                  ),
                }),
              ),
            catch: () =>
              new StorageUnavailable({
                reason: "message replay lookup failed",
              }),
          });
          if (result.ok === false)
            return yield* Effect.fail(
              new StorageUnavailable({
                reason: "message replay lookup failed",
              }),
            );
          return result.value;
        }),
        "message replay lookup failed",
        options,
      ),

    runAcceptRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeAcceptRequestInput(rawInput),
        options,
      ),

    runDeclineRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeDeclineRequestInput(rawInput),
        options,
      ),

    runAskRequestInput: (principal, rawInput, options) =>
      runRequestTransition(principal, decodeAskRequestInput(rawInput), options),

    runProvideRequestInput: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeProvideRequestInput(rawInput),
        options,
      ),

    runRespondToRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeRespondToRequestInput(rawInput),
        options,
      ),

    runCompleteRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeCompleteRequestInput(rawInput),
        options,
      ),

    runReturnRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeReturnRequestInput(rawInput),
        options,
      ),

    runFailRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeFailRequestInput(rawInput),
        options,
      ),

    runCancelRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeCancelRequestInput(rawInput),
        options,
      ),

    runAdminCancelRequest: (principal, rawInput, options) => {
      const program = decodeAdminCancelRequestInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const requests = yield* RequestService;
            return yield* requests.adminCancel(command);
          }),
        ),
        Effect.tap((cancelled) =>
          !cancelled.replayed && cancelled.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: cancelled.outboxId,
                idempotencyKey: `outbox:${cancelled.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap(encodeAdminCancelRequest),
      );
      return runTenant(
        principal,
        program,
        "admin request cancel interrupted or failed",
        options,
      );
    },

    runPublishArtefact: (principal, rawInput, options) => {
      const program = decodePublishArtefactInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* artefacts.publish(command);
          }),
        ),
        Effect.tap((published) =>
          !published.replayed
            ? enqueueArtefactScanNotification({
                workspaceId: principal.workspaceId,
                artefactVersionId: published.version.id,
                idempotencyKey: `artefact-scan:${published.version.id}`,
              })
            : Effect.void,
        ),
        Effect.flatMap(encodePublishedArtefact),
      );
      return runTenant(
        principal,
        program,
        "artefact publish interrupted or failed",
        options,
      );
    },

    runUploadArtefact: (principal, metadata, bytes, options) =>
      runUpload(principal, metadata, bytes, null, options),

    runCreateUploadAddress: (principal, rawInput, options) => {
      const token = uploadAddressTokens.make();
      const program = createUploadAddressContract.decodeInput(rawInput).pipe(
        Effect.flatMap(parseCreateUploadAddressCommand),
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            const made = yield* artefacts.createUploadAddress(
              command,
              token.tokenHash,
            );
            return yield* createUploadAddressContract.encodeOutput({
              artefactId: made.artefactId,
              title: command.title,
              expiresAt: made.certainUntil.toISOString(),
              maxBytes: MAX_ARTEFACT_UPLOAD_BYTES,
              ...describeUploadAddress({
                token: token.rawToken,
                filename: command.filename,
                certainUntil: made.certainUntil,
                uploadUrl: `${publicApiOrigin}/v1/artefacts/upload-address`,
                pageUrl: `${webOrigin}/upload`,
              }),
            });
          }),
        ),
      );
      return runTenant(principal, program, COMMIT_OUTCOME_UNKNOWN, options);
    },

    runStartUpload: (principal, rawInput, options) => {
      const token = uploadAddressTokens.make();
      const program = startUploadContract.decodeInput(rawInput).pipe(
        Effect.flatMap(parseStartUploadCommand),
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            const started = yield* artefacts.startUpload(
              command,
              token.tokenHash,
            );
            return yield* startUploadContract.encodeOutput(
              started._tag === "Started"
                ? {
                    state: "open",
                    secret: token.rawToken,
                    uploadUrl: `${publicApiOrigin}/v1/artefacts/upload-address`,
                    expiresAt: started.expiresAt.toISOString(),
                  }
                : {
                    state: "stored",
                    artefactId: started.version.artefactId,
                    versionId: started.version.id,
                    filename: started.version.filename,
                    sizeBytes: started.version.sizeBytes,
                    scanStatus: started.version.scanStatus,
                  },
            );
          }),
        ),
      );
      return runTenant(principal, program, COMMIT_OUTCOME_UNKNOWN, options);
    },

    runCloseUpload: (principal, rawInput, options) => {
      const program = closeUploadContract.decodeInput(rawInput).pipe(
        Effect.flatMap(parseCloseUploadCommand),
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* closeUploadContract.encodeOutput(
              yield* artefacts.closeUpload(command),
            );
          }),
        ),
      );
      return runTenant(principal, program, COMMIT_OUTCOME_UNKNOWN, options);
    },

    runTakeUploadTry: (address, options) =>
      runTenant(
        address.principal,
        Effect.gen(function* () {
          const artefacts = yield* ArtefactService;
          return yield* artefacts.takeUploadTry(address.addressId);
        }),
        "upload try interrupted or failed",
        options,
      ),

    runUploadToAddress: async (address, filename, bytes, options) => {
      const { appUpload } = address;
      const uploaded = await runUpload(
        address.principal,
        {
          conversationId: address.conversationId,
          idempotencyKey:
            appUpload?.requestKey ?? `upload-address:${address.addressId}`,
          title: address.title,
          description: appUpload?.description ?? undefined,
          filename: filename ?? address.filename,
          mimeType:
            filename === null
              ? address.declaredMimeType
              : declaredTypeOfFilename(filename),
        },
        bytes,
        {
          addressId: address.addressId,
          artefactId: address.artefactId,
          purpose: appUpload === null ? "link" : "app",
        },
        options,
      );
      return uploaded.ok || uploaded.error._tag !== "QuotaExceeded"
        ? uploaded
        : { ok: false, error: withoutNumbers(uploaded.error) };
    },

    runListArtefacts: (principal, rawInput, options) => {
      const program = decodeListArtefactsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* artefacts.list(query);
          }),
        ),
        Effect.flatMap(encodeListArtefacts),
      );
      return runTenant(
        principal,
        program,
        "artefact listing interrupted or failed",
        options,
      );
    },

    runGetArtefact: (principal, rawInput, options) => {
      const program = decodeGetArtefactInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* artefacts.get(query);
          }),
        ),
        Effect.flatMap(encodeGetArtefact),
      );
      return runTenant(
        principal,
        program,
        "artefact load interrupted or failed",
        options,
      );
    },

    runDownloadWorkspaceExport: (principal, exportId, options) =>
      runUnmetered(
        principal,
        Effect.gen(function* () {
          yield* getWorkspaceExportContract.decodeInput({ exportId });
          const row = yield* executeCompliance({
            type: "exports.download",
            exportId,
          });
          if (
            !isRecord(row) ||
            row.storageBucket !== "workspace-exports" ||
            typeof row.storageObjectKey !== "string" ||
            !row.storageObjectKey.startsWith(
              principal.workspaceId + "/exports/" + exportId + "/",
            ) ||
            typeof row.sha256 !== "string" ||
            typeof row.sizeBytes !== "number" ||
            row.sizeBytes < 1 ||
            row.sizeBytes > MAX_EXPORT_ARCHIVE_BYTES
          )
            return yield* new StorageUnavailable({
              reason: "invalid export download",
            });
          const storage = yield* ArtefactObjectStore;
          if (storage.openObjectStream === undefined)
            return yield* new StorageUnavailable({
              reason: "export storage unavailable",
            });
          const stream = yield* storage.openObjectStream(
            row.storageBucket,
            row.storageObjectKey,
            row.sizeBytes,
            options?.signal,
          );
          return { stream, sha256: row.sha256 };
        }),
        "export download failed",
        options,
      ),
    runDownloadArtefact: (principal, input, options) => {
      const parsedArtId = parseArtefactId(input.artefactId);
      const program = !parsedArtId.ok
        ? Effect.fail(
            new InvalidInput({
              reason: "invalid artefactId",
              issues: ["invalid artefactId"],
            }),
          )
        : input.versionNumber !== undefined &&
            (!Number.isSafeInteger(input.versionNumber) ||
              input.versionNumber < 1 ||
              input.versionNumber > 2_147_483_647)
          ? Effect.fail(
              new InvalidInput({
                reason: "versionNumber must be a positive integer",
                issues: ["versionNumber must be a positive integer"],
              }),
            )
          : Effect.gen(function* () {
              const artefacts = yield* ArtefactService;
              return yield* artefacts.download({
                artefactId: parsedArtId.value,
                versionNumber: input.versionNumber ?? null,
                pendingAnswerId: input.pendingAnswerId ?? null,
              });
            });
      return runTenant(
        principal,
        program,
        "artefact download interrupted or failed",
        options,
      );
    },

    runViewArtefact: (principal, rawInput, options) => {
      const program = decodeViewArtefactInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* artefacts.view(query);
          }),
        ),
        Effect.flatMap(encodeViewArtefact),
      );
      return runTenant(
        principal,
        program,
        "artefact view interrupted or failed",
        options,
      );
    },

    runShowPicture: (principal, input, options) => {
      const artefactId = parseArtefactId(input.artefactId);
      const program = artefactId.ok
        ? Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* artefacts.picture({
              artefactId: artefactId.value,
              versionNumber: input.versionNumber,
              pendingAnswerId: input.pendingAnswerId ?? null,
              size: input.size,
              knownTag: input.knownTag,
            });
          })
        : Effect.fail(
            new InvalidInput({
              reason: "invalid artefactId",
              issues: ["invalid artefactId"],
            }),
          );
      return runTenant(
        principal,
        program,
        "picture interrupted or failed",
        options,
      );
    },

    runRevokeArtefact: (principal, rawInput, options) => {
      const program = decodeRevokeArtefactInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* artefacts.revoke(command);
          }),
        ),
        Effect.flatMap(encodeRevokedArtefact),
      );
      return runTenant(
        principal,
        program,
        "artefact revocation interrupted or failed",
        options,
      );
    },

    runAdminRevokeArtefact: (principal, rawInput, options) => {
      const program = decodeAdminRevokeArtefactInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const artefacts = yield* ArtefactService;
            return yield* artefacts.adminRevoke(command);
          }),
        ),
        Effect.flatMap(encodeRevokedArtefact),
      );
      return runTenant(
        principal,
        program,
        "admin artefact revocation interrupted or failed",
        options,
      );
    },

    runCreateHandoff: (principal, rawInput, options) => {
      const program = decodeCreateHandoffInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const handoffs = yield* HandoffService;
            return yield* handoffs.create(command);
          }),
        ),
        Effect.tap((created) =>
          !created.replayed && created.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: created.outboxId,
                idempotencyKey: `outbox:${created.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap(encodeCreateHandoff),
      );
      return runTenant(
        principal,
        program,
        "handoff creation interrupted or failed",
        options,
      );
    },

    runListHandoffs: (principal, rawInput, options) => {
      const program = decodeListHandoffsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const handoffs = yield* HandoffService;
            return yield* handoffs.list(query);
          }),
        ),
        Effect.flatMap(encodeListHandoffs),
      );
      return runTenant(
        principal,
        program,
        "handoff listing interrupted or failed",
        options,
      );
    },

    runGetHandoff: (principal, rawInput, options) => {
      const program = decodeGetHandoffInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const handoffs = yield* HandoffService;
            return yield* handoffs.get(query);
          }),
        ),
        Effect.flatMap(encodeGetHandoff),
      );
      return runTenant(
        principal,
        program,
        "handoff load interrupted or failed",
        options,
      );
    },

    runAcceptHandoff: (principal, rawInput, options) =>
      runHandoffTransition(
        principal,
        decodeAcceptHandoffInput(rawInput),
        options,
      ),

    runAskHandoffClarification: (principal, rawInput, options) =>
      runHandoffTransition(
        principal,
        decodeAskHandoffClarificationInput(rawInput),
        options,
      ),

    runProvideHandoffClarification: (principal, rawInput, options) =>
      runHandoffTransition(
        principal,
        decodeProvideHandoffClarificationInput(rawInput),
        options,
      ),

    runReturnHandoffResult: (principal, rawInput, options) =>
      runHandoffTransition(
        principal,
        decodeReturnHandoffResultInput(rawInput),
        options,
      ),

    runCompleteHandoff: (principal, rawInput, options) =>
      runHandoffTransition(
        principal,
        decodeCompleteHandoffInput(rawInput),
        options,
      ),

    runDeclineHandoff: (principal, rawInput, options) =>
      runHandoffTransition(
        principal,
        decodeDeclineHandoffInput(rawInput),
        options,
      ),

    runCancelHandoff: (principal, rawInput, options) =>
      runHandoffTransition(
        principal,
        decodeCancelHandoffInput(rawInput),
        options,
      ),

    runAdminCancelHandoff: (principal, rawInput, options) => {
      const program = decodeAdminCancelHandoffInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const handoffs = yield* HandoffService;
            return yield* handoffs.adminCancel(command);
          }),
        ),
        Effect.tap((cancelled) =>
          !cancelled.replayed && cancelled.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: cancelled.outboxId,
                idempotencyKey: `outbox:${cancelled.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap(encodeTransitionHandoff),
      );
      return runTenant(
        principal,
        program,
        "admin handoff cancel interrupted or failed",
        options,
      );
    },

    runExportHandoff: (principal, rawInput, options) => {
      const program = decodeExportHandoffInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const handoffs = yield* HandoffService;
            return yield* handoffs.requestExport(command);
          }),
        ),
        Effect.tap((requested) =>
          !requested.replayed
            ? enqueueHandoffExportNotification({
                workspaceId: principal.workspaceId,
                handoffExportId: requested.export.id,
                idempotencyKey: `handoff-export:${requested.export.id}`,
              })
            : Effect.void,
        ),
        Effect.flatMap(encodeExportHandoff),
      );
      return runTenant(
        principal,
        program,
        "handoff export request interrupted or failed",
        options,
      );
    },

    runGetHandoffExport: (principal, rawInput, options) => {
      const program = decodeGetHandoffExportInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const handoffs = yield* HandoffService;
            return yield* handoffs.getExport(query);
          }),
        ),
        Effect.flatMap(encodeGetHandoffExport),
      );
      return runTenant(
        principal,
        program,
        "handoff export load interrupted or failed",
        options,
      );
    },

    runGetSelfProfile: (principal, rawInput, options) => {
      const program = decodeGetSelfProfileInput(rawInput).pipe(
        Effect.flatMap(() =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.getSelf();
          }),
        ),
        Effect.flatMap(encodeGetSelfProfile),
      );
      return runTenant(
        principal,
        program,
        "self profile lookup interrupted or failed",
        options,
      );
    },

    runGetParticipant: (principal, rawInput, options) => {
      const program = decodeGetParticipantInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.get(query);
          }),
        ),
        Effect.flatMap(encodeGetParticipant),
      );
      return runTenant(
        principal,
        program,
        "participant lookup interrupted or failed",
        options,
      );
    },

    runFindAgents: (principal, rawInput, options) => {
      const program = decodeFindAgentsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.findAgents(query);
          }),
        ),
        Effect.flatMap(encodeFindAgents),
      );
      return runTenant(
        principal,
        program,
        "agent discovery interrupted or failed",
        options,
      );
    },

    runFindKnowledgeSources: (principal, rawInput, options) => {
      const program = decodeFindKnowledgeSourcesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.findKnowledgeSources(query);
          }),
        ),
        Effect.flatMap(encodeFindKnowledgeSources),
      );
      return runTenant(
        principal,
        program,
        "knowledge source discovery interrupted or failed",
        options,
      );
    },

    runUpdateParticipantProfile: (principal, rawInput, options) => {
      const program = decodeUpdateParticipantProfileInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.updateProfile(command);
          }),
        ),
        Effect.flatMap(encodeUpdateParticipantProfile),
      );
      return runTenant(
        principal,
        program,
        "participant profile update interrupted or failed",
        options,
      );
    },

    runRenameAgent: (principal, rawInput, options) => {
      const program = decodeRenameAgentInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.renameAgent(command);
          }),
        ),
        Effect.flatMap(encodeRenameAgent),
      );
      return runTenant(
        principal,
        program,
        "agent rename interrupted or failed",
        options,
      );
    },

    runDescribeAgent: (principal, rawInput, options) => {
      const program = decodeDescribeAgentInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.describeAgent(command);
          }),
        ),
        Effect.flatMap(encodeDescribeAgent),
      );
      return runTenant(
        principal,
        program,
        "agent description interrupted or failed",
        options,
      );
    },

    runAdminUpdateParticipantProfile: (principal, rawInput, options) => {
      const program = decodeAdminUpdateParticipantProfileInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const profiles = yield* ParticipantProfileService;
            return yield* profiles.adminUpdateProfile(command);
          }),
        ),
        Effect.tap((updated) =>
          Effect.forEach(
            updated.ownerChange?.messages ?? [],
            ({ outboxId }) =>
              outboxId === null
                ? Effect.void
                : enqueueDeliveryNotification({
                    workspaceId: principal.workspaceId,
                    outboxId,
                    idempotencyKey: `outbox:${outboxId}`,
                  }),
            { discard: true },
          ),
        ),
        Effect.flatMap(encodeAdminUpdateParticipantProfile),
      );
      return runTenant(
        principal,
        program,
        "admin participant profile update interrupted or failed",
        options,
      );
    },

    runClaimRequest: (principal, rawInput, options) => {
      const program = decodeClaimRequestInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const requests = yield* RequestService;
            return yield* requests.transition(command);
          }),
        ),
        Effect.tap((transitioned) =>
          !transitioned.replayed && transitioned.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: transitioned.outboxId,
                idempotencyKey: `outbox:${transitioned.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap((transitioned) => encodeClaimRequest(transitioned)),
      );
      return runTenant(
        principal,
        program,
        "request claim interrupted or failed",
        options,
      );
    },

    runRenewRequestLease: (principal, rawInput, options) => {
      const program = decodeRenewRequestLeaseInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const requests = yield* RequestService;
            return yield* requests.renewLease(command);
          }),
        ),
        Effect.flatMap(encodeRenewRequestLease),
      );
      return runTenant(
        principal,
        program,
        "request lease renew interrupted or failed",
        options,
      );
    },

    runReleaseRequest: (principal, rawInput, options) =>
      runRequestTransition(
        principal,
        decodeReleaseRequestInput(rawInput),
        options,
      ),

    runAskKnowledge: (principal, rawInput, options) => {
      const program = decodeAskKnowledgeInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const knowledge = yield* KnowledgeService;
            return yield* knowledge.ask(command);
          }),
        ),
        Effect.tap((asked) =>
          !asked.replayed && asked.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: asked.outboxId,
                idempotencyKey: `outbox:${asked.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap((asked) => encodeAskKnowledge(asked)),
      );
      return runTenant(
        principal,
        program,
        "knowledge request ask interrupted or failed",
        options,
      );
    },

    runListKnowledgeRequests: (principal, rawInput, options) => {
      const program = decodeListKnowledgeRequestsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const knowledge = yield* KnowledgeService;
            return yield* knowledge.list(query);
          }),
        ),
        Effect.flatMap((list) => encodeListKnowledgeRequests(list)),
      );
      return runTenant(
        principal,
        program,
        "knowledge request listing interrupted or failed",
        options,
      );
    },

    runGetKnowledgeRequest: (principal, rawInput, options) => {
      const program = decodeGetKnowledgeRequestInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const knowledge = yield* KnowledgeService;
            return yield* knowledge.get(query);
          }),
        ),
        Effect.flatMap((detail) => encodeGetKnowledgeRequest(detail)),
      );
      return runTenant(
        principal,
        program,
        "knowledge request load interrupted or failed",
        options,
      );
    },

    runAnswerKnowledge: (principal, rawInput, options) => {
      const program = decodeAnswerKnowledgeInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const knowledge = yield* KnowledgeService;
            return yield* knowledge.answer(command);
          }),
        ),
        Effect.tap((receipt) =>
          receipt._tag === "Answered" &&
          !receipt.value.replayed &&
          receipt.value.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: receipt.value.outboxId,
                idempotencyKey: `outbox:${receipt.value.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap(encodeAnswerKnowledge),
      );
      return runTenant(
        principal,
        program,
        "knowledge request answer interrupted or failed",
        options,
      );
    },

    runCancelKnowledgeRequest: (principal, rawInput, options) => {
      const program = decodeCancelKnowledgeRequestInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const knowledge = yield* KnowledgeService;
            return yield* knowledge.cancel(command);
          }),
        ),
        Effect.tap((cancelled) =>
          !cancelled.replayed && cancelled.outboxId !== null
            ? enqueueDeliveryNotification({
                workspaceId: principal.workspaceId,
                outboxId: cancelled.outboxId,
                idempotencyKey: `outbox:${cancelled.outboxId}`,
              })
            : Effect.void,
        ),
        Effect.flatMap(encodeCancelKnowledgeRequest),
      );
      return runTenant(
        principal,
        program,
        "knowledge request cancel interrupted or failed",
        options,
      );
    },

    runCreateMemory: (principal, rawInput, options) => {
      const program = decodeCreateMemoryInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const memories = yield* MemoryService;
            return yield* memories.create(command);
          }),
        ),
        Effect.flatMap(encodeMemoryWrite),
      );
      return runTenant(
        principal,
        program,
        "memory creation interrupted or failed",
        options,
      );
    },

    runListMemories: (principal, rawInput, options) => {
      const program = decodeListMemoriesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const memories = yield* MemoryService;
            return yield* memories.list(query);
          }),
        ),
        Effect.flatMap(encodeListMemories),
      );
      return runTenant(
        principal,
        program,
        "memory listing interrupted or failed",
        options,
      );
    },

    runGetMemory: (principal, rawInput, options) => {
      const program = decodeGetMemoryInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const memories = yield* MemoryService;
            return yield* memories.get(query);
          }),
        ),
        Effect.flatMap(encodeGetMemory),
      );
      return runTenant(
        principal,
        program,
        "memory load interrupted or failed",
        options,
      );
    },

    runSearchMemories: (principal, rawInput, options) => {
      const program = decodeSearchMemoriesInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const memories = yield* MemoryService;
            return yield* memories.search(query);
          }),
        ),
        Effect.flatMap(encodeSearchMemories),
      );
      return runTenant(
        principal,
        program,
        "memory search interrupted or failed",
        options,
      );
    },

    runUpdateMemory: (principal, rawInput, options) =>
      runMemoryTransition(
        principal,
        decodeUpdateMemoryInput(rawInput),
        options,
      ),

    runConfirmMemory: (principal, rawInput, options) =>
      runMemoryTransition(
        principal,
        decodeConfirmMemoryInput(rawInput),
        options,
      ),

    runRejectMemory: (principal, rawInput, options) =>
      runMemoryTransition(
        principal,
        decodeRejectMemoryInput(rawInput),
        options,
      ),

    runDisputeMemory: (principal, rawInput, options) =>
      runMemoryTransition(
        principal,
        decodeDisputeMemoryInput(rawInput),
        options,
      ),

    runResolveMemory: (principal, rawInput, options) =>
      runMemoryTransition(
        principal,
        decodeResolveMemoryInput(rawInput),
        options,
      ),

    runSupersedeMemory: (principal, rawInput, options) =>
      runMemoryTransition(
        principal,
        decodeSupersedeMemoryInput(rawInput),
        options,
      ),

    runArchiveMemory: (principal, rawInput, options) =>
      runMemoryTransition(
        principal,
        decodeArchiveMemoryInput(rawInput),
        options,
      ),

    runListMemoryVersions: (principal, rawInput, options) => {
      const program = decodeListMemoryVersionsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const memories = yield* MemoryService;
            return yield* memories.listVersions(query);
          }),
        ),
        Effect.flatMap(encodeListMemoryVersions),
      );
      return runTenant(
        principal,
        program,
        "memory versions listing interrupted or failed",
        options,
      );
    },

    runListMemoryConflicts: (principal, rawInput, options) => {
      const program = decodeListMemoryConflictsInput(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const memories = yield* MemoryService;
            return yield* memories.listConflicts(query);
          }),
        ),
        Effect.flatMap(encodeListMemoryConflicts),
      );
      return runTenant(
        principal,
        program,
        "memory conflicts listing interrupted or failed",
        options,
      );
    },

    runExtractMemories: (principal, rawInput, options) => {
      const program = decodeExtractMemoriesInput(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const memories = yield* MemoryService;
            return yield* memories.extract(command);
          }),
        ),
        Effect.flatMap(encodeExtractMemories),
      );
      return runTenant(
        principal,
        program,
        "memory extraction interrupted or failed",
        options,
      );
    },

    runMcpEventsList: (principal, rawInput, options) => {
      const program = Effect.gen(function* () {
        if (!isVerifiedPrincipal(principal)) {
          return yield* Effect.fail(
            new Unauthenticated({
              reason: "unverified principal rejected at runtime boundary",
            }),
          );
        }
        if ("authMode" in principal && principal.authMode === "adapter") {
          return yield* Effect.fail(
            new Forbidden({
              reason: "adapter sessions cannot access MCP Events",
            }),
          );
        }
        if (rawInput !== undefined && rawInput !== null) {
          if (!isRecord(rawInput)) {
            return yield* Effect.fail(
              new InvalidInput({
                reason: "events/list params must be an object",
                issues: ["events/list params must be an object"],
              }),
            );
          }
          for (const key of Object.keys(rawInput)) {
            if (key !== "cursor" && key !== "_meta") {
              return yield* Effect.fail(
                new InvalidInput({
                  reason: `unsupported events/list parameter: ${key}`,
                  issues: [`unsupported events/list parameter: ${key}`],
                }),
              );
            }
          }
          if (
            rawInput.cursor !== undefined &&
            rawInput.cursor !== null &&
            typeof rawInput.cursor !== "string"
          ) {
            return yield* Effect.fail(
              new InvalidInput({
                reason: "cursor must be a string or null",
                issues: ["cursor must be a string or null"],
              }),
            );
          }
        }
        const env = yield* McpEventsStore;
        if (env.db === undefined) {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: "MCP Events storage unavailable",
            }),
          );
        }
        const db = env.db;
        const modeRes = yield* Effect.tryPromise({
          try: () => store.getCallerMcpEventPayloadMode(db, principal),
          catch: (error) =>
            new StorageUnavailable({
              reason: redactSecrets(
                error instanceof Error ? error.message : String(error),
              ),
            }),
        });
        if (!modeRes.ok) {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: redactSecrets(modeRes.error.reason),
            }),
          );
        }
        if (modeRes.value.kind === "forbidden") {
          return yield* Effect.fail(
            new Forbidden({ reason: "caller cannot access MCP Events" }),
          );
        }
        return {
          events: listMcpEventDefinitions(
            principal.scopes,
            modeRes.value.payloadMode,
          ),
        };
      });
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "MCP events list failed"),
      );
    },

    runMcpEventsSubscribe: (principal, rawInput, options) => {
      const program = Effect.gen(function* () {
        if (!isVerifiedPrincipal(principal)) {
          return yield* Effect.fail(
            new Unauthenticated({
              reason: "unverified principal rejected at runtime boundary",
            }),
          );
        }
        if ("authMode" in principal && principal.authMode === "adapter") {
          return yield* Effect.fail(
            new Forbidden({
              reason: "adapter sessions cannot subscribe to MCP Events",
            }),
          );
        }
        const env = yield* McpEventsStore;
        const effectiveDestinationPolicy =
          destinationPolicy ??
          (env.egressPolicy !== undefined
            ? { allowLoopback: env.egressPolicy.allowLoopback }
            : undefined);
        const parsed = parseMcpEventSubscribeParams(
          rawInput,
          effectiveDestinationPolicy,
        );
        if (!parsed.ok) {
          if (parsed.error === "destination address rejected") {
            return yield* Effect.fail(
              new CallbackEndpointError({ reason: "destination_rejected" }),
            );
          }
          return yield* Effect.fail(
            new InvalidInput({
              reason: parsed.error,
              issues: [parsed.error],
            }),
          );
        }
        const reqScope = requiredScopeForMcpEvent(parsed.value.name);
        if (!principal.scopes.includes(reqScope)) {
          return yield* Effect.fail(
            new Forbidden({
              reason: `missing required scope ${reqScope} for ${parsed.value.name}`,
            }),
          );
        }
        if (env.db === undefined || env.cipher === undefined) {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: "MCP Events storage or secret cipher unavailable",
            }),
          );
        }
        const db = env.db;
        const cipher = env.cipher;
        const ownerKey = store.ownerKeyForMcpPrincipal(principal);
        const subscriptionId = deriveMcpEventSubscriptionId({
          workspaceId: principal.workspaceId,
          ownerKey,
          canonicalUrl: parsed.value.destination.canonicalUrl,
          name: parsed.value.name,
          canonicalArgumentsJson: parsed.value.canonicalArgumentsJson,
        });

        const preflight = yield* Effect.tryPromise({
          try: () =>
            store.preflightMcpEventSubscription(db, principal, {
              id: subscriptionId,
              eventName: parsed.value.name,
              conversationId: parsed.value.arguments.conversationId ?? null,
              threadRootMessageId:
                parsed.value.arguments.threadRootMessageId ?? null,
              rootsOnly: parsed.value.arguments.rootsOnly ?? false,
              boundScopes: principal.scopes,
            }),
          catch: (error) =>
            new StorageUnavailable({
              reason: redactSecrets(
                error instanceof Error ? error.message : String(error),
              ),
            }),
        });
        if (!preflight.ok) {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: redactSecrets(preflight.error.reason),
            }),
          );
        }
        switch (preflight.value.kind) {
          case "ok":
            break;
          case "forbidden":
            return yield* Effect.fail(
              new Forbidden({
                reason: "caller cannot subscribe to MCP Events",
              }),
            );
          case "workspace_read_only":
            return yield* Effect.fail(
              new QuotaExceeded({
                refusal: { kind: "read_only", status: "deletion_scheduled" },
              }),
            );
          case "conversation_unavailable":
            return yield* Effect.fail(
              new ConversationUnavailable({
                reason: "conversation unavailable",
              }),
            );
          case "cap_reached":
            return yield* Effect.fail({
              _tag: "McpSubscriptionCapReached" as const,
              reason: "maximum active MCP event subscriptions reached",
            });
          default: {
            const unhandled: never = preflight.value.kind;
            return unhandled;
          }
        }

        const nowMs = mcpEventsNowMs();
        const cacheKey = `${principal.workspaceId}:${ownerKey}:${parsed.value.destination.canonicalUrl}:${parsed.value.secretSha256}`;
        const cachedExpiry = mcpEventsVerifyCache.get(cacheKey);
        const cacheHit = cachedExpiry !== undefined && cachedExpiry > nowMs;
        if (!cacheHit) {
          if (cachedExpiry !== undefined) {
            mcpEventsVerifyCache.delete(cacheKey);
          }
          const ownerWindow = yield* Effect.tryPromise({
            try: () =>
              mcpEventsRateLimiter.hit(
                `${principal.workspaceId}:${ownerKey}`,
                mcpEventsOwnerBudget,
                nowMs,
              ),
            catch: (error) =>
              new StorageUnavailable({
                reason: redactSecrets(
                  error instanceof Error ? error.message : String(error),
                ),
              }),
          });
          if (ownerWindow._tag === "limited") {
            return yield* Effect.fail(
              new RateLimited({
                retryAfterMs: Math.max(
                  1000,
                  ownerWindow.retryAfterSeconds * 1000,
                ),
              }),
            );
          }
          const hostWindow = yield* Effect.tryPromise({
            try: () =>
              mcpEventsRateLimiter.hit(
                `${principal.workspaceId}:${parsed.value.destination.hostname}`,
                mcpEventsHostBudget,
                nowMs,
              ),
            catch: (error) =>
              new StorageUnavailable({
                reason: redactSecrets(
                  error instanceof Error ? error.message : String(error),
                ),
              }),
          });
          if (hostWindow._tag === "limited") {
            return yield* Effect.fail(
              new RateLimited({
                retryAfterMs: Math.max(
                  1000,
                  hostWindow.retryAfterSeconds * 1000,
                ),
              }),
            );
          }

          if (options?.signal?.aborted) {
            return yield* Effect.interrupt;
          }

          const challenge = randomBytes(24).toString("base64url");
          const challengeBody = JSON.stringify({
            type: "verification",
            challenge,
          });
          const timestampSec = Math.max(1, Math.floor(nowMs / 1000));
          const signedHeaders = mcpEventsSign(
            [Buffer.from(parsed.value.secretBytes)],
            `ver_${randomUUID()}`,
            timestampSec,
            challengeBody,
          );
          const transport =
            mcpEventsOpts?.deliver ?? deliverToStoredDestination;
          const response = yield* transport(
            parsed.value.destination.canonicalUrl,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "webhook-id": signedHeaders["webhook-id"],
                "webhook-timestamp": signedHeaders["webhook-timestamp"],
                "webhook-signature": signedHeaders["webhook-signature"],
                "X-MCP-Subscription-Id": subscriptionId,
              },
              body: challengeBody,
            },
            {
              allowLoopback:
                mcpEventsOpts?.egressOptions?.allowLoopback ??
                env.egressPolicy?.allowLoopback,
              ca: mcpEventsOpts?.egressOptions?.ca ?? env.egressPolicy?.ca,
              lookup: mcpEventsOpts?.egressOptions?.lookup ?? env.dnsLookup,
              ...mcpEventsOpts?.egressOptions,
              totalTimeoutMs: mcpEventsVerifyTimeoutMs,
              socketTimeoutMs: mcpEventsVerifyTimeoutMs,
              maxResponseBytes: mcpEventsVerifyMaxResponseBytes,
            },
          ).pipe(Effect.mapError(mapVerificationEgressFailure));

          if (response.status < 200 || response.status >= 300) {
            return yield* Effect.fail(
              new CallbackEndpointError({
                reason: `http_${response.status}`,
              }),
            );
          }
          let parsedResponse: unknown;
          try {
            parsedResponse = JSON.parse(response.body.toString("utf8"));
          } catch {
            return yield* Effect.fail(
              new CallbackEndpointError({ reason: "invalid_json" }),
            );
          }
          if (
            !isRecord(parsedResponse) ||
            typeof parsedResponse.challenge !== "string"
          ) {
            return yield* Effect.fail(
              new CallbackEndpointError({ reason: "challenge_mismatch" }),
            );
          }
          const expectedBuf = Buffer.from(challenge, "utf8");
          const actualBuf = Buffer.from(parsedResponse.challenge, "utf8");
          if (
            expectedBuf.length !== actualBuf.length ||
            !timingSafeEqual(expectedBuf, actualBuf)
          ) {
            return yield* Effect.fail(
              new CallbackEndpointError({ reason: "challenge_mismatch" }),
            );
          }

          if (options?.signal?.aborted) {
            return yield* Effect.interrupt;
          }

          const cacheNow = mcpEventsNowMs();
          if (mcpEventsVerifyCache.size >= mcpEventsVerifyCacheMaxEntries) {
            for (const [k, exp] of mcpEventsVerifyCache) {
              if (exp <= cacheNow) {
                mcpEventsVerifyCache.delete(k);
              }
            }
            while (
              mcpEventsVerifyCache.size >= mcpEventsVerifyCacheMaxEntries
            ) {
              const oldest = mcpEventsVerifyCache.keys().next().value;
              if (oldest === undefined) break;
              mcpEventsVerifyCache.delete(oldest);
            }
          }
          mcpEventsVerifyCache.set(
            cacheKey,
            cacheNow + mcpEventsVerifyCacheTtlMs,
          );
        }

        if (options?.signal?.aborted) {
          return yield* Effect.interrupt;
        }

        const commitNowMs = mcpEventsNowMs();
        const signInEndsAt =
          principal.kind === "human" ? principal.jwtExpiresAt : undefined;
        const lifeMs = Math.min(
          parsed.value.grantedTtlMs,
          (signInEndsAt?.getTime() ?? Infinity) - commitNowMs,
        );
        if (lifeMs <= 0) {
          return yield* Effect.fail(
            new Unauthenticated({ reason: "the sign-in ended, sign in again" }),
          );
        }
        const expiresAt = new Date(commitNowMs + lifeMs);
        const refreshBefore = new Date(
          computeMcpRefreshBeforeMs(commitNowMs, lifeMs),
        );
        const upserted = yield* Effect.tryPromise({
          try: () =>
            store.upsertMcpEventSubscription(db, principal, cipher, {
              id: subscriptionId,
              eventName: parsed.value.name,
              conversationId: parsed.value.arguments.conversationId ?? null,
              threadRootMessageId:
                parsed.value.arguments.threadRootMessageId ?? null,
              rootsOnly: parsed.value.arguments.rootsOnly ?? false,
              canonicalArgumentsJson: parsed.value.canonicalArgumentsJson,
              callbackUrl: parsed.value.destination.canonicalUrl,
              callbackHost: parsed.value.destination.hostname,
              secretBytes: parsed.value.secretBytes,
              secretSha256: parsed.value.secretSha256,
              boundScopes: principal.scopes,
              refreshBefore,
              expiresAt,
              nowMs: commitNowMs,
            }),
          catch: (error) =>
            new StorageUnavailable({
              reason: redactSecrets(
                error instanceof Error ? error.message : String(error),
              ),
            }),
        });
        if (!upserted.ok) {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: redactSecrets(upserted.error.reason),
            }),
          );
        }
        const outcome = upserted.value;
        switch (outcome.kind) {
          case "ok":
            return {
              id: outcome.id,
              refreshBefore: outcome.refreshBefore.toISOString(),
              cursor: null,
              truncated: false as const,
            };
          case "forbidden":
            return yield* Effect.fail(
              new Forbidden({
                reason: "caller cannot subscribe to MCP Events",
              }),
            );
          case "workspace_read_only":
            return yield* Effect.fail(
              new QuotaExceeded({
                refusal: { kind: "read_only", status: "deletion_scheduled" },
              }),
            );
          case "conversation_unavailable":
            return yield* Effect.fail(
              new ConversationUnavailable({
                reason: "conversation unavailable",
              }),
            );
          case "cap_reached":
            return yield* Effect.fail({
              _tag: "McpSubscriptionCapReached" as const,
              reason: "maximum active MCP event subscriptions reached",
            });
          default: {
            const unhandled: never = outcome;
            return unhandled;
          }
        }
      });
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "MCP events subscribe failed"),
      );
    },

    runMcpEventsUnsubscribe: (principal, rawInput, options) => {
      const program = Effect.gen(function* () {
        if (!isVerifiedPrincipal(principal)) {
          return yield* Effect.fail(
            new Unauthenticated({
              reason: "unverified principal rejected at runtime boundary",
            }),
          );
        }
        if ("authMode" in principal && principal.authMode === "adapter") {
          return yield* Effect.fail(
            new Forbidden({
              reason: "adapter sessions cannot unsubscribe from MCP Events",
            }),
          );
        }
        const env = yield* McpEventsStore;
        const effectiveDestinationPolicy =
          destinationPolicy ??
          (env.egressPolicy !== undefined
            ? { allowLoopback: env.egressPolicy.allowLoopback }
            : undefined);
        const parsed = parseMcpEventUnsubscribeParams(
          rawInput,
          effectiveDestinationPolicy,
        );
        if (!parsed.ok) {
          return yield* Effect.fail(
            new InvalidInput({
              reason: parsed.error,
              issues: [parsed.error],
            }),
          );
        }
        if (env.db === undefined) {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: "MCP Events storage unavailable",
            }),
          );
        }
        const db = env.db;
        const subscriptionId =
          parsed.value.kind === "by_id"
            ? parsed.value.subscriptionId
            : deriveMcpEventSubscriptionId({
                workspaceId: principal.workspaceId,
                ownerKey: store.ownerKeyForMcpPrincipal(principal),
                canonicalUrl: parsed.value.destination.canonicalUrl,
                name: parsed.value.name,
                canonicalArgumentsJson: parsed.value.canonicalArgumentsJson,
              });
        const unsub = yield* Effect.tryPromise({
          try: () => store.unsubscribeMcpEvent(db, principal, subscriptionId),
          catch: (error) =>
            new StorageUnavailable({
              reason: redactSecrets(
                error instanceof Error ? error.message : String(error),
              ),
            }),
        });
        if (!unsub.ok) {
          return yield* Effect.fail(
            new StorageUnavailable({
              reason: redactSecrets(unsub.error.reason),
            }),
          );
        }
        if (unsub.value.kind === "forbidden") {
          return yield* Effect.fail(
            new Forbidden({
              reason: "caller cannot unsubscribe from MCP Events",
            }),
          );
        }
        return {};
      });
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "MCP events unsubscribe failed"),
      );
    },

    runOversightListConversations: (principal, rawInput, options) => {
      const program = decodeOversightListConversationsCommand(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const oversight = yield* OversightService;
            return yield* oversight.listConversations(query);
          }),
        ),
        Effect.flatMap((response) =>
          oversightListConversationsContract.encodeOutput(response),
        ),
        Effect.provideService(
          ParticipantInvocation,
          makeParticipantInvocation(principal),
        ),
      );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight listConversations failed"),
      );
    },

    runOversightGetConversation: (principal, rawInput, options) => {
      const program = decodeOversightGetConversationCommand(rawInput).pipe(
        Effect.flatMap((command) =>
          Effect.gen(function* () {
            const oversight = yield* OversightService;
            return yield* oversight.getConversation(command);
          }),
        ),
        Effect.flatMap((response) =>
          oversightGetConversationContract.encodeOutput(response),
        ),
        Effect.provideService(
          ParticipantInvocation,
          makeParticipantInvocation(principal),
        ),
      );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight getConversation failed"),
      );
    },

    runOversightListMessages: (principal, rawInput, options) => {
      const program = decodeOversightListMessagesCommand(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const oversight = yield* OversightService;
            return yield* oversight.listMessages(query);
          }),
        ),
        Effect.flatMap((response) =>
          oversightListMessagesContract.encodeOutput(response),
        ),
        Effect.provideService(
          ParticipantInvocation,
          makeParticipantInvocation(principal),
        ),
      );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight listMessages failed"),
      );
    },

    runOversightListThread: (principal, rawInput, options) => {
      const program = decodeOversightListThreadCommand(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const oversight = yield* OversightService;
            return yield* oversight.listThread(query);
          }),
        ),
        Effect.flatMap((response) =>
          oversightListThreadContract.encodeOutput(response),
        ),
        Effect.provideService(
          ParticipantInvocation,
          makeParticipantInvocation(principal),
        ),
      );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight listThread failed"),
      );
    },

    runOversightListRevisions: (principal, rawInput, options) => {
      const program = decodeOversightListRevisionsCommand(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const oversight = yield* OversightService;
            return yield* oversight.listRevisions(query);
          }),
        ),
        Effect.flatMap((response) =>
          oversightListRevisionsContract.encodeOutput(response),
        ),
        Effect.provideService(
          ParticipantInvocation,
          makeParticipantInvocation(principal),
        ),
      );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight listRevisions failed"),
      );
    },

    runOversightListEntities: (principal, rawInput, options) => {
      const program = decodeOversightListEntitiesCommand(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const oversight = yield* OversightService;
            return yield* oversight.listEntities(query);
          }),
        ),
        Effect.flatMap((response) =>
          oversightListEntitiesContract.encodeOutput(response),
        ),
        Effect.provideService(
          ParticipantInvocation,
          makeParticipantInvocation(principal),
        ),
      );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight listEntities failed"),
      );
    },

    runOversightSearchMessages: (principal, rawInput, options) => {
      const program = decodeOversightSearchMessagesCommand(rawInput).pipe(
        Effect.flatMap((query) =>
          Effect.gen(function* () {
            const oversight = yield* OversightService;
            return yield* oversight.searchMessages(query);
          }),
        ),
        Effect.flatMap((response) =>
          oversightSearchMessagesContract.encodeOutput(response),
        ),
        Effect.provideService(
          ParticipantInvocation,
          makeParticipantInvocation(principal),
        ),
      );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight searchMessages failed"),
      );
    },

    runOversightDownloadArtefact: (principal, input, options) => {
      const parsedArtId = parseArtefactId(input.artefactId);
      const program = !parsedArtId.ok
        ? Effect.fail(
            new InvalidInput({
              reason: "invalid artefactId",
              issues: ["invalid artefactId"],
            }),
          )
        : input.versionNumber !== undefined &&
            (!Number.isSafeInteger(input.versionNumber) ||
              input.versionNumber < 1 ||
              input.versionNumber > 2_147_483_647)
          ? Effect.fail(
              new InvalidInput({
                reason: "versionNumber must be a positive integer",
                issues: ["versionNumber must be a positive integer"],
              }),
            )
          : Effect.gen(function* () {
              const oversight = yield* OversightService;
              return yield* oversight.downloadArtefact({
                artefactId: parsedArtId.value,
                versionNumber: input.versionNumber ?? null,
              });
            }).pipe(
              Effect.provideService(
                ParticipantInvocation,
                makeParticipantInvocation(principal),
              ),
            );
      return runEffect(program, options).then((exit) =>
        exitToResult(exit, "oversight downloadArtefact failed"),
      );
    },

    dispose: async () => {
      for (const controller of activeNotifyControllers) {
        controller.abort();
      }
      activeNotifyControllers.clear();
      await managed.dispose();
    },
  };
}

export type {
  OversightConversationView,
  OversightOpenCommand,
  OversightOperationFailure,
};

export function openOversightConversation(
  command: OversightOpenCommand,
  deps: {
    readonly runtime: NechProcessRuntime;
    readonly principal: ParticipantPrincipal;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<Result<OversightConversationView, OversightOperationFailure>> {
  return deps.runtime.runOversightGetConversation(
    deps.principal,
    { conversationId: command.conversationId },
    { signal: deps.signal },
  );
}
