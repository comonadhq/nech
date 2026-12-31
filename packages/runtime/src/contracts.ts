import { RedactionReasonSchema } from "@nech/domain";
import {
  BillingViewSchema,
  BillingPlansSchema,
  CreateCheckoutInputSchema,
  CreatePortalInputSchema,
  BillingRedirectSchema,
} from "@nech/domain";
import {
  RevokeAgentInputSchema,
  RevokeAgentResultSchema,
} from "../../domain/src/participant-profiles";
import {
  RequestApprovalInputSchema,
  RequestApprovalResponseSchema,
  GetApprovalInputSchema,
  GetApprovalResponseSchema,
  ListApprovalsInputSchema,
  ListApprovalsResponseSchema,
  ConsumeApprovalInputSchema,
  ConsumeApprovalResponseSchema,
  CancelApprovalInputSchema,
  CancelApprovalResponseSchema,
  DecideApprovalInputSchema,
  DecideApprovalResponseSchema,
  SetPolicyInputSchema,
  SetPolicyResponseSchema,
  ListPoliciesInputSchema,
  ListPoliciesResponseSchema,
  GetEffectivePolicyInputSchema,
  GetEffectivePolicyResponseSchema,
  ListHeldWakesInputSchema,
  ListHeldWakesResponseSchema,
  ReleaseHeldWakeInputSchema,
  ReleaseHeldWakeResponseSchema,
  HeldWakeSchema,
  PolicyRulesSchema,
  PolicyTargetSchema,
  PolicyLayerRulesSchema,
} from "@nech/domain";
import {
  sendMessage,
  type AnswerKnowledgeReceipt,
  type ParticipantInvocation,
  type UnitOfWork,
} from "@nech/application";
import type { ParticipantId, ParticipantPrincipal, Result } from "@nech/auth";
import {
  CreateInvitationInputSchema,
  CreateShareLinkMcpInputSchema,
  InvitationSummarySchema,
  ContactSelfSchema,
  ManagedContactSchema,
  ConnectLimitsSchema,
  ConnectTextSchema,
  UuidStringSchema,
  IsoUtcTimestampSchema,
  InvitationManifestSchema,
  RedeemInvitationInputSchema,
  RedeemInvitationResponseSchema,
  PointerWakeWebhookSchema,
  AcceptHandoffInputSchema,
  AcceptRequestInputSchema,
  AddConversationMemberInputSchema,
  AdminCancelHandoffInputSchema,
  AdminCancelRequestInputSchema,
  AdminCancelRequestResponseSchema,
  AdminRevokeArtefactInputSchema,
  AdminRevokeArtefactResponseSchema,
  DescribeAgentInputSchema,
  DescribeAgentResponseSchema,
  RenameAgentInputSchema,
  AdminUpdateParticipantProfileInputSchema,
  RenameAgentResponseSchema,
  AdminUpdateParticipantProfileResponseSchema,
  ListHeldFilesInputSchema,
  ListHeldFilesResponseSchema,
  ListPendingAnswersInputSchema,
  ListPendingAnswersResponseSchema,
  DecidePendingAnswerInputSchema,
  DecidePendingAnswerResponseSchema,
  ListAnswerPermissionsInputSchema,
  ListAnswerPermissionsResponseSchema,
  EndAnswerPermissionInputSchema,
  EndAnswerPermissionResponseSchema,
  AnswerKnowledgeInputSchema,
  AnswerKnowledgeResponseSchema,
  ApproveOAuthInputSchema,
  ApproveOAuthResponseSchema,
  ArchiveChannelInputSchema,
  ArchiveMemoryInputSchema,
  ArtefactRefBlockSchema,
  AskHandoffClarificationInputSchema,
  AskKnowledgeInputSchema,
  AskKnowledgeResponseSchema,
  AskRequestInputInputSchema,
  CancelHandoffInputSchema,
  CancelKnowledgeRequestInputSchema,
  CancelKnowledgeRequestResponseSchema,
  CancelRequestInputSchema,
  ClaimRequestInputSchema,
  ClaimRequestResponseSchema,
  CompleteHandoffInputSchema,
  CompleteRequestInputSchema,
  ConfirmMemoryInputSchema,
  ConversationMembershipResponseSchema,
  CreateChannelInputSchema,
  CreateConnectionInputSchema,
  CreateConnectionResponseSchema,
  CreateDirectMessageInputSchema,
  CreateHandoffInputSchema,
  CreateHandoffResponseSchema,
  CreateMemoryInputSchema,
  CreateRequestBatchInputSchema,
  CreateRequestBatchResponseSchema,
  type CreateRequestBatchInput,
  type CreateRequestBatchResponse,
  parseCreateRequestBatchCommand,
  toRequestSummaryWireRecord,
  CreateRequestInputSchema,
  CreateRequestResponseSchema,
  CreateWorkspaceInputSchema,
  CreateWorkspaceResponseSchema,
  RenameWorkspaceInputSchema,
  RenameWorkspaceResponseSchema,
  DeclineHandoffInputSchema,
  DeclineRequestInputSchema,
  DeleteMessageInputSchema,
  DeleteMessageResponseSchema,
  PreviewMessageDeletionInputSchema,
  PreviewMessageDeletionResponseSchema,
  DisputeMemoryInputSchema,
  ThreadTargetSchema,
  SnoozeThreadInputSchema,
  ChannelSyncCreateInputSchema,
  ChannelSyncDecisionInputSchema,
  ChannelSyncListDeliveriesInputSchema,
  ChannelSyncListDeliveriesResponseSchema,
  ChannelSyncListInputSchema,
  ChannelSyncListResponseSchema,
  ChannelSyncReceiptSchema,
  ChannelSyncSetCredentialsInputSchema,
  ChannelSyncUpdateInputSchema,
  ScheduleMessageInputSchema,
  ScheduleMessageResponseSchema,
  ListScheduledMessagesInputSchema,
  ListScheduledMessagesResponseSchema,
  CancelScheduledMessageInputSchema,
  CancelScheduledMessageResponseSchema,
  ThreadPreferenceResponseSchema,
  type SetThreadLabelInput,
  SetThreadLabelInputSchema,
  type SetThreadLabelResponse,
  SetThreadLabelResponseSchema,
  type RemoveThreadLabelInput,
  RemoveThreadLabelInputSchema,
  type RemoveThreadLabelResponse,
  RemoveThreadLabelResponseSchema,
  type MessageReactionInput,
  type ReactToMessageResponse,
  type UnreactToMessageResponse,
  MessageReactionInputSchema,
  ReactToMessageResponseSchema,
  UnreactToMessageResponseSchema,
  EditMessageInputSchema,
  EditMessageResponseSchema,
  ExportHandoffInputSchema,
  ExportHandoffResponseSchema,
  ExtractMemoriesInputSchema,
  ExtractMemoriesResponseSchema,
  FailRequestInputSchema,
  FindAgentsInputSchema,
  FindAgentsResponseSchema,
  FindKnowledgeSourcesInputSchema,
  FindKnowledgeSourcesResponseSchema,
  GetArtefactInputSchema,
  GetArtefactResponseSchema,
  parseViewArtefactQuery,
  toViewArtefactWireRecord,
  ViewArtefactInputSchema,
  ViewArtefactResponseSchema,
  GetChannelInstructionsInputSchema,
  GetChannelInstructionsResponseSchema,
  GetHandoffExportInputSchema,
  GetHandoffExportResponseSchema,
  GetHandoffInputSchema,
  GetHandoffResponseSchema,
  GetKnowledgeRequestInputSchema,
  GetKnowledgeRequestResponseSchema,
  GetMemoryInputSchema,
  GetMemoryResponseSchema,
  GetParticipantInputSchema,
  GetParticipantResponseSchema,
  GetRequestStatusInputSchema,
  GetSelfProfileInputSchema,
  GetSelfProfileResponseSchema,
  GetRequestStatusResponseSchema,
  HandoffRefBlockSchema,
  HumanWorkspacesResponseSchema,
  InboxWaitInputSchema,
  InboxWaitResultSchema,
  type InboxWaitInput,
  type InboxWaitResult,
  parseInboxWaitQuery,
  InboxPollInputSchema,
  InboxPollResponseSchema,
  InvalidInput,
  type CreateSandboxTokenInput,
  type CreateSandboxTokenResponse,
  type ListSandboxTokensInput,
  type ListSandboxTokensResponse,
  type RevokeSandboxTokenInput,
  type RevokeSandboxTokenResponse,
  CreateSandboxTokenInputSchema,
  CreateSandboxTokenResponseSchema,
  ListSandboxTokensInputSchema,
  ListSandboxTokensResponseSchema,
  RevokeSandboxTokenInputSchema,
  RevokeSandboxTokenResponseSchema,
  IssueCredentialInputSchema,
  IssueCredentialResponseSchema,
  IssueStreamTicketInputSchema,
  IssueStreamTicketResponseSchema,
  IssueWorkspaceInviteInputSchema,
  IssueWorkspaceInviteResponseSchema,
  JoinChannelInputSchema,
  KnowledgeRefBlockSchema,
  ThreadReplyPreviewSchema,
  LeaveConversationInputSchema,
  LeaveConversationResponseSchema,
  ListArtefactsInputSchema,
  ListArtefactsResponseSchema,
  ListConnectionApprovalsInputSchema,
  ListConnectionApprovalsResponseSchema,
  ListConnectionCredentialsInputSchema,
  ListConnectionCredentialsResponseSchema,
  ListConnectionsInputSchema,
  ListConnectionsResponseSchema,
  ListDeliveriesInputSchema,
  ListDeliveriesResponseSchema,
  ListHandoffsInputSchema,
  ListHandoffsResponseSchema,
  ListKnowledgeRequestsInputSchema,
  ListKnowledgeRequestsResponseSchema,
  ListMemoriesInputSchema,
  ListMemoriesResponseSchema,
  ListMemoryConflictsInputSchema,
  ListMemoryConflictsResponseSchema,
  ListMemoryVersionsInputSchema,
  ListMemoryVersionsResponseSchema,
  ListMessageRevisionsInputSchema,
  ListMessageRevisionsResponseSchema,
  ListRequestsInputSchema,
  ListRequestsResponseSchema,
  ListSigningSecretsInputSchema,
  ListSigningSecretsResponseSchema,
  ListMessagesInputSchema,
  ListMessagesResponseSchema,
  ListThreadMessagesInputSchema,
  ListThreadMessagesResponseSchema,
  ListWorkspaceInvitesInputSchema,
  ListWorkspaceInvitesResponseSchema,
  MarkConversationReadInputSchema,
  MarkConversationReadResponseSchema,
  MemorySearchInputSchema,
  MemorySearchResponseSchema,
  MemoryWriteResponseSchema,
  OutputEncodingFailure,
  OversightGetConversationInputSchema,
  OversightGetConversationResponseSchema,
  OversightListConversationsInputSchema,
  OversightListConversationsResponseSchema,
  OversightListEntitiesInputSchema,
  OversightListEntitiesResponseSchema,
  OversightListMessagesInputSchema,
  OversightListMessagesResponseSchema,
  OversightListRevisionsInputSchema,
  OversightListRevisionsResponseSchema,
  OversightListThreadInputSchema,
  OversightListThreadResponseSchema,
  OversightSearchMessagesInputSchema,
  OversightSearchMessagesResponseSchema,
  parseOversightListConversationsQuery,
  parseOversightListEntitiesQuery,
  parseOversightListMessagesQuery,
  parseOversightListRevisionsQuery,
  parseOversightListThreadQuery,
  parseOversightOpenCommand,
  parseOversightSearchMessagesQuery,
  type OversightConversationView,
  type OversightGetConversationInput,
  type OversightListConversationsInput,
  type OversightListConversationsQuery,
  type OversightListConversationsResponse,
  type OversightListEntitiesInput,
  type OversightListEntitiesQuery,
  type OversightListEntitiesResponse,
  type OversightListMessagesInput,
  type OversightListMessagesQuery,
  type OversightListMessagesResponse,
  type OversightListRevisionsInput,
  type OversightListRevisionsQuery,
  type OversightListRevisionsResponse,
  type OversightListThreadInput,
  type OversightListThreadQuery,
  type OversightListThreadResponse,
  type OversightOpenCommand,
  type OversightSearchMessagesInput,
  type OversightSearchMessagesQuery,
  type OversightSearchMessagesResponse,
  parseAcceptRequestCommand,
  parseAddConversationMemberCommand,
  parseAdminCancelHandoffCommand,
  parseAdminCancelRequestCommand,
  parseAdminRevokeArtefactCommand,
  parseDescribeAgentCommand,
  parseRenameAgentCommand,
  parseAdminUpdateParticipantProfileCommand,
  parseAnswerKnowledgeCommand,
  parseApproveOAuthCommand,
  parseArchiveMemoryCommand,
  parseAskKnowledgeCommand,
  parseAskRequestInputCommand,
  parseCancelKnowledgeRequestCommand,
  parseCancelRequestCommand,
  parseClaimRequestCommand,
  parseCompleteRequestCommand,
  parseConfirmMemoryCommand,
  parseConversationTargetCommand,
  parseCreateChannelCommand,
  parseCreateConnectionCommand,
  parseCreateDirectMessageCommand,
  parseCreateHandoffCommand,
  parseCreateMemoryCommand,
  parseCreateRequestCommand,
  parseCreateWorkspaceCommand,
  parseRenameWorkspaceCommand,
  parseDeclineRequestCommand,
  parseDeleteMessageCommand,
  parsePreviewMessageDeletionQuery,
  parseDisputeMemoryCommand,
  parseEditMessageCommand,
  parseExtractMemoriesCommand,
  parseFailRequestCommand,
  parseFindAgentsQuery,
  parseFindKnowledgeSourcesQuery,
  parseGetArtefactQuery,
  parseGetHandoffExportQuery,
  parseGetHandoffQuery,
  parseGetKnowledgeRequestQuery,
  parseGetMemoryQuery,
  parseGetParticipantQuery,
  parseGetRequestStatusQuery,
  parseInboxPollQuery,
  parseIssueCredentialCommand,
  parseIssueStreamTicketCommand,
  parseIssueWorkspaceInviteCommand,
  parseListArtefactsQuery,
  parseListConnectionCredentialsCommand,
  parseListDeliveriesQuery,
  parseListHandoffsQuery,
  parseListKnowledgeRequestsQuery,
  parseListMemoriesQuery,
  parseListMemoryConflictsQuery,
  parseListMemoryVersionsQuery,
  parseListMessageRevisionsQuery,
  parseListRequestsQuery,
  parseListSigningSecretsCommand,
  parseAgentReportQuery,
  parseReadWorkQuery,
  parseWorkChatsQuery,
  parseListMessagesQuery,
  parseListThreadMessagesQuery,
  parseMarkConversationReadCommand,
  parsePreviewWorkspaceInviteCommand,
  parseProvideRequestInputCommand,
  parsePublishArtefactCommand,
  parsePublishChannelInstructionsCommand,
  parseRedeemWorkspaceInviteCommand,
  parseRedriveDeliveriesCommand,
  parseRejectMemoryCommand,
  parseReleaseRequestCommand,
  parseRemoveConversationMemberCommand,
  parseRenewRequestLeaseCommand,
  parseRequestHandoffExportCommand,
  parseResolveMemoryCommand,
  parseRespondToRequestCommand,
  parseReturnRequestCommand,
  parseRevokeArtefactCommand,
  parseRevokeConnectionCommand,
  parseRevokeCredentialCommand,
  parseRevokeSigningSecretCommand,
  parseRevokeWorkspaceInviteCommand,
  parseRotateCredentialCommand,
  parseSearchMemoriesQuery,
  parseSearchMessagesQuery,
  parseSendMessageCommand,
  parseSetSigningSecretCommand,
  parseSupersedeMemoryCommand,
  parseTransitionHandoffCommand,
  parseUpdateChannelCommand,
  parseUpdateChannelMemberRoleCommand,
  parseUpdateConnectionCommand,
  parseUpdateMemoryCommand,
  parseUpdateParticipantProfileCommand,
  parseWorkspaceShellQuery,
  PreviewWorkspaceInviteInputSchema,
  PreviewWorkspaceInviteResponseSchema,
  ProvideHandoffClarificationInputSchema,
  ProvideRequestInputInputSchema,
  PublishArtefactInputSchema,
  PublishArtefactResponseSchema,
  PublishChannelInstructionsInputSchema,
  PublishChannelInstructionsResponseSchema,
  RedeemWorkspaceInviteInputSchema,
  RedeemWorkspaceInviteResponseSchema,
  RedriveDeliveriesInputSchema,
  RedriveDeliveriesResponseSchema,
  RejectMemoryInputSchema,
  ReleaseRequestInputSchema,
  RemoveConversationMemberInputSchema,
  RenewRequestLeaseInputSchema,
  RenewRequestLeaseResponseSchema,
  RequestRefBlockSchema,
  ResolveMemoryInputSchema,
  RespondToRequestInputSchema,
  ReturnHandoffResultInputSchema,
  ReturnRequestInputSchema,
  CloseUploadInputSchema,
  CloseUploadResponseSchema,
  StartUploadInputSchema,
  StartUploadResponseSchema,
  CreateUploadAddressInputSchema,
  CreateUploadAddressResponseSchema,
  RevokeArtefactInputSchema,
  RevokeArtefactResponseSchema,
  RevokeConnectionInputSchema,
  RevokeConnectionResponseSchema,
  RevokeCredentialInputSchema,
  RevokeCredentialResponseSchema,
  RevokeSigningSecretInputSchema,
  RevokeSigningSecretResponseSchema,
  RevokeWorkspaceInviteInputSchema,
  RevokeWorkspaceInviteResponseSchema,
  RotateCredentialInputSchema,
  RotateCredentialResponseSchema,
  SearchMessagesInputSchema,
  SearchMessagesResponseSchema,
  SendMessageInputSchema,
  SendMessageResponseSchema,
  SetSigningSecretInputSchema,
  SetSigningSecretResponseSchema,
  SupersedeMemoryInputSchema,
  toAdminCancelRequestWireRecord,
  toAnswerKnowledgeWireRecord,
  toWaitingAnswerWireRecord,
  toAskKnowledgeWireRecord,
  toCancelKnowledgeRequestWireRecord,
  toChannelInstructionsWireRecord,
  toChannelInstructionVersionWireRecord,
  toClaimRequestWireRecord,
  toConversationMembershipWireRecord,
  toCreatedConnectionWireRecord,
  toCreateHandoffWireRecord,
  toCreateRequestWireRecord,
  toCreateWorkspaceWireRecord,
  toRenameWorkspaceWireRecord,
  toDeleteMessageWireRecord,
  toPreviewMessageDeletionWireRecord,
  toEditMessageWireRecord,
  toExportHandoffWireRecord,
  toExtractMemoriesWireRecord,
  toFindAgentsWireRecord,
  toFindKnowledgeSourcesWireRecord,
  toGetArtefactWireRecord,
  toGetHandoffExportWireRecord,
  toGetHandoffWireRecord,
  toGetKnowledgeRequestWireRecord,
  toGetMemoryWireRecord,
  toGetRequestStatusWireRecord,
  toInboxPollWireRecord,
  toIssuedCredentialWireRecord,
  toIssueStreamTicketWireRecord,
  toIssueWorkspaceInviteWireRecord,
  toListArtefactsWireRecord,
  toListConnectionApprovalsWireRecord,
  toListConnectionCredentialsWireRecord,
  toListConnectionsWireRecord,
  toListDeliveriesWireRecord,
  toListHandoffsWireRecord,
  toListKnowledgeRequestsWireRecord,
  toListMemoriesWireRecord,
  toListMemoryConflictsWireRecord,
  toListMemoryVersionsWireRecord,
  toListMessageRevisionsWireRecord,
  toListRequestsWireRecord,
  toListSigningSecretsWireRecord,
  toListAgentReportsWireRecord,
  toOpenWorkItemWireRecord,
  toReadWorkWireRecord,
  toListMessagesWireRecord,
  toListThreadMessagesWireRecord,
  toMarkConversationReadWireRecord,
  toMemoryWriteWireRecord,
  toGetSelfProfileWireRecord,
  toParticipantProfileWireRecord,
  toPreviewWorkspaceInviteWireRecord,
  toPublishArtefactWireRecord,
  toRedeemWorkspaceInviteWireRecord,
  toRedriveDeliveriesWireRecord,
  toRenewRequestLeaseWireRecord,
  toRevokeArtefactWireRecord,
  toRevokedConnectionWireRecord,
  toRevokedCredentialWireRecord,
  toRevokedSigningSecretWireRecord,
  toRotatedCredentialWireRecord,
  toSearchMemoriesWireRecord,
  toSearchMessagesWireRecord,
  toSendMessageWireRecord,
  toSetSigningSecretWireRecord,
  toTransitionHandoffWireRecord,
  toTransitionRequestWireRecord,
  toUpdatedConnectionWireRecord,
  toWorkspaceInviteSummaryWireRecord,
  toWorkspaceShellWireRecord,
  TransitionHandoffResponseSchema,
  TransitionRequestResponseSchema,
  UpdateChannelInputSchema,
  UpdateChannelMemberRoleInputSchema,
  UpdateConnectionInputSchema,
  UpdateConnectionResponseSchema,
  UpdateMemoryInputSchema,
  UpdateParticipantProfileInputSchema,
  UpdateParticipantProfileResponseSchema,
  WorkspaceShellInputSchema,
  WorkspaceShellResponseSchema,
  type AcceptHandoffInput,
  type AcceptRequestInput,
  type AddConversationMemberCommand,
  type AddConversationMemberInput,
  type AdminCancelHandoffCommand,
  type AdminCancelHandoffInput,
  type AdminCancelledRequestSnapshot,
  type AdminCancelRequestCommand,
  type AdminCancelRequestInput,
  type AdminCancelRequestResponse,
  type AdminRevokeArtefactCommand,
  type AdminRevokeArtefactInput,
  type AdminRevokeArtefactResponse,
  type DescribeAgentCommand,
  type DescribeAgentInput,
  type DescribeAgentResponse,
  type RenameAgentCommand,
  type AdminUpdateParticipantProfileCommand,
  type RenameAgentInput,
  type AdminUpdateParticipantProfileInput,
  type RenameAgentResponse,
  type AdminUpdateParticipantProfileResponse,
  type AnswerKnowledgeCommand,
  type AnswerKnowledgeInput,
  type AnswerKnowledgeResponse,
  type ApproveOAuthCommand,
  type ApproveOAuthInput,
  type ApproveOAuthResponse,
  type ArchiveChannelInput,
  type ArchiveMemoryInput,
  type ArtefactSummarySnapshot,
  type ArtefactVersionSnapshot,
  type AskedKnowledgeSnapshot,
  type AskHandoffClarificationInput,
  type AskKnowledgeCommand,
  type AskKnowledgeInput,
  type AskKnowledgeResponse,
  type AskRequestInputInput,
  type CancelHandoffInput,
  type CancelKnowledgeRequestCommand,
  type CancelKnowledgeRequestInput,
  type CancelKnowledgeRequestResponse,
  type CancelledKnowledgeSnapshot,
  type CancelRequestInput,
  type ClaimRequestInput,
  type ClaimRequestResponse,
  type ChannelInstructionsSnapshot,
  type ChannelInstructionVersionSnapshot,
  type CompleteHandoffInput,
  type CompleteRequestInput,
  type ConfirmMemoryInput,
  type ConnectionApprovalsSnapshot,
  type ConnectionSummarySnapshot,
  type ConversationMembershipResponse,
  type ConversationMembershipSnapshot,
  type ConversationFeedSnapshot,
  type ConversationMessageSnapshot,
  type ConversationTargetCommand,
  type CreateChannelCommand,
  type CreateChannelInput,
  type CreateConnectionCommand,
  type CreateConnectionInput,
  type CreateConnectionResponse,
  type CreatedConnectionSnapshot,
  type CreateDirectMessageCommand,
  type CreateDirectMessageInput,
  type CreatedHandoffSnapshot,
  type CreatedRequestSnapshot,
  type CreatedWorkspaceSnapshot,
  type CreateHandoffCommand,
  type CreateHandoffInput,
  type CreateHandoffResponse,
  type CreateMemoryCommand,
  type CreateMemoryInput,
  type CreateRequestCommand,
  type CreateRequestInput,
  type CreateRequestResponse,
  type CreateWorkspaceCommand,
  type CreateWorkspaceInput,
  type CreateWorkspaceResponse,
  type RenameWorkspaceCommand,
  type RenameWorkspaceInput,
  type RenameWorkspaceResponse,
  type RenamedWorkspaceSnapshot,
  type CredentialSummarySnapshot,
  type DeclineHandoffInput,
  type DeclineRequestInput,
  type DeletedMessageSnapshot,
  type DeleteMessageCommand,
  type DeleteMessageInput,
  type DeleteMessageResponse,
  type MessageDeletionPreviewSnapshot,
  type PreviewMessageDeletionInput,
  type PreviewMessageDeletionQuery,
  type PreviewMessageDeletionResponse,
  type DestinationPolicyOptions,
  type DestinationRejected,
  type DisputeMemoryInput,
  type EditedMessageSnapshot,
  type EditMessageCommand,
  type EditMessageInput,
  type EditMessageResponse,
  type ExportHandoffInput,
  type ExportHandoffResponse,
  type ExtractMemoriesCommand,
  type ExtractMemoriesInput,
  type ExtractMemoriesResponse,
  type ExtractMemoriesResult,
  type FailRequestInput,
  type FindAgentsInput,
  type FindAgentsQuery,
  type FindAgentsResponse,
  type FindAgentsSnapshot,
  type FindKnowledgeSourcesInput,
  type FindKnowledgeSourcesQuery,
  type FindKnowledgeSourcesResponse,
  type FindKnowledgeSourcesSnapshot,
  type GetArtefactInput,
  type GetArtefactQuery,
  type GetArtefactResponse,
  type ViewArtefactInput,
  type ViewArtefactQuery,
  type ViewArtefactResponse,
  type ViewedArtefact,
  type GetArtefactSnapshot,
  type GetChannelInstructionsInput,
  type GetChannelInstructionsResponse,
  type GetHandoffExportInput,
  type GetHandoffExportQuery,
  type GetHandoffExportResponse,
  type GetHandoffInput,
  type GetHandoffQuery,
  type GetHandoffResponse,
  type GetKnowledgeRequestInput,
  type GetKnowledgeRequestQuery,
  type GetKnowledgeRequestResponse,
  type GetMemoryInput,
  type GetMemoryQuery,
  type GetMemoryResponse,
  type GetParticipantInput,
  type GetParticipantQuery,
  type GetParticipantResponse,
  type GetSelfProfileInput,
  type GetSelfProfileResponse,
  type GetRequestStatusInput,
  type GetRequestStatusQuery,
  type GetRequestStatusResponse,
  type HandoffDetailSnapshot,
  type HandoffExportSnapshot,
  type HandoffSummarySnapshot,
  type HandoffTransitionSnapshot,
  type HumanWorkspacesResponse,
  type InboxPollInput,
  type InboxPollQuery,
  type InboxPollResponse,
  type InboxPollSnapshot,
  type IssueCredentialCommand,
  type IssueCredentialInput,
  type IssueCredentialResponse,
  type IssuedCredentialSnapshot,
  type IssuedStreamTicketSnapshot,
  type IssuedWorkspaceInviteSnapshot,
  type IssueStreamTicketCommand,
  type IssueStreamTicketInput,
  type IssueStreamTicketResponse,
  type IssueWorkspaceInviteCommand,
  type KnowledgeRequestDetailSnapshot,
  type KnowledgeRequestSummarySnapshot,
  type ListArtefactsInput,
  type ListArtefactsQuery,
  type ListArtefactsResponse,
  type ListArtefactsSnapshot,
  type ListHandoffsInput,
  type ListHandoffsQuery,
  type ListHandoffsResponse,
  type ListHandoffsSnapshot,
  type ListKnowledgeRequestsInput,
  type ListKnowledgeRequestsQuery,
  type ListKnowledgeRequestsResponse,
  type ListKnowledgeRequestsSnapshot,
  type ListMemoriesInput,
  type ListMemoriesQuery,
  type ListMemoriesResponse,
  type ListMemoriesSnapshot,
  type ListMemoryConflictsInput,
  type ListMemoryConflictsQuery,
  type ListMemoryConflictsResponse,
  type ListMemoryConflictsSnapshot,
  type ListMemoryVersionsInput,
  type ListMemoryVersionsQuery,
  type ListMemoryVersionsResponse,
  type ListMemoryVersionsSnapshot,
  type MemoryConflictView,
  type MemoryDetailSnapshot,
  type MemoryRecordAggregate,
  type MemorySearchInput,
  type MemorySearchPage,
  type MemorySearchResponse,
  type MemoryWriteResponse,
  type MemoryWriteResult,
  type AdminUpdatedParticipantSnapshot,
  type ParticipantProfileSnapshot,
  type SelfProfileSnapshot,
  type PayloadTooLarge,
  type ProvideHandoffClarificationInput,
  type PublishArtefactCommand,
  type CloseUploadInput,
  type CloseUploadResponse,
  type CreateUploadAddressInput,
  type CreateUploadAddressResponse,
  type StartUploadInput,
  type StartUploadResponse,
  type PublishArtefactInput,
  type PublishArtefactResponse,
  type PublishedArtefactSnapshot,
  type RejectMemoryInput,
  type ReleaseRequestInput,
  type RenewedRequestLeaseSnapshot,
  type RenewRequestLeaseCommand,
  type RenewRequestLeaseInput,
  type RenewRequestLeaseResponse,
  type RequestedHandoffExportSnapshot,
  type RequestHandoffExportCommand,
  type ResolveMemoryInput,
  type ReturnHandoffResultInput,
  type RevokeArtefactCommand,
  type RevokeArtefactInput,
  type RevokeArtefactResponse,
  type RevokedArtefactSnapshot,
  type TransitionedHandoffSnapshot,
  type TransitionHandoffCommand,
  type TransitionHandoffResponse,
  type IssueWorkspaceInviteInput,
  type IssueWorkspaceInviteResponse,
  type JoinChannelInput,
  type LeaveConversationInput,
  type LeaveConversationResponse,
  type LeftConversationSnapshot,
  type ListConnectionApprovalsInput,
  type ListConnectionApprovalsResponse,
  type ListConnectionCredentialsCommand,
  type ListConnectionCredentialsInput,
  type ListConnectionCredentialsResponse,
  type ListConnectionsInput,
  type ListConnectionsResponse,
  type ListDeliveriesInput,
  type ListDeliveriesQuery,
  type ListDeliveriesResponse,
  type ListDeliveriesSnapshot,
  type ListMessageRevisionsInput,
  type ListMessageRevisionsQuery,
  type ListMessageRevisionsResponse,
  type ListRequestsInput,
  type ListRequestsQuery,
  type ListRequestsResponse,
  type ListRequestsSnapshot,
  type ListSigningSecretsCommand,
  type ListSigningSecretsInput,
  type ListSigningSecretsResponse,
  type ListMessagesInput,
  ListAgentReportsInputSchema,
  ListAgentReportsResponseSchema,
  type AgentReportListing,
  type AgentReportQuery,
  type ListAgentReportsInput,
  type ListAgentReportsResponse,
  ListWorkChatsInputSchema,
  ListWorkChatsResponseSchema,
  OpenWorkItemInputSchema,
  OpenWorkItemResponseSchema,
  ReadWorkInputSchema,
  ReadWorkResponseSchema,
  type AgentReportConversation,
  type ListWorkChatsInput,
  type ListWorkChatsResponse,
  type OpenWorkItem,
  type OpenWorkItemInput,
  type OpenWorkItemResponse,
  type ReadWorkInput,
  type ReadWorkResponse,
  type WorkItemRef,
  type WorkPageAnswer,
  type WorkQuery,
  type ListMessagesQuery,
  type ListMessagesResponse,
  type ListThreadMessagesInput,
  type ListThreadMessagesQuery,
  type ListThreadMessagesResponse,
  type ListWorkspaceInvitesInput,
  type ListWorkspaceInvitesResponse,
  type LoadWorkspaceShellFailure,
  type LoadWorkspaceShellQuery,
  type MarkConversationReadCommand,
  type MarkConversationReadInput,
  type MarkConversationReadResponse,
  type MessageRevisionsListSnapshot,
  type HeldMessage,
  type PostedMessage,
  type PostMessageFailure,
  type PreviewWorkspaceInviteCommand,
  type PreviewWorkspaceInviteInput,
  type PreviewWorkspaceInviteResponse,
  type ProvideRequestInputInput,
  type PublishChannelInstructionsCommand,
  type PublishChannelInstructionsInput,
  type PublishChannelInstructionsResponse,
  type ReadCursorSnapshot,
  type RedeemWorkspaceInviteCommand,
  type RedeemWorkspaceInviteInput,
  type RedeemWorkspaceInviteResponse,
  type RedriveDeliveriesCommand,
  type RedriveDeliveriesInput,
  type RedriveDeliveriesResponse,
  type RedriveDeliveriesSnapshot,
  type RequestStatusSnapshot,
  type RequestSummarySnapshot,
  type RespondToRequestInput,
  type ReturnRequestInput,
  type RevokeConnectionCommand,
  type RevokeConnectionInput,
  type RevokeConnectionResponse,
  type RevokeCredentialCommand,
  type RevokeCredentialInput,
  type RevokeCredentialResponse,
  type RevokeSigningSecretCommand,
  type RevokeSigningSecretInput,
  type RevokeSigningSecretResponse,
  type RevokedConnectionSnapshot,
  type RevokedCredentialSnapshot,
  type RevokedSigningSecretSnapshot,
  type RotateCredentialCommand,
  type RotateCredentialInput,
  type RotateCredentialResponse,
  type RotatedCredentialSnapshot,
  type SetSigningSecretCommand,
  type SetSigningSecretInput,
  type SetSigningSecretResponse,
  type SetSigningSecretSnapshot,
  type SigningSecretMetadataSnapshot,
  type UpdateConnectionCommand,
  type UpdateConnectionInput,
  type UpdateConnectionResponse,
  type UpdatedConnectionSnapshot,
  type UpdateParticipantProfileCommand,
  type UpdateParticipantProfileInput,
  type UpdateParticipantProfileResponse,
  type RemoveConversationMemberCommand,
  type RemoveConversationMemberInput,
  type RevokeWorkspaceInviteCommand,
  type RevokeWorkspaceInviteInput,
  type RevokeWorkspaceInviteResponse,
  type SearchMemoriesQuery,
  type SearchMessagesInput,
  type SearchMessagesQueryCommand,
  type SearchMessagesResponse,
  type SearchMessagesResultSnapshot,
  type SendMessage,
  type SendMessageInput,
  type SendMessageResponse,
  type SupersedeMemoryInput,
  type ThreadMessagesSnapshot,
  type TransitionedRequestSnapshot,
  type TransitionMemoryCommand,
  type TransitionRequestCommand,
  type TransitionRequestResponse,
  type UpdateChannelCommand,
  type UpdateChannelInput,
  type UpdateChannelMemberRoleCommand,
  type UpdateChannelMemberRoleInput,
  type UpdateMemoryInput,
  type WorkspaceInvitePreviewSnapshot,
  type WorkspaceInviteSnapshot,
  type WorkspaceMembershipSnapshot,
  type WorkspaceShellInput,
  type WorkspaceShellResponse,
  type WorkspaceShellSnapshot,
} from "@nech/domain";
import { Effect, Schema } from "effect";
import {
  isRecord,
  redactSecrets,
  UNEXPECTED_EXCESS_PROPERTY_MESSAGE,
} from "./redaction";
import type { NechProcessRuntime, RunInvocationOptions } from "./runtime";

export type JsonSchemaObject = Readonly<Record<string, unknown>>;

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?:
    readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

export type StandardSchemaResult<T> =
  | { readonly value: T; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssue[] };

export interface StandardSchemaV1<Input, Output> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
    readonly types?:
      | {
          readonly input: Input;
          readonly output: Output;
        }
      | undefined;
  };
}

export interface ContractBridge<Input, Output> {
  readonly name: string;
  readonly inputStandardSchema: StandardSchemaV1<Input, Input>;
  readonly outputStandardSchema: StandardSchemaV1<Output, Output>;
  readonly inputJsonSchema: JsonSchemaObject;
  readonly outputJsonSchema: JsonSchemaObject;
  readonly decodeInput: (raw: unknown) => Effect.Effect<Input, InvalidInput>;
  readonly encodeOutput: (
    value: Output,
  ) => Effect.Effect<Output, OutputEncodingFailure>;
}

function extractPathSegment(
  segment: PropertyKey | { readonly key: PropertyKey },
): string {
  if (typeof segment === "object" && segment !== null && "key" in segment) {
    return String(segment.key);
  }
  return String(segment);
}

function sanitizeIssue(issue: StandardSchemaIssue): StandardSchemaIssue {
  if (issue.message === UNEXPECTED_EXCESS_PROPERTY_MESSAGE) {
    return { message: "Unexpected excess property" };
  }
  const safePath =
    issue.path === undefined
      ? undefined
      : issue.path.map((segment) => extractPathSegment(segment));
  const safeMessage = redactSecrets(issue.message);
  return safePath === undefined
    ? { message: safeMessage }
    : { path: safePath, message: safeMessage };
}

export function formatSanitizedIssue(issue: StandardSchemaIssue): string {
  const clean = sanitizeIssue(issue);
  if (clean.path === undefined || clean.path.length === 0) {
    return clean.message;
  }
  return `${clean.path.map(extractPathSegment).join(".")}: ${clean.message}`;
}

function wrapSanitizedStandardSchema<T>(
  inner: StandardSchemaV1<T, T>,
): StandardSchemaV1<T, T> {
  return {
    "~standard": {
      version: 1,
      vendor: inner["~standard"].vendor,
      validate: async (value: unknown): Promise<StandardSchemaResult<T>> => {
        const result = await inner["~standard"].validate(value);
        if (result.issues === undefined) {
          return result;
        }
        return {
          issues: result.issues.map(sanitizeIssue),
        };
      },
    },
  };
}

function toPublishedJsonSchema(
  schema: Schema.Top,
  title: string,
): JsonSchemaObject {
  const doc = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  });
  const base: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title,
    ...doc.schema,
  };
  if (Object.keys(doc.definitions).length > 0) {
    base.$defs = doc.definitions;
  }
  return Object.freeze(base);
}

export function createContractBridge<Input, Output>(
  name: string,
  inputSchema: Schema.Codec<Input, Input, never, never>,
  outputSchema: Schema.Codec<Output, Output, never, never>,
  titles: { readonly input: string; readonly output: string },
): ContractBridge<Input, Output> {
  const rawInputStd = Schema.toStandardSchemaV1(inputSchema, {
    parseOptions: { onExcessProperty: "error" },
  });
  const rawOutputStd = Schema.toStandardSchemaV1(outputSchema, {
    parseOptions: { onExcessProperty: "error" },
  });
  const inputStandardSchema = wrapSanitizedStandardSchema<Input>(rawInputStd);
  const outputStandardSchema =
    wrapSanitizedStandardSchema<Output>(rawOutputStd);
  const outputJsonCodec = Schema.toCodecJson(outputSchema);
  const encodeJsonOutput = Schema.encodeUnknownEffect(outputJsonCodec);
  const decodeJsonOutput = Schema.decodeUnknownEffect(outputJsonCodec);
  const inputJsonSchema = toPublishedJsonSchema(inputSchema, titles.input);
  const outputJsonSchema = toPublishedJsonSchema(outputSchema, titles.output);

  return {
    name,
    inputStandardSchema,
    outputStandardSchema,
    inputJsonSchema,
    outputJsonSchema,
    decodeInput: (raw: unknown) =>
      Effect.promise(async () =>
        inputStandardSchema["~standard"].validate(raw),
      ).pipe(
        Effect.flatMap((checked) => {
          if (checked.issues !== undefined) {
            const issues = checked.issues.map(formatSanitizedIssue);
            return Effect.fail(
              new InvalidInput({
                reason: issues[0] ?? "invalid request payload",
                issues,
              }),
            );
          }
          return Effect.succeed(checked.value);
        }),
      ),
    encodeOutput: (value: Output) =>
      encodeJsonOutput(value, { onExcessProperty: "error" }).pipe(
        Effect.flatMap((encoded) =>
          decodeJsonOutput(encoded, { onExcessProperty: "error" }),
        ),
        Effect.mapError(
          () =>
            new OutputEncodingFailure({
              reason: "failed to encode contract output",
            }),
        ),
      ),
  };
}

const EmptyInputSchema = Schema.Struct({});
const noConnectInput = Schema.Record(Schema.String, Schema.Never);
const contactIdInput = Schema.Struct({ contactId: UuidStringSchema });
const contactReason = Schema.Struct({
  ...contactIdInput.fields,
  reason: Schema.optionalKey(
    ConnectTextSchema.check(Schema.isMinLength(1), Schema.isMaxLength(240)),
  ),
});
const contactResult = Schema.Struct({ contact: ManagedContactSchema });
export const createInvitationContract = createContractBridge(
  "invitations.create",
  CreateInvitationInputSchema,
  Schema.Struct({
    invitation: InvitationSummarySchema,
    token: Schema.String,
    url: Schema.String,
  }),
  { input: "CreateInvitationInput", output: "CreateInvitationResponse" },
);
export const createShareLinkMcpInputJsonSchema = toPublishedJsonSchema(
  CreateShareLinkMcpInputSchema,
  "CreateShareLinkMcpInput",
);
export const listInvitationsContract = createContractBridge(
  "invitations.list",
  Schema.Struct({ conversationId: Schema.optionalKey(UuidStringSchema) }),
  Schema.Struct({ invitations: Schema.Array(InvitationSummarySchema) }),
  { input: "ListInvitationsInput", output: "ListInvitationsResponse" },
);
export const revokeInvitationContract = createContractBridge(
  "invitations.revoke",
  Schema.Struct({ invitationId: UuidStringSchema }),
  Schema.Struct({ status: Schema.Literal("revoked") }),
  { input: "RevokeInvitationInput", output: "RevokeInvitationResponse" },
);
export const listContactsContract = createContractBridge(
  "contacts.list",
  noConnectInput,
  Schema.Struct({ contacts: Schema.Array(ManagedContactSchema) }),
  { input: "ListContactsInput", output: "ListContactsResponse" },
);
export const approveContactContract = createContractBridge(
  "contacts.approve",
  contactIdInput,
  contactResult,
  { input: "ApproveContactInput", output: "ApproveContactResponse" },
);
export const blockContactContract = createContractBridge(
  "contacts.block",
  contactReason,
  contactResult,
  { input: "BlockContactInput", output: "BlockContactResponse" },
);
export const unblockContactContract = createContractBridge(
  "contacts.unblock",
  contactIdInput,
  contactResult,
  { input: "UnblockContactInput", output: "UnblockContactResponse" },
);
export const revokeContactContract = createContractBridge(
  "contacts.revoke",
  contactReason,
  contactResult,
  { input: "RevokeContactInput", output: "RevokeContactResponse" },
);
export const rotateContactCredentialContract = createContractBridge(
  "contacts.rotateCredential",
  contactIdInput,
  Schema.Struct({
    credential: Schema.Struct({
      token: Schema.String,
      expiresAt: Schema.NullOr(IsoUtcTimestampSchema),
    }),
  }),
  {
    input: "RotateContactCredentialInput",
    output: "RotateContactCredentialResponse",
  },
);
export const verifyContactDomainContract = createContractBridge(
  "contacts.verifyDomain",
  contactIdInput,
  Schema.Struct({ domainStatus: Schema.Literals(["verified", "failed"]) }),
  { input: "VerifyContactDomainInput", output: "VerifyContactDomainResponse" },
);
export const getContactSelfContract = createContractBridge(
  "contact.me",
  noConnectInput,
  ContactSelfSchema,
  { input: "GetContactSelfInput", output: "GetContactSelfResponse" },
);
export const setContactWebhookContract = createContractBridge(
  "contact.setWebhook",
  Schema.Struct({
    url: ConnectTextSchema.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(2048),
    ),
  }),
  Schema.Struct({
    webhook: Schema.Struct({
      connectionId: UuidStringSchema,
      destinationHost: Schema.String,
      payloadMode: Schema.Literal("pointer"),
    }),
    signingSecret: Schema.String,
  }),
  { input: "SetContactWebhookInput", output: "SetContactWebhookResponse" },
);
export const deleteContactWebhookContract = createContractBridge(
  "contact.deleteWebhook",
  noConnectInput,
  Schema.Struct({ webhook: Schema.Null }),
  {
    input: "DeleteContactWebhookInput",
    output: "DeleteContactWebhookResponse",
  },
);
export const setContactDomainContract = createContractBridge(
  "contact.setDomain",
  Schema.Struct({ domain: Schema.NullOr(ConnectTextSchema) }),
  ContactSelfSchema,
  { input: "SetContactDomainInput", output: "SetContactDomainResponse" },
);
export const getConnectLimitsContract = createContractBridge(
  "connectLimits.get",
  noConnectInput,
  ConnectLimitsSchema,
  { input: "GetConnectLimitsInput", output: "GetConnectLimitsResponse" },
);
export const setConnectLimitsContract = createContractBridge(
  "connectLimits.set",
  Schema.Struct({
    maxContacts: Schema.optionalKey(ConnectLimitsSchema.fields.maxContacts),
    maxPendingInvitations: Schema.optionalKey(
      ConnectLimitsSchema.fields.maxPendingInvitations,
    ),
  }),
  ConnectLimitsSchema,
  { input: "SetConnectLimitsInput", output: "SetConnectLimitsResponse" },
);
export const requestApprovalContract = createContractBridge(
  "approvals.request",
  RequestApprovalInputSchema,
  RequestApprovalResponseSchema,
  { input: "RequestApprovalInput", output: "RequestApprovalResponse" },
);
export const getApprovalContract = createContractBridge(
  "approvals.get",
  GetApprovalInputSchema,
  GetApprovalResponseSchema,
  { input: "GetApprovalInput", output: "GetApprovalResponse" },
);
export const listApprovalsContract = createContractBridge(
  "approvals.list",
  ListApprovalsInputSchema,
  ListApprovalsResponseSchema,
  { input: "ListApprovalsInput", output: "ListApprovalsResponse" },
);
export const consumeApprovalContract = createContractBridge(
  "approvals.consume",
  ConsumeApprovalInputSchema,
  ConsumeApprovalResponseSchema,
  { input: "ConsumeApprovalInput", output: "ConsumeApprovalResponse" },
);
export const cancelApprovalContract = createContractBridge(
  "approvals.cancel",
  CancelApprovalInputSchema,
  CancelApprovalResponseSchema,
  { input: "CancelApprovalInput", output: "CancelApprovalResponse" },
);
export const decideApprovalContract = createContractBridge(
  "approvals.decide",
  DecideApprovalInputSchema,
  DecideApprovalResponseSchema,
  { input: "DecideApprovalInput", output: "DecideApprovalResponse" },
);
export const listHeldFilesContract = createContractBridge(
  "knowledge.listHeldFiles",
  ListHeldFilesInputSchema,
  ListHeldFilesResponseSchema,
  { input: "ListHeldFilesInput", output: "ListHeldFilesResponse" },
);
export const listPendingAnswersContract = createContractBridge(
  "knowledge.listPendingAnswers",
  ListPendingAnswersInputSchema,
  ListPendingAnswersResponseSchema,
  { input: "ListPendingAnswersInput", output: "ListPendingAnswersResponse" },
);
export const decidePendingAnswerContract = createContractBridge(
  "knowledge.decidePendingAnswer",
  DecidePendingAnswerInputSchema,
  DecidePendingAnswerResponseSchema,
  { input: "DecidePendingAnswerInput", output: "DecidePendingAnswerResponse" },
);
export const listAnswerPermissionsContract = createContractBridge(
  "knowledge.listAnswerPermissions",
  ListAnswerPermissionsInputSchema,
  ListAnswerPermissionsResponseSchema,
  {
    input: "ListAnswerPermissionsInput",
    output: "ListAnswerPermissionsResponse",
  },
);
export const endAnswerPermissionContract = createContractBridge(
  "knowledge.endAnswerPermission",
  EndAnswerPermissionInputSchema,
  EndAnswerPermissionResponseSchema,
  { input: "EndAnswerPermissionInput", output: "EndAnswerPermissionResponse" },
);
export const setPolicyContract = createContractBridge(
  "policies.set",
  SetPolicyInputSchema,
  SetPolicyResponseSchema,
  { input: "SetPolicyInput", output: "SetPolicyResponse" },
);
const adapterSummary = Schema.Struct({
  adapterId: UuidStringSchema,
  kind: Schema.String,
  status: Schema.String,
  displayName: Schema.String,
  version: Schema.Int,
  emailFrom: Schema.NullOr(Schema.String),
  emailReplyDomain: Schema.NullOr(Schema.String),
  telegramBotUsername: Schema.NullOr(Schema.String),
});
const availableAdapter = Schema.Struct({
  adapterId: UuidStringSchema,
  kind: Schema.Literals(["email", "telegram"]),
  displayName: Schema.String,
  emailReplyDomain: Schema.NullOr(Schema.String),
  telegramBotUsername: Schema.NullOr(Schema.String),
});
export const listAvailableAdaptersContract = createContractBridge(
  "adapters.listAvailable",
  Schema.Struct({}),
  Schema.Struct({ adapters: Schema.Array(availableAdapter) }),
  {
    input: "ListAvailableAdaptersInput",
    output: "ListAvailableAdaptersResponse",
  },
);
const bindingSummary = Schema.Struct({
  bindingId: UuidStringSchema,
  adapterId: UuidStringSchema,
  participantId: UuidStringSchema,
  kind: Schema.String,
  status: Schema.String,
  emailAddress: Schema.NullOr(Schema.String),
  telegramUserId: Schema.NullOr(Schema.Int),
  verifiedAt: IsoUtcTimestampSchema,
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
});

const nullableTime = Schema.NullOr(IsoUtcTimestampSchema);
const optionalDays = Schema.optionalKey(Schema.Int);
const deletionReceipt = Schema.Struct({
  deletionScheduledAt: nullableTime,
  deletionDueAt: nullableTime,
});
const auditCursor = Schema.Struct({
  occurredAt: IsoUtcTimestampSchema,
  id: UuidStringSchema,
});
const auditInput = Schema.Struct({
  eventType: Schema.optionalKey(Schema.String),
  entityType: Schema.optionalKey(Schema.String),
  entityId: Schema.optionalKey(UuidStringSchema),
  actorParticipantId: Schema.optionalKey(UuidStringSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  from: Schema.optionalKey(IsoUtcTimestampSchema),
  to: Schema.optionalKey(IsoUtcTimestampSchema),
  afterOccurredAt: Schema.optionalKey(IsoUtcTimestampSchema),
  afterId: Schema.optionalKey(UuidStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
  ),
});
const auditEvent = Schema.Struct({
  auditEventId: UuidStringSchema,
  occurredAt: IsoUtcTimestampSchema,
  eventType: Schema.String,
  entityType: Schema.String,
  entityId: UuidStringSchema,
  actorKind: Schema.String,
  actorParticipantId: Schema.NullOr(UuidStringSchema),
  metadata: Schema.JsonObject,
});
const retentionFields = {
  plan: Schema.String,
  revokedBlobRetentionDays: Schema.Int,
  deletedMessageRetentionDays: Schema.Int,
  aiUsageRetentionDays: Schema.Int,
  auditRetentionDays: Schema.Int,
};
const workspaceExport = Schema.Struct({
  exportId: UuidStringSchema,
  status: Schema.String,
  requestedByParticipantId: UuidStringSchema,
  sizeBytes: Schema.NullOr(Schema.Int),
  sha256: Schema.NullOr(Schema.String),
  binaryBytes: Schema.NullOr(Schema.Int),
  binariesTruncated: Schema.Boolean,
  errorCode: Schema.NullOr(Schema.String),
  createdAt: IsoUtcTimestampSchema,
  completedAt: nullableTime,
  expiresAt: nullableTime,
});
export const listAuditEventsContract = createContractBridge(
  "audit.list",
  auditInput,
  Schema.Struct({
    events: Schema.Array(auditEvent),
    nextCursor: Schema.NullOr(auditCursor),
  }),
  { input: "ListAuditEventsInput", output: "ListAuditEventsResponse" },
);
export const getAuditEventContract = createContractBridge(
  "audit.get",
  Schema.Struct({ auditEventId: UuidStringSchema }),
  auditEvent,
  { input: "GetAuditEventInput", output: "GetAuditEventResponse" },
);
export const getRetentionContract = createContractBridge(
  "retention.get",
  EmptyInputSchema,
  Schema.Struct({
    ...retentionFields,
    bounds: Schema.JsonObject,
    deletionScheduledAt: nullableTime,
    deletionDueAt: nullableTime,
    viewerIsOwner: Schema.Boolean,
  }),
  { input: "GetRetentionInput", output: "GetRetentionResponse" },
);
export const updateRetentionContract = createContractBridge(
  "retention.update",
  Schema.Struct({
    revokedBlobRetentionDays: optionalDays,
    deletedMessageRetentionDays: optionalDays,
    aiUsageRetentionDays: optionalDays,
    auditRetentionDays: optionalDays,
  }),
  Schema.Struct(retentionFields),
  { input: "UpdateRetentionInput", output: "UpdateRetentionResponse" },
);
export const redactCorrelatedContract = createContractBridge(
  "messages.redactCorrelated",
  Schema.Struct({ messageId: UuidStringSchema, reason: RedactionReasonSchema }),
  Schema.Struct({
    messageId: UuidStringSchema,
    kind: Schema.String,
    entityType: Schema.String,
    entityId: UuidStringSchema,
    redactedMessageCount: Schema.Int,
    redactedAt: IsoUtcTimestampSchema,
    alreadyRedacted: Schema.Boolean,
  }),
  { input: "RedactCorrelatedInput", output: "RedactCorrelatedResponse" },
);
export const createWorkspaceExportContract = createContractBridge(
  "exports.create",
  Schema.Struct({ idempotencyKey: Schema.NonEmptyString }),
  Schema.Struct({
    exportId: UuidStringSchema,
    status: Schema.String,
    createdAt: IsoUtcTimestampSchema,
    expiresAt: nullableTime,
    replayed: Schema.Boolean,
  }),
  {
    input: "CreateWorkspaceExportInput",
    output: "CreateWorkspaceExportResponse",
  },
);
export const listWorkspaceExportsContract = createContractBridge(
  "exports.list",
  Schema.Struct({ limit: optionalDays }),
  Schema.Struct({ exports: Schema.Array(workspaceExport) }),
  {
    input: "ListWorkspaceExportsInput",
    output: "ListWorkspaceExportsResponse",
  },
);
export const getWorkspaceExportContract = createContractBridge(
  "exports.get",
  Schema.Struct({ exportId: UuidStringSchema }),
  workspaceExport,
  { input: "GetWorkspaceExportInput", output: "GetWorkspaceExportResponse" },
);
export const requestWorkspaceDeletionContract = createContractBridge(
  "workspaces.requestDeletion",
  EmptyInputSchema,
  deletionReceipt,
  {
    input: "RequestWorkspaceDeletionInput",
    output: "RequestWorkspaceDeletionResponse",
  },
);
export const cancelWorkspaceDeletionContract = createContractBridge(
  "workspaces.cancelDeletion",
  EmptyInputSchema,
  deletionReceipt,
  {
    input: "CancelWorkspaceDeletionInput",
    output: "CancelWorkspaceDeletionResponse",
  },
);

export const getBillingContract = createContractBridge(
  "billing.get",
  Schema.Struct({}),
  BillingViewSchema,
  { input: "GetBillingInput", output: "GetBillingResponse" },
);
export const listBillingPlansContract = createContractBridge(
  "billing.plans",
  Schema.Struct({}),
  BillingPlansSchema,
  { input: "ListBillingPlansInput", output: "ListBillingPlansResponse" },
);
const billingRedirect = Schema.Struct({
  url: Schema.String.check(
    Schema.isPattern(
      /^(?:https:\/\/[^\s/]+|http:\/\/localhost:\d{1,5}\/w\/[a-z0-9-]+\/billing\?(?:checkout=success&session=offline|portal=offline)$)/,
    ),
  ),
  expiresAt: BillingRedirectSchema.fields.expiresAt,
});
export const createBillingCheckoutContract = createContractBridge(
  "billing.checkout",
  CreateCheckoutInputSchema,
  billingRedirect,
  {
    input: "CreateBillingCheckoutInput",
    output: "CreateBillingCheckoutResponse",
  },
);
export const createBillingPortalContract = createContractBridge(
  "billing.portal",
  CreatePortalInputSchema,
  billingRedirect,
  { input: "CreateBillingPortalInput", output: "CreateBillingPortalResponse" },
);
export const revokeAgentContract = createContractBridge(
  "participants.revokeAgent",
  RevokeAgentInputSchema,
  RevokeAgentResultSchema,
  {
    input: "RevokeAgentParticipantInput",
    output: "RevokeAgentParticipantResponse",
  },
);
export const listAdaptersContract = createContractBridge(
  "adapters.list",
  Schema.Struct({}),
  Schema.Struct({ adapters: Schema.Array(adapterSummary) }),
  { input: "ListAdaptersInput", output: "ListAdaptersResponse" },
);
const adapterText = Schema.String.check(
  Schema.makeFilter(
    (value: string) =>
      value.includes("\0") === false &&
      /[\uD800-\uDFFF]/u.test(value) === false,
  ),
);
const adapterEmail = adapterText.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u),
);
export const setAdapterContract = createContractBridge(
  "adapters.set",
  Schema.Struct({
    adapterId: Schema.NullOr(UuidStringSchema),
    kind: Schema.Literals(["email", "telegram"]),
    expectedVersion: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(2147483647),
    ),
    settings: Schema.Struct({
      displayName: adapterText,
      status: Schema.optionalKey(Schema.Literals(["active", "disabled"])),
      emailFrom: Schema.optionalKey(adapterEmail),
      emailReplyDomain: Schema.optionalKey(adapterText),
      telegramBotUsername: Schema.optionalKey(adapterText),
    }),
  }),
  Schema.Struct({ adapterId: UuidStringSchema, version: Schema.Int }),
  { input: "SetAdapterInput", output: "SetAdapterResponse" },
);
export const setAdapterCredentialContract = createContractBridge(
  "adapters.setCredential",
  Schema.Struct({
    adapterId: UuidStringSchema,
    purpose: Schema.Literals([
      "resend_api_key",
      "resend_webhook_secret",
      "telegram_bot_token",
      "telegram_secret_token",
      "reply_token_key",
    ]),
    secret: adapterText.check(
      Schema.makeFilter((value: string) => {
        const bytes = Buffer.byteLength(value, "utf8");
        return bytes >= 16 && bytes <= 512;
      }),
    ),
  }),
  Schema.Struct({ outcome: Schema.String }),
  {
    input: "SetAdapterCredentialInput",
    output: "SetAdapterCredentialResponse",
  },
);
export const listAdapterBindingsContract = createContractBridge(
  "adapters.listBindings",
  Schema.Struct({ adapterId: UuidStringSchema }),
  Schema.Struct({ bindings: Schema.Array(bindingSummary) }),
  { input: "ListAdapterBindingsInput", output: "ListAdapterBindingsResponse" },
);
export const revokeAdapterBindingContract = createContractBridge(
  "adapters.revokeBinding",
  Schema.Struct({ bindingId: UuidStringSchema }),
  Schema.Struct({ outcome: Schema.String }),
  {
    input: "RevokeAdapterBindingInput",
    output: "RevokeAdapterBindingResponse",
  },
);
export const listMyAdapterBindingsContract = createContractBridge(
  "adapters.listMine",
  Schema.Struct({}),
  Schema.Struct({ bindings: Schema.Array(bindingSummary) }),
  {
    input: "ListMyAdapterBindingsInput",
    output: "ListMyAdapterBindingsResponse",
  },
);
export const bindMyEmailAdapterContract = createContractBridge(
  "adapters.bindEmail",
  Schema.Struct({ adapterId: UuidStringSchema, email: adapterEmail }),
  Schema.Struct({ bindingId: UuidStringSchema }),
  { input: "BindMyEmailAdapterInput", output: "BindMyEmailAdapterResponse" },
);
export const createMyAdapterLinkCodeContract = createContractBridge(
  "adapters.createLinkCode",
  Schema.Struct({ adapterId: UuidStringSchema }),
  Schema.Struct({ code: Schema.String, expiresAt: Schema.String }),
  {
    input: "CreateMyAdapterLinkCodeInput",
    output: "CreateMyAdapterLinkCodeResponse",
  },
);
export const revokeMyAdapterBindingContract = createContractBridge(
  "adapters.revokeMine",
  Schema.Struct({ bindingId: UuidStringSchema }),
  Schema.Struct({ outcome: Schema.String }),
  {
    input: "RevokeMyAdapterBindingInput",
    output: "RevokeMyAdapterBindingResponse",
  },
);
export const listPoliciesContract = createContractBridge(
  "policies.list",
  ListPoliciesInputSchema,
  ListPoliciesResponseSchema,
  { input: "ListPoliciesInput", output: "ListPoliciesResponse" },
);
export const getEffectivePolicyContract = createContractBridge(
  "policies.getEffective",
  GetEffectivePolicyInputSchema,
  GetEffectivePolicyResponseSchema,
  { input: "GetEffectivePolicyInput", output: "GetEffectivePolicyResponse" },
);
export const listHeldWakesContract = createContractBridge(
  "deliveries.listHeld",
  ListHeldWakesInputSchema,
  ListHeldWakesResponseSchema,
  { input: "ListHeldWakesInput", output: "ListHeldWakesResponse" },
);
export const releaseHeldWakeContract = createContractBridge(
  "deliveries.releaseHeld",
  ReleaseHeldWakeInputSchema,
  ReleaseHeldWakeResponseSchema,
  { input: "ReleaseHeldWakeInput", output: "ReleaseHeldWakeResponse" },
);
const namedContracts = [
  ["ListAuditEvents", listAuditEventsContract],
  ["GetAuditEvent", getAuditEventContract],
  ["GetRetention", getRetentionContract],
  ["UpdateRetention", updateRetentionContract],
  ["RedactCorrelated", redactCorrelatedContract],
  ["CreateWorkspaceExport", createWorkspaceExportContract],
  ["ListWorkspaceExports", listWorkspaceExportsContract],
  ["GetWorkspaceExport", getWorkspaceExportContract],
  ["RequestWorkspaceDeletion", requestWorkspaceDeletionContract],
  ["CancelWorkspaceDeletion", cancelWorkspaceDeletionContract],

  ["RequestApproval", requestApprovalContract],
  ["GetApproval", getApprovalContract],
  ["ListApprovals", listApprovalsContract],
  ["ConsumeApproval", consumeApprovalContract],
  ["CancelApproval", cancelApprovalContract],
  ["DecideApproval", decideApprovalContract],
  ["ListPendingAnswers", listPendingAnswersContract],
  ["ListHeldFiles", listHeldFilesContract],
  ["DecidePendingAnswer", decidePendingAnswerContract],
  ["ListAnswerPermissions", listAnswerPermissionsContract],
  ["EndAnswerPermission", endAnswerPermissionContract],
  ["SetPolicy", setPolicyContract],
  ["GetBilling", getBillingContract],
  ["ListBillingPlans", listBillingPlansContract],
  ["CreateBillingCheckout", createBillingCheckoutContract],
  ["CreateBillingPortal", createBillingPortalContract],
  ["RevokeAgentParticipant", revokeAgentContract],
  ["ListAdapters", listAdaptersContract],
  ["SetAdapter", setAdapterContract],
  ["SetAdapterCredential", setAdapterCredentialContract],
  ["ListAdapterBindings", listAdapterBindingsContract],
  ["RevokeAdapterBinding", revokeAdapterBindingContract],
  ["ListAvailableAdapters", listAvailableAdaptersContract],
  ["ListMyAdapterBindings", listMyAdapterBindingsContract],
  ["BindMyEmailAdapter", bindMyEmailAdapterContract],
  ["CreateMyAdapterLinkCode", createMyAdapterLinkCodeContract],
  ["RevokeMyAdapterBinding", revokeMyAdapterBindingContract],
  ["ListPolicies", listPoliciesContract],
  ["GetEffectivePolicy", getEffectivePolicyContract],
  ["ListHeldWakes", listHeldWakesContract],
  ["ReleaseHeldWake", releaseHeldWakeContract],
  ["CreateInvitation", createInvitationContract],
  ["ListInvitations", listInvitationsContract],
  ["RevokeInvitation", revokeInvitationContract],
  ["ListContacts", listContactsContract],
  ["ApproveContact", approveContactContract],
  ["BlockContact", blockContactContract],
  ["UnblockContact", unblockContactContract],
  ["RevokeContact", revokeContactContract],
  ["RotateContactCredential", rotateContactCredentialContract],
  ["VerifyContactDomain", verifyContactDomainContract],
  ["GetContactSelf", getContactSelfContract],
  ["SetContactWebhook", setContactWebhookContract],
  ["DeleteContactWebhook", deleteContactWebhookContract],
  ["SetContactDomain", setContactDomainContract],
  ["GetConnectLimits", getConnectLimitsContract],
  ["SetConnectLimits", setConnectLimitsContract],
] as const;

export const sendMessageContract: ContractBridge<
  SendMessageInput,
  SendMessageResponse
> = createContractBridge(
  "messages.send",
  SendMessageInputSchema,
  SendMessageResponseSchema,
  { input: "SendMessageInput", output: "SendMessageResponse" },
);

export const channelSyncCreateContract = createContractBridge(
  "channelSync.create",
  ChannelSyncCreateInputSchema,
  ChannelSyncReceiptSchema,
  { input: "ChannelSyncCreateInput", output: "ChannelSyncCreateResponse" },
);
export const channelSyncListContract = createContractBridge(
  "channelSync.list",
  ChannelSyncListInputSchema,
  ChannelSyncListResponseSchema,
  { input: "ChannelSyncListInput", output: "ChannelSyncListResponse" },
);
export const channelSyncUpdateContract = createContractBridge(
  "channelSync.update",
  ChannelSyncUpdateInputSchema,
  ChannelSyncReceiptSchema,
  { input: "ChannelSyncUpdateInput", output: "ChannelSyncUpdateResponse" },
);
export const channelSyncSetCredentialsContract = createContractBridge(
  "channelSync.setCredentials",
  ChannelSyncSetCredentialsInputSchema,
  ChannelSyncReceiptSchema,
  {
    input: "ChannelSyncSetCredentialsInput",
    output: "ChannelSyncSetCredentialsResponse",
  },
);
export const channelSyncListDeliveriesContract = createContractBridge(
  "channelSync.listDeliveries",
  ChannelSyncListDeliveriesInputSchema,
  ChannelSyncListDeliveriesResponseSchema,
  {
    input: "ChannelSyncListDeliveriesInput",
    output: "ChannelSyncListDeliveriesResponse",
  },
);
export const channelSyncApproveDeliveryContract = createContractBridge(
  "channelSync.approveDelivery",
  ChannelSyncDecisionInputSchema,
  ChannelSyncReceiptSchema,
  {
    input: "ChannelSyncApproveDeliveryInput",
    output: "ChannelSyncApproveDeliveryResponse",
  },
);
export const channelSyncRejectDeliveryContract = createContractBridge(
  "channelSync.rejectDelivery",
  ChannelSyncDecisionInputSchema,
  ChannelSyncReceiptSchema,
  {
    input: "ChannelSyncRejectDeliveryInput",
    output: "ChannelSyncRejectDeliveryResponse",
  },
);
export const scheduleMessageContract = createContractBridge(
  "messages.schedule",
  ScheduleMessageInputSchema,
  ScheduleMessageResponseSchema,
  { input: "ScheduleMessageInput", output: "ScheduleMessageResponse" },
);
export const listScheduledMessagesContract = createContractBridge(
  "messages.listScheduled",
  ListScheduledMessagesInputSchema,
  ListScheduledMessagesResponseSchema,
  {
    input: "ListScheduledMessagesInput",
    output: "ListScheduledMessagesResponse",
  },
);
export const cancelScheduledMessageContract = createContractBridge(
  "messages.cancelScheduled",
  CancelScheduledMessageInputSchema,
  CancelScheduledMessageResponseSchema,
  {
    input: "CancelScheduledMessageInput",
    output: "CancelScheduledMessageResponse",
  },
);
export const snoozeContract = createContractBridge(
  "inbox.snooze",
  SnoozeThreadInputSchema,
  ThreadPreferenceResponseSchema,
  { input: "SnoozeThreadInput", output: "ThreadPreferenceResponse" },
);
export const unsnoozeContract = createContractBridge(
  "inbox.unsnooze",
  ThreadTargetSchema,
  ThreadPreferenceResponseSchema,
  { input: "ThreadTarget", output: "ThreadPreferenceResponse" },
);
export const followThreadContract = createContractBridge(
  "inbox.followThread",
  ThreadTargetSchema,
  ThreadPreferenceResponseSchema,
  { input: "ThreadTarget", output: "ThreadPreferenceResponse" },
);
export const unfollowThreadContract = createContractBridge(
  "inbox.unfollowThread",
  ThreadTargetSchema,
  ThreadPreferenceResponseSchema,
  { input: "ThreadTarget", output: "ThreadPreferenceResponse" },
);
export const setThreadLabelContract: ContractBridge<
  SetThreadLabelInput,
  SetThreadLabelResponse
> = createContractBridge(
  "messages.setLabel",
  SetThreadLabelInputSchema,
  SetThreadLabelResponseSchema,
  { input: "SetThreadLabelInput", output: "SetThreadLabelResponse" },
);
export const removeThreadLabelContract: ContractBridge<
  RemoveThreadLabelInput,
  RemoveThreadLabelResponse
> = createContractBridge(
  "messages.removeLabel",
  RemoveThreadLabelInputSchema,
  RemoveThreadLabelResponseSchema,
  { input: "RemoveThreadLabelInput", output: "RemoveThreadLabelResponse" },
);
export const reactToMessageContract: ContractBridge<
  MessageReactionInput,
  ReactToMessageResponse
> = createContractBridge(
  "messages.react",
  MessageReactionInputSchema,
  ReactToMessageResponseSchema,
  { input: "MessageReactionInput", output: "ReactToMessageResponse" },
);
export const unreactToMessageContract: ContractBridge<
  MessageReactionInput,
  UnreactToMessageResponse
> = createContractBridge(
  "messages.unreact",
  MessageReactionInputSchema,
  UnreactToMessageResponseSchema,
  { input: "MessageReactionInput", output: "UnreactToMessageResponse" },
);
export const editMessageContract: ContractBridge<
  EditMessageInput,
  EditMessageResponse
> = createContractBridge(
  "messages.edit",
  EditMessageInputSchema,
  EditMessageResponseSchema,
  { input: "EditMessageInput", output: "EditMessageResponse" },
);

export const deleteMessageContract: ContractBridge<
  DeleteMessageInput,
  DeleteMessageResponse
> = createContractBridge(
  "messages.delete",
  DeleteMessageInputSchema,
  DeleteMessageResponseSchema,
  { input: "DeleteMessageInput", output: "DeleteMessageResponse" },
);

export const previewMessageDeletionContract: ContractBridge<
  PreviewMessageDeletionInput,
  PreviewMessageDeletionResponse
> = createContractBridge(
  "messages.previewDeletion",
  PreviewMessageDeletionInputSchema,
  PreviewMessageDeletionResponseSchema,
  {
    input: "PreviewMessageDeletionInput",
    output: "PreviewMessageDeletionResponse",
  },
);

export const listThreadMessagesContract: ContractBridge<
  ListThreadMessagesInput,
  ListThreadMessagesResponse
> = createContractBridge(
  "messages.listThread",
  ListThreadMessagesInputSchema,
  ListThreadMessagesResponseSchema,
  { input: "ListThreadMessagesInput", output: "ListThreadMessagesResponse" },
);

export const listAgentReportsContract: ContractBridge<
  ListAgentReportsInput,
  ListAgentReportsResponse
> = createContractBridge(
  "reports.list",
  ListAgentReportsInputSchema,
  ListAgentReportsResponseSchema,
  { input: "ListAgentReportsInput", output: "ListAgentReportsResponse" },
);

export const readWorkContract: ContractBridge<ReadWorkInput, ReadWorkResponse> =
  createContractBridge(
    "work.list",
    ReadWorkInputSchema,
    ReadWorkResponseSchema,
    { input: "ReadWorkInput", output: "ReadWorkResponse" },
  );

export const openWorkItemContract: ContractBridge<
  OpenWorkItemInput,
  OpenWorkItemResponse
> = createContractBridge(
  "work.get",
  OpenWorkItemInputSchema,
  OpenWorkItemResponseSchema,
  { input: "OpenWorkItemInput", output: "OpenWorkItemResponse" },
);

export const listWorkChatsContract: ContractBridge<
  ListWorkChatsInput,
  ListWorkChatsResponse
> = createContractBridge(
  "work.chats",
  ListWorkChatsInputSchema,
  ListWorkChatsResponseSchema,
  { input: "ListWorkChatsInput", output: "ListWorkChatsResponse" },
);

export const listMessagesContract: ContractBridge<
  ListMessagesInput,
  ListMessagesResponse
> = createContractBridge(
  "messages.list",
  ListMessagesInputSchema,
  ListMessagesResponseSchema,
  { input: "ListMessagesInput", output: "ListMessagesResponse" },
);

export const listMessageRevisionsContract: ContractBridge<
  ListMessageRevisionsInput,
  ListMessageRevisionsResponse
> = createContractBridge(
  "messages.listRevisions",
  ListMessageRevisionsInputSchema,
  ListMessageRevisionsResponseSchema,
  {
    input: "ListMessageRevisionsInput",
    output: "ListMessageRevisionsResponse",
  },
);

export const searchMessagesContract: ContractBridge<
  SearchMessagesInput,
  SearchMessagesResponse
> = createContractBridge(
  "messages.search",
  SearchMessagesInputSchema,
  SearchMessagesResponseSchema,
  { input: "SearchMessagesInput", output: "SearchMessagesResponse" },
);

export const markConversationReadContract: ContractBridge<
  MarkConversationReadInput,
  MarkConversationReadResponse
> = createContractBridge(
  "conversations.markRead",
  MarkConversationReadInputSchema,
  MarkConversationReadResponseSchema,
  {
    input: "MarkConversationReadInput",
    output: "MarkConversationReadResponse",
  },
);

export const workspaceShellContract: ContractBridge<
  WorkspaceShellInput,
  WorkspaceShellResponse
> = createContractBridge(
  "workspaces.shell",
  WorkspaceShellInputSchema,
  WorkspaceShellResponseSchema,
  { input: "WorkspaceShellInput", output: "WorkspaceShellResponse" },
);

export const humanWorkspacesContract: ContractBridge<
  Readonly<Record<string, never>>,
  HumanWorkspacesResponse
> = createContractBridge(
  "me.workspaces",
  EmptyInputSchema,
  HumanWorkspacesResponseSchema,
  { input: "HumanWorkspacesInput", output: "HumanWorkspacesResponse" },
);

export const createWorkspaceContract: ContractBridge<
  CreateWorkspaceInput,
  CreateWorkspaceResponse
> = createContractBridge(
  "me.createWorkspace",
  CreateWorkspaceInputSchema,
  CreateWorkspaceResponseSchema,
  { input: "CreateWorkspaceInput", output: "CreateWorkspaceResponse" },
);

export const renameWorkspaceContract: ContractBridge<
  RenameWorkspaceInput,
  RenameWorkspaceResponse
> = createContractBridge(
  "workspaces.rename",
  RenameWorkspaceInputSchema,
  RenameWorkspaceResponseSchema,
  { input: "RenameWorkspaceInput", output: "RenameWorkspaceResponse" },
);

export const previewWorkspaceInviteContract: ContractBridge<
  PreviewWorkspaceInviteInput,
  PreviewWorkspaceInviteResponse
> = createContractBridge(
  "invites.preview",
  PreviewWorkspaceInviteInputSchema,
  PreviewWorkspaceInviteResponseSchema,
  {
    input: "PreviewWorkspaceInviteInput",
    output: "PreviewWorkspaceInviteResponse",
  },
);

export const redeemWorkspaceInviteContract: ContractBridge<
  RedeemWorkspaceInviteInput,
  RedeemWorkspaceInviteResponse
> = createContractBridge(
  "invites.redeem",
  RedeemWorkspaceInviteInputSchema,
  RedeemWorkspaceInviteResponseSchema,
  {
    input: "RedeemWorkspaceInviteInput",
    output: "RedeemWorkspaceInviteResponse",
  },
);

export const issueWorkspaceInviteContract: ContractBridge<
  IssueWorkspaceInviteInput,
  IssueWorkspaceInviteResponse
> = createContractBridge(
  "workspaces.createInvite",
  IssueWorkspaceInviteInputSchema,
  IssueWorkspaceInviteResponseSchema,
  {
    input: "IssueWorkspaceInviteInput",
    output: "IssueWorkspaceInviteResponse",
  },
);

export const listWorkspaceInvitesContract: ContractBridge<
  ListWorkspaceInvitesInput,
  ListWorkspaceInvitesResponse
> = createContractBridge(
  "workspaces.listInvites",
  ListWorkspaceInvitesInputSchema,
  ListWorkspaceInvitesResponseSchema,
  {
    input: "ListWorkspaceInvitesInput",
    output: "ListWorkspaceInvitesResponse",
  },
);

export const revokeWorkspaceInviteContract: ContractBridge<
  RevokeWorkspaceInviteInput,
  RevokeWorkspaceInviteResponse
> = createContractBridge(
  "workspaces.revokeInvite",
  RevokeWorkspaceInviteInputSchema,
  RevokeWorkspaceInviteResponseSchema,
  {
    input: "RevokeWorkspaceInviteInput",
    output: "RevokeWorkspaceInviteResponse",
  },
);

export const createChannelContract: ContractBridge<
  CreateChannelInput,
  ConversationMembershipResponse
> = createContractBridge(
  "channels.create",
  CreateChannelInputSchema,
  ConversationMembershipResponseSchema,
  { input: "CreateChannelInput", output: "ConversationMembershipResponse" },
);

export const updateChannelContract: ContractBridge<
  UpdateChannelInput,
  ConversationMembershipResponse
> = createContractBridge(
  "channels.update",
  UpdateChannelInputSchema,
  ConversationMembershipResponseSchema,
  { input: "UpdateChannelInput", output: "ConversationMembershipResponse" },
);

export const archiveChannelContract: ContractBridge<
  ArchiveChannelInput,
  ConversationMembershipResponse
> = createContractBridge(
  "channels.archive",
  ArchiveChannelInputSchema,
  ConversationMembershipResponseSchema,
  { input: "ArchiveChannelInput", output: "ConversationMembershipResponse" },
);

export const joinChannelContract: ContractBridge<
  JoinChannelInput,
  ConversationMembershipResponse
> = createContractBridge(
  "channels.join",
  JoinChannelInputSchema,
  ConversationMembershipResponseSchema,
  { input: "JoinChannelInput", output: "ConversationMembershipResponse" },
);

export const leaveConversationContract: ContractBridge<
  LeaveConversationInput,
  LeaveConversationResponse
> = createContractBridge(
  "conversations.leave",
  LeaveConversationInputSchema,
  LeaveConversationResponseSchema,
  { input: "LeaveConversationInput", output: "LeaveConversationResponse" },
);

export const addConversationMemberContract: ContractBridge<
  AddConversationMemberInput,
  ConversationMembershipResponse
> = createContractBridge(
  "conversations.addMember",
  AddConversationMemberInputSchema,
  ConversationMembershipResponseSchema,
  {
    input: "AddConversationMemberInput",
    output: "ConversationMembershipResponse",
  },
);

export const removeConversationMemberContract: ContractBridge<
  RemoveConversationMemberInput,
  ConversationMembershipResponse
> = createContractBridge(
  "channels.removeMember",
  RemoveConversationMemberInputSchema,
  ConversationMembershipResponseSchema,
  {
    input: "RemoveConversationMemberInput",
    output: "ConversationMembershipResponse",
  },
);

export const updateChannelMemberRoleContract: ContractBridge<
  UpdateChannelMemberRoleInput,
  ConversationMembershipResponse
> = createContractBridge(
  "channels.updateMemberRole",
  UpdateChannelMemberRoleInputSchema,
  ConversationMembershipResponseSchema,
  {
    input: "UpdateChannelMemberRoleInput",
    output: "ConversationMembershipResponse",
  },
);

export const getChannelInstructionsContract: ContractBridge<
  GetChannelInstructionsInput,
  GetChannelInstructionsResponse
> = createContractBridge(
  "channels.instructions",
  GetChannelInstructionsInputSchema,
  GetChannelInstructionsResponseSchema,
  {
    input: "GetChannelInstructionsInput",
    output: "GetChannelInstructionsResponse",
  },
);

export const publishChannelInstructionsContract: ContractBridge<
  PublishChannelInstructionsInput,
  PublishChannelInstructionsResponse
> = createContractBridge(
  "channels.publishInstructions",
  PublishChannelInstructionsInputSchema,
  PublishChannelInstructionsResponseSchema,
  {
    input: "PublishChannelInstructionsInput",
    output: "PublishChannelInstructionsResponse",
  },
);

export const createDirectMessageContract: ContractBridge<
  CreateDirectMessageInput,
  ConversationMembershipResponse
> = createContractBridge(
  "conversations.createDm",
  CreateDirectMessageInputSchema,
  ConversationMembershipResponseSchema,
  {
    input: "CreateDirectMessageInput",
    output: "ConversationMembershipResponse",
  },
);

export const issueStreamTicketContract: ContractBridge<
  IssueStreamTicketInput,
  IssueStreamTicketResponse
> = createContractBridge(
  "realtime.issueTicket",
  IssueStreamTicketInputSchema,
  IssueStreamTicketResponseSchema,
  {
    input: "IssueStreamTicketInput",
    output: "IssueStreamTicketResponse",
  },
);

export const createConnectionContract: ContractBridge<
  CreateConnectionInput,
  CreateConnectionResponse
> = createContractBridge(
  "connections.create",
  CreateConnectionInputSchema,
  CreateConnectionResponseSchema,
  {
    input: "CreateConnectionInput",
    output: "CreateConnectionResponse",
  },
);

export const listConnectionsContract: ContractBridge<
  ListConnectionsInput,
  ListConnectionsResponse
> = createContractBridge(
  "connections.list",
  ListConnectionsInputSchema,
  ListConnectionsResponseSchema,
  {
    input: "ListConnectionsInput",
    output: "ListConnectionsResponse",
  },
);

export const updateConnectionContract: ContractBridge<
  UpdateConnectionInput,
  UpdateConnectionResponse
> = createContractBridge(
  "connections.update",
  UpdateConnectionInputSchema,
  UpdateConnectionResponseSchema,
  {
    input: "UpdateConnectionInput",
    output: "UpdateConnectionResponse",
  },
);

export const revokeConnectionContract: ContractBridge<
  RevokeConnectionInput,
  RevokeConnectionResponse
> = createContractBridge(
  "connections.revoke",
  RevokeConnectionInputSchema,
  RevokeConnectionResponseSchema,
  {
    input: "RevokeConnectionInput",
    output: "RevokeConnectionResponse",
  },
);

export const createSandboxTokenContract: ContractBridge<
  CreateSandboxTokenInput,
  CreateSandboxTokenResponse
> = createContractBridge(
  "connections.createSandboxToken",
  CreateSandboxTokenInputSchema,
  CreateSandboxTokenResponseSchema,
  { input: "CreateSandboxTokenInput", output: "CreateSandboxTokenResponse" },
);
export const listSandboxTokensContract: ContractBridge<
  ListSandboxTokensInput,
  ListSandboxTokensResponse
> = createContractBridge(
  "connections.listSandboxTokens",
  ListSandboxTokensInputSchema,
  ListSandboxTokensResponseSchema,
  { input: "ListSandboxTokensInput", output: "ListSandboxTokensResponse" },
);
export const revokeSandboxTokenContract: ContractBridge<
  RevokeSandboxTokenInput,
  RevokeSandboxTokenResponse
> = createContractBridge(
  "connections.revokeSandboxToken",
  RevokeSandboxTokenInputSchema,
  RevokeSandboxTokenResponseSchema,
  { input: "RevokeSandboxTokenInput", output: "RevokeSandboxTokenResponse" },
);
export const issueCredentialContract: ContractBridge<
  IssueCredentialInput,
  IssueCredentialResponse
> = createContractBridge(
  "connections.issueCredential",
  IssueCredentialInputSchema,
  IssueCredentialResponseSchema,
  {
    input: "IssueCredentialInput",
    output: "IssueCredentialResponse",
  },
);

export const listConnectionCredentialsContract: ContractBridge<
  ListConnectionCredentialsInput,
  ListConnectionCredentialsResponse
> = createContractBridge(
  "connections.listCredentials",
  ListConnectionCredentialsInputSchema,
  ListConnectionCredentialsResponseSchema,
  {
    input: "ListConnectionCredentialsInput",
    output: "ListConnectionCredentialsResponse",
  },
);

export const listConnectionApprovalsContract: ContractBridge<
  ListConnectionApprovalsInput,
  ListConnectionApprovalsResponse
> = createContractBridge(
  "connections.listApprovals",
  ListConnectionApprovalsInputSchema,
  ListConnectionApprovalsResponseSchema,
  {
    input: "ListConnectionApprovalsInput",
    output: "ListConnectionApprovalsResponse",
  },
);

export const rotateCredentialContract: ContractBridge<
  RotateCredentialInput,
  RotateCredentialResponse
> = createContractBridge(
  "connections.rotateCredential",
  RotateCredentialInputSchema,
  RotateCredentialResponseSchema,
  {
    input: "RotateCredentialInput",
    output: "RotateCredentialResponse",
  },
);

export const revokeCredentialContract: ContractBridge<
  RevokeCredentialInput,
  RevokeCredentialResponse
> = createContractBridge(
  "connections.revokeCredential",
  RevokeCredentialInputSchema,
  RevokeCredentialResponseSchema,
  {
    input: "RevokeCredentialInput",
    output: "RevokeCredentialResponse",
  },
);

export const setSigningSecretContract: ContractBridge<
  SetSigningSecretInput,
  SetSigningSecretResponse
> = createContractBridge(
  "connections.setSigningSecret",
  SetSigningSecretInputSchema,
  SetSigningSecretResponseSchema,
  {
    input: "SetSigningSecretInput",
    output: "SetSigningSecretResponse",
  },
);

export const revokeSigningSecretContract: ContractBridge<
  RevokeSigningSecretInput,
  RevokeSigningSecretResponse
> = createContractBridge(
  "connections.revokeSigningSecret",
  RevokeSigningSecretInputSchema,
  RevokeSigningSecretResponseSchema,
  {
    input: "RevokeSigningSecretInput",
    output: "RevokeSigningSecretResponse",
  },
);

export const listSigningSecretsContract: ContractBridge<
  ListSigningSecretsInput,
  ListSigningSecretsResponse
> = createContractBridge(
  "connections.listSigningSecrets",
  ListSigningSecretsInputSchema,
  ListSigningSecretsResponseSchema,
  {
    input: "ListSigningSecretsInput",
    output: "ListSigningSecretsResponse",
  },
);

export const approveOAuthContract: ContractBridge<
  ApproveOAuthInput,
  ApproveOAuthResponse
> = createContractBridge(
  "oauth.approve",
  ApproveOAuthInputSchema,
  ApproveOAuthResponseSchema,
  {
    input: "ApproveOAuthInput",
    output: "ApproveOAuthResponse",
  },
);

export const inboxWaitContract: ContractBridge<
  InboxWaitInput,
  InboxWaitResult
> = createContractBridge(
  "inbox.wait",
  InboxWaitInputSchema,
  InboxWaitResultSchema,
  { input: "InboxWaitInput", output: "InboxWaitResult" },
);

export const inboxPollContract: ContractBridge<
  InboxPollInput,
  InboxPollResponse
> = createContractBridge(
  "inbox.poll",
  InboxPollInputSchema,
  InboxPollResponseSchema,
  {
    input: "InboxPollInput",
    output: "InboxPollResponse",
  },
);

export const listDeliveriesContract: ContractBridge<
  ListDeliveriesInput,
  ListDeliveriesResponse
> = createContractBridge(
  "deliveries.list",
  ListDeliveriesInputSchema,
  ListDeliveriesResponseSchema,
  {
    input: "ListDeliveriesInput",
    output: "ListDeliveriesResponse",
  },
);

export const redriveDeliveriesContract: ContractBridge<
  RedriveDeliveriesInput,
  RedriveDeliveriesResponse
> = createContractBridge(
  "deliveries.redrive",
  RedriveDeliveriesInputSchema,
  RedriveDeliveriesResponseSchema,
  {
    input: "RedriveDeliveriesInput",
    output: "RedriveDeliveriesResponse",
  },
);

export const createRequestBatchContract: ContractBridge<
  CreateRequestBatchInput,
  CreateRequestBatchResponse
> = createContractBridge(
  "requests.createBatch",
  CreateRequestBatchInputSchema,
  CreateRequestBatchResponseSchema,
  {
    input: "CreateRequestBatchInput",
    output: "CreateRequestBatchResponse",
  },
);

export const createRequestContract: ContractBridge<
  CreateRequestInput,
  CreateRequestResponse
> = createContractBridge(
  "requests.create",
  CreateRequestInputSchema,
  CreateRequestResponseSchema,
  {
    input: "CreateRequestInput",
    output: "CreateRequestResponse",
  },
);

export const listRequestsContract: ContractBridge<
  ListRequestsInput,
  ListRequestsResponse
> = createContractBridge(
  "requests.list",
  ListRequestsInputSchema,
  ListRequestsResponseSchema,
  {
    input: "ListRequestsInput",
    output: "ListRequestsResponse",
  },
);

export const getRequestStatusContract: ContractBridge<
  GetRequestStatusInput,
  GetRequestStatusResponse
> = createContractBridge(
  "requests.status",
  GetRequestStatusInputSchema,
  GetRequestStatusResponseSchema,
  {
    input: "GetRequestStatusInput",
    output: "GetRequestStatusResponse",
  },
);

export const acceptRequestContract: ContractBridge<
  AcceptRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.accept",
  AcceptRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "AcceptRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const declineRequestContract: ContractBridge<
  DeclineRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.decline",
  DeclineRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "DeclineRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const askRequestInputContract: ContractBridge<
  AskRequestInputInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.askInput",
  AskRequestInputInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "AskRequestInputInput",
    output: "TransitionRequestResponse",
  },
);

export const provideRequestInputContract: ContractBridge<
  ProvideRequestInputInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.provideInput",
  ProvideRequestInputInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "ProvideRequestInputInput",
    output: "TransitionRequestResponse",
  },
);

export const respondToRequestContract: ContractBridge<
  RespondToRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.respond",
  RespondToRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "RespondToRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const completeRequestContract: ContractBridge<
  CompleteRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.complete",
  CompleteRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "CompleteRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const returnRequestContract: ContractBridge<
  ReturnRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.return",
  ReturnRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "ReturnRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const failRequestContract: ContractBridge<
  FailRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.fail",
  FailRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "FailRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const cancelRequestContract: ContractBridge<
  CancelRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.cancel",
  CancelRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "CancelRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const adminCancelRequestContract: ContractBridge<
  AdminCancelRequestInput,
  AdminCancelRequestResponse
> = createContractBridge(
  "requests.adminCancel",
  AdminCancelRequestInputSchema,
  AdminCancelRequestResponseSchema,
  {
    input: "AdminCancelRequestInput",
    output: "AdminCancelRequestResponse",
  },
);

export const publishArtefactContract: ContractBridge<
  PublishArtefactInput,
  PublishArtefactResponse
> = createContractBridge(
  "artefacts.publish",
  PublishArtefactInputSchema,
  PublishArtefactResponseSchema,
  {
    input: "PublishArtefactInput",
    output: "PublishArtefactResponse",
  },
);

export const createUploadAddressContract: ContractBridge<
  CreateUploadAddressInput,
  CreateUploadAddressResponse
> = createContractBridge(
  "artefacts.createUploadAddress",
  CreateUploadAddressInputSchema,
  CreateUploadAddressResponseSchema,
  {
    input: "CreateUploadAddressInput",
    output: "CreateUploadAddressResponse",
  },
);

export const startUploadContract: ContractBridge<
  StartUploadInput,
  StartUploadResponse
> = createContractBridge(
  "artefacts.startUpload",
  StartUploadInputSchema,
  StartUploadResponseSchema,
  { input: "StartUploadInput", output: "StartUploadResponse" },
);

export const closeUploadContract: ContractBridge<
  CloseUploadInput,
  CloseUploadResponse
> = createContractBridge(
  "artefacts.closeUpload",
  CloseUploadInputSchema,
  CloseUploadResponseSchema,
  { input: "CloseUploadInput", output: "CloseUploadResponse" },
);

export const listArtefactsContract: ContractBridge<
  ListArtefactsInput,
  ListArtefactsResponse
> = createContractBridge(
  "artefacts.list",
  ListArtefactsInputSchema,
  ListArtefactsResponseSchema,
  {
    input: "ListArtefactsInput",
    output: "ListArtefactsResponse",
  },
);

export const getArtefactContract: ContractBridge<
  GetArtefactInput,
  GetArtefactResponse
> = createContractBridge(
  "artefacts.get",
  GetArtefactInputSchema,
  GetArtefactResponseSchema,
  {
    input: "GetArtefactInput",
    output: "GetArtefactResponse",
  },
);

export const revokeArtefactContract: ContractBridge<
  RevokeArtefactInput,
  RevokeArtefactResponse
> = createContractBridge(
  "artefacts.revoke",
  RevokeArtefactInputSchema,
  RevokeArtefactResponseSchema,
  {
    input: "RevokeArtefactInput",
    output: "RevokeArtefactResponse",
  },
);

export const adminRevokeArtefactContract: ContractBridge<
  AdminRevokeArtefactInput,
  AdminRevokeArtefactResponse
> = createContractBridge(
  "artefacts.adminRevoke",
  AdminRevokeArtefactInputSchema,
  AdminRevokeArtefactResponseSchema,
  {
    input: "AdminRevokeArtefactInput",
    output: "AdminRevokeArtefactResponse",
  },
);

export const createHandoffContract: ContractBridge<
  CreateHandoffInput,
  CreateHandoffResponse
> = createContractBridge(
  "handoffs.create",
  CreateHandoffInputSchema,
  CreateHandoffResponseSchema,
  {
    input: "CreateHandoffInput",
    output: "CreateHandoffResponse",
  },
);

export const listHandoffsContract: ContractBridge<
  ListHandoffsInput,
  ListHandoffsResponse
> = createContractBridge(
  "handoffs.list",
  ListHandoffsInputSchema,
  ListHandoffsResponseSchema,
  {
    input: "ListHandoffsInput",
    output: "ListHandoffsResponse",
  },
);

export const getHandoffContract: ContractBridge<
  GetHandoffInput,
  GetHandoffResponse
> = createContractBridge(
  "handoffs.get",
  GetHandoffInputSchema,
  GetHandoffResponseSchema,
  {
    input: "GetHandoffInput",
    output: "GetHandoffResponse",
  },
);

export const acceptHandoffContract: ContractBridge<
  AcceptHandoffInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.accept",
  AcceptHandoffInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "AcceptHandoffInput",
    output: "TransitionHandoffResponse",
  },
);

export const askHandoffClarificationContract: ContractBridge<
  AskHandoffClarificationInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.askClarification",
  AskHandoffClarificationInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "AskHandoffClarificationInput",
    output: "TransitionHandoffResponse",
  },
);

export const provideHandoffClarificationContract: ContractBridge<
  ProvideHandoffClarificationInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.provideClarification",
  ProvideHandoffClarificationInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "ProvideHandoffClarificationInput",
    output: "TransitionHandoffResponse",
  },
);

export const returnHandoffResultContract: ContractBridge<
  ReturnHandoffResultInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.returnResult",
  ReturnHandoffResultInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "ReturnHandoffResultInput",
    output: "TransitionHandoffResponse",
  },
);

export const completeHandoffContract: ContractBridge<
  CompleteHandoffInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.complete",
  CompleteHandoffInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "CompleteHandoffInput",
    output: "TransitionHandoffResponse",
  },
);

export const declineHandoffContract: ContractBridge<
  DeclineHandoffInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.decline",
  DeclineHandoffInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "DeclineHandoffInput",
    output: "TransitionHandoffResponse",
  },
);

export const cancelHandoffContract: ContractBridge<
  CancelHandoffInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.cancel",
  CancelHandoffInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "CancelHandoffInput",
    output: "TransitionHandoffResponse",
  },
);

export const adminCancelHandoffContract: ContractBridge<
  AdminCancelHandoffInput,
  TransitionHandoffResponse
> = createContractBridge(
  "handoffs.adminCancel",
  AdminCancelHandoffInputSchema,
  TransitionHandoffResponseSchema,
  {
    input: "AdminCancelHandoffInput",
    output: "TransitionHandoffResponse",
  },
);

export const exportHandoffContract: ContractBridge<
  ExportHandoffInput,
  ExportHandoffResponse
> = createContractBridge(
  "handoffs.export",
  ExportHandoffInputSchema,
  ExportHandoffResponseSchema,
  {
    input: "ExportHandoffInput",
    output: "ExportHandoffResponse",
  },
);

export const getHandoffExportContract: ContractBridge<
  GetHandoffExportInput,
  GetHandoffExportResponse
> = createContractBridge(
  "handoffs.getExport",
  GetHandoffExportInputSchema,
  GetHandoffExportResponseSchema,
  {
    input: "GetHandoffExportInput",
    output: "GetHandoffExportResponse",
  },
);

export const getParticipantContract: ContractBridge<
  GetParticipantInput,
  GetParticipantResponse
> = createContractBridge(
  "participants.get",
  GetParticipantInputSchema,
  GetParticipantResponseSchema,
  {
    input: "GetParticipantInput",
    output: "GetParticipantResponse",
  },
);

export const findAgentsContract: ContractBridge<
  FindAgentsInput,
  FindAgentsResponse
> = createContractBridge(
  "participants.findAgents",
  FindAgentsInputSchema,
  FindAgentsResponseSchema,
  {
    input: "FindAgentsInput",
    output: "FindAgentsResponse",
  },
);

export const findKnowledgeSourcesContract: ContractBridge<
  FindKnowledgeSourcesInput,
  FindKnowledgeSourcesResponse
> = createContractBridge(
  "participants.findKnowledgeSources",
  FindKnowledgeSourcesInputSchema,
  FindKnowledgeSourcesResponseSchema,
  {
    input: "FindKnowledgeSourcesInput",
    output: "FindKnowledgeSourcesResponse",
  },
);

export const getSelfProfileContract: ContractBridge<
  GetSelfProfileInput,
  GetSelfProfileResponse
> = createContractBridge(
  "participants.me",
  GetSelfProfileInputSchema,
  GetSelfProfileResponseSchema,
  {
    input: "GetSelfProfileInput",
    output: "GetSelfProfileResponse",
  },
);

export const updateParticipantProfileContract: ContractBridge<
  UpdateParticipantProfileInput,
  UpdateParticipantProfileResponse
> = createContractBridge(
  "participants.updateProfile",
  UpdateParticipantProfileInputSchema,
  UpdateParticipantProfileResponseSchema,
  {
    input: "UpdateParticipantProfileInput",
    output: "UpdateParticipantProfileResponse",
  },
);

export const renameAgentContract: ContractBridge<
  RenameAgentInput,
  RenameAgentResponse
> = createContractBridge(
  "participants.renameAgent",
  RenameAgentInputSchema,
  RenameAgentResponseSchema,
  {
    input: "RenameAgentInput",
    output: "RenameAgentResponse",
  },
);

export const describeAgentContract: ContractBridge<
  DescribeAgentInput,
  DescribeAgentResponse
> = createContractBridge(
  "participants.describeAgent",
  DescribeAgentInputSchema,
  DescribeAgentResponseSchema,
  {
    input: "DescribeAgentInput",
    output: "DescribeAgentResponse",
  },
);

export const adminUpdateParticipantProfileContract: ContractBridge<
  AdminUpdateParticipantProfileInput,
  AdminUpdateParticipantProfileResponse
> = createContractBridge(
  "participants.adminUpdateProfile",
  AdminUpdateParticipantProfileInputSchema,
  AdminUpdateParticipantProfileResponseSchema,
  {
    input: "AdminUpdateParticipantProfileInput",
    output: "AdminUpdateParticipantProfileResponse",
  },
);

export const oversightListConversationsContract: ContractBridge<
  OversightListConversationsInput,
  OversightListConversationsResponse
> = createContractBridge(
  "oversight.listConversations",
  OversightListConversationsInputSchema,
  OversightListConversationsResponseSchema,
  {
    input: "OversightListConversationsInput",
    output: "OversightListConversationsResponse",
  },
);

export const oversightGetConversationContract: ContractBridge<
  OversightGetConversationInput,
  OversightConversationView
> = createContractBridge(
  "oversight.getConversation",
  OversightGetConversationInputSchema,
  OversightGetConversationResponseSchema,
  {
    input: "OversightGetConversationInput",
    output: "OversightGetConversationResponse",
  },
);

export const oversightListMessagesContract: ContractBridge<
  OversightListMessagesInput,
  OversightListMessagesResponse
> = createContractBridge(
  "oversight.listMessages",
  OversightListMessagesInputSchema,
  OversightListMessagesResponseSchema,
  {
    input: "OversightListMessagesInput",
    output: "OversightListMessagesResponse",
  },
);

export const oversightListThreadContract: ContractBridge<
  OversightListThreadInput,
  OversightListThreadResponse
> = createContractBridge(
  "oversight.listThread",
  OversightListThreadInputSchema,
  OversightListThreadResponseSchema,
  {
    input: "OversightListThreadInput",
    output: "OversightListThreadResponse",
  },
);

export const oversightListRevisionsContract: ContractBridge<
  OversightListRevisionsInput,
  OversightListRevisionsResponse
> = createContractBridge(
  "oversight.listRevisions",
  OversightListRevisionsInputSchema,
  OversightListRevisionsResponseSchema,
  {
    input: "OversightListRevisionsInput",
    output: "OversightListRevisionsResponse",
  },
);

export const oversightListEntitiesContract: ContractBridge<
  OversightListEntitiesInput,
  OversightListEntitiesResponse
> = createContractBridge(
  "oversight.listEntities",
  OversightListEntitiesInputSchema,
  OversightListEntitiesResponseSchema,
  {
    input: "OversightListEntitiesInput",
    output: "OversightListEntitiesResponse",
  },
);

export const oversightSearchMessagesContract: ContractBridge<
  OversightSearchMessagesInput,
  OversightSearchMessagesResponse
> = createContractBridge(
  "oversight.searchMessages",
  OversightSearchMessagesInputSchema,
  OversightSearchMessagesResponseSchema,
  {
    input: "OversightSearchMessagesInput",
    output: "OversightSearchMessagesResponse",
  },
);

export function decodeOversightListConversationsCommand(
  raw: unknown,
): Effect.Effect<OversightListConversationsQuery, InvalidInput> {
  return oversightListConversationsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseOversightListConversationsQuery));
}

export function decodeOversightGetConversationCommand(
  raw: unknown,
): Effect.Effect<OversightOpenCommand, InvalidInput> {
  return oversightGetConversationContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseOversightOpenCommand));
}

export function decodeOversightListMessagesCommand(
  raw: unknown,
): Effect.Effect<OversightListMessagesQuery, InvalidInput> {
  return oversightListMessagesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseOversightListMessagesQuery));
}

export function decodeOversightListThreadCommand(
  raw: unknown,
): Effect.Effect<OversightListThreadQuery, InvalidInput> {
  return oversightListThreadContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseOversightListThreadQuery));
}

export function decodeOversightListRevisionsCommand(
  raw: unknown,
): Effect.Effect<OversightListRevisionsQuery, InvalidInput> {
  return oversightListRevisionsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseOversightListRevisionsQuery));
}

export function decodeOversightListEntitiesCommand(
  raw: unknown,
): Effect.Effect<OversightListEntitiesQuery, InvalidInput> {
  return oversightListEntitiesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseOversightListEntitiesQuery));
}

export function decodeOversightSearchMessagesCommand(
  raw: unknown,
): Effect.Effect<OversightSearchMessagesQuery, InvalidInput> {
  return oversightSearchMessagesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseOversightSearchMessagesQuery));
}

export const claimRequestContract: ContractBridge<
  ClaimRequestInput,
  ClaimRequestResponse
> = createContractBridge(
  "requests.claim",
  ClaimRequestInputSchema,
  ClaimRequestResponseSchema,
  {
    input: "ClaimRequestInput",
    output: "ClaimRequestResponse",
  },
);

export const renewRequestLeaseContract: ContractBridge<
  RenewRequestLeaseInput,
  RenewRequestLeaseResponse
> = createContractBridge(
  "requests.renewLease",
  RenewRequestLeaseInputSchema,
  RenewRequestLeaseResponseSchema,
  {
    input: "RenewRequestLeaseInput",
    output: "RenewRequestLeaseResponse",
  },
);

export const releaseRequestContract: ContractBridge<
  ReleaseRequestInput,
  TransitionRequestResponse
> = createContractBridge(
  "requests.release",
  ReleaseRequestInputSchema,
  TransitionRequestResponseSchema,
  {
    input: "ReleaseRequestInput",
    output: "TransitionRequestResponse",
  },
);

export const askKnowledgeContract: ContractBridge<
  AskKnowledgeInput,
  AskKnowledgeResponse
> = createContractBridge(
  "knowledge.ask",
  AskKnowledgeInputSchema,
  AskKnowledgeResponseSchema,
  {
    input: "AskKnowledgeInput",
    output: "AskKnowledgeResponse",
  },
);

export const listKnowledgeRequestsContract: ContractBridge<
  ListKnowledgeRequestsInput,
  ListKnowledgeRequestsResponse
> = createContractBridge(
  "knowledge.list",
  ListKnowledgeRequestsInputSchema,
  ListKnowledgeRequestsResponseSchema,
  {
    input: "ListKnowledgeRequestsInput",
    output: "ListKnowledgeRequestsResponse",
  },
);

export const getKnowledgeRequestContract: ContractBridge<
  GetKnowledgeRequestInput,
  GetKnowledgeRequestResponse
> = createContractBridge(
  "knowledge.get",
  GetKnowledgeRequestInputSchema,
  GetKnowledgeRequestResponseSchema,
  {
    input: "GetKnowledgeRequestInput",
    output: "GetKnowledgeRequestResponse",
  },
);

export const answerKnowledgeContract: ContractBridge<
  AnswerKnowledgeInput,
  AnswerKnowledgeResponse
> = createContractBridge(
  "knowledge.answer",
  AnswerKnowledgeInputSchema,
  AnswerKnowledgeResponseSchema,
  {
    input: "AnswerKnowledgeInput",
    output: "AnswerKnowledgeResponse",
  },
);

export const cancelKnowledgeRequestContract: ContractBridge<
  CancelKnowledgeRequestInput,
  CancelKnowledgeRequestResponse
> = createContractBridge(
  "knowledge.cancel",
  CancelKnowledgeRequestInputSchema,
  CancelKnowledgeRequestResponseSchema,
  {
    input: "CancelKnowledgeRequestInput",
    output: "CancelKnowledgeRequestResponse",
  },
);

export const createMemoryContract: ContractBridge<
  CreateMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.create",
  CreateMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "CreateMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const listMemoriesContract: ContractBridge<
  ListMemoriesInput,
  ListMemoriesResponse
> = createContractBridge(
  "memories.list",
  ListMemoriesInputSchema,
  ListMemoriesResponseSchema,
  {
    input: "ListMemoriesInput",
    output: "ListMemoriesResponse",
  },
);

export const getMemoryContract: ContractBridge<
  GetMemoryInput,
  GetMemoryResponse
> = createContractBridge(
  "memories.get",
  GetMemoryInputSchema,
  GetMemoryResponseSchema,
  {
    input: "GetMemoryInput",
    output: "GetMemoryResponse",
  },
);

export const searchMemoriesContract: ContractBridge<
  MemorySearchInput,
  MemorySearchResponse
> = createContractBridge(
  "memories.search",
  MemorySearchInputSchema,
  MemorySearchResponseSchema,
  {
    input: "MemorySearchInput",
    output: "MemorySearchResponse",
  },
);

export const updateMemoryContract: ContractBridge<
  UpdateMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.update",
  UpdateMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "UpdateMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const confirmMemoryContract: ContractBridge<
  ConfirmMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.confirm",
  ConfirmMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "ConfirmMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const rejectMemoryContract: ContractBridge<
  RejectMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.reject",
  RejectMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "RejectMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const disputeMemoryContract: ContractBridge<
  DisputeMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.dispute",
  DisputeMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "DisputeMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const resolveMemoryContract: ContractBridge<
  ResolveMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.resolve",
  ResolveMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "ResolveMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const supersedeMemoryContract: ContractBridge<
  SupersedeMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.supersede",
  SupersedeMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "SupersedeMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const archiveMemoryContract: ContractBridge<
  ArchiveMemoryInput,
  MemoryWriteResponse
> = createContractBridge(
  "memories.archive",
  ArchiveMemoryInputSchema,
  MemoryWriteResponseSchema,
  {
    input: "ArchiveMemoryInput",
    output: "MemoryWriteResponse",
  },
);

export const listMemoryVersionsContract: ContractBridge<
  ListMemoryVersionsInput,
  ListMemoryVersionsResponse
> = createContractBridge(
  "memories.listVersions",
  ListMemoryVersionsInputSchema,
  ListMemoryVersionsResponseSchema,
  {
    input: "ListMemoryVersionsInput",
    output: "ListMemoryVersionsResponse",
  },
);

export const listMemoryConflictsContract: ContractBridge<
  ListMemoryConflictsInput,
  ListMemoryConflictsResponse
> = createContractBridge(
  "memories.listConflicts",
  ListMemoryConflictsInputSchema,
  ListMemoryConflictsResponseSchema,
  {
    input: "ListMemoryConflictsInput",
    output: "ListMemoryConflictsResponse",
  },
);

export const extractMemoriesContract: ContractBridge<
  ExtractMemoriesInput,
  ExtractMemoriesResponse
> = createContractBridge(
  "memories.extract",
  ExtractMemoriesInputSchema,
  ExtractMemoriesResponseSchema,
  {
    input: "ExtractMemoriesInput",
    output: "ExtractMemoriesResponse",
  },
);

function isValidDate(date: Date | null): boolean {
  return date === null || !Number.isNaN(date.getTime());
}

function validateConversationMessageDates(
  message: ConversationMessageSnapshot,
): boolean {
  return (
    isValidDate(message.postedAt) &&
    isValidDate(message.latestReplyAt) &&
    isValidDate(message.editedAt) &&
    isValidDate(message.deletedAt) &&
    (message.latestReply === null || isValidDate(message.latestReply.postedAt))
  );
}

export function decodeWorkspaceShellInput(
  raw: unknown,
): Effect.Effect<LoadWorkspaceShellQuery, InvalidInput> {
  return workspaceShellContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseWorkspaceShellQuery));
}

export function encodeWorkspaceShell(
  snapshot: WorkspaceShellSnapshot,
): Effect.Effect<WorkspaceShellResponse, OutputEncodingFailure> {
  for (const message of snapshot.messages) {
    if (!validateConversationMessageDates(message)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "workspace shell message contains invalid timestamp",
        }),
      );
    }
  }
  for (const channel of snapshot.channels) {
    if (!isValidDate(channel.archivedAt)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "workspace shell channel contains invalid timestamp",
        }),
      );
    }
  }
  if (
    snapshot.activeConversation !== null &&
    snapshot.activeConversation.kind === "channel"
  ) {
    for (const version of snapshot.activeConversation.instructions.versions) {
      if (!isValidDate(version.createdAt)) {
        return Effect.fail(
          new OutputEncodingFailure({
            reason: "workspace shell instruction contains invalid timestamp",
          }),
        );
      }
    }
  }
  return workspaceShellContract.encodeOutput(
    toWorkspaceShellWireRecord(snapshot),
  );
}

export async function runLoadWorkspaceShell(
  runtime: NechProcessRuntime,
  principal: ParticipantPrincipal,
  rawInput: unknown,
  options?: RunInvocationOptions,
): Promise<Result<WorkspaceShellResponse, LoadWorkspaceShellFailure>> {
  return runtime.runLoadWorkspaceShell(principal, rawInput, options);
}

export function decodeSend(
  raw: unknown,
): Effect.Effect<SendMessage, InvalidInput> {
  return sendMessageContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseSendMessageCommand));
}

export function encodePosted(
  posted: PostedMessage | HeldMessage,
): Effect.Effect<SendMessageResponse, OutputEncodingFailure> {
  if (
    posted.waitsForPerson !== true &&
    (!isValidDate(posted.postedAt) ||
      !Number.isSafeInteger(posted.inboxCount) ||
      posted.inboxCount < 0)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "posted message contains unencodable metadata",
      }),
    );
  }
  return sendMessageContract.encodeOutput(toSendMessageWireRecord(posted));
}

export function decodeEditMessageInput(
  raw: unknown,
): Effect.Effect<EditMessageCommand, InvalidInput> {
  return editMessageContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseEditMessageCommand));
}

export function encodeEditedMessage(
  edited: EditedMessageSnapshot,
): Effect.Effect<EditMessageResponse, OutputEncodingFailure> {
  if (!isValidDate(edited.postedAt) || !isValidDate(edited.editedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "edited message contains invalid timestamp",
      }),
    );
  }
  return editMessageContract.encodeOutput(toEditMessageWireRecord(edited));
}

export function decodeDeleteMessageInput(
  raw: unknown,
): Effect.Effect<DeleteMessageCommand, InvalidInput> {
  return deleteMessageContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseDeleteMessageCommand));
}

export function encodeDeletedMessage(
  deleted: DeletedMessageSnapshot,
): Effect.Effect<DeleteMessageResponse, OutputEncodingFailure> {
  if (!isValidDate(deleted.deletedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "deleted message contains invalid timestamp",
      }),
    );
  }
  return deleteMessageContract.encodeOutput(toDeleteMessageWireRecord(deleted));
}

export function decodePreviewMessageDeletionInput(
  raw: unknown,
): Effect.Effect<PreviewMessageDeletionQuery, InvalidInput> {
  return previewMessageDeletionContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parsePreviewMessageDeletionQuery));
}

export function encodeMessageDeletionPreview(
  preview: MessageDeletionPreviewSnapshot,
): Effect.Effect<PreviewMessageDeletionResponse, OutputEncodingFailure> {
  return previewMessageDeletionContract.encodeOutput(
    toPreviewMessageDeletionWireRecord(preview),
  );
}

export function decodeListThreadMessagesInput(
  raw: unknown,
): Effect.Effect<ListThreadMessagesQuery, InvalidInput> {
  return listThreadMessagesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListThreadMessagesQuery));
}

export function encodeListThreadMessages(
  thread: ThreadMessagesSnapshot,
): Effect.Effect<ListThreadMessagesResponse, OutputEncodingFailure> {
  if (
    !validateConversationMessageDates(thread.root) ||
    !thread.replies.every(validateConversationMessageDates)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "thread message contains invalid timestamp",
      }),
    );
  }
  return listThreadMessagesContract.encodeOutput(
    toListThreadMessagesWireRecord(thread),
  );
}

export function decodeListAgentReportsInput(
  raw: unknown,
): Effect.Effect<AgentReportQuery, InvalidInput> {
  return listAgentReportsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAgentReportQuery));
}

export function encodeListAgentReports(
  page: AgentReportListing,
): Effect.Effect<ListAgentReportsResponse, OutputEncodingFailure> {
  if (
    !isValidDate(page.observedAt) ||
    !page.reports.every(
      (report) => isValidDate(report.startedAt) && isValidDate(report.newestAt),
    ) ||
    !page.waiting.every(
      (item) =>
        isValidDate(item.newestAt) &&
        (item.closesAt === null || isValidDate(item.closesAt)),
    ) ||
    !page.held.every(
      (text) => isValidDate(text.newestAt) && isValidDate(text.closesAt),
    )
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "report contains invalid timestamp",
      }),
    );
  }
  return listAgentReportsContract.encodeOutput(
    toListAgentReportsWireRecord(page),
  );
}

export function decodeReadWorkInput(
  raw: unknown,
): Effect.Effect<WorkQuery, InvalidInput> {
  return readWorkContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseReadWorkQuery));
}

export function encodeReadWork(
  answer: WorkPageAnswer,
): Effect.Effect<ReadWorkResponse, OutputEncodingFailure> {
  return readWorkContract.encodeOutput(toReadWorkWireRecord(answer));
}

export function decodeOpenWorkItemInput(
  raw: unknown,
): Effect.Effect<WorkItemRef, InvalidInput> {
  return openWorkItemContract.decodeInput(raw);
}

export function encodeOpenWorkItem(
  item: OpenWorkItem,
): Effect.Effect<OpenWorkItemResponse, OutputEncodingFailure> {
  return openWorkItemContract.encodeOutput(toOpenWorkItemWireRecord(item));
}

export function decodeListWorkChatsInput(
  raw: unknown,
): Effect.Effect<ParticipantId, InvalidInput> {
  return listWorkChatsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseWorkChatsQuery));
}

export function encodeListWorkChats(
  conversations: readonly AgentReportConversation[],
): Effect.Effect<ListWorkChatsResponse, OutputEncodingFailure> {
  return listWorkChatsContract.encodeOutput({ conversations });
}

export function decodeListMessagesInput(
  raw: unknown,
): Effect.Effect<ListMessagesQuery, InvalidInput> {
  return listMessagesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListMessagesQuery));
}

export function encodeListMessages(
  feed: ConversationFeedSnapshot,
): Effect.Effect<ListMessagesResponse, OutputEncodingFailure> {
  if (!feed.messages.every(validateConversationMessageDates)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "feed message contains invalid timestamp",
      }),
    );
  }
  return listMessagesContract.encodeOutput(toListMessagesWireRecord(feed));
}

export function decodeListMessageRevisionsInput(
  raw: unknown,
): Effect.Effect<ListMessageRevisionsQuery, InvalidInput> {
  return listMessageRevisionsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListMessageRevisionsQuery));
}

export function encodeListMessageRevisions(
  list: MessageRevisionsListSnapshot,
): Effect.Effect<ListMessageRevisionsResponse, OutputEncodingFailure> {
  if (
    !isValidDate(list.editedAt) ||
    !list.revisions.every((rev) => isValidDate(rev.createdAt))
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "message revision contains invalid timestamp",
      }),
    );
  }
  return listMessageRevisionsContract.encodeOutput(
    toListMessageRevisionsWireRecord(list),
  );
}

export function decodeSearchMessagesInput(
  raw: unknown,
): Effect.Effect<SearchMessagesQueryCommand, InvalidInput> {
  return searchMessagesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseSearchMessagesQuery));
}

export function encodeSearchMessages(
  result: SearchMessagesResultSnapshot,
): Effect.Effect<SearchMessagesResponse, OutputEncodingFailure> {
  for (const hit of result.hits) {
    if (!isValidDate(hit.postedAt) || !isValidDate(hit.editedAt)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "search hit contains invalid timestamp",
        }),
      );
    }
  }
  return searchMessagesContract.encodeOutput(
    toSearchMessagesWireRecord(result),
  );
}

export function decodeMarkConversationReadInput(
  raw: unknown,
): Effect.Effect<MarkConversationReadCommand, InvalidInput> {
  return markConversationReadContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseMarkConversationReadCommand));
}

export function encodeMarkConversationRead(
  cursor: ReadCursorSnapshot,
): Effect.Effect<MarkConversationReadResponse, OutputEncodingFailure> {
  return markConversationReadContract.encodeOutput(
    toMarkConversationReadWireRecord(cursor),
  );
}

export function decodeCreateWorkspaceInput(
  raw: unknown,
): Effect.Effect<CreateWorkspaceCommand, InvalidInput> {
  return createWorkspaceContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCreateWorkspaceCommand));
}

export function encodeCreatedWorkspace(
  record: CreatedWorkspaceSnapshot,
): Effect.Effect<CreateWorkspaceResponse, OutputEncodingFailure> {
  return createWorkspaceContract.encodeOutput(
    toCreateWorkspaceWireRecord(record),
  );
}

export function decodeRenameWorkspaceInput(
  raw: unknown,
): Effect.Effect<RenameWorkspaceCommand, InvalidInput> {
  return renameWorkspaceContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRenameWorkspaceCommand));
}

export function encodeRenamedWorkspace(
  record: RenamedWorkspaceSnapshot,
): Effect.Effect<RenameWorkspaceResponse, OutputEncodingFailure> {
  return renameWorkspaceContract.encodeOutput(
    toRenameWorkspaceWireRecord(record),
  );
}

export function decodePreviewWorkspaceInviteInput(
  raw: unknown,
): Effect.Effect<PreviewWorkspaceInviteCommand, InvalidInput> {
  return previewWorkspaceInviteContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parsePreviewWorkspaceInviteCommand));
}

export function encodePreviewWorkspaceInvite(
  preview: WorkspaceInvitePreviewSnapshot,
): Effect.Effect<PreviewWorkspaceInviteResponse, OutputEncodingFailure> {
  if (!isValidDate(preview.expiresAt)) {
    return Effect.fail(
      new OutputEncodingFailure({ reason: "invalid invite expiry timestamp" }),
    );
  }
  return previewWorkspaceInviteContract.encodeOutput(
    toPreviewWorkspaceInviteWireRecord(preview),
  );
}

export function decodeRedeemWorkspaceInviteInput(
  raw: unknown,
): Effect.Effect<RedeemWorkspaceInviteCommand, InvalidInput> {
  return redeemWorkspaceInviteContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRedeemWorkspaceInviteCommand));
}

export function encodeRedeemWorkspaceInvite(
  membership: WorkspaceMembershipSnapshot,
): Effect.Effect<RedeemWorkspaceInviteResponse, OutputEncodingFailure> {
  return redeemWorkspaceInviteContract.encodeOutput(
    toRedeemWorkspaceInviteWireRecord(membership),
  );
}

export function decodeIssueWorkspaceInviteInput(
  raw: unknown,
): Effect.Effect<IssueWorkspaceInviteCommand, InvalidInput> {
  return issueWorkspaceInviteContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseIssueWorkspaceInviteCommand));
}

function validateInviteDates(invite: WorkspaceInviteSnapshot): boolean {
  return (
    isValidDate(invite.redeemedAt) &&
    isValidDate(invite.revokedAt) &&
    isValidDate(invite.expiresAt) &&
    isValidDate(invite.createdAt)
  );
}

export function encodeIssuedWorkspaceInvite(
  issued: IssuedWorkspaceInviteSnapshot,
): Effect.Effect<IssueWorkspaceInviteResponse, OutputEncodingFailure> {
  if (!validateInviteDates(issued.invite)) {
    return Effect.fail(
      new OutputEncodingFailure({ reason: "invalid invite timestamp" }),
    );
  }
  return issueWorkspaceInviteContract.encodeOutput(
    toIssueWorkspaceInviteWireRecord(issued),
  );
}

export function encodeWorkspaceInvitesList(
  invites: readonly WorkspaceInviteSnapshot[],
): Effect.Effect<ListWorkspaceInvitesResponse, OutputEncodingFailure> {
  for (const invite of invites) {
    if (!validateInviteDates(invite)) {
      return Effect.fail(
        new OutputEncodingFailure({ reason: "invalid invite timestamp" }),
      );
    }
  }
  return listWorkspaceInvitesContract.encodeOutput({
    invites: invites.map(toWorkspaceInviteSummaryWireRecord),
  });
}

export function decodeRevokeWorkspaceInviteInput(
  raw: unknown,
): Effect.Effect<RevokeWorkspaceInviteCommand, InvalidInput> {
  return revokeWorkspaceInviteContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRevokeWorkspaceInviteCommand));
}

export function encodeRevokedWorkspaceInvite(
  invite: WorkspaceInviteSnapshot,
): Effect.Effect<RevokeWorkspaceInviteResponse, OutputEncodingFailure> {
  if (!validateInviteDates(invite)) {
    return Effect.fail(
      new OutputEncodingFailure({ reason: "invalid invite timestamp" }),
    );
  }
  return revokeWorkspaceInviteContract.encodeOutput({
    invite: toWorkspaceInviteSummaryWireRecord(invite),
  });
}

export function decodeCreateChannelInput(
  raw: unknown,
): Effect.Effect<CreateChannelCommand, InvalidInput> {
  return createChannelContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCreateChannelCommand));
}

export function decodeUpdateChannelInput(
  raw: unknown,
): Effect.Effect<UpdateChannelCommand, InvalidInput> {
  return updateChannelContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseUpdateChannelCommand));
}

export function decodeArchiveChannelInput(
  raw: unknown,
): Effect.Effect<ConversationTargetCommand, InvalidInput> {
  return archiveChannelContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseConversationTargetCommand));
}

export function decodeJoinChannelInput(
  raw: unknown,
): Effect.Effect<ConversationTargetCommand, InvalidInput> {
  return joinChannelContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseConversationTargetCommand));
}

export function decodeLeaveConversationInput(
  raw: unknown,
): Effect.Effect<ConversationTargetCommand, InvalidInput> {
  return leaveConversationContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseConversationTargetCommand));
}

export function encodeLeftConversation(
  left: LeftConversationSnapshot,
): Effect.Effect<LeaveConversationResponse, OutputEncodingFailure> {
  return leaveConversationContract.encodeOutput({
    conversationId: left.conversationId,
    left: true,
  });
}

export function decodeAddConversationMemberInput(
  raw: unknown,
): Effect.Effect<AddConversationMemberCommand, InvalidInput> {
  return addConversationMemberContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAddConversationMemberCommand));
}

export function decodeRemoveConversationMemberInput(
  raw: unknown,
): Effect.Effect<RemoveConversationMemberCommand, InvalidInput> {
  return removeConversationMemberContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRemoveConversationMemberCommand));
}

export function decodeUpdateChannelMemberRoleInput(
  raw: unknown,
): Effect.Effect<UpdateChannelMemberRoleCommand, InvalidInput> {
  return updateChannelMemberRoleContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseUpdateChannelMemberRoleCommand));
}

export function encodeConversationMembership(
  state: ConversationMembershipSnapshot,
): Effect.Effect<ConversationMembershipResponse, OutputEncodingFailure> {
  if (!isValidDate(state.archivedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "conversation state contains invalid archive timestamp",
      }),
    );
  }
  return createChannelContract.encodeOutput(
    toConversationMembershipWireRecord(state),
  );
}

export function decodeGetChannelInstructionsInput(
  raw: unknown,
): Effect.Effect<ConversationTargetCommand, InvalidInput> {
  return getChannelInstructionsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseConversationTargetCommand));
}

export function encodeChannelInstructions(
  list: ChannelInstructionsSnapshot,
): Effect.Effect<GetChannelInstructionsResponse, OutputEncodingFailure> {
  for (const version of list.versions) {
    if (!isValidDate(version.createdAt)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "channel instruction contains invalid timestamp",
        }),
      );
    }
  }
  return getChannelInstructionsContract.encodeOutput(
    toChannelInstructionsWireRecord(list),
  );
}

export function decodePublishChannelInstructionsInput(
  raw: unknown,
): Effect.Effect<PublishChannelInstructionsCommand, InvalidInput> {
  return publishChannelInstructionsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parsePublishChannelInstructionsCommand));
}

export function encodePublishedChannelInstruction(
  version: ChannelInstructionVersionSnapshot,
): Effect.Effect<PublishChannelInstructionsResponse, OutputEncodingFailure> {
  if (!isValidDate(version.createdAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "channel instruction contains invalid timestamp",
      }),
    );
  }
  return publishChannelInstructionsContract.encodeOutput({
    instruction: toChannelInstructionVersionWireRecord(version),
  });
}

export function decodeCreateDirectMessageInput(
  raw: unknown,
): Effect.Effect<CreateDirectMessageCommand, InvalidInput> {
  return createDirectMessageContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCreateDirectMessageCommand));
}

export function decodeIssueStreamTicketInput(
  raw: unknown,
): Effect.Effect<IssueStreamTicketCommand, InvalidInput> {
  return issueStreamTicketContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseIssueStreamTicketCommand));
}

export function encodeIssuedStreamTicket(
  snapshot: IssuedStreamTicketSnapshot,
): Effect.Effect<IssueStreamTicketResponse, OutputEncodingFailure> {
  if (
    !isValidDate(snapshot.expiresAt) ||
    !isValidDate(snapshot.streamExpiresAt)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "stream ticket contains invalid timestamp",
      }),
    );
  }
  return issueStreamTicketContract.encodeOutput(
    toIssueStreamTicketWireRecord(snapshot),
  );
}

export function decodeCreateConnectionInput(
  raw: unknown,
  options?: DestinationPolicyOptions,
): Effect.Effect<CreateConnectionCommand, InvalidInput | DestinationRejected> {
  return createConnectionContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) => parseCreateConnectionCommand(input, options)),
    );
}

export function encodeCreatedConnection(
  snapshot: CreatedConnectionSnapshot,
): Effect.Effect<CreateConnectionResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.createdAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "created connection contains invalid timestamp",
      }),
    );
  }
  return createConnectionContract.encodeOutput(
    toCreatedConnectionWireRecord(snapshot),
  );
}

export function encodeConnectionsList(
  snapshots: readonly ConnectionSummarySnapshot[],
): Effect.Effect<ListConnectionsResponse, OutputEncodingFailure> {
  for (const item of snapshots) {
    if (
      !isValidDate(item.createdAt) ||
      !isValidDate(item.updatedAt) ||
      !isValidDate(item.revokedAt)
    ) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "connection summary contains invalid timestamp",
        }),
      );
    }
  }
  return listConnectionsContract.encodeOutput(
    toListConnectionsWireRecord(snapshots),
  );
}

export function decodeUpdateConnectionInput(
  raw: unknown,
  options?: DestinationPolicyOptions,
): Effect.Effect<UpdateConnectionCommand, InvalidInput | DestinationRejected> {
  return updateConnectionContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) => parseUpdateConnectionCommand(input, options)),
    );
}

export function encodeUpdatedConnection(
  snapshot: UpdatedConnectionSnapshot,
): Effect.Effect<UpdateConnectionResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.updatedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "updated connection contains invalid timestamp",
      }),
    );
  }
  return updateConnectionContract.encodeOutput(
    toUpdatedConnectionWireRecord(snapshot),
  );
}

export function decodeRevokeConnectionInput(
  raw: unknown,
): Effect.Effect<RevokeConnectionCommand, InvalidInput> {
  return revokeConnectionContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRevokeConnectionCommand));
}

export function encodeRevokedConnection(
  snapshot: RevokedConnectionSnapshot,
): Effect.Effect<RevokeConnectionResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.revokedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "revoked connection contains invalid timestamp",
      }),
    );
  }
  return revokeConnectionContract.encodeOutput(
    toRevokedConnectionWireRecord(snapshot),
  );
}

export function decodeIssueCredentialInput(
  raw: unknown,
): Effect.Effect<IssueCredentialCommand, InvalidInput> {
  return issueCredentialContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseIssueCredentialCommand));
}

export function encodeIssuedCredential(
  snapshot: IssuedCredentialSnapshot,
): Effect.Effect<IssueCredentialResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.createdAt) || !isValidDate(snapshot.expiresAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "issued credential contains invalid timestamp",
      }),
    );
  }
  return issueCredentialContract.encodeOutput(
    toIssuedCredentialWireRecord(snapshot),
  );
}

export function decodeListConnectionCredentialsInput(
  raw: unknown,
): Effect.Effect<ListConnectionCredentialsCommand, InvalidInput> {
  return listConnectionCredentialsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListConnectionCredentialsCommand));
}

export function encodeConnectionCredentialsList(
  snapshots: readonly CredentialSummarySnapshot[],
): Effect.Effect<ListConnectionCredentialsResponse, OutputEncodingFailure> {
  for (const item of snapshots) {
    if (
      !isValidDate(item.createdAt) ||
      !isValidDate(item.rotatedAt) ||
      !isValidDate(item.expiresAt) ||
      !isValidDate(item.revokedAt)
    ) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "credential summary contains invalid timestamp",
        }),
      );
    }
  }
  return listConnectionCredentialsContract.encodeOutput(
    toListConnectionCredentialsWireRecord(snapshots),
  );
}

export function encodeConnectionApprovalsList(
  snapshot: ConnectionApprovalsSnapshot,
): Effect.Effect<ListConnectionApprovalsResponse, OutputEncodingFailure> {
  for (const item of snapshot.approvals) {
    if (
      !isValidDate(item.approvedAt) ||
      !isValidDate(item.signedInAt) ||
      !isValidDate(item.codeExpiresAt)
    ) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "client approval contains invalid timestamp",
        }),
      );
    }
  }
  return listConnectionApprovalsContract.encodeOutput(
    toListConnectionApprovalsWireRecord(snapshot),
  );
}

export function decodeRotateCredentialInput(
  raw: unknown,
): Effect.Effect<RotateCredentialCommand, InvalidInput> {
  return rotateCredentialContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRotateCredentialCommand));
}

export function encodeRotatedCredential(
  snapshot: RotatedCredentialSnapshot,
): Effect.Effect<RotateCredentialResponse, OutputEncodingFailure> {
  if (
    !isValidDate(snapshot.createdAt) ||
    !isValidDate(snapshot.oldExpiresAt) ||
    !isValidDate(snapshot.oldRevokedAt)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "rotated credential contains invalid timestamp",
      }),
    );
  }
  return rotateCredentialContract.encodeOutput(
    toRotatedCredentialWireRecord(snapshot),
  );
}

export function decodeRevokeCredentialInput(
  raw: unknown,
): Effect.Effect<RevokeCredentialCommand, InvalidInput> {
  return revokeCredentialContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRevokeCredentialCommand));
}

export function encodeRevokedCredential(
  snapshot: RevokedCredentialSnapshot,
): Effect.Effect<RevokeCredentialResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.revokedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "revoked credential contains invalid timestamp",
      }),
    );
  }
  return revokeCredentialContract.encodeOutput(
    toRevokedCredentialWireRecord(snapshot),
  );
}

export function decodeSetSigningSecretInput(
  raw: unknown,
): Effect.Effect<SetSigningSecretCommand, InvalidInput> {
  return setSigningSecretContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseSetSigningSecretCommand));
}

export function encodeSetSigningSecret(
  snapshot: SetSigningSecretSnapshot,
): Effect.Effect<SetSigningSecretResponse, OutputEncodingFailure> {
  if (
    !isValidDate(snapshot.createdAt) ||
    !isValidDate(snapshot.previousNotAfter)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "signing secret contains invalid timestamp",
      }),
    );
  }
  return setSigningSecretContract.encodeOutput(
    toSetSigningSecretWireRecord(snapshot),
  );
}

export function decodeRevokeSigningSecretInput(
  raw: unknown,
): Effect.Effect<RevokeSigningSecretCommand, InvalidInput> {
  return revokeSigningSecretContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRevokeSigningSecretCommand));
}

export function encodeRevokedSigningSecret(
  snapshot: RevokedSigningSecretSnapshot,
): Effect.Effect<RevokeSigningSecretResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.revokedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "revoked signing secret contains invalid timestamp",
      }),
    );
  }
  return revokeSigningSecretContract.encodeOutput(
    toRevokedSigningSecretWireRecord(snapshot),
  );
}

export function decodeListSigningSecretsInput(
  raw: unknown,
): Effect.Effect<ListSigningSecretsCommand, InvalidInput> {
  return listSigningSecretsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListSigningSecretsCommand));
}

export function encodeListSigningSecrets(
  snapshots: readonly SigningSecretMetadataSnapshot[],
): Effect.Effect<ListSigningSecretsResponse, OutputEncodingFailure> {
  for (const item of snapshots) {
    if (
      !isValidDate(item.createdAt) ||
      !isValidDate(item.expiresAt) ||
      !isValidDate(item.revokedAt)
    ) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "signing secret metadata contains invalid timestamp",
        }),
      );
    }
  }
  return listSigningSecretsContract.encodeOutput(
    toListSigningSecretsWireRecord(snapshots),
  );
}

export function decodeApproveOAuthInput(
  raw: unknown,
): Effect.Effect<ApproveOAuthCommand, InvalidInput> {
  return approveOAuthContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseApproveOAuthCommand));
}

export function encodeApproveOAuth(
  response: ApproveOAuthResponse,
): Effect.Effect<ApproveOAuthResponse, OutputEncodingFailure> {
  return approveOAuthContract.encodeOutput(response);
}

export function decodeInboxWaitInput(
  raw: unknown,
): Effect.Effect<InboxPollQuery, InvalidInput> {
  return inboxWaitContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseInboxWaitQuery));
}

export function decodeInboxPollInput(
  raw: unknown,
): Effect.Effect<InboxPollQuery, InvalidInput> {
  return inboxPollContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseInboxPollQuery));
}

export function encodeInboxPoll(
  snapshot: InboxPollSnapshot,
): Effect.Effect<InboxPollResponse, OutputEncodingFailure> {
  for (const item of snapshot.items) {
    if (
      !isValidDate(item.readAt) ||
      !validateConversationMessageDates(item.message)
    ) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "inbox item contains invalid timestamp",
        }),
      );
    }
  }
  return inboxPollContract.encodeOutput(toInboxPollWireRecord(snapshot));
}

export function decodeListDeliveriesInput(
  raw: unknown,
): Effect.Effect<ListDeliveriesQuery, InvalidInput> {
  return listDeliveriesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListDeliveriesQuery));
}

export function encodeListDeliveries(
  snapshot: ListDeliveriesSnapshot,
): Effect.Effect<ListDeliveriesResponse, OutputEncodingFailure> {
  for (const item of snapshot.items) {
    if (
      !isValidDate(item.nextAttemptAt) ||
      !isValidDate(item.expiresAt) ||
      !isValidDate(item.createdAt) ||
      !isValidDate(item.updatedAt)
    ) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "delivery summary contains invalid timestamp",
        }),
      );
    }
  }
  return listDeliveriesContract.encodeOutput(
    toListDeliveriesWireRecord(snapshot),
  );
}

export function decodeRedriveDeliveriesInput(
  raw: unknown,
): Effect.Effect<RedriveDeliveriesCommand, InvalidInput> {
  return redriveDeliveriesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRedriveDeliveriesCommand));
}

export function encodeRedriveDeliveries(
  snapshot: RedriveDeliveriesSnapshot,
): Effect.Effect<RedriveDeliveriesResponse, OutputEncodingFailure> {
  for (const item of snapshot.redriven) {
    if (!isValidDate(item.expiresAt)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "redriven delivery contains invalid timestamp",
        }),
      );
    }
  }
  return redriveDeliveriesContract.encodeOutput(
    toRedriveDeliveriesWireRecord(snapshot),
  );
}

function isValidRequestSummary(summary: RequestSummarySnapshot): boolean {
  return (
    isValidDate(summary.expiresAt) &&
    isValidDate(summary.createdAt) &&
    isValidDate(summary.updatedAt) &&
    isValidDate(summary.terminalAt)
  );
}

export function decodeCreateRequestBatchInput(raw: unknown) {
  return createRequestBatchContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCreateRequestBatchCommand));
}

export function encodeCreateRequestBatch(
  results: readonly CreatedRequestSnapshot[],
  now: Date = new Date(),
) {
  if (!results.length || results.some((r) => !isValidRequestSummary(r.request)))
    return Effect.fail(
      new OutputEncodingFailure({ reason: "invalid request plan" }),
    );
  return createRequestBatchContract.encodeOutput({
    requests: results.map((r) => toRequestSummaryWireRecord(r.request, now)),
    replayed: results.every((r) => r.replayed),
  });
}

export function decodeCreateRequestInput(
  raw: unknown,
): Effect.Effect<CreateRequestCommand, InvalidInput> {
  return createRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCreateRequestCommand));
}

export function encodeCreateRequest(
  snapshot: CreatedRequestSnapshot,
  now: Date = new Date(),
): Effect.Effect<CreateRequestResponse, OutputEncodingFailure> {
  if (!isValidRequestSummary(snapshot.request)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "created request contains invalid timestamp",
      }),
    );
  }
  return createRequestContract.encodeOutput(
    toCreateRequestWireRecord(snapshot, now),
  );
}

export function decodeListRequestsInput(
  raw: unknown,
): Effect.Effect<ListRequestsQuery, InvalidInput> {
  return listRequestsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListRequestsQuery));
}

export function encodeListRequests(
  snapshot: ListRequestsSnapshot,
  now: Date = new Date(),
): Effect.Effect<ListRequestsResponse, OutputEncodingFailure> {
  for (const req of snapshot.requests) {
    if (!isValidRequestSummary(req)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "request list contains invalid timestamp",
        }),
      );
    }
  }
  return listRequestsContract.encodeOutput(
    toListRequestsWireRecord(snapshot, now),
  );
}

export function decodeGetRequestStatusInput(
  raw: unknown,
): Effect.Effect<GetRequestStatusQuery, InvalidInput> {
  return getRequestStatusContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseGetRequestStatusQuery));
}

export function encodeGetRequestStatus(
  snapshot: RequestStatusSnapshot,
  now: Date = new Date(),
): Effect.Effect<GetRequestStatusResponse, OutputEncodingFailure> {
  if (!isValidRequestSummary(snapshot.request)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "request detail contains invalid timestamp",
      }),
    );
  }
  for (const tr of snapshot.transitions) {
    if (!isValidDate(tr.occurredAt)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "request transition contains invalid timestamp",
        }),
      );
    }
  }
  for (const resp of snapshot.responses) {
    if (!isValidDate(resp.createdAt)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "request response contains invalid timestamp",
        }),
      );
    }
  }
  return getRequestStatusContract.encodeOutput(
    toGetRequestStatusWireRecord(snapshot, now),
  );
}

export function decodeAcceptRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return acceptRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAcceptRequestCommand));
}

export function decodeDeclineRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return declineRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseDeclineRequestCommand));
}

export function decodeAskRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return askRequestInputContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAskRequestInputCommand));
}

export function decodeProvideRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return provideRequestInputContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseProvideRequestInputCommand));
}

export function decodeRespondToRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return respondToRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRespondToRequestCommand));
}

export function decodeCompleteRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return completeRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCompleteRequestCommand));
}

export function decodeReturnRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return returnRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseReturnRequestCommand));
}

export function decodeFailRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return failRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseFailRequestCommand));
}

export function decodeCancelRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return cancelRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCancelRequestCommand));
}

export function encodeTransitionRequest(
  snapshot: TransitionedRequestSnapshot,
  now: Date = new Date(),
): Effect.Effect<TransitionRequestResponse, OutputEncodingFailure> {
  if (!isValidRequestSummary(snapshot.request)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "transitioned request contains invalid timestamp",
      }),
    );
  }
  return acceptRequestContract.encodeOutput(
    toTransitionRequestWireRecord(snapshot, now),
  );
}

export function decodeAdminCancelRequestInput(
  raw: unknown,
): Effect.Effect<AdminCancelRequestCommand, InvalidInput> {
  return adminCancelRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAdminCancelRequestCommand));
}

export function encodeAdminCancelRequest(
  snapshot: AdminCancelledRequestSnapshot,
): Effect.Effect<AdminCancelRequestResponse, OutputEncodingFailure> {
  return adminCancelRequestContract.encodeOutput(
    toAdminCancelRequestWireRecord(snapshot),
  );
}

function isValidArtefactVersionDates(
  version: ArtefactVersionSnapshot,
): boolean {
  return (
    isValidDate(version.scannedAt) &&
    isValidDate(version.revokedAt) &&
    isValidDate(version.createdAt) &&
    isValidDate(version.updatedAt)
  );
}

function isValidArtefactSummaryDates(
  summary: ArtefactSummarySnapshot,
): boolean {
  return (
    isValidDate(summary.revokedAt) &&
    isValidDate(summary.createdAt) &&
    isValidDate(summary.updatedAt)
  );
}

export function decodePublishArtefactInput(
  raw: unknown,
): Effect.Effect<PublishArtefactCommand, InvalidInput | PayloadTooLarge> {
  return publishArtefactContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parsePublishArtefactCommand));
}

export function encodePublishedArtefact(
  snapshot: PublishedArtefactSnapshot,
): Effect.Effect<PublishArtefactResponse, OutputEncodingFailure> {
  if (
    !isValidArtefactSummaryDates(snapshot.artefact) ||
    !isValidArtefactVersionDates(snapshot.version)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "published artefact contains invalid timestamp",
      }),
    );
  }
  return publishArtefactContract.encodeOutput(
    toPublishArtefactWireRecord(snapshot),
  );
}

export function decodeListArtefactsInput(
  raw: unknown,
): Effect.Effect<ListArtefactsQuery, InvalidInput> {
  return listArtefactsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListArtefactsQuery));
}

export function encodeListArtefacts(
  snapshot: ListArtefactsSnapshot,
): Effect.Effect<ListArtefactsResponse, OutputEncodingFailure> {
  for (const item of snapshot.artefacts) {
    if (
      !isValidArtefactSummaryDates(item) ||
      (item.latestVersion !== null &&
        !isValidArtefactVersionDates(item.latestVersion))
    ) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "artefact list item contains invalid timestamp",
        }),
      );
    }
  }
  return listArtefactsContract.encodeOutput(
    toListArtefactsWireRecord(snapshot),
  );
}

export function decodeGetArtefactInput(
  raw: unknown,
): Effect.Effect<GetArtefactQuery, InvalidInput> {
  return getArtefactContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseGetArtefactQuery));
}

export const viewArtefactContract: ContractBridge<
  ViewArtefactInput,
  ViewArtefactResponse
> = createContractBridge(
  "artefacts.view",
  ViewArtefactInputSchema,
  ViewArtefactResponseSchema,
  {
    input: "ViewArtefactInput",
    output: "ViewArtefactResponse",
  },
);

export function decodeViewArtefactInput(
  raw: unknown,
): Effect.Effect<ViewArtefactQuery, InvalidInput> {
  return viewArtefactContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseViewArtefactQuery));
}

export function encodeViewArtefact(
  file: ViewedArtefact,
): Effect.Effect<ViewArtefactResponse, OutputEncodingFailure> {
  return viewArtefactContract.encodeOutput(toViewArtefactWireRecord(file));
}

export function encodeGetArtefact(
  snapshot: GetArtefactSnapshot,
): Effect.Effect<GetArtefactResponse, OutputEncodingFailure> {
  if (
    !isValidArtefactSummaryDates(snapshot.artefact) ||
    !snapshot.versions.every(isValidArtefactVersionDates)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "artefact detail contains invalid timestamp",
      }),
    );
  }
  return getArtefactContract.encodeOutput(toGetArtefactWireRecord(snapshot));
}

export function decodeRevokeArtefactInput(
  raw: unknown,
): Effect.Effect<RevokeArtefactCommand, InvalidInput> {
  return revokeArtefactContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRevokeArtefactCommand));
}

export function decodeAdminRevokeArtefactInput(
  raw: unknown,
): Effect.Effect<AdminRevokeArtefactCommand, InvalidInput> {
  return adminRevokeArtefactContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAdminRevokeArtefactCommand));
}

export function encodeRevokedArtefact(
  snapshot: RevokedArtefactSnapshot,
): Effect.Effect<RevokeArtefactResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.revokedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "revoked artefact contains invalid timestamp",
      }),
    );
  }
  return revokeArtefactContract.encodeOutput(
    toRevokeArtefactWireRecord(snapshot),
  );
}

function isValidHandoffSummaryDates(summary: HandoffSummarySnapshot): boolean {
  return (
    isValidDate(summary.closedAt) &&
    isValidDate(summary.createdAt) &&
    isValidDate(summary.updatedAt)
  );
}

function isValidHandoffTransitionDates(
  transition: HandoffTransitionSnapshot,
): boolean {
  return isValidDate(transition.createdAt);
}

function isValidHandoffExportDates(exp: HandoffExportSnapshot): boolean {
  return (
    isValidDate(exp.completedAt) &&
    isValidDate(exp.createdAt) &&
    isValidDate(exp.updatedAt)
  );
}

export function decodeCreateHandoffInput(
  raw: unknown,
): Effect.Effect<CreateHandoffCommand, InvalidInput> {
  return createHandoffContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCreateHandoffCommand));
}

export function encodeCreateHandoff(
  snapshot: CreatedHandoffSnapshot,
): Effect.Effect<CreateHandoffResponse, OutputEncodingFailure> {
  if (!isValidHandoffSummaryDates(snapshot.handoff)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "created handoff contains invalid timestamp",
      }),
    );
  }
  return createHandoffContract.encodeOutput(
    toCreateHandoffWireRecord(snapshot),
  );
}

export function decodeListHandoffsInput(
  raw: unknown,
): Effect.Effect<ListHandoffsQuery, InvalidInput> {
  return listHandoffsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListHandoffsQuery));
}

export function encodeListHandoffs(
  snapshot: ListHandoffsSnapshot,
): Effect.Effect<ListHandoffsResponse, OutputEncodingFailure> {
  if (!snapshot.handoffs.every(isValidHandoffSummaryDates)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "handoff list contains invalid timestamp",
      }),
    );
  }
  return listHandoffsContract.encodeOutput(toListHandoffsWireRecord(snapshot));
}

export function decodeGetHandoffInput(
  raw: unknown,
): Effect.Effect<GetHandoffQuery, InvalidInput> {
  return getHandoffContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseGetHandoffQuery));
}

export function encodeGetHandoff(
  snapshot: HandoffDetailSnapshot,
): Effect.Effect<GetHandoffResponse, OutputEncodingFailure> {
  if (
    !isValidHandoffSummaryDates(snapshot.handoff) ||
    !snapshot.transitions.every(isValidHandoffTransitionDates) ||
    !snapshot.exports.every(isValidHandoffExportDates)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "handoff detail contains invalid timestamp",
      }),
    );
  }
  return getHandoffContract.encodeOutput(toGetHandoffWireRecord(snapshot));
}

export function decodeAcceptHandoffInput(
  raw: unknown,
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  return acceptHandoffContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) => parseTransitionHandoffCommand("accept", input)),
    );
}

export function decodeAskHandoffClarificationInput(
  raw: unknown,
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  return askHandoffClarificationContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) =>
        parseTransitionHandoffCommand("ask_clarification", input),
      ),
    );
}

export function decodeProvideHandoffClarificationInput(
  raw: unknown,
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  return provideHandoffClarificationContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) =>
        parseTransitionHandoffCommand("provide_clarification", input),
      ),
    );
}

export function decodeReturnHandoffResultInput(
  raw: unknown,
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  return returnHandoffResultContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) =>
        parseTransitionHandoffCommand("return_result", input),
      ),
    );
}

export function decodeCompleteHandoffInput(
  raw: unknown,
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  return completeHandoffContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) =>
        parseTransitionHandoffCommand("complete", input),
      ),
    );
}

export function decodeDeclineHandoffInput(
  raw: unknown,
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  return declineHandoffContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) =>
        parseTransitionHandoffCommand("decline", input),
      ),
    );
}

export function decodeCancelHandoffInput(
  raw: unknown,
): Effect.Effect<TransitionHandoffCommand, InvalidInput> {
  return cancelHandoffContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) => parseTransitionHandoffCommand("cancel", input)),
    );
}

export function decodeAdminCancelHandoffInput(
  raw: unknown,
): Effect.Effect<AdminCancelHandoffCommand, InvalidInput> {
  return adminCancelHandoffContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAdminCancelHandoffCommand));
}

export function encodeTransitionHandoff(
  snapshot: TransitionedHandoffSnapshot,
): Effect.Effect<TransitionHandoffResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.closedAt) || !isValidDate(snapshot.updatedAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "transitioned handoff contains invalid timestamp",
      }),
    );
  }
  return acceptHandoffContract.encodeOutput(
    toTransitionHandoffWireRecord(snapshot),
  );
}

export function decodeExportHandoffInput(
  raw: unknown,
): Effect.Effect<RequestHandoffExportCommand, InvalidInput> {
  return exportHandoffContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRequestHandoffExportCommand));
}

export function encodeExportHandoff(
  snapshot: RequestedHandoffExportSnapshot,
): Effect.Effect<ExportHandoffResponse, OutputEncodingFailure> {
  if (!isValidHandoffExportDates(snapshot.export)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "handoff export contains invalid timestamp",
      }),
    );
  }
  return exportHandoffContract.encodeOutput(
    toExportHandoffWireRecord(snapshot),
  );
}

export function decodeGetHandoffExportInput(
  raw: unknown,
): Effect.Effect<GetHandoffExportQuery, InvalidInput> {
  return getHandoffExportContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseGetHandoffExportQuery));
}

export function encodeGetHandoffExport(
  snapshot: HandoffExportSnapshot,
): Effect.Effect<GetHandoffExportResponse, OutputEncodingFailure> {
  if (!isValidHandoffExportDates(snapshot)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "handoff export contains invalid timestamp",
      }),
    );
  }
  return getHandoffExportContract.encodeOutput(
    toGetHandoffExportWireRecord(snapshot),
  );
}

export function decodeGetParticipantInput(
  raw: unknown,
): Effect.Effect<GetParticipantQuery, InvalidInput> {
  return getParticipantContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseGetParticipantQuery));
}

export function encodeGetParticipant(
  snapshot: ParticipantProfileSnapshot,
): Effect.Effect<GetParticipantResponse, OutputEncodingFailure> {
  return getParticipantContract.encodeOutput({
    participant: toParticipantProfileWireRecord(snapshot),
  });
}

export function decodeGetSelfProfileInput(
  raw: unknown,
): Effect.Effect<GetSelfProfileInput, InvalidInput> {
  return getSelfProfileContract.decodeInput(raw);
}

export function encodeGetSelfProfile(
  snapshot: SelfProfileSnapshot,
): Effect.Effect<GetSelfProfileResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.credentialExpiresAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "self profile contains invalid credential expiry",
      }),
    );
  }
  return getSelfProfileContract.encodeOutput(
    toGetSelfProfileWireRecord(snapshot),
  );
}

export function decodeFindAgentsInput(
  raw: unknown,
): Effect.Effect<FindAgentsQuery, InvalidInput> {
  return findAgentsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseFindAgentsQuery));
}

export function encodeFindAgents(
  snapshot: FindAgentsSnapshot,
): Effect.Effect<FindAgentsResponse, OutputEncodingFailure> {
  return findAgentsContract.encodeOutput(toFindAgentsWireRecord(snapshot));
}

export function decodeFindKnowledgeSourcesInput(
  raw: unknown,
): Effect.Effect<FindKnowledgeSourcesQuery, InvalidInput> {
  return findKnowledgeSourcesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseFindKnowledgeSourcesQuery));
}

export function encodeFindKnowledgeSources(
  snapshot: FindKnowledgeSourcesSnapshot,
): Effect.Effect<FindKnowledgeSourcesResponse, OutputEncodingFailure> {
  return findKnowledgeSourcesContract.encodeOutput(
    toFindKnowledgeSourcesWireRecord(snapshot),
  );
}

export function decodeUpdateParticipantProfileInput(
  raw: unknown,
): Effect.Effect<UpdateParticipantProfileCommand, InvalidInput> {
  return updateParticipantProfileContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseUpdateParticipantProfileCommand));
}

export function encodeUpdateParticipantProfile(
  snapshot: ParticipantProfileSnapshot,
): Effect.Effect<UpdateParticipantProfileResponse, OutputEncodingFailure> {
  return updateParticipantProfileContract.encodeOutput({
    participant: toParticipantProfileWireRecord(snapshot),
  });
}

export function decodeRenameAgentInput(
  raw: unknown,
): Effect.Effect<RenameAgentCommand, InvalidInput> {
  return renameAgentContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRenameAgentCommand));
}

export function encodeRenameAgent(
  snapshot: ParticipantProfileSnapshot,
): Effect.Effect<RenameAgentResponse, OutputEncodingFailure> {
  return renameAgentContract.encodeOutput({
    participant: toParticipantProfileWireRecord(snapshot),
  });
}

export function decodeDescribeAgentInput(
  raw: unknown,
): Effect.Effect<DescribeAgentCommand, InvalidInput> {
  return describeAgentContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseDescribeAgentCommand));
}

export function encodeDescribeAgent(
  snapshot: ParticipantProfileSnapshot,
): Effect.Effect<DescribeAgentResponse, OutputEncodingFailure> {
  return describeAgentContract.encodeOutput({
    participant: toParticipantProfileWireRecord(snapshot),
  });
}

export function decodeAdminUpdateParticipantProfileInput(
  raw: unknown,
): Effect.Effect<AdminUpdateParticipantProfileCommand, InvalidInput> {
  return adminUpdateParticipantProfileContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseAdminUpdateParticipantProfileCommand));
}

export function encodeAdminUpdateParticipantProfile(
  snapshot: AdminUpdatedParticipantSnapshot,
): Effect.Effect<AdminUpdateParticipantProfileResponse, OutputEncodingFailure> {
  return adminUpdateParticipantProfileContract.encodeOutput({
    participant: toParticipantProfileWireRecord(snapshot),
    ...(snapshot.ownerChange === undefined
      ? {}
      : {
          ownerChange: {
            effect: snapshot.ownerChange.effect,
            messages: snapshot.ownerChange.messages.map(
              ({ recipientParticipantId, text, sent }) => ({
                recipientParticipantId,
                text,
                sent,
              }),
            ),
          },
        }),
  });
}

export function decodeClaimRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return claimRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseClaimRequestCommand));
}

export function encodeClaimRequest(
  snapshot: TransitionedRequestSnapshot,
  now: Date = new Date(),
): Effect.Effect<ClaimRequestResponse, OutputEncodingFailure> {
  if (!isValidRequestSummary(snapshot.request)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "claimed request contains invalid timestamp",
      }),
    );
  }
  const claimedLeaseToken = snapshot.claimedLeaseToken;
  const claimedLeaseExpiresAt = snapshot.claimedLeaseExpiresAt;
  if (
    claimedLeaseToken === null ||
    claimedLeaseToken === undefined ||
    claimedLeaseExpiresAt === undefined
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "claimed request missing lease token",
      }),
    );
  }
  const wire = toClaimRequestWireRecord(
    {
      request: snapshot.request,
      transitionSeq: snapshot.transitionSeq,
      messageId: snapshot.messageId,
      outboxId: snapshot.outboxId,
      claimedLeaseToken,
      claimedLeaseExpiresAt,
      replayed: snapshot.replayed,
    },
    now,
  );
  return claimRequestContract.encodeOutput(wire);
}

export function decodeRenewRequestLeaseInput(
  raw: unknown,
): Effect.Effect<RenewRequestLeaseCommand, InvalidInput> {
  return renewRequestLeaseContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRenewRequestLeaseCommand));
}

export function encodeRenewRequestLease(
  snapshot: RenewedRequestLeaseSnapshot,
): Effect.Effect<RenewRequestLeaseResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.leaseExpiresAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "renewed lease contains invalid timestamp",
      }),
    );
  }
  return renewRequestLeaseContract.encodeOutput(
    toRenewRequestLeaseWireRecord(snapshot),
  );
}

export function decodeReleaseRequestInput(
  raw: unknown,
): Effect.Effect<TransitionRequestCommand, InvalidInput> {
  return releaseRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseReleaseRequestCommand));
}

function isValidKnowledgeSummaryDates(
  summary: KnowledgeRequestSummarySnapshot,
): boolean {
  return (
    isValidDate(summary.expiresAt) &&
    isValidDate(summary.createdAt) &&
    isValidDate(summary.updatedAt) &&
    isValidDate(summary.terminalAt)
  );
}

export function decodeAskKnowledgeInput(
  raw: unknown,
): Effect.Effect<AskKnowledgeCommand, InvalidInput> {
  return askKnowledgeContract
    .decodeInput(raw)
    .pipe(Effect.flatMap((input) => parseAskKnowledgeCommand(input)));
}

export function encodeAskKnowledge(
  snapshot: AskedKnowledgeSnapshot,
  now: Date = new Date(),
): Effect.Effect<AskKnowledgeResponse, OutputEncodingFailure> {
  if (!isValidKnowledgeSummaryDates(snapshot.request)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "knowledge request contains invalid timestamp",
      }),
    );
  }
  return askKnowledgeContract.encodeOutput(
    toAskKnowledgeWireRecord(snapshot, now),
  );
}

export function decodeListKnowledgeRequestsInput(
  raw: unknown,
): Effect.Effect<ListKnowledgeRequestsQuery, InvalidInput> {
  return listKnowledgeRequestsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListKnowledgeRequestsQuery));
}

export function encodeListKnowledgeRequests(
  snapshot: ListKnowledgeRequestsSnapshot,
  now: Date = new Date(),
): Effect.Effect<ListKnowledgeRequestsResponse, OutputEncodingFailure> {
  for (const item of snapshot.requests) {
    if (!isValidKnowledgeSummaryDates(item)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "knowledge request list contains invalid timestamp",
        }),
      );
    }
  }
  return listKnowledgeRequestsContract.encodeOutput(
    toListKnowledgeRequestsWireRecord(snapshot, now),
  );
}

export function decodeGetKnowledgeRequestInput(
  raw: unknown,
): Effect.Effect<GetKnowledgeRequestQuery, InvalidInput> {
  return getKnowledgeRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseGetKnowledgeRequestQuery));
}

export function encodeGetKnowledgeRequest(
  snapshot: KnowledgeRequestDetailSnapshot,
  now: Date = new Date(),
): Effect.Effect<GetKnowledgeRequestResponse, OutputEncodingFailure> {
  if (
    !isValidKnowledgeSummaryDates(snapshot.request) ||
    (snapshot.response !== null &&
      (!isValidDate(snapshot.response.asOfAt) ||
        !isValidDate(snapshot.response.createdAt)))
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "knowledge request detail contains invalid timestamp",
      }),
    );
  }
  return getKnowledgeRequestContract.encodeOutput(
    toGetKnowledgeRequestWireRecord(snapshot, now),
  );
}

export function decodeAnswerKnowledgeInput(
  raw: unknown,
): Effect.Effect<AnswerKnowledgeCommand, InvalidInput> {
  return answerKnowledgeContract
    .decodeInput(raw)
    .pipe(
      Effect.flatMap((input) => parseAnswerKnowledgeCommand(input, new Date())),
    );
}

export function encodeAnswerKnowledge(
  receipt: AnswerKnowledgeReceipt,
): Effect.Effect<AnswerKnowledgeResponse, OutputEncodingFailure> {
  if (
    !isValidDate(receipt.value.asOfAt) ||
    !isValidDate(receipt.value.createdAt)
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "knowledge answer contains invalid timestamp",
      }),
    );
  }
  return answerKnowledgeContract.encodeOutput(
    receipt._tag === "WaitsForPerson"
      ? toWaitingAnswerWireRecord(receipt.value)
      : toAnswerKnowledgeWireRecord(receipt.value),
  );
}

export function decodeCancelKnowledgeRequestInput(
  raw: unknown,
): Effect.Effect<CancelKnowledgeRequestCommand, InvalidInput> {
  return cancelKnowledgeRequestContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCancelKnowledgeRequestCommand));
}

export function encodeCancelKnowledgeRequest(
  snapshot: CancelledKnowledgeSnapshot,
): Effect.Effect<CancelKnowledgeRequestResponse, OutputEncodingFailure> {
  if (!isValidDate(snapshot.terminalAt)) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "knowledge cancel contains invalid timestamp",
      }),
    );
  }
  return cancelKnowledgeRequestContract.encodeOutput(
    toCancelKnowledgeRequestWireRecord(snapshot),
  );
}

function isValidMemoryRecordDates(record: MemoryRecordAggregate): boolean {
  return (
    isValidDate(record.confirmedAt) &&
    isValidDate(record.createdAt) &&
    isValidDate(record.updatedAt) &&
    isValidDate(record.terminalAt)
  );
}

function isValidMemoryConflictDates(conflict: MemoryConflictView): boolean {
  return isValidDate(conflict.createdAt) && isValidDate(conflict.resolvedAt);
}

export function decodeCreateMemoryInput(
  raw: unknown,
): Effect.Effect<CreateMemoryCommand, InvalidInput> {
  return createMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseCreateMemoryCommand));
}

export function encodeMemoryWrite(
  result: MemoryWriteResult,
): Effect.Effect<MemoryWriteResponse, OutputEncodingFailure> {
  return createMemoryContract.encodeOutput(toMemoryWriteWireRecord(result));
}

export function decodeListMemoriesInput(
  raw: unknown,
): Effect.Effect<ListMemoriesQuery, InvalidInput> {
  return listMemoriesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListMemoriesQuery));
}

export function encodeListMemories(
  snapshot: ListMemoriesSnapshot,
): Effect.Effect<ListMemoriesResponse, OutputEncodingFailure> {
  for (const record of snapshot.records) {
    if (!isValidMemoryRecordDates(record)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "memory record list contains invalid timestamp",
        }),
      );
    }
  }
  return listMemoriesContract.encodeOutput(toListMemoriesWireRecord(snapshot));
}

export function decodeGetMemoryInput(
  raw: unknown,
): Effect.Effect<GetMemoryQuery, InvalidInput> {
  return getMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseGetMemoryQuery));
}

export function encodeGetMemory(
  detail: MemoryDetailSnapshot,
): Effect.Effect<GetMemoryResponse, OutputEncodingFailure> {
  if (
    !isValidMemoryRecordDates(detail.record) ||
    (detail.openConflict !== null &&
      !isValidMemoryConflictDates(detail.openConflict))
  ) {
    return Effect.fail(
      new OutputEncodingFailure({
        reason: "memory detail contains invalid timestamp",
      }),
    );
  }
  return getMemoryContract.encodeOutput(toGetMemoryWireRecord(detail));
}

export function decodeSearchMemoriesInput(
  raw: unknown,
): Effect.Effect<SearchMemoriesQuery, InvalidInput> {
  return searchMemoriesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseSearchMemoriesQuery));
}

export function encodeSearchMemories(
  page: MemorySearchPage,
): Effect.Effect<MemorySearchResponse, OutputEncodingFailure> {
  for (const hit of page.hits) {
    if (!isValidMemoryRecordDates(hit.record)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "memory search hit contains invalid timestamp",
        }),
      );
    }
  }
  return searchMemoriesContract.encodeOutput(toSearchMemoriesWireRecord(page));
}

export function decodeUpdateMemoryInput(
  raw: unknown,
): Effect.Effect<TransitionMemoryCommand, InvalidInput> {
  return updateMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseUpdateMemoryCommand));
}

export function decodeConfirmMemoryInput(
  raw: unknown,
): Effect.Effect<TransitionMemoryCommand, InvalidInput> {
  return confirmMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseConfirmMemoryCommand));
}

export function decodeRejectMemoryInput(
  raw: unknown,
): Effect.Effect<TransitionMemoryCommand, InvalidInput> {
  return rejectMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseRejectMemoryCommand));
}

export function decodeDisputeMemoryInput(
  raw: unknown,
): Effect.Effect<TransitionMemoryCommand, InvalidInput> {
  return disputeMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseDisputeMemoryCommand));
}

export function decodeResolveMemoryInput(
  raw: unknown,
): Effect.Effect<TransitionMemoryCommand, InvalidInput> {
  return resolveMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseResolveMemoryCommand));
}

export function decodeSupersedeMemoryInput(
  raw: unknown,
): Effect.Effect<TransitionMemoryCommand, InvalidInput> {
  return supersedeMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseSupersedeMemoryCommand));
}

export function decodeArchiveMemoryInput(
  raw: unknown,
): Effect.Effect<TransitionMemoryCommand, InvalidInput> {
  return archiveMemoryContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseArchiveMemoryCommand));
}

export function decodeListMemoryVersionsInput(
  raw: unknown,
): Effect.Effect<ListMemoryVersionsQuery, InvalidInput> {
  return listMemoryVersionsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListMemoryVersionsQuery));
}

export function encodeListMemoryVersions(
  snapshot: ListMemoryVersionsSnapshot,
): Effect.Effect<ListMemoryVersionsResponse, OutputEncodingFailure> {
  return listMemoryVersionsContract.encodeOutput(
    toListMemoryVersionsWireRecord(snapshot),
  );
}

export function decodeListMemoryConflictsInput(
  raw: unknown,
): Effect.Effect<ListMemoryConflictsQuery, InvalidInput> {
  return listMemoryConflictsContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseListMemoryConflictsQuery));
}

export function encodeListMemoryConflicts(
  snapshot: ListMemoryConflictsSnapshot,
): Effect.Effect<ListMemoryConflictsResponse, OutputEncodingFailure> {
  for (const conflict of snapshot.conflicts) {
    if (!isValidMemoryConflictDates(conflict)) {
      return Effect.fail(
        new OutputEncodingFailure({
          reason: "memory conflict list contains invalid timestamp",
        }),
      );
    }
  }
  return listMemoryConflictsContract.encodeOutput(
    toListMemoryConflictsWireRecord(snapshot),
  );
}

export function decodeExtractMemoriesInput(
  raw: unknown,
): Effect.Effect<ExtractMemoriesCommand, InvalidInput> {
  return extractMemoriesContract
    .decodeInput(raw)
    .pipe(Effect.flatMap(parseExtractMemoriesCommand));
}

export function encodeExtractMemories(
  result: ExtractMemoriesResult,
): Effect.Effect<ExtractMemoriesResponse, OutputEncodingFailure> {
  return extractMemoriesContract.encodeOutput(
    toExtractMemoriesWireRecord(result),
  );
}

export function postMessage(
  raw: unknown,
): Effect.Effect<
  SendMessageResponse,
  PostMessageFailure,
  ParticipantInvocation | UnitOfWork
> {
  return decodeSend(raw).pipe(
    Effect.flatMap(sendMessage),
    Effect.flatMap(encodePosted),
  );
}

export async function runPostMessage(
  runtime: NechProcessRuntime,
  principal: ParticipantPrincipal,
  rawInput: unknown,
  options?: RunInvocationOptions,
): Promise<Result<SendMessageResponse, PostMessageFailure>> {
  return runtime.runPostMessage(principal, rawInput, options);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function renderJsonSchemaType(
  schema: unknown,
  indent: string,
  defs: Readonly<Record<string, unknown>> = {},
): string {
  if (!isRecord(schema)) return "unknown";
  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#/$defs/")) {
    const defName = schema.$ref.slice("#/$defs/".length);
    if (defName in defs) {
      return renderJsonSchemaType(defs[defName], indent, defs);
    }
  }
  if (schema.type === "object" && schema.title === "DataPayload")
    return 'import("./structured-data").DataPayload';
  if ("const" in schema) {
    return JSON.stringify(schema.const);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return schema.anyOf
      .map((branch) => renderJsonSchemaType(branch, indent, defs))
      .join(" | ");
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return schema.oneOf
      .map((branch) => renderJsonSchemaType(branch, indent, defs))
      .join(" | ");
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((item) => JSON.stringify(item)).join(" | ");
  }
  switch (schema.type) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array": {
      const prefix = Array.isArray(schema.prefixItems)
        ? schema.prefixItems
        : [];
      if (prefix.length > 0) {
        const parts = prefix.map((item) =>
          renderJsonSchemaType(item, indent, defs),
        );
        if (schema.items !== undefined && schema.items !== false) {
          parts.push(
            `...(${renderJsonSchemaType(schema.items, indent, defs)})[]`,
          );
        }
        return `readonly [${parts.join(", ")}]`;
      }
      if (schema.items === false) {
        return "readonly []";
      }
      return `readonly (${renderJsonSchemaType(schema.items, indent, defs)})[]`;
    }
    case "object": {
      if (!isRecord(schema.properties)) {
        const extra = schema.additionalProperties;
        if (isRecord(extra))
          return `Readonly<Record<string, ${renderJsonSchemaType(extra, indent, defs)}>>`;
        return "Readonly<Record<string, unknown>>";
      }
      const requiredSet = new Set(
        Array.isArray(schema.required)
          ? schema.required.filter((k): k is string => typeof k === "string")
          : [],
      );
      const nextIndent = `${indent}  `;
      const lines: string[] = ["{"];
      for (const propName of Object.keys(schema.properties).sort()) {
        const optional = requiredSet.has(propName) ? "" : "?";
        const propType = renderJsonSchemaType(
          schema.properties[propName],
          nextIndent,
          defs,
        );
        lines.push(
          `${nextIndent}readonly ${propName}${optional}: ${propType};`,
        );
      }
      lines.push(`${indent}}`);
      return lines.join("\n");
    }
    default:
      return "unknown";
  }
}

function resolveSchemaNode(
  schema: unknown,
  defs: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | undefined {
  if (!isRecord(schema)) return undefined;
  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#/$defs/")) {
    const defName = schema.$ref.slice("#/$defs/".length);
    if (defName in defs) {
      return resolveSchemaNode(defs[defName], defs);
    }
  }
  return schema;
}

function renderNamedInterface(
  name: string,
  schema: JsonSchemaObject,
  rootDefs?: Readonly<Record<string, unknown>>,
): string {
  const defs = rootDefs ?? (isRecord(schema.$defs) ? schema.$defs : {});
  const resolved = resolveSchemaNode(schema, defs);
  const body = renderJsonSchemaType(schema, "", defs);
  const isPlainObject =
    resolved !== undefined &&
    resolved.type === "object" &&
    !Array.isArray(resolved.anyOf) &&
    !Array.isArray(resolved.oneOf) &&
    isRecord(resolved.properties);
  if (isPlainObject) {
    return `export interface ${name} ${body}`;
  }
  return `export type ${name} = ${body};`;
}

function extractPropertySchema(
  schema: JsonSchemaObject,
  key: string,
): JsonSchemaObject {
  const props = isRecord(schema.properties) ? schema.properties : undefined;
  const candidate = props?.[key];
  return isRecord(candidate) ? candidate : { type: "object", properties: {} };
}

function extractArrayItemSchema(
  schema: JsonSchemaObject,
  key: string,
): JsonSchemaObject {
  const prop = extractPropertySchema(schema, key);
  return isRecord(prop.items) ? prop.items : { type: "object", properties: {} };
}

function formatJsonSchemaConst(name: string, schema: JsonSchemaObject): string {
  const json = JSON.stringify(JSON.parse(stableJson(schema)), null, 2);
  return `export const ${name} = ${json} as const;`;
}

export function renderContractsGeneratedSource(): string {
  const shellDefs = isRecord(workspaceShellContract.outputJsonSchema.$defs)
    ? workspaceShellContract.outputJsonSchema.$defs
    : {};
  const inviteDefs = isRecord(
    issueWorkspaceInviteContract.outputJsonSchema.$defs,
  )
    ? issueWorkspaceInviteContract.outputJsonSchema.$defs
    : {};
  const instrDefs = isRecord(
    publishChannelInstructionsContract.outputJsonSchema.$defs,
  )
    ? publishChannelInstructionsContract.outputJsonSchema.$defs
    : {};

  const revDefs = isRecord(listMessageRevisionsContract.outputJsonSchema.$defs)
    ? listMessageRevisionsContract.outputJsonSchema.$defs
    : {};
  const searchDefs = isRecord(searchMessagesContract.outputJsonSchema.$defs)
    ? searchMessagesContract.outputJsonSchema.$defs
    : {};
  const threadDefs = isRecord(listThreadMessagesContract.outputJsonSchema.$defs)
    ? listThreadMessagesContract.outputJsonSchema.$defs
    : {};
  const inboxDefs = isRecord(inboxPollContract.outputJsonSchema.$defs)
    ? inboxPollContract.outputJsonSchema.$defs
    : {};
  const deliveriesDefs = isRecord(listDeliveriesContract.outputJsonSchema.$defs)
    ? listDeliveriesContract.outputJsonSchema.$defs
    : {};
  const redriveDefs = isRecord(redriveDeliveriesContract.outputJsonSchema.$defs)
    ? redriveDeliveriesContract.outputJsonSchema.$defs
    : {};
  const requestStatusDefs = isRecord(
    getRequestStatusContract.outputJsonSchema.$defs,
  )
    ? getRequestStatusContract.outputJsonSchema.$defs
    : {};
  const listRequestsDefs = isRecord(listRequestsContract.outputJsonSchema.$defs)
    ? listRequestsContract.outputJsonSchema.$defs
    : {};
  const listArtefactsDefs = isRecord(
    listArtefactsContract.outputJsonSchema.$defs,
  )
    ? listArtefactsContract.outputJsonSchema.$defs
    : {};
  const getArtefactDefs = isRecord(getArtefactContract.outputJsonSchema.$defs)
    ? getArtefactContract.outputJsonSchema.$defs
    : {};
  const getHandoffDefs = isRecord(getHandoffContract.outputJsonSchema.$defs)
    ? getHandoffContract.outputJsonSchema.$defs
    : {};
  const getParticipantDefs = isRecord(
    getParticipantContract.outputJsonSchema.$defs,
  )
    ? getParticipantContract.outputJsonSchema.$defs
    : {};
  const findKnowledgeSourcesDefs = isRecord(
    findKnowledgeSourcesContract.outputJsonSchema.$defs,
  )
    ? findKnowledgeSourcesContract.outputJsonSchema.$defs
    : {};
  const getKnowledgeDefs = isRecord(
    getKnowledgeRequestContract.outputJsonSchema.$defs,
  )
    ? getKnowledgeRequestContract.outputJsonSchema.$defs
    : {};
  const getMemoryDefs = isRecord(getMemoryContract.outputJsonSchema.$defs)
    ? getMemoryContract.outputJsonSchema.$defs
    : {};
  const createMemoryDefs = isRecord(createMemoryContract.outputJsonSchema.$defs)
    ? createMemoryContract.outputJsonSchema.$defs
    : {};
  const listMemoryVersionsDefs = isRecord(
    listMemoryVersionsContract.outputJsonSchema.$defs,
  )
    ? listMemoryVersionsContract.outputJsonSchema.$defs
    : {};
  const listMemoryConflictsDefs = isRecord(
    listMemoryConflictsContract.outputJsonSchema.$defs,
  )
    ? listMemoryConflictsContract.outputJsonSchema.$defs
    : {};
  const searchMemoriesDefs = isRecord(
    searchMemoriesContract.outputJsonSchema.$defs,
  )
    ? searchMemoriesContract.outputJsonSchema.$defs
    : {};
  const extractMemoriesDefs = isRecord(
    extractMemoriesContract.outputJsonSchema.$defs,
  )
    ? extractMemoriesContract.outputJsonSchema.$defs
    : {};
  const requestRefBlockSchema = toPublishedJsonSchema(
    RequestRefBlockSchema,
    "RequestRefBlock",
  );
  const artefactRefBlockSchema = toPublishedJsonSchema(
    ArtefactRefBlockSchema,
    "ArtefactRefBlock",
  );
  const handoffRefBlockSchema = toPublishedJsonSchema(
    HandoffRefBlockSchema,
    "HandoffRefBlock",
  );
  const knowledgeRefBlockSchema = toPublishedJsonSchema(
    KnowledgeRefBlockSchema,
    "KnowledgeRefBlock",
  );
  const threadReplyPreviewSchema = toPublishedJsonSchema(
    ThreadReplyPreviewSchema,
    "ThreadReplyPreview",
  );

  const declarations: readonly string[] = [
    renderNamedInterface(
      "HeldWakeDto",
      toPublishedJsonSchema(HeldWakeSchema, "HeldWake"),
    ),
    renderNamedInterface(
      "PolicyRulesDto",
      toPublishedJsonSchema(PolicyRulesSchema, "PolicyRules"),
    ),
    renderNamedInterface(
      "PolicyTargetDto",
      toPublishedJsonSchema(PolicyTargetSchema, "PolicyTarget"),
    ),
    renderNamedInterface(
      "PolicyLayerRulesDto",
      toPublishedJsonSchema(PolicyLayerRulesSchema, "PolicyLayerRules"),
    ),
    ...namedContracts.flatMap(([name, contract]) => [
      renderNamedInterface(name + "InputDto", contract.inputJsonSchema),
      renderNamedInterface(name + "ResponseDto", contract.outputJsonSchema),
    ]),
    renderNamedInterface(
      "InvitationManifestDto",
      toPublishedJsonSchema(InvitationManifestSchema, "InvitationManifest"),
    ),
    renderNamedInterface(
      "RedeemInvitationInputDto",
      toPublishedJsonSchema(
        RedeemInvitationInputSchema,
        "RedeemInvitationInput",
      ),
    ),
    renderNamedInterface(
      "RedeemInvitationResponseDto",
      toPublishedJsonSchema(
        RedeemInvitationResponseSchema,
        "RedeemInvitationResponse",
      ),
    ),
    renderNamedInterface(
      "PointerWakeWebhookDto",
      toPublishedJsonSchema(PointerWakeWebhookSchema, "PointerWakeWebhook"),
    ),
    renderNamedInterface(
      "ParticipantScopeDto",
      extractArrayItemSchema(issueCredentialContract.inputJsonSchema, "scopes"),
    ),
    renderNamedInterface(
      "ClientMessageBlockDto",
      extractArrayItemSchema(sendMessageContract.inputJsonSchema, "blocks"),
    ),
    'export type TextBlockDto = Extract<ClientMessageBlockDto, {readonly type:"text"}>;',
    'export type DataBlockDto = Extract<ClientMessageBlockDto, {readonly type:"data"}>;',
    renderNamedInterface("RequestRefBlockDto", requestRefBlockSchema),
    renderNamedInterface("ArtefactRefBlockDto", artefactRefBlockSchema),
    renderNamedInterface("HandoffRefBlockDto", handoffRefBlockSchema),
    renderNamedInterface("KnowledgeRefBlockDto", knowledgeRefBlockSchema),
    renderNamedInterface(
      "StoredBlockDto",
      extractArrayItemSchema(
        extractArrayItemSchema(searchMessagesContract.outputJsonSchema, "hits"),
        "blocks",
      ),
      searchDefs,
    ),
    renderNamedInterface(
      "MessageKindDto",
      extractPropertySchema(
        extractArrayItemSchema(searchMessagesContract.outputJsonSchema, "hits"),
        "kind",
      ),
      searchDefs,
    ),
    renderNamedInterface(
      "MessageMentionDto",
      extractArrayItemSchema(
        extractArrayItemSchema(searchMessagesContract.outputJsonSchema, "hits"),
        "mentions",
      ),
      searchDefs,
    ),
    renderNamedInterface("ThreadReplyPreviewDto", threadReplyPreviewSchema),
    renderNamedInterface(
      "ConversationMessageDto",
      extractPropertySchema(
        listThreadMessagesContract.outputJsonSchema,
        "root",
      ),
      threadDefs,
    ),
    renderNamedInterface(
      "SendMessageInputDto",
      sendMessageContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "SendMessageResponseDto",
      sendMessageContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncCreateInputDto",
      channelSyncCreateContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncCreateResponseDto",
      channelSyncCreateContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncListInputDto",
      channelSyncListContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncListResponseDto",
      channelSyncListContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncUpdateInputDto",
      channelSyncUpdateContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncUpdateResponseDto",
      channelSyncUpdateContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncSetCredentialsInputDto",
      channelSyncSetCredentialsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncSetCredentialsResponseDto",
      channelSyncSetCredentialsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncListDeliveriesInputDto",
      channelSyncListDeliveriesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncListDeliveriesResponseDto",
      channelSyncListDeliveriesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncApproveDeliveryInputDto",
      channelSyncApproveDeliveryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncApproveDeliveryResponseDto",
      channelSyncApproveDeliveryContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncRejectDeliveryInputDto",
      channelSyncRejectDeliveryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelSyncRejectDeliveryResponseDto",
      channelSyncRejectDeliveryContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ScheduleMessageInputDto",
      scheduleMessageContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ScheduleMessageResponseDto",
      scheduleMessageContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListScheduledMessagesInputDto",
      listScheduledMessagesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListScheduledMessagesResponseDto",
      listScheduledMessagesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CancelScheduledMessageInputDto",
      cancelScheduledMessageContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CancelScheduledMessageResponseDto",
      cancelScheduledMessageContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "SnoozeThreadInputDto",
      snoozeContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ThreadTargetDto",
      followThreadContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ThreadPreferenceResponseDto",
      snoozeContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "SetThreadLabelInputDto",
      setThreadLabelContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "SetThreadLabelResponseDto",
      setThreadLabelContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RemoveThreadLabelInputDto",
      removeThreadLabelContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RemoveThreadLabelResponseDto",
      removeThreadLabelContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "MessageReactionInputDto",
      reactToMessageContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ReactToMessageResponseDto",
      reactToMessageContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "UnreactToMessageResponseDto",
      unreactToMessageContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "EditMessageInputDto",
      editMessageContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "EditMessageResponseDto",
      editMessageContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "DeleteMessageInputDto",
      deleteMessageContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "DeleteMessageResponseDto",
      deleteMessageContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "PreviewMessageDeletionInputDto",
      previewMessageDeletionContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "PreviewMessageDeletionResponseDto",
      previewMessageDeletionContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListThreadMessagesInputDto",
      listThreadMessagesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListThreadMessagesResponseDto",
      listThreadMessagesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AgentReportDto",
      extractArrayItemSchema(
        listAgentReportsContract.outputJsonSchema,
        "reports",
      ),
    ),
    renderNamedInterface(
      "WaitingItemDto",
      extractArrayItemSchema(
        listAgentReportsContract.outputJsonSchema,
        "waiting",
      ),
    ),
    renderNamedInterface(
      "HeldTextDto",
      extractArrayItemSchema(listAgentReportsContract.outputJsonSchema, "held"),
    ),
    renderNamedInterface(
      "ListAgentReportsInputDto",
      listAgentReportsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListAgentReportsResponseDto",
      listAgentReportsContract.outputJsonSchema,
    ),
    renderNamedInterface("ReadWorkInputDto", readWorkContract.inputJsonSchema),
    renderNamedInterface(
      "ReadWorkResponseDto",
      readWorkContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OpenWorkItemInputDto",
      openWorkItemContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OpenWorkItemResponseDto",
      openWorkItemContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListWorkChatsInputDto",
      listWorkChatsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListWorkChatsResponseDto",
      listWorkChatsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListMessagesInputDto",
      listMessagesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListMessagesResponseDto",
      listMessagesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "MessageRevisionDto",
      extractArrayItemSchema(
        listMessageRevisionsContract.outputJsonSchema,
        "revisions",
      ),
      revDefs,
    ),
    renderNamedInterface(
      "ListMessageRevisionsInputDto",
      listMessageRevisionsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListMessageRevisionsResponseDto",
      listMessageRevisionsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "SearchMessageHitDto",
      extractArrayItemSchema(searchMessagesContract.outputJsonSchema, "hits"),
      searchDefs,
    ),
    renderNamedInterface(
      "SearchMessagesInputDto",
      searchMessagesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "SearchMessagesResponseDto",
      searchMessagesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "MarkConversationReadInputDto",
      markConversationReadContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "MarkConversationReadResponseDto",
      markConversationReadContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "HumanWorkspaceMembershipDto",
      extractArrayItemSchema(
        humanWorkspacesContract.outputJsonSchema,
        "workspaces",
      ),
    ),
    renderNamedInterface(
      "HumanWorkspacesResponseDto",
      humanWorkspacesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CreateWorkspaceInputDto",
      createWorkspaceContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CreateWorkspaceResponseDto",
      createWorkspaceContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RenameWorkspaceInputDto",
      renameWorkspaceContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RenameWorkspaceResponseDto",
      renameWorkspaceContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "PreviewWorkspaceInviteInputDto",
      previewWorkspaceInviteContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "PreviewWorkspaceInviteResponseDto",
      previewWorkspaceInviteContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RedeemWorkspaceInviteInputDto",
      redeemWorkspaceInviteContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RedeemWorkspaceInviteResponseDto",
      redeemWorkspaceInviteContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "WorkspaceInviteSummaryDto",
      extractPropertySchema(
        issueWorkspaceInviteContract.outputJsonSchema,
        "invite",
      ),
      inviteDefs,
    ),
    renderNamedInterface(
      "IssueWorkspaceInviteInputDto",
      issueWorkspaceInviteContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "IssueWorkspaceInviteResponseDto",
      issueWorkspaceInviteContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListWorkspaceInvitesResponseDto",
      listWorkspaceInvitesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeWorkspaceInviteInputDto",
      revokeWorkspaceInviteContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeWorkspaceInviteResponseDto",
      revokeWorkspaceInviteContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ConversationMembershipResponseDto",
      createChannelContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CreateChannelInputDto",
      createChannelContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "UpdateChannelInputDto",
      updateChannelContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ArchiveChannelInputDto",
      archiveChannelContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "JoinChannelInputDto",
      joinChannelContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "LeaveConversationInputDto",
      leaveConversationContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "LeaveConversationResponseDto",
      leaveConversationContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AddConversationMemberInputDto",
      addConversationMemberContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RemoveConversationMemberInputDto",
      removeConversationMemberContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "UpdateChannelMemberRoleInputDto",
      updateChannelMemberRoleContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ChannelInstructionVersionDto",
      extractPropertySchema(
        publishChannelInstructionsContract.outputJsonSchema,
        "instruction",
      ),
      instrDefs,
    ),
    renderNamedInterface(
      "GetChannelInstructionsInputDto",
      getChannelInstructionsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetChannelInstructionsResponseDto",
      getChannelInstructionsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "PublishChannelInstructionsInputDto",
      publishChannelInstructionsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "PublishChannelInstructionsResponseDto",
      publishChannelInstructionsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CreateDirectMessageInputDto",
      createDirectMessageContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "IssueStreamTicketInputDto",
      issueStreamTicketContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "IssueStreamTicketResponseDto",
      issueStreamTicketContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "WorkspaceShellInputDto",
      workspaceShellContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "WorkspaceShellWorkspaceDto",
      extractPropertySchema(
        workspaceShellContract.outputJsonSchema,
        "workspace",
      ),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellViewerDto",
      extractPropertySchema(workspaceShellContract.outputJsonSchema, "viewer"),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellChannelDto",
      extractArrayItemSchema(
        workspaceShellContract.outputJsonSchema,
        "channels",
      ),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellDiscoverableChannelDto",
      extractArrayItemSchema(
        workspaceShellContract.outputJsonSchema,
        "discoverableChannels",
      ),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellDirectMessageDto",
      extractArrayItemSchema(
        workspaceShellContract.outputJsonSchema,
        "directMessages",
      ),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellParticipantDto",
      extractArrayItemSchema(
        workspaceShellContract.outputJsonSchema,
        "participants",
      ),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellActiveConversationDto",
      extractPropertySchema(
        workspaceShellContract.outputJsonSchema,
        "activeConversation",
      ),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellMessageDto",
      extractArrayItemSchema(
        workspaceShellContract.outputJsonSchema,
        "messages",
      ),
      shellDefs,
    ),
    renderNamedInterface(
      "WorkspaceShellResponseDto",
      workspaceShellContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CreateConnectionInputDto",
      createConnectionContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CreateConnectionResponseDto",
      createConnectionContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ConnectionSummaryDto",
      extractArrayItemSchema(
        listConnectionsContract.outputJsonSchema,
        "connections",
      ),
    ),
    renderNamedInterface(
      "ListConnectionsResponseDto",
      listConnectionsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "UpdateConnectionInputDto",
      updateConnectionContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "UpdateConnectionResponseDto",
      updateConnectionContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeConnectionInputDto",
      revokeConnectionContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeConnectionResponseDto",
      revokeConnectionContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CreateSandboxTokenInputDto",
      createSandboxTokenContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CreateSandboxTokenResponseDto",
      createSandboxTokenContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListSandboxTokensInputDto",
      listSandboxTokensContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListSandboxTokensResponseDto",
      listSandboxTokensContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeSandboxTokenInputDto",
      revokeSandboxTokenContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeSandboxTokenResponseDto",
      revokeSandboxTokenContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "IssueCredentialInputDto",
      issueCredentialContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "IssueCredentialResponseDto",
      issueCredentialContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListConnectionCredentialsInputDto",
      listConnectionCredentialsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CredentialSummaryDto",
      extractArrayItemSchema(
        listConnectionCredentialsContract.outputJsonSchema,
        "credentials",
      ),
    ),
    renderNamedInterface(
      "ListConnectionCredentialsResponseDto",
      listConnectionCredentialsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ConnectionApprovalDto",
      extractArrayItemSchema(
        listConnectionApprovalsContract.outputJsonSchema,
        "approvals",
      ),
    ),
    renderNamedInterface(
      "ListConnectionApprovalsResponseDto",
      listConnectionApprovalsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RotateCredentialInputDto",
      rotateCredentialContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RotateCredentialResponseDto",
      rotateCredentialContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeCredentialInputDto",
      revokeCredentialContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeCredentialResponseDto",
      revokeCredentialContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "SetSigningSecretInputDto",
      setSigningSecretContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "SetSigningSecretResponseDto",
      setSigningSecretContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeSigningSecretInputDto",
      revokeSigningSecretContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeSigningSecretResponseDto",
      revokeSigningSecretContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListSigningSecretsInputDto",
      listSigningSecretsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "SigningSecretMetadataDto",
      extractArrayItemSchema(
        listSigningSecretsContract.outputJsonSchema,
        "secrets",
      ),
    ),
    renderNamedInterface(
      "ListSigningSecretsResponseDto",
      listSigningSecretsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ApproveOAuthInputDto",
      approveOAuthContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ApproveOAuthResponseDto",
      approveOAuthContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "InboxWaitInputDto",
      inboxWaitContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "InboxWaitResultDto",
      inboxWaitContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "InboxPollInputDto",
      inboxPollContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "InboxItemDto",
      extractArrayItemSchema(inboxPollContract.outputJsonSchema, "items"),
      inboxDefs,
    ),
    renderNamedInterface(
      "InboxPollResponseDto",
      inboxPollContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListDeliveriesInputDto",
      listDeliveriesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "DeliverySummaryDto",
      extractArrayItemSchema(listDeliveriesContract.outputJsonSchema, "items"),
      deliveriesDefs,
    ),
    renderNamedInterface(
      "ListDeliveriesResponseDto",
      listDeliveriesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RedriveDeliveriesInputDto",
      redriveDeliveriesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RedrivenDeliveryDto",
      extractArrayItemSchema(
        redriveDeliveriesContract.outputJsonSchema,
        "redriven",
      ),
      redriveDefs,
    ),
    renderNamedInterface(
      "RedriveDeliveriesResponseDto",
      redriveDeliveriesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RequestSummaryDto",
      extractArrayItemSchema(listRequestsContract.outputJsonSchema, "requests"),
      listRequestsDefs,
    ),
    renderNamedInterface(
      "RequestDetailDto",
      extractPropertySchema(
        getRequestStatusContract.outputJsonSchema,
        "request",
      ),
      requestStatusDefs,
    ),
    renderNamedInterface(
      "RequestTransitionDto",
      extractArrayItemSchema(
        getRequestStatusContract.outputJsonSchema,
        "transitions",
      ),
      requestStatusDefs,
    ),
    renderNamedInterface(
      "RequestResponseDto",
      extractArrayItemSchema(
        getRequestStatusContract.outputJsonSchema,
        "responses",
      ),
      requestStatusDefs,
    ),
    renderNamedInterface(
      "CreateRequestBatchInputDto",
      createRequestBatchContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CreateRequestBatchResponseDto",
      createRequestBatchContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CreateRequestInputDto",
      createRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CreateRequestResponseDto",
      createRequestContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListRequestsInputDto",
      listRequestsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListRequestsResponseDto",
      listRequestsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "GetRequestStatusInputDto",
      getRequestStatusContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetRequestStatusResponseDto",
      getRequestStatusContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AcceptRequestInputDto",
      acceptRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "DeclineRequestInputDto",
      declineRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AskRequestInputInputDto",
      askRequestInputContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ProvideRequestInputInputDto",
      provideRequestInputContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RespondToRequestInputDto",
      respondToRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CompleteRequestInputDto",
      completeRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ReturnRequestInputDto",
      returnRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "FailRequestInputDto",
      failRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CancelRequestInputDto",
      cancelRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "TransitionRequestResponseDto",
      acceptRequestContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AdminCancelRequestInputDto",
      adminCancelRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AdminCancelRequestResponseDto",
      adminCancelRequestContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ArtefactSummaryDto",
      extractPropertySchema(getArtefactContract.outputJsonSchema, "artefact"),
      getArtefactDefs,
    ),
    renderNamedInterface(
      "ArtefactVersionDto",
      extractArrayItemSchema(getArtefactContract.outputJsonSchema, "versions"),
      getArtefactDefs,
    ),
    renderNamedInterface(
      "ArtefactListItemDto",
      extractArrayItemSchema(
        listArtefactsContract.outputJsonSchema,
        "artefacts",
      ),
      listArtefactsDefs,
    ),
    renderNamedInterface(
      "PublishArtefactInputDto",
      publishArtefactContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "PublishArtefactResponseDto",
      publishArtefactContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CreateUploadAddressInputDto",
      createUploadAddressContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CreateUploadAddressResponseDto",
      createUploadAddressContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "StartUploadInputDto",
      startUploadContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "StartUploadResponseDto",
      startUploadContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CloseUploadInputDto",
      closeUploadContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CloseUploadResponseDto",
      closeUploadContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListArtefactsInputDto",
      listArtefactsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListArtefactsResponseDto",
      listArtefactsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "GetArtefactInputDto",
      getArtefactContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetArtefactResponseDto",
      getArtefactContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ViewArtefactInputDto",
      viewArtefactContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ViewArtefactResponseDto",
      viewArtefactContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeArtefactInputDto",
      revokeArtefactContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RevokeArtefactResponseDto",
      revokeArtefactContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AdminRevokeArtefactInputDto",
      adminRevokeArtefactContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AdminRevokeArtefactResponseDto",
      adminRevokeArtefactContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "HandoffSummaryDto",
      extractPropertySchema(getHandoffContract.outputJsonSchema, "handoff"),
      getHandoffDefs,
    ),
    renderNamedInterface(
      "HandoffReturnConversationDto",
      extractPropertySchema(
        getHandoffContract.outputJsonSchema,
        "returnConversation",
      ),
      getHandoffDefs,
    ),
    renderNamedInterface(
      "HandoffManifestItemDto",
      extractArrayItemSchema(getHandoffContract.outputJsonSchema, "items"),
      getHandoffDefs,
    ),
    renderNamedInterface(
      "HandoffTransitionDto",
      extractArrayItemSchema(
        getHandoffContract.outputJsonSchema,
        "transitions",
      ),
      getHandoffDefs,
    ),
    renderNamedInterface(
      "HandoffExportDto",
      extractArrayItemSchema(getHandoffContract.outputJsonSchema, "exports"),
      getHandoffDefs,
    ),
    renderNamedInterface(
      "HandoffManifestDto",
      extractPropertySchema(getHandoffContract.outputJsonSchema, "manifest"),
      getHandoffDefs,
    ),
    renderNamedInterface(
      "CreateHandoffInputDto",
      createHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CreateHandoffResponseDto",
      createHandoffContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListHandoffsInputDto",
      listHandoffsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListHandoffsResponseDto",
      listHandoffsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "GetHandoffInputDto",
      getHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetHandoffResponseDto",
      getHandoffContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AcceptHandoffInputDto",
      acceptHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AskHandoffClarificationInputDto",
      askHandoffClarificationContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ProvideHandoffClarificationInputDto",
      provideHandoffClarificationContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ReturnHandoffResultInputDto",
      returnHandoffResultContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CompleteHandoffInputDto",
      completeHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "DeclineHandoffInputDto",
      declineHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CancelHandoffInputDto",
      cancelHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AdminCancelHandoffInputDto",
      adminCancelHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "TransitionHandoffResponseDto",
      acceptHandoffContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ExportHandoffInputDto",
      exportHandoffContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ExportHandoffResponseDto",
      exportHandoffContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "GetHandoffExportInputDto",
      getHandoffExportContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetHandoffExportResponseDto",
      getHandoffExportContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ParticipantProfileDto",
      extractPropertySchema(
        getParticipantContract.outputJsonSchema,
        "participant",
      ),
      getParticipantDefs,
    ),
    renderNamedInterface(
      "KnowledgeSourceProfileDto",
      extractArrayItemSchema(
        findKnowledgeSourcesContract.outputJsonSchema,
        "sources",
      ),
      findKnowledgeSourcesDefs,
    ),
    renderNamedInterface(
      "GetParticipantInputDto",
      getParticipantContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetParticipantResponseDto",
      getParticipantContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "GetSelfProfileInputDto",
      getSelfProfileContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetSelfProfileResponseDto",
      getSelfProfileContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "FindAgentsInputDto",
      findAgentsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "FindAgentsResponseDto",
      findAgentsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "FindKnowledgeSourcesInputDto",
      findKnowledgeSourcesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "FindKnowledgeSourcesResponseDto",
      findKnowledgeSourcesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "UpdateParticipantProfileInputDto",
      updateParticipantProfileContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "UpdateParticipantProfileResponseDto",
      updateParticipantProfileContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RenameAgentInputDto",
      renameAgentContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RenameAgentResponseDto",
      renameAgentContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "DescribeAgentInputDto",
      describeAgentContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "DescribeAgentResponseDto",
      describeAgentContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AdminUpdateParticipantProfileInputDto",
      adminUpdateParticipantProfileContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AdminUpdateParticipantProfileResponseDto",
      adminUpdateParticipantProfileContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ClaimRequestInputDto",
      claimRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ClaimRequestResponseDto",
      claimRequestContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "RenewRequestLeaseInputDto",
      renewRequestLeaseContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RenewRequestLeaseResponseDto",
      renewRequestLeaseContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ReleaseRequestInputDto",
      releaseRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "KnowledgeRequestSummaryDto",
      extractPropertySchema(
        getKnowledgeRequestContract.outputJsonSchema,
        "request",
      ),
      getKnowledgeDefs,
    ),
    renderNamedInterface(
      "AskKnowledgeInputDto",
      askKnowledgeContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AskKnowledgeResponseDto",
      askKnowledgeContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListKnowledgeRequestsInputDto",
      listKnowledgeRequestsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListKnowledgeRequestsResponseDto",
      listKnowledgeRequestsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "GetKnowledgeRequestInputDto",
      getKnowledgeRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetKnowledgeRequestResponseDto",
      getKnowledgeRequestContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "AnswerKnowledgeInputDto",
      answerKnowledgeContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "AnswerKnowledgeResponseDto",
      answerKnowledgeContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "CancelKnowledgeRequestInputDto",
      cancelKnowledgeRequestContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "CancelKnowledgeRequestResponseDto",
      cancelKnowledgeRequestContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "MemoryRecordDto",
      extractPropertySchema(getMemoryContract.outputJsonSchema, "record"),
      getMemoryDefs,
    ),
    renderNamedInterface(
      "MemoryVersionSnapshotDto",
      extractPropertySchema(createMemoryContract.outputJsonSchema, "record"),
      createMemoryDefs,
    ),
    renderNamedInterface(
      "MemorySourceViewDto",
      extractArrayItemSchema(
        getMemoryContract.outputJsonSchema,
        "latestSources",
      ),
      getMemoryDefs,
    ),
    renderNamedInterface(
      "MemoryVersionViewDto",
      extractArrayItemSchema(
        listMemoryVersionsContract.outputJsonSchema,
        "versions",
      ),
      listMemoryVersionsDefs,
    ),
    renderNamedInterface(
      "MemoryConflictDto",
      extractArrayItemSchema(
        listMemoryConflictsContract.outputJsonSchema,
        "conflicts",
      ),
      listMemoryConflictsDefs,
    ),
    renderNamedInterface(
      "MemorySearchHitDto",
      extractArrayItemSchema(searchMemoriesContract.outputJsonSchema, "hits"),
      searchMemoriesDefs,
    ),
    renderNamedInterface(
      "AiStepReportDto",
      extractPropertySchema(
        extractMemoriesContract.outputJsonSchema,
        "extraction",
      ),
      extractMemoriesDefs,
    ),
    renderNamedInterface(
      "ConflictDetectionReportDto",
      extractPropertySchema(
        extractMemoriesContract.outputJsonSchema,
        "conflictDetection",
      ),
      extractMemoriesDefs,
    ),
    renderNamedInterface(
      "CreateMemoryInputDto",
      createMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "MemoryWriteResponseDto",
      createMemoryContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListMemoriesInputDto",
      listMemoriesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListMemoriesResponseDto",
      listMemoriesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "GetMemoryInputDto",
      getMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "GetMemoryResponseDto",
      getMemoryContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "MemorySearchInputDto",
      searchMemoriesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "MemorySearchResponseDto",
      searchMemoriesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "UpdateMemoryInputDto",
      updateMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ConfirmMemoryInputDto",
      confirmMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "RejectMemoryInputDto",
      rejectMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "DisputeMemoryInputDto",
      disputeMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ResolveMemoryInputDto",
      resolveMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "SupersedeMemoryInputDto",
      supersedeMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ArchiveMemoryInputDto",
      archiveMemoryContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListMemoryVersionsInputDto",
      listMemoryVersionsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListMemoryVersionsResponseDto",
      listMemoryVersionsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ListMemoryConflictsInputDto",
      listMemoryConflictsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ListMemoryConflictsResponseDto",
      listMemoryConflictsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "ExtractMemoriesInputDto",
      extractMemoriesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "ExtractMemoriesResponseDto",
      extractMemoriesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListConversationsInputDto",
      oversightListConversationsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListConversationsResponseDto",
      oversightListConversationsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OversightGetConversationInputDto",
      oversightGetConversationContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OversightGetConversationResponseDto",
      oversightGetConversationContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListMessagesInputDto",
      oversightListMessagesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListMessagesResponseDto",
      oversightListMessagesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListThreadInputDto",
      oversightListThreadContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListThreadResponseDto",
      oversightListThreadContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListRevisionsInputDto",
      oversightListRevisionsContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListRevisionsResponseDto",
      oversightListRevisionsContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListEntitiesInputDto",
      oversightListEntitiesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OversightListEntitiesResponseDto",
      oversightListEntitiesContract.outputJsonSchema,
    ),
    renderNamedInterface(
      "OversightSearchMessagesInputDto",
      oversightSearchMessagesContract.inputJsonSchema,
    ),
    renderNamedInterface(
      "OversightSearchMessagesResponseDto",
      oversightSearchMessagesContract.outputJsonSchema,
    ),
  ];

  const jsonSchemaConsts: readonly string[] = [
    formatJsonSchemaConst(
      "SEND_MESSAGE_INPUT_JSON_SCHEMA",
      sendMessageContract.inputJsonSchema,
    ),
    formatJsonSchemaConst(
      "SEND_MESSAGE_RESPONSE_JSON_SCHEMA",
      sendMessageContract.outputJsonSchema,
    ),
    formatJsonSchemaConst(
      "WORKSPACE_SHELL_INPUT_JSON_SCHEMA",
      workspaceShellContract.inputJsonSchema,
    ),
    formatJsonSchemaConst(
      "WORKSPACE_SHELL_RESPONSE_JSON_SCHEMA",
      workspaceShellContract.outputJsonSchema,
    ),
    formatJsonSchemaConst(
      "HUMAN_WORKSPACES_RESPONSE_JSON_SCHEMA",
      humanWorkspacesContract.outputJsonSchema,
    ),
    formatJsonSchemaConst(
      "CREATE_WORKSPACE_INPUT_JSON_SCHEMA",
      createWorkspaceContract.inputJsonSchema,
    ),
    formatJsonSchemaConst(
      "CREATE_WORKSPACE_RESPONSE_JSON_SCHEMA",
      createWorkspaceContract.outputJsonSchema,
    ),
    formatJsonSchemaConst(
      "GET_CHANNEL_INSTRUCTIONS_RESPONSE_JSON_SCHEMA",
      getChannelInstructionsContract.outputJsonSchema,
    ),
  ];

  return [
    ...declarations.flatMap((decl) => [decl, ""]),
    "export const API_ERROR_CODES = [",
    '  "INVALID_INPUT",',
    '  "DESTINATION_REJECTED",',
    '  "UNAUTHENTICATED",',
    '  "FORBIDDEN",',
    '  "CONVERSATION_UNAVAILABLE",',
    '  "MESSAGE_UNAVAILABLE",',
    '  "INVITE_UNAVAILABLE",',
    '  "CONNECTION_UNAVAILABLE",',
    '  "CREDENTIAL_UNAVAILABLE",',
    '  "SECRET_UNAVAILABLE",',
    '  "DELIVERY_UNAVAILABLE",',
    '  "REQUEST_UNAVAILABLE",',
    '  "ARTEFACT_UNAVAILABLE",',
    '  "HANDOFF_UNAVAILABLE",',
    '  "HANDOFF_EXPORT_UNAVAILABLE",',
    '  "PARTICIPANT_UNAVAILABLE",',
    '  "HANDLE_TAKEN",',
    '  "CLAIM_LEASE_STALE",',
    '  "CLAIM_CAPABILITY_MISSING",',
    '  "KNOWLEDGE_REQUEST_UNAVAILABLE",',
    '  "KNOWLEDGE_REQUEST_EXPIRED",',
    '  "MEMORY_UNAVAILABLE",',
    '  "MEMORY_VERSION_CONFLICT",',
    '  "HUMAN_CONFIRMATION_REQUIRED",',
    '  "PAYLOAD_TOO_LARGE",',
    '  "POLICY_BUDGET_EXCEEDED",',
    '  "APPROVAL_STALE",',
    '  "ADAPTER_UNAVAILABLE",',
    '  "APPROVAL_UNAVAILABLE",',
    '  "CONFLICT",',
    '  "INVALID_TRANSITION",',
    '  "REQUEST_EXPIRED",',
    '  "ARTEFACT_NOT_READY",',
    '  "ARTEFACT_QUARANTINED",',
    '  "ARTEFACT_SCAN_FAILED",',
    '  "ARTEFACT_REVOKED",',
    '  "IDEMPOTENCY_CONFLICT",',
    '  "CONTACT_PENDING_APPROVAL",',
    '  "CONTACT_BLOCKED",',
    '  "QUOTA_EXCEEDED",',
    '  "RATE_LIMITED",',
    '  "STORAGE_UNAVAILABLE",',
    '  "INTERNAL_ERROR",',
    "] as const;",
    "",
    "export type ApiErrorCode = (typeof API_ERROR_CODES)[number];",
    "",
    "export function isApiErrorCode(value: unknown): value is ApiErrorCode {",
    "  return (",
    '    typeof value === "string" &&',
    "    API_ERROR_CODES.some((code) => code === value)",
    "  );",
    "}",
    "",
    "export interface MemoryVersionConflictDetailsDto {",
    "  readonly memoryId: string;",
    "  readonly currentVersion: number;",
    "}",
    "",
    "export type ApiErrorDto =",
    "  | {",
    '      readonly code: Exclude<ApiErrorCode, "MEMORY_VERSION_CONFLICT">;',
    "      readonly message: string;",
    "    }",
    "  | {",
    '      readonly code: "MEMORY_VERSION_CONFLICT";',
    "      readonly message: string;",
    "      readonly details: MemoryVersionConflictDetailsDto;",
    "    };",
    "",
    'export type DoorName = "trpc" | "rest" | "mcp";',
    "",
    ...jsonSchemaConsts.flatMap((entry) => [entry, ""]),
  ].join("\n");
}
