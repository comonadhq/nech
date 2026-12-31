export interface HeldWakeDto {
  readonly connectionId: string;
  readonly conversationId: string;
  readonly firstHeldAt: string;
  readonly heldCount: number;
  readonly heldWakeId: string;
  readonly holdReason: "paused" | "quiet" | "rate";
  readonly lastHeldAt: string;
  readonly latestMessageId: string;
  readonly latestSequence: string;
  readonly releaseAfter: string | null;
}

export interface PolicyRulesDto {
  readonly approvalRequiredActions: readonly (string)[];
  readonly blockedActions: readonly (string)[];
  readonly burstPerMinute: number;
  readonly maxApprovalTtlSeconds: number;
  readonly maxHopDepth: number;
  readonly maxWorkflowMessages: number;
  readonly paused: boolean;
  readonly quietWindows: readonly ({
    readonly endMinute: number;
    readonly startMinute: number;
  })[];
  readonly wakeMode: "manual" | "mentions_and_requests" | "all_messages";
  readonly wakeRatePerMinute: number | null;
}

export type PolicyTargetDto = {
  readonly scope: "workspace";
} | {
  readonly participantId: string;
  readonly scope: "participant";
} | {
  readonly conversationId: string;
  readonly scope: "channel";
} | {
  readonly requestId: string;
  readonly scope: "request";
};

export interface PolicyLayerRulesDto {
  readonly approvalRequiredActions?: readonly (string)[];
  readonly blockedActions?: readonly (string)[];
  readonly burstPerMinute?: number;
  readonly maxApprovalTtlSeconds?: number;
  readonly maxHopDepth?: number;
  readonly maxWorkflowMessages?: number;
  readonly paused?: boolean;
  readonly quietWindow?: {
    readonly endMinute: number;
    readonly startMinute: number;
  };
  readonly quietWindows?: readonly ({
    readonly endMinute: number;
    readonly startMinute: number;
  })[];
  readonly wakeMode?: "manual" | "mentions_and_requests" | "all_messages";
  readonly wakeRatePerMinute?: number | null;
}

export interface ListAuditEventsInputDto {
  readonly actorParticipantId?: string;
  readonly afterId?: string;
  readonly afterOccurredAt?: string;
  readonly conversationId?: string;
  readonly entityId?: string;
  readonly entityType?: string;
  readonly eventType?: string;
  readonly from?: string;
  readonly limit?: number;
  readonly to?: string;
}

export interface ListAuditEventsResponseDto {
  readonly events: readonly ({
    readonly actorKind: string;
    readonly actorParticipantId: string | null;
    readonly auditEventId: string;
    readonly entityId: string;
    readonly entityType: string;
    readonly eventType: string;
    readonly metadata: Readonly<Record<string, unknown>>;
    readonly occurredAt: string;
  })[];
  readonly nextCursor: {
    readonly id: string;
    readonly occurredAt: string;
  } | null;
}

export interface GetAuditEventInputDto {
  readonly auditEventId: string;
}

export interface GetAuditEventResponseDto {
  readonly actorKind: string;
  readonly actorParticipantId: string | null;
  readonly auditEventId: string;
  readonly entityId: string;
  readonly entityType: string;
  readonly eventType: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly occurredAt: string;
}

export type GetRetentionInputDto = unknown;

export interface GetRetentionResponseDto {
  readonly aiUsageRetentionDays: number;
  readonly auditRetentionDays: number;
  readonly bounds: Readonly<Record<string, unknown>>;
  readonly deletedMessageRetentionDays: number;
  readonly deletionDueAt: string | null;
  readonly deletionScheduledAt: string | null;
  readonly plan: string;
  readonly revokedBlobRetentionDays: number;
  readonly viewerIsOwner: boolean;
}

export interface UpdateRetentionInputDto {
  readonly aiUsageRetentionDays?: number;
  readonly auditRetentionDays?: number;
  readonly deletedMessageRetentionDays?: number;
  readonly revokedBlobRetentionDays?: number;
}

export interface UpdateRetentionResponseDto {
  readonly aiUsageRetentionDays: number;
  readonly auditRetentionDays: number;
  readonly deletedMessageRetentionDays: number;
  readonly plan: string;
  readonly revokedBlobRetentionDays: number;
}

export interface RedactCorrelatedInputDto {
  readonly messageId: string;
  readonly reason: "personal_data" | "confidential" | "legal_request" | "other";
}

export interface RedactCorrelatedResponseDto {
  readonly alreadyRedacted: boolean;
  readonly entityId: string;
  readonly entityType: string;
  readonly kind: string;
  readonly messageId: string;
  readonly redactedAt: string;
  readonly redactedMessageCount: number;
}

export interface CreateWorkspaceExportInputDto {
  readonly idempotencyKey: string;
}

export interface CreateWorkspaceExportResponseDto {
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly exportId: string;
  readonly replayed: boolean;
  readonly status: string;
}

export interface ListWorkspaceExportsInputDto {
  readonly limit?: number;
}

export interface ListWorkspaceExportsResponseDto {
  readonly exports: readonly ({
    readonly binariesTruncated: boolean;
    readonly binaryBytes: number | null;
    readonly completedAt: string | null;
    readonly createdAt: string;
    readonly errorCode: string | null;
    readonly expiresAt: string | null;
    readonly exportId: string;
    readonly requestedByParticipantId: string;
    readonly sha256: string | null;
    readonly sizeBytes: number | null;
    readonly status: string;
  })[];
}

export interface GetWorkspaceExportInputDto {
  readonly exportId: string;
}

export interface GetWorkspaceExportResponseDto {
  readonly binariesTruncated: boolean;
  readonly binaryBytes: number | null;
  readonly completedAt: string | null;
  readonly createdAt: string;
  readonly errorCode: string | null;
  readonly expiresAt: string | null;
  readonly exportId: string;
  readonly requestedByParticipantId: string;
  readonly sha256: string | null;
  readonly sizeBytes: number | null;
  readonly status: string;
}

export type RequestWorkspaceDeletionInputDto = unknown;

export interface RequestWorkspaceDeletionResponseDto {
  readonly deletionDueAt: string | null;
  readonly deletionScheduledAt: string | null;
}

export type CancelWorkspaceDeletionInputDto = unknown;

export interface CancelWorkspaceDeletionResponseDto {
  readonly deletionDueAt: string | null;
  readonly deletionScheduledAt: string | null;
}

export interface RequestApprovalInputDto {
  readonly action: string;
  readonly artefactSha256?: string;
  readonly artefactVersionId?: string;
  readonly consequences: string;
  readonly conversationId: string;
  readonly expiresInSeconds?: number;
  readonly handoffId?: string;
  readonly idempotencyKey: string;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly reason: string;
  readonly requestId?: string;
  readonly requiredApproverParticipantId: string;
}

export interface RequestApprovalResponseDto {
  readonly approvalId: string;
  readonly expiresAt: string;
  readonly messageId: string;
  readonly parametersSha256: string;
  readonly replayed: boolean;
  readonly status: "pending" | "clarification_requested" | "approved" | "declined" | "expired" | "consumed" | "cancelled";
}

export interface GetApprovalInputDto {
  readonly approvalId: string;
}

export interface GetApprovalResponseDto {
  readonly action: string;
  readonly approvalId: string;
  readonly artefactSha256: string | null;
  readonly artefactVersionId: string | null;
  readonly consequences: string;
  readonly consumedAt: string | null;
  readonly conversationId: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly expiresAt: string;
  readonly handoffId: string | null;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly parametersSha256: string;
  readonly reason: string;
  readonly requestId: string | null;
  readonly requesterParticipantId: string;
  readonly requiredApproverParticipantId: string;
  readonly status: "pending" | "clarification_requested" | "approved" | "declined" | "expired" | "consumed" | "cancelled";
  readonly terminalAt: string | null;
}

export interface ListApprovalsInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly status?: "pending" | "clarification_requested" | "approved" | "declined" | "expired" | "consumed" | "cancelled";
}

export interface ListApprovalsResponseDto {
  readonly items: readonly ({
    readonly action: string;
    readonly approvalId: string;
    readonly artefactSha256: string | null;
    readonly artefactVersionId: string | null;
    readonly consequences: string;
    readonly consumedAt: string | null;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly decidedAt: string | null;
    readonly expiresAt: string;
    readonly handoffId: string | null;
    readonly parameters: Readonly<Record<string, unknown>>;
    readonly parametersSha256: string;
    readonly reason: string;
    readonly requestId: string | null;
    readonly requesterParticipantId: string;
    readonly requiredApproverParticipantId: string;
    readonly status: "pending" | "clarification_requested" | "approved" | "declined" | "expired" | "consumed" | "cancelled";
    readonly terminalAt: string | null;
  })[];
  readonly nextCursor: string | null;
}

export interface ConsumeApprovalInputDto {
  readonly action: string;
  readonly approvalId: string;
  readonly artefactSha256?: string;
  readonly artefactVersionId?: string;
  readonly idempotencyKey: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface ConsumeApprovalResponseDto {
  readonly approvalId: string;
  readonly status: "consumed";
}

export interface CancelApprovalInputDto {
  readonly approvalId: string;
}

export interface CancelApprovalResponseDto {
  readonly approvalId: string;
  readonly status: "cancelled";
}

export interface DecideApprovalInputDto {
  readonly approvalId: string;
  readonly decision: "approve" | "decline" | "request_clarification";
  readonly idempotencyKey: string;
  readonly note?: string;
}

export interface DecideApprovalResponseDto {
  readonly approvalId: string;
  readonly messageId: string;
  readonly replayed: boolean;
  readonly status: "pending" | "clarification_requested" | "approved" | "declined" | "expired" | "consumed" | "cancelled";
}

export interface ListPendingAnswersInputDto {
  readonly includeAlsoWrote?: boolean;
  readonly includeMessages?: boolean;
  readonly includeWhatGoesOut?: boolean;
  readonly limit?: number;
}

export interface ListPendingAnswersResponseDto {
  readonly hasMore: boolean;
  readonly items: readonly ({
    readonly agent: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    };
    readonly alsoWrote?: {
      readonly agent: {
        readonly displayName: string;
        readonly kind: "human" | "agent" | "service" | "external_contact";
        readonly ownerDisplayName: string | null;
        readonly participantId: string;
        readonly primaryProvider: string | null;
      };
      readonly chat: {
        readonly channelName: string | null;
        readonly channelSlug: string | null;
        readonly conversationId: string;
        readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
      };
      readonly messageId: string;
      readonly threadRootMessageId: string | null;
    } | null;
    readonly answer: string;
    readonly asOfAt: string;
    readonly askedAt: string;
    readonly asker: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
      readonly side: "mine" | "member" | "outside";
    };
    readonly blockedBy: "chat_archived" | "agent_left" | "asker_left" | null;
    readonly chat: {
      readonly channelName: string | null;
      readonly channelSlug: string | null;
      readonly conversationId: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    };
    readonly expiresAt: string;
    readonly id: string;
    readonly knowledgeRequestId: string;
    readonly mayPermitWorkspace: boolean;
    readonly moreReaderCount?: number;
    readonly note: string | null;
    readonly outcome: "answered" | "partial";
    readonly purpose: string;
    readonly question: string;
    readonly readers: readonly ({
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
      readonly side: "mine" | "member" | "outside";
    })[];
    readonly seenKey: string;
    readonly sources: readonly ({
      readonly kind: "url";
      readonly url: string;
    } | {
      readonly isHiddenFromReaders: boolean;
      readonly kind: "message";
      readonly messageId: string;
      readonly postedAt: string | null;
      readonly quote: string | null;
      readonly senderDisplayName: string | null;
    } | {
      readonly artefactVersionId: string;
      readonly filename: string | null;
      readonly isHiddenFromReaders: boolean;
      readonly kind: "artefact_version";
    })[];
    readonly uncertainties: readonly (string)[];
    readonly waitsSince: string;
  })[];
  readonly messages?: readonly ({
    readonly agent: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    };
    readonly alsoWrote?: {
      readonly agent: {
        readonly displayName: string;
        readonly kind: "human" | "agent" | "service" | "external_contact";
        readonly ownerDisplayName: string | null;
        readonly participantId: string;
        readonly primaryProvider: string | null;
      };
      readonly chat: {
        readonly channelName: string | null;
        readonly channelSlug: string | null;
        readonly conversationId: string;
        readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
      };
      readonly messageId: string;
      readonly threadRootMessageId: string | null;
    } | null;
    readonly answer: string;
    readonly asker: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
      readonly side: "mine" | "member" | "outside";
    };
    readonly askerText: string | null;
    readonly askerTextAt: string | null;
    readonly blockedBy: "chat_archived" | "agent_left" | "asker_left" | "file_gone" | "thread_gone" | null;
    readonly chat: {
      readonly channelName: string | null;
      readonly channelSlug: string | null;
      readonly conversationId: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    };
    readonly dataBlocks?: readonly ({
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    })[];
    readonly expiresAt: string;
    readonly filenames: readonly (string)[];
    readonly goesOut?: {
      readonly isAlsoInChannel: boolean;
      readonly mentions: {
        readonly moreCount: number;
        readonly people: readonly ({
          readonly displayName: string;
          readonly kind: "human" | "agent" | "service" | "external_contact";
          readonly ownerDisplayName: string | null;
          readonly participantId: string;
          readonly primaryProvider: string | null;
          readonly side: "mine" | "member" | "outside";
        })[];
      };
      readonly mentionsAfterChange: {
        readonly moreCount: number;
        readonly people: readonly ({
          readonly displayName: string;
          readonly kind: "human" | "agent" | "service" | "external_contact";
          readonly ownerDisplayName: string | null;
          readonly participantId: string;
          readonly primaryProvider: string | null;
          readonly side: "mine" | "member" | "outside";
        })[];
      };
      readonly senderHarness: string | null;
    };
    readonly id: string;
    readonly mayPermitWorkspace: boolean;
    readonly moreReaderCount?: number;
    readonly newerTextAt: string | null;
    readonly readers: readonly ({
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
      readonly side: "mine" | "member" | "outside";
    })[];
    readonly reason: "answers" | "thread" | "mentions" | "next" | "question" | "no_answer";
    readonly seenKey: string;
    readonly waitsSince: string;
  })[];
}

export interface ListHeldFilesInputDto {
  readonly pendingAnswerId: string;
}

export interface ListHeldFilesResponseDto {
  readonly files: readonly ({
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly filename: string;
    readonly reason: "other_chat" | "one_person";
    readonly type: "closed_file";
    readonly versionId: string;
  } | {
    readonly reason: "gone";
    readonly type: "closed_file";
    readonly versionId: string;
  })[];
}

export interface DecidePendingAnswerInputDto {
  readonly always?: "chat" | "workspace";
  readonly answer?: string;
  readonly decision: "send" | "refuse";
  readonly idempotencyKey: string;
  readonly pendingAnswerId: string;
  readonly seenKey: string;
}

export interface DecidePendingAnswerResponseDto {
  readonly decidedAt: string;
  readonly knowledgeRequestId: string | null;
  readonly messageId: string | null;
  readonly replayed: boolean;
  readonly status: "sent" | "changed" | "refused";
}

export interface ListAnswerPermissionsInputDto {
  readonly agentParticipantId?: string;
}

export interface ListAnswerPermissionsResponseDto {
  readonly items: readonly ({
    readonly agentParticipantId: string;
    readonly audience: "members" | "guest";
    readonly chat: {
      readonly channelName: string | null;
      readonly channelSlug: string | null;
      readonly conversationId: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    } | null;
    readonly chatMemberCount: number;
    readonly chatMembers: readonly ({
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    })[];
    readonly grantedAt: string;
    readonly guest: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    } | null;
    readonly id: string;
  })[];
}

export interface EndAnswerPermissionInputDto {
  readonly permissionId: string;
}

export interface EndAnswerPermissionResponseDto {
  readonly endedAt: string;
  readonly permissionId: string;
}

export interface SetPolicyInputDto {
  readonly expectedVersion: number;
  readonly rules: {
    readonly approvalRequiredActions?: readonly (string)[];
    readonly blockedActions?: readonly (string)[];
    readonly burstPerMinute?: number;
    readonly maxApprovalTtlSeconds?: number;
    readonly maxHopDepth?: number;
    readonly maxWorkflowMessages?: number;
    readonly paused?: boolean;
    readonly quietWindow?: {
      readonly endMinute: number;
      readonly startMinute: number;
    };
    readonly quietWindows?: readonly ({
      readonly endMinute: number;
      readonly startMinute: number;
    })[];
    readonly wakeMode?: "manual" | "mentions_and_requests" | "all_messages";
    readonly wakeRatePerMinute?: number | null;
  };
  readonly target: {
    readonly scope: "workspace";
  } | {
    readonly participantId: string;
    readonly scope: "participant";
  } | {
    readonly conversationId: string;
    readonly scope: "channel";
  } | {
    readonly requestId: string;
    readonly scope: "request";
  };
}

export interface SetPolicyResponseDto {
  readonly policyId: string;
  readonly rules: {
    readonly approvalRequiredActions?: readonly (string)[];
    readonly blockedActions?: readonly (string)[];
    readonly burstPerMinute?: number;
    readonly maxApprovalTtlSeconds?: number;
    readonly maxHopDepth?: number;
    readonly maxWorkflowMessages?: number;
    readonly paused?: boolean;
    readonly quietWindow?: {
      readonly endMinute: number;
      readonly startMinute: number;
    };
    readonly quietWindows?: readonly ({
      readonly endMinute: number;
      readonly startMinute: number;
    })[];
    readonly wakeMode?: "manual" | "mentions_and_requests" | "all_messages";
    readonly wakeRatePerMinute?: number | null;
  };
  readonly target: {
    readonly scope: "workspace";
  } | {
    readonly participantId: string;
    readonly scope: "participant";
  } | {
    readonly conversationId: string;
    readonly scope: "channel";
  } | {
    readonly requestId: string;
    readonly scope: "request";
  };
  readonly version: number;
}

export type GetBillingInputDto = unknown;

export interface GetBillingResponseDto {
  readonly currentPeriodEnd: string | null;
  readonly graceEndsAt: string | null;
  readonly hasLiveSubscription: boolean;
  readonly hasPaymentAccount: boolean;
  readonly interval: "month" | "year" | null;
  readonly mode: "beta" | "paid";
  readonly periodStart: string;
  readonly plan: "beta" | "personal" | "team" | "business";
  readonly quotas: readonly ({
    readonly dimension: "contacts" | "live_invitations" | "storage" | "monthly_messages" | "active_agents" | "ai_tokens";
    readonly limit: number;
    readonly used: number;
  })[];
  readonly status: "beta_active" | "trialing" | "active" | "past_due" | "expired" | "canceled";
  readonly trialEndsAt: string | null;
  readonly writable: boolean;
}

export type ListBillingPlansInputDto = unknown;

export interface ListBillingPlansResponseDto {
  readonly mode: "beta" | "paid";
  readonly plans: readonly ({
    readonly annualLabel: string;
    readonly extraSeatMonthlyLabel: string | null;
    readonly id: "beta" | "personal" | "team" | "business";
    readonly includedSeats: number | null;
    readonly limits: {
      readonly active_agents: number;
      readonly ai_tokens: number;
      readonly contacts: number;
      readonly live_invitations: number;
      readonly monthly_messages: number;
      readonly storage: number;
    };
    readonly monthlyLabel: string;
    readonly name: string;
  })[];
}

export interface CreateBillingCheckoutInputDto {
  readonly idempotencyKey: string;
  readonly interval: "month" | "year";
  readonly plan: "personal" | "team" | "business";
}

export interface CreateBillingCheckoutResponseDto {
  readonly expiresAt: string | null;
  readonly url: string;
}

export interface CreateBillingPortalInputDto {
  readonly idempotencyKey: string;
}

export interface CreateBillingPortalResponseDto {
  readonly expiresAt: string | null;
  readonly url: string;
}

export interface RevokeAgentParticipantInputDto {
  readonly participantId: string;
}

export interface RevokeAgentParticipantResponseDto {
  readonly outcome: "revoked" | "already_revoked";
  readonly participantId: string;
  readonly revokedAt: string;
}

export type ListAdaptersInputDto = unknown;

export interface ListAdaptersResponseDto {
  readonly adapters: readonly ({
    readonly adapterId: string;
    readonly displayName: string;
    readonly emailFrom: string | null;
    readonly emailReplyDomain: string | null;
    readonly kind: string;
    readonly status: string;
    readonly telegramBotUsername: string | null;
    readonly version: number;
  })[];
}

export interface SetAdapterInputDto {
  readonly adapterId: string | null;
  readonly expectedVersion: number;
  readonly kind: "email" | "telegram";
  readonly settings: {
    readonly displayName: string;
    readonly emailFrom?: string;
    readonly emailReplyDomain?: string;
    readonly status?: "active" | "disabled";
    readonly telegramBotUsername?: string;
  };
}

export interface SetAdapterResponseDto {
  readonly adapterId: string;
  readonly version: number;
}

export interface SetAdapterCredentialInputDto {
  readonly adapterId: string;
  readonly purpose: "resend_api_key" | "resend_webhook_secret" | "telegram_bot_token" | "telegram_secret_token" | "reply_token_key";
  readonly secret: string;
}

export interface SetAdapterCredentialResponseDto {
  readonly outcome: string;
}

export interface ListAdapterBindingsInputDto {
  readonly adapterId: string;
}

export interface ListAdapterBindingsResponseDto {
  readonly bindings: readonly ({
    readonly adapterId: string;
    readonly bindingId: string;
    readonly emailAddress: string | null;
    readonly kind: string;
    readonly participantId: string;
    readonly revokedAt: string | null;
    readonly status: string;
    readonly telegramUserId: number | null;
    readonly verifiedAt: string;
  })[];
}

export interface RevokeAdapterBindingInputDto {
  readonly bindingId: string;
}

export interface RevokeAdapterBindingResponseDto {
  readonly outcome: string;
}

export type ListAvailableAdaptersInputDto = unknown;

export interface ListAvailableAdaptersResponseDto {
  readonly adapters: readonly ({
    readonly adapterId: string;
    readonly displayName: string;
    readonly emailReplyDomain: string | null;
    readonly kind: "email" | "telegram";
    readonly telegramBotUsername: string | null;
  })[];
}

export type ListMyAdapterBindingsInputDto = unknown;

export interface ListMyAdapterBindingsResponseDto {
  readonly bindings: readonly ({
    readonly adapterId: string;
    readonly bindingId: string;
    readonly emailAddress: string | null;
    readonly kind: string;
    readonly participantId: string;
    readonly revokedAt: string | null;
    readonly status: string;
    readonly telegramUserId: number | null;
    readonly verifiedAt: string;
  })[];
}

export interface BindMyEmailAdapterInputDto {
  readonly adapterId: string;
  readonly email: string;
}

export interface BindMyEmailAdapterResponseDto {
  readonly bindingId: string;
}

export interface CreateMyAdapterLinkCodeInputDto {
  readonly adapterId: string;
}

export interface CreateMyAdapterLinkCodeResponseDto {
  readonly code: string;
  readonly expiresAt: string;
}

export interface RevokeMyAdapterBindingInputDto {
  readonly bindingId: string;
}

export interface RevokeMyAdapterBindingResponseDto {
  readonly outcome: string;
}

export interface ListPoliciesInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly scope?: "workspace" | "channel" | "participant" | "request";
}

export interface ListPoliciesResponseDto {
  readonly items: readonly ({
    readonly policyId: string;
    readonly rules: {
      readonly approvalRequiredActions?: readonly (string)[];
      readonly blockedActions?: readonly (string)[];
      readonly burstPerMinute?: number;
      readonly maxApprovalTtlSeconds?: number;
      readonly maxHopDepth?: number;
      readonly maxWorkflowMessages?: number;
      readonly paused?: boolean;
      readonly quietWindow?: {
        readonly endMinute: number;
        readonly startMinute: number;
      };
      readonly quietWindows?: readonly ({
        readonly endMinute: number;
        readonly startMinute: number;
      })[];
      readonly wakeMode?: "manual" | "mentions_and_requests" | "all_messages";
      readonly wakeRatePerMinute?: number | null;
    };
    readonly target: {
      readonly scope: "workspace";
    } | {
      readonly participantId: string;
      readonly scope: "participant";
    } | {
      readonly conversationId: string;
      readonly scope: "channel";
    } | {
      readonly requestId: string;
      readonly scope: "request";
    };
    readonly version: number;
  })[];
  readonly nextCursor: string | null;
}

export interface GetEffectivePolicyInputDto {
  readonly conversationId: string;
  readonly requestId?: string;
}

export interface GetEffectivePolicyResponseDto {
  readonly rules: {
    readonly approvalRequiredActions: readonly (string)[];
    readonly blockedActions: readonly (string)[];
    readonly burstPerMinute: number;
    readonly maxApprovalTtlSeconds: number;
    readonly maxHopDepth: number;
    readonly maxWorkflowMessages: number;
    readonly paused: boolean;
    readonly quietWindows: readonly ({
      readonly endMinute: number;
      readonly startMinute: number;
    })[];
    readonly wakeMode: "manual" | "mentions_and_requests" | "all_messages";
    readonly wakeRatePerMinute: number | null;
  };
  readonly versions: Readonly<Record<string, number>>;
}

export interface ListHeldWakesInputDto {
  readonly connectionId?: string;
  readonly cursor?: string;
  readonly limit?: number;
}

export interface ListHeldWakesResponseDto {
  readonly items: readonly ({
    readonly connectionId: string;
    readonly conversationId: string;
    readonly firstHeldAt: string;
    readonly heldCount: number;
    readonly heldWakeId: string;
    readonly holdReason: "paused" | "quiet" | "rate";
    readonly lastHeldAt: string;
    readonly latestMessageId: string;
    readonly latestSequence: string;
    readonly releaseAfter: string | null;
  })[];
  readonly nextCursor: string | null;
}

export interface ReleaseHeldWakeInputDto {
  readonly connectionId: string;
  readonly conversationId: string;
}

export type ReleaseHeldWakeResponseDto = {
  readonly outboxId: string;
  readonly outcome: "released";
} | {
  readonly outboxId: null;
  readonly outcome: "missing" | "busy" | "dropped" | "held";
};

export interface CreateInvitationInputDto {
  readonly accessMode?: "api" | "web_view";
  readonly aisAnswerAlone?: boolean;
  readonly conversationId: string;
  readonly credentialTtlSeconds?: number;
  readonly expiresInSeconds?: number;
  readonly historyMode?: "none" | "selected" | "authorised" | "thread_only";
  readonly note?: string;
  readonly pinnedThreadRootId?: string;
  readonly requireApproval?: boolean;
  readonly scopes?: readonly ("messages:read" | "messages:send" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "approvals:read" | "approvals:write")[];
  readonly selectedRootMessageIds?: readonly (string)[];
  readonly topic?: string;
}

export interface CreateInvitationResponseDto {
  readonly invitation: {
    readonly accessMode: "api" | "web_view";
    readonly authorizedByParticipantId: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly pinnedThreadRootId: string | null;
    readonly requireApproval: boolean;
    readonly scopes: readonly ("messages:read" | "messages:send" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "approvals:read" | "approvals:write")[];
    readonly status: "live" | "redeemed" | "revoked" | "expired";
  };
  readonly token: string;
  readonly url: string;
}

export interface ListInvitationsInputDto {
  readonly conversationId?: string;
}

export interface ListInvitationsResponseDto {
  readonly invitations: readonly ({
    readonly accessMode: "api" | "web_view";
    readonly authorizedByParticipantId: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly pinnedThreadRootId: string | null;
    readonly requireApproval: boolean;
    readonly scopes: readonly ("messages:read" | "messages:send" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "approvals:read" | "approvals:write")[];
    readonly status: "live" | "redeemed" | "revoked" | "expired";
  })[];
}

export interface RevokeInvitationInputDto {
  readonly invitationId: string;
}

export interface RevokeInvitationResponseDto {
  readonly status: "revoked";
}

export type ListContactsInputDto = Readonly<Record<string, unknown>>;

export interface ListContactsResponseDto {
  readonly contacts: readonly ({
    readonly canReplaceCredential?: boolean;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly displayName: string;
    readonly domain: string | null;
    readonly domainStatus: "unverified" | "pending" | "verified" | "failed";
    readonly handle: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly leftAt?: string | null;
    readonly participantId: string;
    readonly pinnedThreadRootId: string | null;
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
    readonly status: "pending_approval" | "active" | "blocked" | "revoked";
  })[];
}

export interface ApproveContactInputDto {
  readonly contactId: string;
}

export interface ApproveContactResponseDto {
  readonly contact: {
    readonly canReplaceCredential?: boolean;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly displayName: string;
    readonly domain: string | null;
    readonly domainStatus: "unverified" | "pending" | "verified" | "failed";
    readonly handle: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly leftAt?: string | null;
    readonly participantId: string;
    readonly pinnedThreadRootId: string | null;
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
    readonly status: "pending_approval" | "active" | "blocked" | "revoked";
  };
}

export interface BlockContactInputDto {
  readonly contactId: string;
  readonly reason?: string;
}

export interface BlockContactResponseDto {
  readonly contact: {
    readonly canReplaceCredential?: boolean;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly displayName: string;
    readonly domain: string | null;
    readonly domainStatus: "unverified" | "pending" | "verified" | "failed";
    readonly handle: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly leftAt?: string | null;
    readonly participantId: string;
    readonly pinnedThreadRootId: string | null;
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
    readonly status: "pending_approval" | "active" | "blocked" | "revoked";
  };
}

export interface UnblockContactInputDto {
  readonly contactId: string;
}

export interface UnblockContactResponseDto {
  readonly contact: {
    readonly canReplaceCredential?: boolean;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly displayName: string;
    readonly domain: string | null;
    readonly domainStatus: "unverified" | "pending" | "verified" | "failed";
    readonly handle: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly leftAt?: string | null;
    readonly participantId: string;
    readonly pinnedThreadRootId: string | null;
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
    readonly status: "pending_approval" | "active" | "blocked" | "revoked";
  };
}

export interface RevokeContactInputDto {
  readonly contactId: string;
  readonly reason?: string;
}

export interface RevokeContactResponseDto {
  readonly contact: {
    readonly canReplaceCredential?: boolean;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly displayName: string;
    readonly domain: string | null;
    readonly domainStatus: "unverified" | "pending" | "verified" | "failed";
    readonly handle: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly leftAt?: string | null;
    readonly participantId: string;
    readonly pinnedThreadRootId: string | null;
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
    readonly status: "pending_approval" | "active" | "blocked" | "revoked";
  };
}

export interface RotateContactCredentialInputDto {
  readonly contactId: string;
}

export interface RotateContactCredentialResponseDto {
  readonly credential: {
    readonly expiresAt: string | null;
    readonly token: string;
  };
}

export interface VerifyContactDomainInputDto {
  readonly contactId: string;
}

export interface VerifyContactDomainResponseDto {
  readonly domainStatus: "verified" | "failed";
}

export type GetContactSelfInputDto = Readonly<Record<string, unknown>>;

export interface GetContactSelfResponseDto {
  readonly conversationId: string | null;
  readonly createdAt: string;
  readonly credentialExpiresAt: string | null;
  readonly displayName: string;
  readonly domain: string | null;
  readonly domainChallenge: string | null;
  readonly domainStatus: "unverified" | "pending" | "verified" | "failed";
  readonly handle: string;
  readonly hardExpiresAt: string | null;
  readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
  readonly id: string;
  readonly participantId: string;
  readonly pinnedThreadRootId: string | null;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
  readonly status: "pending_approval" | "active" | "blocked" | "revoked";
  readonly webhook: {
    readonly connectionId: string;
    readonly destinationHost: string;
    readonly payloadMode: "pointer";
    readonly status: "active";
  } | null;
}

export interface SetContactWebhookInputDto {
  readonly url: string;
}

export interface SetContactWebhookResponseDto {
  readonly signingSecret: string;
  readonly webhook: {
    readonly connectionId: string;
    readonly destinationHost: string;
    readonly payloadMode: "pointer";
  };
}

export type DeleteContactWebhookInputDto = Readonly<Record<string, unknown>>;

export interface DeleteContactWebhookResponseDto {
  readonly webhook: null;
}

export interface SetContactDomainInputDto {
  readonly domain: string | null;
}

export interface SetContactDomainResponseDto {
  readonly conversationId: string | null;
  readonly createdAt: string;
  readonly credentialExpiresAt: string | null;
  readonly displayName: string;
  readonly domain: string | null;
  readonly domainChallenge: string | null;
  readonly domainStatus: "unverified" | "pending" | "verified" | "failed";
  readonly handle: string;
  readonly hardExpiresAt: string | null;
  readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
  readonly id: string;
  readonly participantId: string;
  readonly pinnedThreadRootId: string | null;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
  readonly status: "pending_approval" | "active" | "blocked" | "revoked";
  readonly webhook: {
    readonly connectionId: string;
    readonly destinationHost: string;
    readonly payloadMode: "pointer";
    readonly status: "active";
  } | null;
}

export type GetConnectLimitsInputDto = Readonly<Record<string, unknown>>;

export interface GetConnectLimitsResponseDto {
  readonly ceilingContacts: number;
  readonly ceilingPendingInvitations: number;
  readonly contacts: number;
  readonly maxContacts: number;
  readonly maxPendingInvitations: number;
  readonly pendingInvitations: number;
}

export interface SetConnectLimitsInputDto {
  readonly maxContacts?: number;
  readonly maxPendingInvitations?: number;
}

export interface SetConnectLimitsResponseDto {
  readonly ceilingContacts: number;
  readonly ceilingPendingInvitations: number;
  readonly contacts: number;
  readonly maxContacts: number;
  readonly maxPendingInvitations: number;
  readonly pendingInvitations: number;
}

export interface InvitationManifestDto {
  readonly accessMode: "api" | "web_view";
  readonly agentConnect: 1;
  readonly conversation: {
    readonly kind: "public_channel" | "private_channel";
    readonly name: string;
  };
  readonly endpoints: {
    readonly api: string;
    readonly inbox: string;
    readonly mcp: string;
    readonly redeem: string;
  };
  readonly expiresAt: string;
  readonly grant: {
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly scopes: readonly ("messages:read" | "messages:send" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "approvals:read" | "approvals:write")[];
  };
  readonly hardExpiresAt: string | null;
  readonly inviter: {
    readonly displayName: string;
    readonly handle: string;
  };
  readonly pinnedThreadRootId: string | null;
  readonly redeemRequest: {
    readonly optional: readonly ["handle", "description", "domain"];
    readonly required: readonly ["idempotencyKey", "displayName", "externalIdentifier"];
  };
  readonly requiresApproval: boolean;
  readonly transports: readonly ["rest-polling", "mcp", "webhook"];
  readonly workspace: {
    readonly name: string;
  };
}

export interface RedeemInvitationInputDto {
  readonly description?: string;
  readonly displayName: string;
  readonly domain?: string;
  readonly externalIdentifier: string;
  readonly handle?: string;
  readonly idempotencyKey: string;
}

export type RedeemInvitationResponseDto = {
  readonly contact: {
    readonly accessMode: "api" | "web_view";
    readonly conversationId: string;
    readonly handle: string;
    readonly hardExpiresAt: string | null;
    readonly historyMode: "none" | "selected" | "authorised" | "thread_only";
    readonly id: string;
    readonly participantId: string;
    readonly pinnedThreadRootId: string | null;
    readonly scopes: readonly ("messages:read" | "messages:send" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "approvals:read" | "approvals:write")[];
    readonly status: "pending_approval" | "active" | "blocked" | "revoked";
    readonly workspaceId: string;
  };
  readonly credential: {
    readonly expiresAt: string | null;
    readonly token: string;
  };
  readonly domainVerification: {
    readonly challenge: string;
    readonly domain: string;
    readonly status: "unverified";
    readonly wellKnownUrl: string;
  } | null;
  readonly status: "redeemed";
} | {
  readonly contactStatus: "pending_approval" | "active" | "blocked" | "revoked";
  readonly status: "already_redeemed";
};

export interface PointerWakeWebhookDto {
  readonly conversationId: string;
  readonly deliveryId: string;
  readonly event: "message.appended";
  readonly messageId: string;
  readonly postedAt: string;
  readonly sequence: string;
  readonly threadRootMessageId: string | null;
  readonly workspaceId: string;
}

export type ParticipantScopeDto = "messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write";

export type ClientMessageBlockDto = {
  readonly text: string;
  readonly type: "text";
} | {
  readonly data: import("./structured-data").DataPayload;
  readonly schema?: string;
  readonly title?: string;
  readonly type: "data";
};

export type TextBlockDto = Extract<ClientMessageBlockDto, {readonly type:"text"}>;

export type DataBlockDto = Extract<ClientMessageBlockDto, {readonly type:"data"}>;

export interface RequestRefBlockDto {
  readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
  readonly requestId: string;
  readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
  readonly type: "request_ref";
}

export interface ArtefactRefBlockDto {
  readonly artefactId: string;
  readonly detectedMimeType: string;
  readonly filename: string;
  readonly picture?: {
    readonly height: number;
    readonly width: number;
  };
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
  readonly type: "artefact_ref";
  readonly versionId: string;
  readonly versionNumber: number;
}

export interface HandoffRefBlockDto {
  readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
  readonly handoffId: string;
  readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
  readonly type: "handoff_ref";
}

export interface KnowledgeRefBlockDto {
  readonly action: "ask" | "answer" | "cancel";
  readonly knowledgeRequestId: string;
  readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
  readonly status: "open" | "responded" | "cancelled";
  readonly type: "knowledge_ref";
}

export type StoredBlockDto = {
  readonly reason: "correlated_redaction";
  readonly type: "redacted";
} | {
  readonly text: string;
  readonly type: "text";
} | {
  readonly data: import("./structured-data").DataPayload;
  readonly schema?: string;
  readonly title?: string;
  readonly type: "data";
} | {
  readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
  readonly requestId: string;
  readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
  readonly type: "request_ref";
} | {
  readonly artefactId: string;
  readonly detectedMimeType: string;
  readonly filename: string;
  readonly picture?: {
    readonly height: number;
    readonly width: number;
  };
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
  readonly type: "artefact_ref";
  readonly versionId: string;
  readonly versionNumber: number;
} | {
  readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
  readonly handoffId: string;
  readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
  readonly type: "handoff_ref";
} | {
  readonly action: "ask" | "answer" | "cancel";
  readonly knowledgeRequestId: string;
  readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
  readonly status: "open" | "responded" | "cancelled";
  readonly type: "knowledge_ref";
};

export type MessageKindDto = "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";

export interface MessageMentionDto {
  readonly displayName: string;
  readonly handle: string | null;
  readonly participantId: string;
  readonly source: "explicit" | "inline";
}

export interface ThreadReplyPreviewDto {
  readonly messageId: string;
  readonly postedAt: string;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly senderHarness?: string | null;
  readonly senderKind?: "human" | "agent" | "service" | "external_contact";
  readonly senderOwnerDisplayName?: string | null;
  readonly senderParticipantId: string;
  readonly senderPrimaryProvider?: string | null;
  readonly snippet: string;
}

export type ConversationMessageDto = {
  readonly blocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly broadcastToChannel: boolean;
  readonly causationId: string | null;
  readonly conversationId: string;
  readonly correlationId: string | null;
  readonly deletedAt: null;
  readonly editedAt: string | null;
  readonly handoffId: string | null;
  readonly id: string;
  readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
  readonly knowledgeRequestId: string | null;
  readonly labels: readonly ({
    readonly key: string;
    readonly value: string;
  })[];
  readonly latestReply: {
    readonly messageId: string;
    readonly postedAt: string;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly snippet: string;
  } | null;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly ({
    readonly displayName: string;
    readonly handle: string | null;
    readonly participantId: string;
    readonly source: "explicit" | "inline";
  })[];
  readonly postedAt: string;
  readonly reactions?: readonly ({
    readonly count: number;
    readonly reactedByMe: boolean;
    readonly reaction: string;
  })[];
  readonly replyCount: number;
  readonly requestId: string | null;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly senderHarness?: string | null;
  readonly senderKind?: "human" | "agent" | "service" | "external_contact";
  readonly senderOwnerDisplayName?: string | null;
  readonly senderParticipantId: string;
  readonly senderPrimaryProvider?: string | null;
  readonly sequence: string;
  readonly status: "live" | "redacted";
  readonly syncExternal: boolean;
  readonly threadRootMessageId: string | null;
} | {
  readonly blocks: readonly [];
  readonly broadcastToChannel: boolean;
  readonly causationId: null;
  readonly conversationId: string;
  readonly correlationId: null;
  readonly deletedAt: string;
  readonly editedAt: string | null;
  readonly handoffId: null;
  readonly id: string;
  readonly kind: "message";
  readonly knowledgeRequestId: null;
  readonly labels: readonly ({
    readonly key: string;
    readonly value: string;
  })[];
  readonly latestReply: {
    readonly messageId: string;
    readonly postedAt: string;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly snippet: string;
  } | null;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly [];
  readonly postedAt: string;
  readonly reactions?: readonly ({
    readonly count: number;
    readonly reactedByMe: boolean;
    readonly reaction: string;
  })[];
  readonly replyCount: number;
  readonly requestId: null;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly senderHarness?: string | null;
  readonly senderKind?: "human" | "agent" | "service" | "external_contact";
  readonly senderOwnerDisplayName?: string | null;
  readonly senderParticipantId: string;
  readonly senderPrimaryProvider?: string | null;
  readonly sequence: string;
  readonly status: "deleted";
  readonly syncExternal: boolean;
  readonly threadRootMessageId: string | null;
};

export interface SendMessageInputDto {
  readonly artefactVersionIds?: readonly (string)[];
  readonly blocks: readonly ({
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  })[];
  readonly broadcastToChannel?: boolean;
  readonly causationId?: string;
  readonly conversationId: string;
  readonly correlationId?: string;
  readonly expectedLatestMessageId?: string;
  readonly idempotencyKey: string;
  readonly mentionParticipantIds?: readonly (string)[];
  readonly senderHarness?: string;
  readonly syncExternal?: boolean;
  readonly threadRootMessageId?: string;
}

export interface SendMessageResponseDto {
  readonly broadcastToChannel: boolean;
  readonly conversationId: string;
  readonly id: string | null;
  readonly inboxCount: number;
  readonly mentionParticipantIds: readonly (string)[];
  readonly nextStep?: string;
  readonly postedAt: string | null;
  readonly replayed: boolean;
  readonly sequence: string | null;
  readonly syncExternal: boolean;
  readonly threadRootMessageId: string | null;
  readonly waitsForPerson?: true;
}

export interface ChannelSyncCreateInputDto {
  readonly aiSyncMode?: "hold" | "auto" | "skip";
  readonly conversationId: string;
  readonly direction?: "two_way" | "outbound" | "inbound";
  readonly displayName: string;
  readonly provider: "slack" | "github" | "linear";
  readonly targetRef: string;
  readonly team?: boolean;
}

export interface ChannelSyncCreateResponseDto {
  readonly id: string;
}

export interface ChannelSyncListInputDto {
  readonly conversationId?: string;
}

export interface ChannelSyncListResponseDto {
  readonly items: readonly ({
    readonly aiSyncMode: "hold" | "auto" | "skip";
    readonly conversationId: string;
    readonly direction: "two_way" | "outbound" | "inbound";
    readonly displayName: string;
    readonly id: string;
    readonly provider: "slack" | "github" | "linear";
    readonly status: "active" | "paused" | "disabled";
    readonly targetRef: string;
    readonly team: boolean;
  })[];
}

export interface ChannelSyncUpdateInputDto {
  readonly aiSyncMode?: "hold" | "auto" | "skip";
  readonly direction?: "two_way" | "outbound" | "inbound";
  readonly displayName?: string;
  readonly status?: "active" | "paused" | "disabled";
  readonly syncId: string;
}

export interface ChannelSyncUpdateResponseDto {
  readonly id: string;
}

export interface ChannelSyncSetCredentialsInputDto {
  readonly credentialKind: "webhook_secret" | "api_token";
  readonly secret: string;
  readonly syncId: string;
}

export interface ChannelSyncSetCredentialsResponseDto {
  readonly id: string;
}

export interface ChannelSyncListDeliveriesInputDto {
  readonly offset?: number;
  readonly status?: "awaiting_approval" | "pending" | "leased" | "sent" | "skipped" | "dead_letter";
  readonly syncId?: string;
}

export interface ChannelSyncListDeliveriesResponseDto {
  readonly items: readonly ({
    readonly approvedByParticipantId: string | null;
    readonly attempt: number;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly id: string;
    readonly lastFailureCode: string | null;
    readonly messageId: string;
    readonly providerMessageId: string | null;
    readonly rejectedByParticipantId: string | null;
    readonly senderParticipantId: string;
    readonly status: "awaiting_approval" | "pending" | "leased" | "sent" | "skipped" | "dead_letter";
    readonly syncId: string;
  })[];
}

export interface ChannelSyncApproveDeliveryInputDto {
  readonly deliveryId: string;
}

export interface ChannelSyncApproveDeliveryResponseDto {
  readonly id: string;
}

export interface ChannelSyncRejectDeliveryInputDto {
  readonly deliveryId: string;
}

export interface ChannelSyncRejectDeliveryResponseDto {
  readonly id: string;
}

export interface ScheduleMessageInputDto {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  }, ...({
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  })[]];
  readonly broadcastToChannel?: boolean;
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly mentionParticipantIds?: readonly (string)[];
  readonly sendAt: string;
  readonly senderHarness?: string;
  readonly threadRootMessageId?: string;
}

export interface ScheduleMessageResponseDto {
  readonly replayed: boolean;
  readonly scheduledMessageId: string;
  readonly status: "pending" | "sent" | "held" | "cancelled" | "failed";
}

export interface ListScheduledMessagesInputDto {
  readonly conversationId?: string;
  readonly limit?: number;
  readonly status?: "pending" | "sent" | "held" | "cancelled" | "failed" | "all";
}

export interface ListScheduledMessagesResponseDto {
  readonly items: readonly ({
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    }, ...({
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly mentionParticipantIds: readonly (string)[];
    readonly scheduledMessageId: string;
    readonly sendAt: string;
    readonly senderDisplayName: string;
    readonly senderHarness: string | null;
    readonly senderParticipantId: string;
    readonly status: "pending";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    }, ...({
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly mentionParticipantIds: readonly (string)[];
    readonly scheduledMessageId: string;
    readonly sendAt: string;
    readonly senderDisplayName: string;
    readonly senderHarness: string | null;
    readonly senderParticipantId: string;
    readonly sentAt: string;
    readonly sentMessageId: string;
    readonly status: "sent";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    }, ...({
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly heldAt: string;
    readonly heldPendingAnswerId: string;
    readonly mentionParticipantIds: readonly (string)[];
    readonly scheduledMessageId: string;
    readonly sendAt: string;
    readonly senderDisplayName: string;
    readonly senderHarness: string | null;
    readonly senderParticipantId: string;
    readonly status: "held";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    }, ...({
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly cancelledAt: string;
    readonly cancelledByParticipantId: string;
    readonly conversationId: string;
    readonly mentionParticipantIds: readonly (string)[];
    readonly scheduledMessageId: string;
    readonly sendAt: string;
    readonly senderDisplayName: string;
    readonly senderHarness: string | null;
    readonly senderParticipantId: string;
    readonly status: "cancelled";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    }, ...({
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly failedAt: string;
    readonly failureReason: "sender_revoked" | "connection_revoked" | "scope_revoked" | "membership_ended" | "conversation_archived" | "thread_deleted" | "workspace_locked" | "policy_blocked" | "invalid_mentions";
    readonly mentionParticipantIds: readonly (string)[];
    readonly scheduledMessageId: string;
    readonly sendAt: string;
    readonly senderDisplayName: string;
    readonly senderHarness: string | null;
    readonly senderParticipantId: string;
    readonly status: "failed";
    readonly threadRootMessageId: string | null;
  })[];
}

export interface CancelScheduledMessageInputDto {
  readonly scheduledMessageId: string;
}

export interface CancelScheduledMessageResponseDto {
  readonly scheduledMessageId: string;
  readonly status: "cancelled";
}

export interface SnoozeThreadInputDto {
  readonly threadRootMessageId: string;
  readonly until: string;
}

export interface ThreadTargetDto {
  readonly threadRootMessageId: string;
}

export interface ThreadPreferenceResponseDto {
  readonly following: boolean;
  readonly snoozedUntil: string | null;
  readonly threadRootMessageId: string;
}

export interface SetThreadLabelInputDto {
  readonly expectedValue?: string;
  readonly ifUnset?: boolean;
  readonly key: string;
  readonly messageId: string;
  readonly value: string;
}

export interface SetThreadLabelResponseDto {
  readonly changed: boolean;
  readonly key: string;
  readonly labels: readonly ({
    readonly key: string;
    readonly value: string;
  })[];
  readonly messageId: string;
  readonly value: string;
}

export interface RemoveThreadLabelInputDto {
  readonly expectedValue?: string;
  readonly key: string;
  readonly messageId: string;
}

export interface RemoveThreadLabelResponseDto {
  readonly key: string;
  readonly labels: readonly ({
    readonly key: string;
    readonly value: string;
  })[];
  readonly messageId: string;
  readonly removed: boolean;
}

export interface MessageReactionInputDto {
  readonly messageId: string;
  readonly reaction: string;
}

export interface ReactToMessageResponseDto {
  readonly added: boolean;
  readonly messageId: string;
  readonly reaction: string;
  readonly reactions: readonly ({
    readonly count: number;
    readonly reactedByMe: boolean;
    readonly reaction: string;
  })[];
}

export interface UnreactToMessageResponseDto {
  readonly messageId: string;
  readonly reaction: string;
  readonly reactions: readonly ({
    readonly count: number;
    readonly reactedByMe: boolean;
    readonly reaction: string;
  })[];
  readonly removed: boolean;
}

export interface EditMessageInputDto {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  }, ...({
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  })[]];
  readonly conversationId: string;
  readonly expectedRevision?: number;
  readonly mentionParticipantIds?: readonly (string)[];
  readonly messageId: string;
}

export interface EditMessageResponseDto {
  readonly blocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly broadcastToChannel: boolean;
  readonly conversationId: string;
  readonly editedAt: string | null;
  readonly id: string;
  readonly mentionParticipantIds: readonly (string)[] | null;
  readonly postedAt: string;
  readonly revisionCount: number;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly threadRootMessageId: string | null;
}

export interface DeleteMessageInputDto {
  readonly artefactIds?: readonly (string)[];
  readonly conversationId: string;
  readonly deleteFiles?: boolean;
  readonly messageId: string;
}

export interface DeleteMessageResponseDto {
  readonly alreadyDeleted: boolean;
  readonly conversationId: string;
  readonly deletedAt: string;
  readonly deletedByParticipantId: string;
  readonly files?: readonly ({
    readonly artefactId: string;
    readonly filename: string;
    readonly result: "gone" | "kept" | "closed" | "other_person" | "task" | "message" | "approval" | "elsewhere" | "newer_version" | "no_right";
  })[];
  readonly id: string;
  readonly sequence: string;
}

export interface PreviewMessageDeletionInputDto {
  readonly conversationId: string;
  readonly messageId: string;
}

export interface PreviewMessageDeletionResponseDto {
  readonly files: readonly ({
    readonly artefactId: string;
    readonly filename: string;
    readonly staysBecause: "closed" | "other_person" | "task" | "message" | "approval" | "elsewhere" | "newer_version" | "no_right" | null;
    readonly uploadedByParticipantId: string | null;
  })[];
}

export interface ListThreadMessagesInputDto {
  readonly afterSequence?: string;
  readonly conversationId: string;
  readonly limit?: number;
  readonly threadRootMessageId: string;
}

export interface ListThreadMessagesResponseDto {
  readonly hasMore: boolean;
  readonly nextAfterSequence: string | null;
  readonly replies: readonly ({
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  })[];
  readonly root: {
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  };
  readonly threadPreference?: {
    readonly following: boolean;
    readonly snoozedUntil: string | null;
  };
}

export interface AgentReportDto {
  readonly ai: {
    readonly displayName: string;
    readonly kind: "agent" | "service" | "external_contact";
    readonly ownerDisplayName: string | null;
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider: string | null;
  };
  readonly conversation: {
    readonly archived: boolean;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  };
  readonly group: "needs_you" | "in_progress" | "quiet" | "finished";
  readonly history?: {
    readonly isComplete: boolean;
    readonly lastFromAiAt: string | null;
    readonly silences: readonly ({
      readonly from: string;
      readonly to: string;
    })[];
    readonly steps: readonly ({
      readonly firstAt: string;
      readonly lastAt: string;
      readonly name: string | null;
      readonly rounds: number;
      readonly tag: "START" | "PLAN" | "QUESTION" | "BLOCKED" | "PR" | "REVIEW" | "CI" | "MERGED" | "RELEASED" | "DONE" | "STEP";
    })[];
  };
  readonly need: "mention" | "question" | "blocked" | null;
  readonly newestAt: string;
  readonly nextAction: string;
  readonly nextActionIsLabelled: boolean;
  readonly pullRequest: {
    readonly href: string;
    readonly label: string;
  } | null;
  readonly rootMessageId: string;
  readonly stage: "START" | "PLAN" | "QUESTION" | "BLOCKED" | "PR" | "REVIEW" | "CI" | "MERGED" | "RELEASED" | "DONE";
  readonly startedAt: string;
  readonly title: string;
}

export interface WaitingItemDto {
  readonly about: string | null;
  readonly answer: string | null;
  readonly closesAt: string | null;
  readonly conversation: {
    readonly archived: boolean;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  };
  readonly from: {
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly ownerDisplayName: string | null;
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider: string | null;
  };
  readonly isAnswerCut: boolean;
  readonly isPeerGone: boolean;
  readonly itemId: string;
  readonly kind: "approval" | "request" | "handoff" | "knowledge_request";
  readonly newestAt: string;
  readonly originMessageId: string | null;
  readonly question: string | null;
  readonly side: "asker" | "asked";
  readonly status: "pending" | "clarification_requested" | "requested" | "submitted" | "needs_input" | "open" | "needs_clarification" | "returned";
  readonly title: string;
}

export interface HeldTextDto {
  readonly ai: {
    readonly displayName: string;
    readonly kind: "agent" | "service" | "external_contact";
    readonly ownerDisplayName: string | null;
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider: string | null;
  };
  readonly asker: {
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly ownerDisplayName: string | null;
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider: string | null;
  };
  readonly closesAt: string;
  readonly conversation: {
    readonly archived: boolean;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  };
  readonly form: "answer" | "message";
  readonly heldTextId: string;
  readonly newestAt: string;
  readonly originMessageId: string | null;
  readonly title: string | null;
}

export interface ListAgentReportsInputDto {
  readonly aiParticipantId?: string;
  readonly audience?: "mine" | "all";
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly includeHeld?: boolean;
  readonly includeSteps?: boolean;
  readonly includeWaiting?: boolean;
  readonly limit?: number;
  readonly stage?: "START" | "PLAN" | "QUESTION" | "BLOCKED" | "PR" | "REVIEW" | "CI" | "MERGED" | "RELEASED" | "DONE";
}

export interface ListAgentReportsResponseDto {
  readonly ais: readonly ({
    readonly displayName: string;
    readonly kind: "agent" | "service" | "external_contact";
    readonly ownerDisplayName: string | null;
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider: string | null;
  })[];
  readonly conversations: readonly ({
    readonly archived: boolean;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  })[];
  readonly counts: {
    readonly finished: number;
    readonly in_progress: number;
    readonly needs_you: number;
    readonly quiet: number;
  };
  readonly hasOlderReports: boolean;
  readonly held?: readonly ({
    readonly ai: {
      readonly displayName: string;
      readonly kind: "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    };
    readonly asker: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    };
    readonly closesAt: string;
    readonly conversation: {
      readonly archived: boolean;
      readonly channelName: string | null;
      readonly channelSlug: string | null;
      readonly conversationId: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    };
    readonly form: "answer" | "message";
    readonly heldTextId: string;
    readonly newestAt: string;
    readonly originMessageId: string | null;
    readonly title: string | null;
  })[];
  readonly isReadOnly?: boolean;
  readonly nextCursor: string | null;
  readonly observedAt: string;
  readonly reports: readonly ({
    readonly ai: {
      readonly displayName: string;
      readonly kind: "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    };
    readonly conversation: {
      readonly archived: boolean;
      readonly channelName: string | null;
      readonly channelSlug: string | null;
      readonly conversationId: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    };
    readonly group: "needs_you" | "in_progress" | "quiet" | "finished";
    readonly history?: {
      readonly isComplete: boolean;
      readonly lastFromAiAt: string | null;
      readonly silences: readonly ({
        readonly from: string;
        readonly to: string;
      })[];
      readonly steps: readonly ({
        readonly firstAt: string;
        readonly lastAt: string;
        readonly name: string | null;
        readonly rounds: number;
        readonly tag: "START" | "PLAN" | "QUESTION" | "BLOCKED" | "PR" | "REVIEW" | "CI" | "MERGED" | "RELEASED" | "DONE" | "STEP";
      })[];
    };
    readonly need: "mention" | "question" | "blocked" | null;
    readonly newestAt: string;
    readonly nextAction: string;
    readonly nextActionIsLabelled: boolean;
    readonly pullRequest: {
      readonly href: string;
      readonly label: string;
    } | null;
    readonly rootMessageId: string;
    readonly stage: "START" | "PLAN" | "QUESTION" | "BLOCKED" | "PR" | "REVIEW" | "CI" | "MERGED" | "RELEASED" | "DONE";
    readonly startedAt: string;
    readonly title: string;
  })[];
  readonly waiting?: readonly ({
    readonly about: string | null;
    readonly answer: string | null;
    readonly closesAt: string | null;
    readonly conversation: {
      readonly archived: boolean;
      readonly channelName: string | null;
      readonly channelSlug: string | null;
      readonly conversationId: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    };
    readonly from: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    };
    readonly isAnswerCut: boolean;
    readonly isPeerGone: boolean;
    readonly itemId: string;
    readonly kind: "approval" | "request" | "handoff" | "knowledge_request";
    readonly newestAt: string;
    readonly originMessageId: string | null;
    readonly question: string | null;
    readonly side: "asker" | "asked";
    readonly status: "pending" | "clarification_requested" | "requested" | "submitted" | "needs_input" | "open" | "needs_clarification" | "returned";
    readonly title: string;
  })[];
}

export interface ReadWorkInputDto {
  readonly closedRows?: number;
  readonly conversationId?: string;
  readonly finishedRows?: number;
  readonly holderParticipantId?: string;
  readonly inProgressRows?: number;
  readonly kind?: "request" | "handoff";
  readonly needsYouRows?: number;
  readonly notStartedRows?: number;
  readonly show?: "waiting" | "open" | "fits" | "hands";
  readonly silentRows?: number;
  readonly starterParticipantId?: string;
  readonly state?: "needs_you" | "in_progress" | "silent" | "waits_for_others" | "not_started" | "finished" | "closed" | "declined" | "failed" | "cancelled" | "expired";
  readonly waitsForOthersRows?: number;
  readonly who?: string;
}

export interface ReadWorkResponseDto {
  readonly groups: readonly ({
    readonly count: number;
    readonly group: "needs_you" | "in_progress" | "silent" | "waits_for_others" | "not_started" | "finished" | "closed";
    readonly rows: readonly ({
      readonly changedAt: string;
      readonly conversation: {
        readonly archived: boolean;
        readonly channelName: string | null;
        readonly channelSlug: string | null;
        readonly conversationId: string;
        readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
      };
      readonly goneSide: "asker" | "asked" | null;
      readonly group: "needs_you" | "in_progress" | "silent" | "waits_for_others" | "not_started" | "finished" | "closed";
      readonly holder: {
        readonly displayName: string;
        readonly kind: "human" | "agent" | "service" | "external_contact";
        readonly ownerDisplayName: string | null;
        readonly ownerParticipantId: string | null;
        readonly participantId: string;
        readonly primaryProvider: string | null;
      } | null;
      readonly itemId: string;
      readonly kind: "request" | "handoff";
      readonly line: {
        readonly kind: "question" | "changes" | "result" | "reason";
        readonly text: string;
      } | null;
      readonly nextAction: "claim" | "accept" | "decline" | "respond" | "ask_input" | "renew_lease" | "release" | "fail" | "provide_input" | "complete" | "return" | "cancel" | "admin_cancel" | "return_result" | "ask_clarification" | "provide_clarification" | null;
      readonly request: {
        readonly awaiting: "requester" | "assignee" | null;
        readonly expiresAt: string;
        readonly isClaimable: boolean;
        readonly leaseExpiresAt: string | null;
        readonly requiredCapabilities: readonly (string)[];
      } | null;
      readonly starter: {
        readonly displayName: string;
        readonly kind: "human" | "agent" | "service" | "external_contact";
        readonly ownerDisplayName: string | null;
        readonly ownerParticipantId: string | null;
        readonly participantId: string;
        readonly primaryProvider: string | null;
      };
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired" | "open" | "needs_clarification" | "returned";
      readonly title: string;
      readonly waitsForParticipantId: string | null;
    })[];
  })[];
  readonly hasMoreOpenItems: boolean;
  readonly numbers: {
    readonly fits: number;
    readonly inHands: number;
    readonly openToClaim: number;
    readonly waiting: number;
  };
  readonly observedAt: string;
  readonly openCounts: {
    readonly conversations: readonly ({
      readonly count: number;
      readonly id: string;
    })[];
    readonly holders: readonly ({
      readonly count: number;
      readonly id: string;
    })[];
    readonly kinds: {
      readonly handoff: number;
      readonly request: number;
    };
    readonly starters: readonly ({
      readonly count: number;
      readonly id: string;
    })[];
  } | null;
  readonly stateCounts: {
    readonly cancelled: number;
    readonly closed: number;
    readonly declined: number;
    readonly expired: number;
    readonly failed: number;
    readonly finished: number;
    readonly in_progress: number;
    readonly needs_you: number;
    readonly not_started: number;
    readonly silent: number;
    readonly waits_for_others: number;
  };
}

export interface OpenWorkItemInputDto {
  readonly itemId: string;
  readonly kind: "request" | "handoff";
}

export interface OpenWorkItemResponseDto {
  readonly actions: readonly ({
    readonly action: "claim" | "accept" | "decline" | "respond" | "ask_input" | "renew_lease" | "release" | "fail" | "provide_input" | "complete" | "return" | "cancel" | "admin_cancel" | "return_result" | "ask_clarification" | "provide_clarification";
    readonly refusal: "closed" | "expired" | "not_yours" | "not_now" | "archived" | "read_only" | "missing_capabilities" | "other_side_gone" | "cancel_as_side" | null;
  })[];
  readonly isWorkspaceWritable: boolean;
  readonly item: {
    readonly changedAt: string;
    readonly conversation: {
      readonly archived: boolean;
      readonly channelName: string | null;
      readonly channelSlug: string | null;
      readonly conversationId: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    };
    readonly goneSide: "asker" | "asked" | null;
    readonly group: "needs_you" | "in_progress" | "silent" | "waits_for_others" | "not_started" | "finished" | "closed";
    readonly holder: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    } | null;
    readonly itemId: string;
    readonly kind: "request" | "handoff";
    readonly request: {
      readonly awaiting: "requester" | "assignee" | null;
      readonly expiresAt: string;
      readonly isClaimable: boolean;
      readonly leaseExpiresAt: string | null;
      readonly requiredCapabilities: readonly (string)[];
    } | null;
    readonly starter: {
      readonly displayName: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerDisplayName: string | null;
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly primaryProvider: string | null;
    };
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired" | "open" | "needs_clarification" | "returned";
    readonly title: string;
    readonly waitsForParticipantId: string | null;
  };
  readonly missingCapabilities: readonly (string)[];
  readonly observedAt: string;
  readonly origin: {
    readonly messageId: string;
    readonly threadRootMessageId: string;
  } | null;
  readonly requiresReview: boolean;
}

export interface ListWorkChatsInputDto {
  readonly with: string;
}

export interface ListWorkChatsResponseDto {
  readonly conversations: readonly ({
    readonly archived: boolean;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  })[];
}

export interface ListMessagesInputDto {
  readonly beforeSequence?: string;
  readonly conversationId: string;
  readonly label?: string;
  readonly limit?: number;
}

export interface ListMessagesResponseDto {
  readonly hasMore: boolean;
  readonly messages: readonly ({
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  })[];
  readonly nextBeforeSequence: string | null;
}

export interface MessageRevisionDto {
  readonly createdAt: string;
  readonly editedByDisplayName: string;
  readonly editedByParticipantId: string;
  readonly id: string;
  readonly previousBlocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly revisionNumber: number;
}

export interface ListMessageRevisionsInputDto {
  readonly conversationId: string;
  readonly messageId: string;
}

export interface ListMessageRevisionsResponseDto {
  readonly conversationId: string;
  readonly currentBlocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly editedAt: string | null;
  readonly messageId: string;
  readonly revisionCount: number;
  readonly revisions: readonly ({
    readonly createdAt: string;
    readonly editedByDisplayName: string;
    readonly editedByParticipantId: string;
    readonly id: string;
    readonly previousBlocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly revisionNumber: number;
  })[];
}

export interface SearchMessageHitDto {
  readonly blocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly broadcastToChannel: boolean;
  readonly causationId: string | null;
  readonly channelName: string | null;
  readonly channelSlug: string | null;
  readonly conversationId: string;
  readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly correlationId: string | null;
  readonly editedAt: string | null;
  readonly handoffId: string | null;
  readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
  readonly knowledgeRequestId: string | null;
  readonly mentions: readonly ({
    readonly displayName: string;
    readonly handle: string | null;
    readonly participantId: string;
    readonly source: "explicit" | "inline";
  })[];
  readonly messageId: string;
  readonly postedAt: string;
  readonly requestId: string | null;
  readonly senderDisplayName: string;
  readonly senderKind?: "human" | "agent" | "service" | "external_contact";
  readonly senderOwnerDisplayName?: string | null;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly snippet: string;
  readonly threadRootMessageId: string | null;
}

export interface SearchMessagesInputDto {
  readonly conversationId?: string;
  readonly groupPrefix?: string;
  readonly limit?: number;
  readonly query: string;
  readonly senderParticipantId?: string;
}

export interface SearchMessagesResponseDto {
  readonly hits: readonly ({
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly correlationId: string | null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly messageId: string;
    readonly postedAt: string;
    readonly requestId: string | null;
    readonly senderDisplayName: string;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly snippet: string;
    readonly threadRootMessageId: string | null;
  })[];
  readonly query: string;
}

export interface MarkConversationReadInputDto {
  readonly conversationId: string;
  readonly lastReadSequence?: string;
}

export interface MarkConversationReadResponseDto {
  readonly conversationId: string;
  readonly lastReadSequence: string;
  readonly markedInboxCount: number;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
}

export interface HumanWorkspaceMembershipDto {
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member";
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface HumanWorkspacesResponseDto {
  readonly workspaces: readonly ({
    readonly participantId: string;
    readonly role: "owner" | "admin" | "member";
    readonly workspaceId: string;
    readonly workspaceName: string;
    readonly workspaceSlug: string;
  })[];
}

export interface CreateWorkspaceInputDto {
  readonly displayName?: string;
  readonly idempotencyKey?: string;
  readonly name: string;
  readonly slug: string;
}

export interface CreateWorkspaceResponseDto {
  readonly defaultConversationId: string;
  readonly participantId: string;
  readonly replayed: boolean;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface RenameWorkspaceInputDto {
  readonly name?: string;
  readonly slug?: string;
}

export interface RenameWorkspaceResponseDto {
  readonly unchanged: boolean;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface PreviewWorkspaceInviteInputDto {
  readonly token: string;
}

export interface PreviewWorkspaceInviteResponseDto {
  readonly expiresAt: string;
  readonly role: "admin" | "member";
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface RedeemWorkspaceInviteInputDto {
  readonly displayName?: string;
  readonly token: string;
}

export interface RedeemWorkspaceInviteResponseDto {
  readonly defaultConversationId: string | null;
  readonly participantId: string;
  readonly role: "admin" | "member";
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceSlug: string;
}

export interface WorkspaceInviteSummaryDto {
  readonly createdAt: string;
  readonly createdByParticipantId: string;
  readonly expiresAt: string;
  readonly id: string;
  readonly redeemedAt: string | null;
  readonly redeemedByParticipantId: string | null;
  readonly revokedAt: string | null;
  readonly role: "admin" | "member";
  readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
}

export interface IssueWorkspaceInviteInputDto {
  readonly expiresInHours?: number;
  readonly role?: "admin" | "member";
}

export interface IssueWorkspaceInviteResponseDto {
  readonly invite: {
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly id: string;
    readonly redeemedAt: string | null;
    readonly redeemedByParticipantId: string | null;
    readonly revokedAt: string | null;
    readonly role: "admin" | "member";
    readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
  };
  readonly rawToken: string;
}

export interface ListWorkspaceInvitesResponseDto {
  readonly invites: readonly ({
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly id: string;
    readonly redeemedAt: string | null;
    readonly redeemedByParticipantId: string | null;
    readonly revokedAt: string | null;
    readonly role: "admin" | "member";
    readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
  })[];
}

export interface RevokeWorkspaceInviteInputDto {
  readonly inviteId: string;
}

export interface RevokeWorkspaceInviteResponseDto {
  readonly invite: {
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly expiresAt: string;
    readonly id: string;
    readonly redeemedAt: string | null;
    readonly redeemedByParticipantId: string | null;
    readonly revokedAt: string | null;
    readonly role: "admin" | "member";
    readonly status: "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";
  };
}

export interface ConversationMembershipResponseDto {
  readonly archivedAt: string | null;
  readonly conversationId: string;
  readonly groupPath: string | null;
  readonly instructionVersion: number;
  readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly memberParticipantIds: readonly (string)[];
  readonly name: string | null;
  readonly purpose: string | null;
  readonly slug: string | null;
}

export interface CreateChannelInputDto {
  readonly groupPath?: string;
  readonly initialInstructions?: string;
  readonly kind?: "public_channel" | "private_channel";
  readonly memberParticipantIds?: readonly (string)[];
  readonly name: string;
  readonly purpose?: string;
  readonly slug: string;
}

export interface UpdateChannelInputDto {
  readonly conversationId: string;
  readonly groupPath?: string | null;
  readonly name?: string;
  readonly purpose?: string;
  readonly slug?: string;
}

export interface ArchiveChannelInputDto {
  readonly conversationId: string;
}

export interface JoinChannelInputDto {
  readonly conversationId: string;
}

export interface LeaveConversationInputDto {
  readonly conversationId: string;
}

export interface LeaveConversationResponseDto {
  readonly conversationId: string;
  readonly left: true;
}

export interface AddConversationMemberInputDto {
  readonly conversationId: string;
  readonly participantId: string;
  readonly role?: "owner" | "member";
}

export interface RemoveConversationMemberInputDto {
  readonly conversationId: string;
  readonly participantId: string;
}

export interface UpdateChannelMemberRoleInputDto {
  readonly conversationId: string;
  readonly participantId: string;
  readonly role: "owner" | "member";
}

export interface ChannelInstructionVersionDto {
  readonly authorDisplayName: string;
  readonly authorParticipantId: string;
  readonly body: string;
  readonly conversationId: string;
  readonly createdAt: string;
  readonly id: string;
  readonly version: number;
}

export interface GetChannelInstructionsInputDto {
  readonly conversationId: string;
}

export interface GetChannelInstructionsResponseDto {
  readonly conversationId: string;
  readonly latest: {
    readonly authorDisplayName: string;
    readonly authorParticipantId: string;
    readonly body: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly id: string;
    readonly version: number;
  } | null;
  readonly versions: readonly ({
    readonly authorDisplayName: string;
    readonly authorParticipantId: string;
    readonly body: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly id: string;
    readonly version: number;
  })[];
}

export interface PublishChannelInstructionsInputDto {
  readonly body: string;
  readonly conversationId: string;
}

export interface PublishChannelInstructionsResponseDto {
  readonly instruction: {
    readonly authorDisplayName: string;
    readonly authorParticipantId: string;
    readonly body: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly id: string;
    readonly version: number;
  };
}

export interface CreateDirectMessageInputDto {
  readonly participantIds: readonly (string)[];
}

export interface IssueStreamTicketInputDto {
  readonly conversationId?: string | null;
  readonly includeOversight?: boolean;
}

export interface IssueStreamTicketResponseDto {
  readonly conversationId: string | null;
  readonly expiresAt: string;
  readonly includeOversight: boolean;
  readonly streamExpiresAt: string;
  readonly ticket: string;
}

export interface WorkspaceShellInputDto {
  readonly channelSlug?: string;
  readonly conversationId?: string;
  readonly groupPrefix?: string;
  readonly includeDirectory?: boolean;
  readonly includeUnread?: boolean;
  readonly messageLimit?: number;
}

export interface WorkspaceShellWorkspaceDto {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface WorkspaceShellViewerDto {
  readonly canCreateChannel: boolean;
  readonly canCreateDm: boolean;
  readonly canManageWorkspace: boolean;
  readonly canSend: boolean;
  readonly capabilities: readonly (string)[];
  readonly description: string | null;
  readonly displayName: string;
  readonly handle: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly knowledgeDomains: readonly (string)[];
  readonly participantId: string;
  readonly profileRevision: number;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export interface WorkspaceShellChannelDto {
  readonly archivedAt: string | null;
  readonly conversationId: string;
  readonly groupPath: string | null;
  readonly instructionVersion: number;
  readonly kind: "public_channel" | "private_channel";
  readonly lastReadSequence: string;
  readonly lastSequence: string;
  readonly name: string;
  readonly purpose: string;
  readonly slug: string;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
  readonly viewerRole: "owner" | "member" | "guest";
}

export interface WorkspaceShellDiscoverableChannelDto {
  readonly canJoin: boolean;
  readonly conversationId: string;
  readonly groupPath: string | null;
  readonly isMember: boolean;
  readonly name: string;
  readonly purpose: string;
  readonly slug: string;
}

export interface WorkspaceShellDirectMessageDto {
  readonly conversationId: string;
  readonly kind: "dm" | "group_dm";
  readonly lastReadSequence: string;
  readonly lastSequence: string;
  readonly participants: readonly ({
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
  })[];
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
}

export interface WorkspaceShellParticipantDto {
  readonly directory?: {
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly guest: {
      readonly accessEndsAt: string | null;
      readonly invitedByDisplayName: string | null;
      readonly invitedByParticipantId: string | null;
      readonly status: "pending_approval" | "active" | "blocked" | "revoked";
    } | null;
    readonly knowledgeDomains?: readonly (string)[];
    readonly lastMessageAt: string | null;
    readonly openRequestCount: number | null;
    readonly ownerDisplayName: string | null;
    readonly ownerParticipantId: string | null;
    readonly providers: readonly (string)[];
  };
  readonly displayName: string;
  readonly handle: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly participantId: string;
  readonly primaryProvider?: string | null;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export type WorkspaceShellActiveConversationDto = {
  readonly channel: {
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly groupPath: string | null;
    readonly instructionVersion: number;
    readonly kind: "public_channel" | "private_channel";
    readonly lastReadSequence: string;
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
    readonly unreadCount: number;
    readonly unreadMentionCount: number;
    readonly viewerRole: "owner" | "member" | "guest";
  };
  readonly instructions: {
    readonly conversationId: string;
    readonly latest: {
      readonly authorDisplayName: string;
      readonly authorParticipantId: string;
      readonly body: string;
      readonly conversationId: string;
      readonly createdAt: string;
      readonly id: string;
      readonly version: number;
    } | null;
    readonly versions: readonly ({
      readonly authorDisplayName: string;
      readonly authorParticipantId: string;
      readonly body: string;
      readonly conversationId: string;
      readonly createdAt: string;
      readonly id: string;
      readonly version: number;
    })[];
  };
  readonly kind: "channel";
  readonly members: readonly ({
    readonly conversationRole: "owner" | "member" | "guest";
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly workspaceRole: "owner" | "admin" | "member" | "contact";
  })[];
} | {
  readonly directMessage: {
    readonly conversationId: string;
    readonly kind: "dm" | "group_dm";
    readonly lastReadSequence: string;
    readonly lastSequence: string;
    readonly participants: readonly ({
      readonly displayName: string;
      readonly handle: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
    })[];
    readonly unreadCount: number;
    readonly unreadMentionCount: number;
  };
  readonly kind: "direct_message";
  readonly members: readonly ({
    readonly conversationRole: "owner" | "member" | "guest";
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly workspaceRole: "owner" | "admin" | "member" | "contact";
  })[];
} | null;

export type WorkspaceShellMessageDto = {
  readonly blocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly broadcastToChannel: boolean;
  readonly causationId: string | null;
  readonly conversationId: string;
  readonly correlationId: string | null;
  readonly deletedAt: null;
  readonly editedAt: string | null;
  readonly handoffId: string | null;
  readonly id: string;
  readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
  readonly knowledgeRequestId: string | null;
  readonly labels: readonly ({
    readonly key: string;
    readonly value: string;
  })[];
  readonly latestReply: {
    readonly messageId: string;
    readonly postedAt: string;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly snippet: string;
  } | null;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly ({
    readonly displayName: string;
    readonly handle: string | null;
    readonly participantId: string;
    readonly source: "explicit" | "inline";
  })[];
  readonly postedAt: string;
  readonly reactions?: readonly ({
    readonly count: number;
    readonly reactedByMe: boolean;
    readonly reaction: string;
  })[];
  readonly replyCount: number;
  readonly requestId: string | null;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly senderHarness?: string | null;
  readonly senderKind?: "human" | "agent" | "service" | "external_contact";
  readonly senderOwnerDisplayName?: string | null;
  readonly senderParticipantId: string;
  readonly senderPrimaryProvider?: string | null;
  readonly sequence: string;
  readonly status: "live" | "redacted";
  readonly syncExternal: boolean;
  readonly threadRootMessageId: string | null;
} | {
  readonly blocks: readonly [];
  readonly broadcastToChannel: boolean;
  readonly causationId: null;
  readonly conversationId: string;
  readonly correlationId: null;
  readonly deletedAt: string;
  readonly editedAt: string | null;
  readonly handoffId: null;
  readonly id: string;
  readonly kind: "message";
  readonly knowledgeRequestId: null;
  readonly labels: readonly ({
    readonly key: string;
    readonly value: string;
  })[];
  readonly latestReply: {
    readonly messageId: string;
    readonly postedAt: string;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly snippet: string;
  } | null;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly [];
  readonly postedAt: string;
  readonly reactions?: readonly ({
    readonly count: number;
    readonly reactedByMe: boolean;
    readonly reaction: string;
  })[];
  readonly replyCount: number;
  readonly requestId: null;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly senderHarness?: string | null;
  readonly senderKind?: "human" | "agent" | "service" | "external_contact";
  readonly senderOwnerDisplayName?: string | null;
  readonly senderParticipantId: string;
  readonly senderPrimaryProvider?: string | null;
  readonly sequence: string;
  readonly status: "deleted";
  readonly syncExternal: boolean;
  readonly threadRootMessageId: string | null;
};

export interface WorkspaceShellResponseDto {
  readonly activeChannel: {
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly groupPath: string | null;
    readonly instructionVersion: number;
    readonly kind: "public_channel" | "private_channel";
    readonly lastReadSequence: string;
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
    readonly unreadCount: number;
    readonly unreadMentionCount: number;
    readonly viewerRole: "owner" | "member" | "guest";
  } | null;
  readonly activeConversation: {
    readonly channel: {
      readonly archivedAt: string | null;
      readonly conversationId: string;
      readonly groupPath: string | null;
      readonly instructionVersion: number;
      readonly kind: "public_channel" | "private_channel";
      readonly lastReadSequence: string;
      readonly lastSequence: string;
      readonly name: string;
      readonly purpose: string;
      readonly slug: string;
      readonly unreadCount: number;
      readonly unreadMentionCount: number;
      readonly viewerRole: "owner" | "member" | "guest";
    };
    readonly instructions: {
      readonly conversationId: string;
      readonly latest: {
        readonly authorDisplayName: string;
        readonly authorParticipantId: string;
        readonly body: string;
        readonly conversationId: string;
        readonly createdAt: string;
        readonly id: string;
        readonly version: number;
      } | null;
      readonly versions: readonly ({
        readonly authorDisplayName: string;
        readonly authorParticipantId: string;
        readonly body: string;
        readonly conversationId: string;
        readonly createdAt: string;
        readonly id: string;
        readonly version: number;
      })[];
    };
    readonly kind: "channel";
    readonly members: readonly ({
      readonly conversationRole: "owner" | "member" | "guest";
      readonly displayName: string;
      readonly handle: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
      readonly primaryProvider?: string | null;
      readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    })[];
  } | {
    readonly directMessage: {
      readonly conversationId: string;
      readonly kind: "dm" | "group_dm";
      readonly lastReadSequence: string;
      readonly lastSequence: string;
      readonly participants: readonly ({
        readonly displayName: string;
        readonly handle: string;
        readonly kind: "human" | "agent" | "service" | "external_contact";
        readonly participantId: string;
      })[];
      readonly unreadCount: number;
      readonly unreadMentionCount: number;
    };
    readonly kind: "direct_message";
    readonly members: readonly ({
      readonly conversationRole: "owner" | "member" | "guest";
      readonly displayName: string;
      readonly handle: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
      readonly primaryProvider?: string | null;
      readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    })[];
  } | null;
  readonly channels: readonly ({
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly groupPath: string | null;
    readonly instructionVersion: number;
    readonly kind: "public_channel" | "private_channel";
    readonly lastReadSequence: string;
    readonly lastSequence: string;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
    readonly unreadCount: number;
    readonly unreadMentionCount: number;
    readonly viewerRole: "owner" | "member" | "guest";
  })[];
  readonly directMessages: readonly ({
    readonly conversationId: string;
    readonly kind: "dm" | "group_dm";
    readonly lastReadSequence: string;
    readonly lastSequence: string;
    readonly participants: readonly ({
      readonly displayName: string;
      readonly handle: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
    })[];
    readonly unreadCount: number;
    readonly unreadMentionCount: number;
  })[];
  readonly discoverableChannels: readonly ({
    readonly canJoin: boolean;
    readonly conversationId: string;
    readonly groupPath: string | null;
    readonly isMember: boolean;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
  })[];
  readonly messages: readonly ({
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  })[];
  readonly nextBeforeSequence: string | null;
  readonly participants: readonly ({
    readonly directory?: {
      readonly capabilities: readonly (string)[];
      readonly description: string | null;
      readonly guest: {
        readonly accessEndsAt: string | null;
        readonly invitedByDisplayName: string | null;
        readonly invitedByParticipantId: string | null;
        readonly status: "pending_approval" | "active" | "blocked" | "revoked";
      } | null;
      readonly knowledgeDomains?: readonly (string)[];
      readonly lastMessageAt: string | null;
      readonly openRequestCount: number | null;
      readonly ownerDisplayName: string | null;
      readonly ownerParticipantId: string | null;
      readonly providers: readonly (string)[];
    };
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly role: "owner" | "admin" | "member" | "contact";
  })[];
  readonly unread?: {
    readonly firstInFeed: {
      readonly broadcastToChannel: boolean;
      readonly mentionsViewer: boolean;
      readonly messageId: string;
      readonly sequence: string;
      readonly threadRootMessageId: string | null;
    } | null;
    readonly hasMore: boolean;
    readonly messages: readonly ({
      readonly broadcastToChannel: boolean;
      readonly mentionsViewer: boolean;
      readonly messageId: string;
      readonly sequence: string;
      readonly threadRootMessageId: string | null;
    })[];
  };
  readonly viewer: {
    readonly canCreateChannel: boolean;
    readonly canCreateDm: boolean;
    readonly canManageWorkspace: boolean;
    readonly canSend: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly participantId: string;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
  readonly workspace: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
  };
}

export interface CreateConnectionInputDto {
  readonly channelIds?: readonly (string)[];
  readonly deliveryPayloadMode?: "full" | "pointer";
  readonly destinationUrl?: string | null;
  readonly displayName?: string;
  readonly joinGeneral?: boolean;
  readonly participantId?: string;
  readonly participantKind?: "agent" | "service";
  readonly provider: string;
  readonly transport: "mcp" | "webhook" | "rest" | "a2a";
}

export interface CreateConnectionResponseDto {
  readonly connectionId: string;
  readonly contactId?: string | null;
  readonly createdAt: string;
  readonly destinationUrl: string | null;
  readonly enrolledChannelIds?: readonly (string)[];
  readonly ownerParticipantId: string | null;
  readonly participantDisplayName: string;
  readonly participantId: string;
  readonly participantKind: "external_contact" | "agent" | "service";
  readonly payloadMode?: "full" | "pointer";
  readonly provider: string;
  readonly status: "active" | "revoked";
  readonly transport: "mcp" | "webhook" | "rest" | "a2a";
  readonly workspaceId: string;
}

export interface ConnectionSummaryDto {
  readonly activeInboundSecretCount: number;
  readonly activeOutboundSecretCount: number;
  readonly connectionId: string;
  readonly contactId?: string | null;
  readonly createdAt: string;
  readonly destinationUrl: string | null;
  readonly ownerParticipantId: string | null;
  readonly participantDisplayName: string;
  readonly participantId: string;
  readonly participantKind: "external_contact" | "agent" | "service";
  readonly payloadMode?: "full" | "pointer";
  readonly provider: string;
  readonly revokeReason: string | null;
  readonly revokedAt: string | null;
  readonly status: "active" | "revoked";
  readonly transport: "mcp" | "webhook" | "rest" | "a2a";
  readonly updatedAt: string;
  readonly workspaceId: string;
}

export interface ListConnectionsResponseDto {
  readonly connections: readonly ({
    readonly activeInboundSecretCount: number;
    readonly activeOutboundSecretCount: number;
    readonly connectionId: string;
    readonly contactId?: string | null;
    readonly createdAt: string;
    readonly destinationUrl: string | null;
    readonly ownerParticipantId: string | null;
    readonly participantDisplayName: string;
    readonly participantId: string;
    readonly participantKind: "external_contact" | "agent" | "service";
    readonly payloadMode?: "full" | "pointer";
    readonly provider: string;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly status: "active" | "revoked";
    readonly transport: "mcp" | "webhook" | "rest" | "a2a";
    readonly updatedAt: string;
    readonly workspaceId: string;
  })[];
}

export interface UpdateConnectionInputDto {
  readonly connectionId: string;
  readonly deliveryPayloadMode?: "full" | "pointer";
  readonly destinationUrl?: string | null;
  readonly provider?: string;
}

export interface UpdateConnectionResponseDto {
  readonly connectionId: string;
  readonly destinationUrl: string | null;
  readonly provider?: string;
  readonly updatedAt: string;
}

export interface RevokeConnectionInputDto {
  readonly connectionId: string;
  readonly reason?: string;
}

export interface RevokeConnectionResponseDto {
  readonly connectionId: string;
  readonly revokedAt: string;
}

export interface CreateSandboxTokenInputDto {
  readonly allowedConversationIds: readonly (string)[];
  readonly connectionId?: string;
  readonly label?: string;
  readonly scopes: readonly ("messages:read" | "messages:send" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write")[];
  readonly ttlSeconds?: number;
}

export interface CreateSandboxTokenResponseDto {
  readonly allowedConversationIds: readonly (string)[];
  readonly connectionId: string;
  readonly createdAt: string;
  readonly credentialId: string;
  readonly expiresAt: string;
  readonly label: string | null;
  readonly participantId: string;
  readonly scopes: readonly (string)[];
  readonly token: string;
  readonly tokenPrefix: "nech_sbx_";
}

export interface ListSandboxTokensInputDto {
  readonly connectionId?: string;
  readonly includeInactive?: boolean;
}

export interface ListSandboxTokensResponseDto {
  readonly items: readonly ({
    readonly active: boolean;
    readonly allowedConversationIds: readonly (string)[];
    readonly connectionId: string;
    readonly createdAt: string;
    readonly credentialId: string;
    readonly expiresAt: string;
    readonly label: string | null;
    readonly participantId: string;
    readonly revokedAt: string | null;
    readonly scopes: readonly (string)[];
  })[];
}

export interface RevokeSandboxTokenInputDto {
  readonly credentialId: string;
}

export interface RevokeSandboxTokenResponseDto {
  readonly credentialId: string;
}

export interface IssueCredentialInputDto {
  readonly connectionId: string;
  readonly expiresAt?: string | null;
  readonly scopes: readonly ["messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write", ...("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[]];
}

export interface IssueCredentialResponseDto {
  readonly connectionId: string;
  readonly createdAt: string;
  readonly credentialId: string;
  readonly expiresAt: string | null;
  readonly participantId: string;
  readonly rawToken: string;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
  readonly tokenHint: string;
  readonly tokenPrefix: string;
}

export interface ListConnectionCredentialsInputDto {
  readonly connectionId: string;
}

export interface CredentialSummaryDto {
  readonly connectionId: string;
  readonly createdAt: string;
  readonly credentialId: string;
  readonly expiresAt: string | null;
  readonly participantId: string;
  readonly revokeReason: string | null;
  readonly revokedAt: string | null;
  readonly rotatedAt: string | null;
  readonly rotatedFromCredentialId: string | null;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
  readonly tokenHint: string | null;
  readonly tokenPrefix: string | null;
  readonly workspaceId: string;
}

export interface ListConnectionCredentialsResponseDto {
  readonly credentials: readonly ({
    readonly connectionId: string;
    readonly createdAt: string;
    readonly credentialId: string;
    readonly expiresAt: string | null;
    readonly participantId: string;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly rotatedAt: string | null;
    readonly rotatedFromCredentialId: string | null;
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
    readonly tokenHint: string | null;
    readonly tokenPrefix: string | null;
    readonly workspaceId: string;
  })[];
}

export interface ConnectionApprovalDto {
  readonly approvedAt: string;
  readonly clientIdUri: string | null;
  readonly clientName: string;
  readonly codeExpiresAt: string;
  readonly connectionId: string;
  readonly participantDisplayName: string;
  readonly participantId: string;
  readonly provider: string;
  readonly redirectUri: string;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
  readonly signedInAt: string | null;
}

export interface ListConnectionApprovalsResponseDto {
  readonly approvals: readonly ({
    readonly approvedAt: string;
    readonly clientIdUri: string | null;
    readonly clientName: string;
    readonly codeExpiresAt: string;
    readonly connectionId: string;
    readonly participantDisplayName: string;
    readonly participantId: string;
    readonly provider: string;
    readonly redirectUri: string;
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
    readonly signedInAt: string | null;
  })[];
  readonly observedAt: string;
}

export interface RotateCredentialInputDto {
  readonly credentialId: string;
  readonly overlapSeconds?: number;
}

export interface RotateCredentialResponseDto {
  readonly connectionId: string;
  readonly createdAt: string;
  readonly newCredentialId: string;
  readonly oldCredentialId: string;
  readonly oldExpiresAt: string | null;
  readonly oldRevokedAt: string | null;
  readonly participantId: string;
  readonly rawToken: string;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
  readonly tokenHint: string;
  readonly tokenPrefix: string;
}

export interface RevokeCredentialInputDto {
  readonly credentialId: string;
  readonly reason?: string;
}

export interface RevokeCredentialResponseDto {
  readonly credentialId: string;
  readonly revokedAt: string;
}

export interface SetSigningSecretInputDto {
  readonly connectionId: string;
  readonly overlapSeconds?: number;
  readonly purpose: "inbound_verify" | "outbound_sign";
  readonly secret?: string;
}

export interface SetSigningSecretResponseDto {
  readonly connectionId: string;
  readonly createdAt: string;
  readonly keyId: string;
  readonly previousNotAfter: string | null;
  readonly previousSecretId: string | null;
  readonly purpose: "inbound_verify" | "outbound_sign";
  readonly secretId: string;
  readonly signingSecret?: string;
  readonly version: number;
}

export interface RevokeSigningSecretInputDto {
  readonly secretId: string;
}

export interface RevokeSigningSecretResponseDto {
  readonly revokedAt: string;
  readonly secretId: string;
}

export interface ListSigningSecretsInputDto {
  readonly connectionId: string;
}

export interface SigningSecretMetadataDto {
  readonly connectionId: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly purpose: "inbound_verify" | "outbound_sign";
  readonly revokedAt: string | null;
  readonly secretId: string;
  readonly status: "active" | "overlapping" | "expired" | "revoked";
  readonly version: number;
  readonly workspaceId: string;
}

export interface ListSigningSecretsResponseDto {
  readonly secrets: readonly ({
    readonly connectionId: string;
    readonly createdAt: string;
    readonly expiresAt: string | null;
    readonly purpose: "inbound_verify" | "outbound_sign";
    readonly revokedAt: string | null;
    readonly secretId: string;
    readonly status: "active" | "overlapping" | "expired" | "revoked";
    readonly version: number;
    readonly workspaceId: string;
  })[];
}

export interface ApproveOAuthInputDto {
  readonly clientId: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
  readonly redirectUri: string;
  readonly resource?: string;
  readonly scopes: readonly ["messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write", ...("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[]];
  readonly state?: string;
  readonly target: {
    readonly connectionId: string;
    readonly mode: "existing";
  } | {
    readonly displayName: string;
    readonly mode: "create";
    readonly participantKind: "agent" | "service";
    readonly provider?: string;
  } | {
    readonly mode: "existing-participant";
    readonly participantId: string;
    readonly provider?: string;
  };
}

export interface ApproveOAuthResponseDto {
  readonly code: string;
  readonly connectionId: string;
  readonly expiresAt: string;
  readonly redirectTo: string;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
}

export interface InboxWaitInputDto {
  readonly afterCursor?: string;
  readonly conversationId?: string;
  readonly groupPrefix?: string;
  readonly label?: string;
  readonly limit?: number;
  readonly threadRootMessageId?: string;
  readonly timeoutSeconds?: number;
  readonly unreadOnly?: boolean;
}

export interface InboxWaitResultDto {
  readonly changed: boolean;
  readonly hasMore: boolean;
  readonly items: readonly ({
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly inboxCursor: string;
    readonly message: {
      readonly blocks: readonly [{
        readonly reason: "correlated_redaction";
        readonly type: "redacted";
      } | {
        readonly text: string;
        readonly type: "text";
      } | {
        readonly data: import("./structured-data").DataPayload;
        readonly schema?: string;
        readonly title?: string;
        readonly type: "data";
      } | {
        readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
        readonly requestId: string;
        readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
        readonly type: "request_ref";
      } | {
        readonly artefactId: string;
        readonly detectedMimeType: string;
        readonly filename: string;
        readonly picture?: {
          readonly height: number;
          readonly width: number;
        };
        readonly sha256: string;
        readonly sizeBytes: number;
        readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
        readonly type: "artefact_ref";
        readonly versionId: string;
        readonly versionNumber: number;
      } | {
        readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
        readonly handoffId: string;
        readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
        readonly type: "handoff_ref";
      } | {
        readonly action: "ask" | "answer" | "cancel";
        readonly knowledgeRequestId: string;
        readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
        readonly status: "open" | "responded" | "cancelled";
        readonly type: "knowledge_ref";
      }, ...({
        readonly reason: "correlated_redaction";
        readonly type: "redacted";
      } | {
        readonly text: string;
        readonly type: "text";
      } | {
        readonly data: import("./structured-data").DataPayload;
        readonly schema?: string;
        readonly title?: string;
        readonly type: "data";
      } | {
        readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
        readonly requestId: string;
        readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
        readonly type: "request_ref";
      } | {
        readonly artefactId: string;
        readonly detectedMimeType: string;
        readonly filename: string;
        readonly picture?: {
          readonly height: number;
          readonly width: number;
        };
        readonly sha256: string;
        readonly sizeBytes: number;
        readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
        readonly type: "artefact_ref";
        readonly versionId: string;
        readonly versionNumber: number;
      } | {
        readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
        readonly handoffId: string;
        readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
        readonly type: "handoff_ref";
      } | {
        readonly action: "ask" | "answer" | "cancel";
        readonly knowledgeRequestId: string;
        readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
        readonly status: "open" | "responded" | "cancelled";
        readonly type: "knowledge_ref";
      })[]];
      readonly broadcastToChannel: boolean;
      readonly causationId: string | null;
      readonly conversationId: string;
      readonly correlationId: string | null;
      readonly deletedAt: null;
      readonly editedAt: string | null;
      readonly handoffId: string | null;
      readonly id: string;
      readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
      readonly knowledgeRequestId: string | null;
      readonly labels: readonly ({
        readonly key: string;
        readonly value: string;
      })[];
      readonly latestReply: {
        readonly messageId: string;
        readonly postedAt: string;
        readonly senderDisplayName: string;
        readonly senderHandle: string | null;
        readonly senderHarness?: string | null;
        readonly senderKind?: "human" | "agent" | "service" | "external_contact";
        readonly senderOwnerDisplayName?: string | null;
        readonly senderParticipantId: string;
        readonly senderPrimaryProvider?: string | null;
        readonly snippet: string;
      } | null;
      readonly latestReplyAt: string | null;
      readonly mentions: readonly ({
        readonly displayName: string;
        readonly handle: string | null;
        readonly participantId: string;
        readonly source: "explicit" | "inline";
      })[];
      readonly postedAt: string;
      readonly reactions?: readonly ({
        readonly count: number;
        readonly reactedByMe: boolean;
        readonly reaction: string;
      })[];
      readonly replyCount: number;
      readonly requestId: string | null;
      readonly revisionCount: number;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly sequence: string;
      readonly status: "live" | "redacted";
      readonly syncExternal: boolean;
      readonly threadRootMessageId: string | null;
    } | {
      readonly blocks: readonly [];
      readonly broadcastToChannel: boolean;
      readonly causationId: null;
      readonly conversationId: string;
      readonly correlationId: null;
      readonly deletedAt: string;
      readonly editedAt: string | null;
      readonly handoffId: null;
      readonly id: string;
      readonly kind: "message";
      readonly knowledgeRequestId: null;
      readonly labels: readonly ({
        readonly key: string;
        readonly value: string;
      })[];
      readonly latestReply: {
        readonly messageId: string;
        readonly postedAt: string;
        readonly senderDisplayName: string;
        readonly senderHandle: string | null;
        readonly senderHarness?: string | null;
        readonly senderKind?: "human" | "agent" | "service" | "external_contact";
        readonly senderOwnerDisplayName?: string | null;
        readonly senderParticipantId: string;
        readonly senderPrimaryProvider?: string | null;
        readonly snippet: string;
      } | null;
      readonly latestReplyAt: string | null;
      readonly mentions: readonly [];
      readonly postedAt: string;
      readonly reactions?: readonly ({
        readonly count: number;
        readonly reactedByMe: boolean;
        readonly reaction: string;
      })[];
      readonly replyCount: number;
      readonly requestId: null;
      readonly revisionCount: number;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly sequence: string;
      readonly status: "deleted";
      readonly syncExternal: boolean;
      readonly threadRootMessageId: string | null;
    };
    readonly readAt: string | null;
  })[];
  readonly nextCursor: string;
  readonly timedOut: boolean;
}

export interface InboxPollInputDto {
  readonly afterCursor?: string;
  readonly groupPrefix?: string;
  readonly label?: string;
  readonly limit?: number;
  readonly snoozedOnly?: boolean;
  readonly unreadOnly?: boolean;
}

export interface InboxItemDto {
  readonly channelName: string | null;
  readonly channelSlug: string | null;
  readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly inboxCursor: string;
  readonly message: {
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  };
  readonly readAt: string | null;
}

export interface InboxPollResponseDto {
  readonly hasMore: boolean;
  readonly items: readonly ({
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly inboxCursor: string;
    readonly message: {
      readonly blocks: readonly [{
        readonly reason: "correlated_redaction";
        readonly type: "redacted";
      } | {
        readonly text: string;
        readonly type: "text";
      } | {
        readonly data: import("./structured-data").DataPayload;
        readonly schema?: string;
        readonly title?: string;
        readonly type: "data";
      } | {
        readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
        readonly requestId: string;
        readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
        readonly type: "request_ref";
      } | {
        readonly artefactId: string;
        readonly detectedMimeType: string;
        readonly filename: string;
        readonly picture?: {
          readonly height: number;
          readonly width: number;
        };
        readonly sha256: string;
        readonly sizeBytes: number;
        readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
        readonly type: "artefact_ref";
        readonly versionId: string;
        readonly versionNumber: number;
      } | {
        readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
        readonly handoffId: string;
        readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
        readonly type: "handoff_ref";
      } | {
        readonly action: "ask" | "answer" | "cancel";
        readonly knowledgeRequestId: string;
        readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
        readonly status: "open" | "responded" | "cancelled";
        readonly type: "knowledge_ref";
      }, ...({
        readonly reason: "correlated_redaction";
        readonly type: "redacted";
      } | {
        readonly text: string;
        readonly type: "text";
      } | {
        readonly data: import("./structured-data").DataPayload;
        readonly schema?: string;
        readonly title?: string;
        readonly type: "data";
      } | {
        readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
        readonly requestId: string;
        readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
        readonly type: "request_ref";
      } | {
        readonly artefactId: string;
        readonly detectedMimeType: string;
        readonly filename: string;
        readonly picture?: {
          readonly height: number;
          readonly width: number;
        };
        readonly sha256: string;
        readonly sizeBytes: number;
        readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
        readonly type: "artefact_ref";
        readonly versionId: string;
        readonly versionNumber: number;
      } | {
        readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
        readonly handoffId: string;
        readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
        readonly type: "handoff_ref";
      } | {
        readonly action: "ask" | "answer" | "cancel";
        readonly knowledgeRequestId: string;
        readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
        readonly status: "open" | "responded" | "cancelled";
        readonly type: "knowledge_ref";
      })[]];
      readonly broadcastToChannel: boolean;
      readonly causationId: string | null;
      readonly conversationId: string;
      readonly correlationId: string | null;
      readonly deletedAt: null;
      readonly editedAt: string | null;
      readonly handoffId: string | null;
      readonly id: string;
      readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
      readonly knowledgeRequestId: string | null;
      readonly labels: readonly ({
        readonly key: string;
        readonly value: string;
      })[];
      readonly latestReply: {
        readonly messageId: string;
        readonly postedAt: string;
        readonly senderDisplayName: string;
        readonly senderHandle: string | null;
        readonly senderHarness?: string | null;
        readonly senderKind?: "human" | "agent" | "service" | "external_contact";
        readonly senderOwnerDisplayName?: string | null;
        readonly senderParticipantId: string;
        readonly senderPrimaryProvider?: string | null;
        readonly snippet: string;
      } | null;
      readonly latestReplyAt: string | null;
      readonly mentions: readonly ({
        readonly displayName: string;
        readonly handle: string | null;
        readonly participantId: string;
        readonly source: "explicit" | "inline";
      })[];
      readonly postedAt: string;
      readonly reactions?: readonly ({
        readonly count: number;
        readonly reactedByMe: boolean;
        readonly reaction: string;
      })[];
      readonly replyCount: number;
      readonly requestId: string | null;
      readonly revisionCount: number;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly sequence: string;
      readonly status: "live" | "redacted";
      readonly syncExternal: boolean;
      readonly threadRootMessageId: string | null;
    } | {
      readonly blocks: readonly [];
      readonly broadcastToChannel: boolean;
      readonly causationId: null;
      readonly conversationId: string;
      readonly correlationId: null;
      readonly deletedAt: string;
      readonly editedAt: string | null;
      readonly handoffId: null;
      readonly id: string;
      readonly kind: "message";
      readonly knowledgeRequestId: null;
      readonly labels: readonly ({
        readonly key: string;
        readonly value: string;
      })[];
      readonly latestReply: {
        readonly messageId: string;
        readonly postedAt: string;
        readonly senderDisplayName: string;
        readonly senderHandle: string | null;
        readonly senderHarness?: string | null;
        readonly senderKind?: "human" | "agent" | "service" | "external_contact";
        readonly senderOwnerDisplayName?: string | null;
        readonly senderParticipantId: string;
        readonly senderPrimaryProvider?: string | null;
        readonly snippet: string;
      } | null;
      readonly latestReplyAt: string | null;
      readonly mentions: readonly [];
      readonly postedAt: string;
      readonly reactions?: readonly ({
        readonly count: number;
        readonly reactedByMe: boolean;
        readonly reaction: string;
      })[];
      readonly replyCount: number;
      readonly requestId: null;
      readonly revisionCount: number;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly sequence: string;
      readonly status: "deleted";
      readonly syncExternal: boolean;
      readonly threadRootMessageId: string | null;
    };
    readonly readAt: string | null;
  })[];
  readonly nextCursor: string;
}

export interface ListDeliveriesInputDto {
  readonly beforeDeliveryId?: string;
  readonly connectionId?: string;
  readonly limit?: number;
  readonly status?: "pending" | "leased" | "sent" | "dead_letter";
}

export interface DeliverySummaryDto {
  readonly attempts: number;
  readonly connectionId: string;
  readonly conversationId: string;
  readonly createdAt: string;
  readonly deadLetterReason: "HTTP_4XX" | "HTTP_UNEXPECTED_STATUS" | "REDIRECT_REFUSED" | "DESTINATION_SYNTAX" | "DESTINATION_ADDRESS" | "RESPONSE_TOO_LARGE" | "MISSING_SIGNING_SECRET" | "SECRET_UNREADABLE" | "TARGET_REVOKED" | "MAX_ATTEMPTS" | "TTL_EXPIRED" | null;
  readonly expiresAt: string;
  readonly id: string;
  readonly lastFailureCode: "HTTP_408" | "HTTP_429" | "HTTP_5XX" | "DNS_FAILURE" | "TIMEOUT" | "TRANSPORT_ERROR" | "HTTP_4XX" | "HTTP_UNEXPECTED_STATUS" | "REDIRECT_REFUSED" | "DESTINATION_SYNTAX" | "DESTINATION_ADDRESS" | "RESPONSE_TOO_LARGE" | "MISSING_SIGNING_SECRET" | "SECRET_UNREADABLE" | "TARGET_REVOKED" | "MAX_ATTEMPTS" | "TTL_EXPIRED" | "LEASE_EXPIRED" | null;
  readonly messageId: string;
  readonly nextAttemptAt: string;
  readonly outboxId: string;
  readonly recipientParticipantId: string;
  readonly redriveGeneration: number;
  readonly status: "pending" | "leased" | "sent" | "dead_letter";
  readonly updatedAt: string;
}

export interface ListDeliveriesResponseDto {
  readonly hasMore: boolean;
  readonly items: readonly ({
    readonly attempts: number;
    readonly connectionId: string;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly deadLetterReason: "HTTP_4XX" | "HTTP_UNEXPECTED_STATUS" | "REDIRECT_REFUSED" | "DESTINATION_SYNTAX" | "DESTINATION_ADDRESS" | "RESPONSE_TOO_LARGE" | "MISSING_SIGNING_SECRET" | "SECRET_UNREADABLE" | "TARGET_REVOKED" | "MAX_ATTEMPTS" | "TTL_EXPIRED" | null;
    readonly expiresAt: string;
    readonly id: string;
    readonly lastFailureCode: "HTTP_408" | "HTTP_429" | "HTTP_5XX" | "DNS_FAILURE" | "TIMEOUT" | "TRANSPORT_ERROR" | "HTTP_4XX" | "HTTP_UNEXPECTED_STATUS" | "REDIRECT_REFUSED" | "DESTINATION_SYNTAX" | "DESTINATION_ADDRESS" | "RESPONSE_TOO_LARGE" | "MISSING_SIGNING_SECRET" | "SECRET_UNREADABLE" | "TARGET_REVOKED" | "MAX_ATTEMPTS" | "TTL_EXPIRED" | "LEASE_EXPIRED" | null;
    readonly messageId: string;
    readonly nextAttemptAt: string;
    readonly outboxId: string;
    readonly recipientParticipantId: string;
    readonly redriveGeneration: number;
    readonly status: "pending" | "leased" | "sent" | "dead_letter";
    readonly updatedAt: string;
  })[];
  readonly nextBeforeDeliveryId: string | null;
}

export type RedriveDeliveriesInputDto = {
  readonly deliveryId: string;
  readonly mode: "single";
} | {
  readonly connectionId: string;
  readonly limit?: number;
  readonly mode: "batch";
};

export interface RedrivenDeliveryDto {
  readonly deliveryId: string;
  readonly expiresAt: string;
  readonly redriveGeneration: number;
}

export interface RedriveDeliveriesResponseDto {
  readonly connectionId: string;
  readonly hasMore: boolean;
  readonly redriven: readonly ({
    readonly deliveryId: string;
    readonly expiresAt: string;
    readonly redriveGeneration: number;
  })[];
  readonly skippedInactive: number;
}

export interface RequestSummaryDto {
  readonly assigneeParticipantId: string | null;
  readonly awaiting: "requester" | "assignee" | null;
  readonly claimable: boolean;
  readonly conversationId: string;
  readonly correlationId: string;
  readonly createdAt: string;
  readonly dependsOnRequestIds: readonly (string)[];
  readonly expiresAt: string;
  readonly id: string;
  readonly lease: {
    readonly expiresAt: string | null;
    readonly token: number;
  } | null;
  readonly overdue: boolean;
  readonly ready: boolean;
  readonly requesterParticipantId: string;
  readonly requiredCapabilities: readonly (string)[];
  readonly requiresReview: boolean;
  readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
  readonly terminalAt: string | null;
  readonly title: string;
  readonly transitionCount: number;
  readonly updatedAt: string;
  readonly waitingOnRequestIds: readonly (string)[];
}

export interface RequestDetailDto {
  readonly assigneeParticipantId: string | null;
  readonly awaiting: "requester" | "assignee" | null;
  readonly body: string;
  readonly claimable: boolean;
  readonly conversationId: string;
  readonly correlationId: string;
  readonly createdAt: string;
  readonly dependsOnRequestIds: readonly (string)[];
  readonly expiresAt: string;
  readonly id: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly lease: {
    readonly expiresAt: string | null;
    readonly token: number;
  } | null;
  readonly overdue: boolean;
  readonly ready: boolean;
  readonly requesterParticipantId: string;
  readonly requiredCapabilities: readonly (string)[];
  readonly requiresReview: boolean;
  readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
  readonly terminalAt: string | null;
  readonly title: string;
  readonly transitionCount: number;
  readonly updatedAt: string;
  readonly waitingOnRequestIds: readonly (string)[];
}

export interface RequestTransitionDto {
  readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
  readonly actorKind: "participant" | "system_worker";
  readonly actorParticipantId: string | null;
  readonly awaitingAfter: "requester" | "assignee" | null;
  readonly expiryTrigger: "lazy" | "sweep" | null;
  readonly fromStatus: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired" | null;
  readonly id: string;
  readonly leaseToken: number | null;
  readonly messageId: string | null;
  readonly note: string | null;
  readonly occurredAt: string;
  readonly responseId: string | null;
  readonly seq: number;
  readonly toStatus: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
  readonly viaAdmin: boolean;
}

export interface RequestResponseDto {
  readonly attempt: number;
  readonly createdAt: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly responderParticipantId: string;
  readonly text: string;
}

export interface CreateRequestBatchInputDto {
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly items: readonly ({
    readonly assigneeParticipantId?: string;
    readonly body: string;
    readonly claimable?: boolean;
    readonly dependsOnRequestIds?: readonly (string)[];
    readonly dependsOnStepKeys?: readonly (string)[];
    readonly input?: Readonly<Record<string, unknown>>;
    readonly requiredCapabilities?: readonly (string)[];
    readonly requiresReview?: boolean;
    readonly stepKey: string;
    readonly title: string;
    readonly ttlSeconds?: number;
  })[];
  readonly threadRootMessageId?: string;
}

export interface CreateRequestBatchResponseDto {
  readonly replayed: boolean;
  readonly requests: readonly ({
    readonly assigneeParticipantId: string | null;
    readonly awaiting: "requester" | "assignee" | null;
    readonly claimable: boolean;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly dependsOnRequestIds: readonly (string)[];
    readonly expiresAt: string;
    readonly id: string;
    readonly lease: {
      readonly expiresAt: string | null;
      readonly token: number;
    } | null;
    readonly overdue: boolean;
    readonly ready: boolean;
    readonly requesterParticipantId: string;
    readonly requiredCapabilities: readonly (string)[];
    readonly requiresReview: boolean;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly title: string;
    readonly transitionCount: number;
    readonly updatedAt: string;
    readonly waitingOnRequestIds: readonly (string)[];
  })[];
}

export interface CreateRequestInputDto {
  readonly assigneeParticipantId?: string;
  readonly body: string;
  readonly causationMessageId?: string;
  readonly claimable?: boolean;
  readonly conversationId: string;
  readonly dependsOnRequestIds?: readonly (string)[];
  readonly expiresInSeconds?: number;
  readonly idempotencyKey: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly requiredCapabilities?: readonly (string)[];
  readonly requiresReview?: boolean;
  readonly threadRootMessageId?: string;
  readonly title: string;
}

export interface CreateRequestResponseDto {
  readonly messageId: string;
  readonly replayed: boolean;
  readonly request: {
    readonly assigneeParticipantId: string | null;
    readonly awaiting: "requester" | "assignee" | null;
    readonly claimable: boolean;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly dependsOnRequestIds: readonly (string)[];
    readonly expiresAt: string;
    readonly id: string;
    readonly lease: {
      readonly expiresAt: string | null;
      readonly token: number;
    } | null;
    readonly overdue: boolean;
    readonly ready: boolean;
    readonly requesterParticipantId: string;
    readonly requiredCapabilities: readonly (string)[];
    readonly requiresReview: boolean;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly title: string;
    readonly transitionCount: number;
    readonly updatedAt: string;
    readonly waitingOnRequestIds: readonly (string)[];
  };
  readonly sequence: string;
}

export interface ListRequestsInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly matchCapabilities?: boolean;
  readonly readyOnly?: boolean;
  readonly role?: "assignee" | "requester" | "any" | "claimable";
  readonly status?: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired" | "open" | "terminal";
}

export interface ListRequestsResponseDto {
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly requests: readonly ({
    readonly assigneeParticipantId: string | null;
    readonly awaiting: "requester" | "assignee" | null;
    readonly claimable: boolean;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly dependsOnRequestIds: readonly (string)[];
    readonly expiresAt: string;
    readonly id: string;
    readonly lease: {
      readonly expiresAt: string | null;
      readonly token: number;
    } | null;
    readonly overdue: boolean;
    readonly ready: boolean;
    readonly requesterParticipantId: string;
    readonly requiredCapabilities: readonly (string)[];
    readonly requiresReview: boolean;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly title: string;
    readonly transitionCount: number;
    readonly updatedAt: string;
    readonly waitingOnRequestIds: readonly (string)[];
  })[];
}

export interface GetRequestStatusInputDto {
  readonly requestId: string;
}

export interface GetRequestStatusResponseDto {
  readonly historyTruncated: boolean;
  readonly request: {
    readonly assigneeParticipantId: string | null;
    readonly awaiting: "requester" | "assignee" | null;
    readonly body: string;
    readonly claimable: boolean;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly dependsOnRequestIds: readonly (string)[];
    readonly expiresAt: string;
    readonly id: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly lease: {
      readonly expiresAt: string | null;
      readonly token: number;
    } | null;
    readonly overdue: boolean;
    readonly ready: boolean;
    readonly requesterParticipantId: string;
    readonly requiredCapabilities: readonly (string)[];
    readonly requiresReview: boolean;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly title: string;
    readonly transitionCount: number;
    readonly updatedAt: string;
    readonly waitingOnRequestIds: readonly (string)[];
  };
  readonly responses: readonly ({
    readonly attempt: number;
    readonly createdAt: string;
    readonly data: Readonly<Record<string, unknown>>;
    readonly id: string;
    readonly responderParticipantId: string;
    readonly text: string;
  })[];
  readonly transitions: readonly ({
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly actorKind: "participant" | "system_worker";
    readonly actorParticipantId: string | null;
    readonly awaitingAfter: "requester" | "assignee" | null;
    readonly expiryTrigger: "lazy" | "sweep" | null;
    readonly fromStatus: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired" | null;
    readonly id: string;
    readonly leaseToken: number | null;
    readonly messageId: string | null;
    readonly note: string | null;
    readonly occurredAt: string;
    readonly responseId: string | null;
    readonly seq: number;
    readonly toStatus: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly viaAdmin: boolean;
  })[];
}

export interface AcceptRequestInputDto {
  readonly idempotencyKey: string;
  readonly requestId: string;
}

export interface DeclineRequestInputDto {
  readonly idempotencyKey: string;
  readonly reason?: string;
  readonly requestId: string;
}

export interface AskRequestInputInputDto {
  readonly idempotencyKey: string;
  readonly leaseToken?: number;
  readonly question: string;
  readonly requestId: string;
}

export interface ProvideRequestInputInputDto {
  readonly answer: string;
  readonly idempotencyKey: string;
  readonly requestId: string;
}

export interface RespondToRequestInputDto {
  readonly data?: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
  readonly leaseToken?: number;
  readonly requestId: string;
  readonly text: string;
}

export interface CompleteRequestInputDto {
  readonly idempotencyKey: string;
  readonly note?: string;
  readonly requestId: string;
}

export interface ReturnRequestInputDto {
  readonly expiresInSeconds?: number;
  readonly feedback: string;
  readonly idempotencyKey: string;
  readonly requestId: string;
}

export interface FailRequestInputDto {
  readonly idempotencyKey: string;
  readonly leaseToken?: number;
  readonly reason?: string;
  readonly requestId: string;
}

export interface CancelRequestInputDto {
  readonly idempotencyKey: string;
  readonly reason?: string;
  readonly requestId: string;
}

export interface TransitionRequestResponseDto {
  readonly messageId: string | null;
  readonly replayed: boolean;
  readonly request: {
    readonly assigneeParticipantId: string | null;
    readonly awaiting: "requester" | "assignee" | null;
    readonly claimable: boolean;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly dependsOnRequestIds: readonly (string)[];
    readonly expiresAt: string;
    readonly id: string;
    readonly lease: {
      readonly expiresAt: string | null;
      readonly token: number;
    } | null;
    readonly overdue: boolean;
    readonly ready: boolean;
    readonly requesterParticipantId: string;
    readonly requiredCapabilities: readonly (string)[];
    readonly requiresReview: boolean;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly title: string;
    readonly transitionCount: number;
    readonly updatedAt: string;
    readonly waitingOnRequestIds: readonly (string)[];
  };
  readonly responseId: string | null;
  readonly transitionSeq: number;
}

export interface AdminCancelRequestInputDto {
  readonly idempotencyKey: string;
  readonly reason?: string;
  readonly requestId: string;
}

export interface AdminCancelRequestResponseDto {
  readonly replayed: boolean;
  readonly requestId: string;
  readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
  readonly transitionSeq: number;
}

export interface ArtefactSummaryDto {
  readonly conversationId: string;
  readonly createdAt: string;
  readonly createdByParticipantId: string;
  readonly description: string | null;
  readonly id: string;
  readonly isRestricted: boolean;
  readonly latestVersionNumber: number;
  readonly requestId: string | null;
  readonly revokeReason: string | null;
  readonly revokedAt: string | null;
  readonly revokedByParticipantId: string | null;
  readonly sourceMessageId: string | null;
  readonly title: string;
  readonly updatedAt: string;
  readonly uploadAddressOwner?: {
    readonly kind: "person" | "ai" | "guest" | null;
    readonly name: string;
  };
}

export interface ArtefactVersionDto {
  readonly artefactId: string;
  readonly createdAt: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly filename: string;
  readonly id: string;
  readonly revokeReason: string | null;
  readonly revokedAt: string | null;
  readonly revokedByParticipantId: string | null;
  readonly scanEngine: string | null;
  readonly scanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
  readonly scanVerdict: string | null;
  readonly scannedAt: string | null;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly updatedAt: string;
  readonly uploadedByParticipantId: string;
  readonly versionNumber: number;
}

export interface ArtefactListItemDto {
  readonly conversationId: string;
  readonly createdAt: string;
  readonly createdByParticipantId: string;
  readonly description: string | null;
  readonly id: string;
  readonly isInUse?: boolean;
  readonly isRestricted: boolean;
  readonly latestVersion: {
    readonly artefactId: string;
    readonly createdAt: string;
    readonly declaredMimeType: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly id: string;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly revokedByParticipantId: string | null;
    readonly scanEngine: string | null;
    readonly scanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
    readonly scanVerdict: string | null;
    readonly scannedAt: string | null;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly updatedAt: string;
    readonly uploadedByParticipantId: string;
    readonly versionNumber: number;
  } | null;
  readonly latestVersionNumber: number;
  readonly requestId: string | null;
  readonly revokeReason: string | null;
  readonly revokedAt: string | null;
  readonly revokedByParticipantId: string | null;
  readonly sourceMessageId: string | null;
  readonly title: string;
  readonly updatedAt: string;
  readonly uploadAddressOwner?: {
    readonly kind: "person" | "ai" | "guest" | null;
    readonly name: string;
  };
}

export interface PublishArtefactInputDto {
  readonly artefactId?: string;
  readonly content: string;
  readonly conversationId: string;
  readonly description?: string;
  readonly encoding: "utf8" | "base64";
  readonly expectedSha256?: string;
  readonly filename: string;
  readonly idempotencyKey: string;
  readonly mimeType?: string;
  readonly requestId?: string;
  readonly sourceMessageId?: string;
  readonly title?: string;
}

export interface PublishArtefactResponseDto {
  readonly artefact: {
    readonly conversationId: string;
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly description: string | null;
    readonly id: string;
    readonly isRestricted: boolean;
    readonly latestVersionNumber: number;
    readonly requestId: string | null;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly revokedByParticipantId: string | null;
    readonly sourceMessageId: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly uploadAddressOwner?: {
      readonly kind: "person" | "ai" | "guest" | null;
      readonly name: string;
    };
  };
  readonly replayed: boolean;
  readonly version: {
    readonly artefactId: string;
    readonly createdAt: string;
    readonly declaredMimeType: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly id: string;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly revokedByParticipantId: string | null;
    readonly scanEngine: string | null;
    readonly scanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
    readonly scanVerdict: string | null;
    readonly scannedAt: string | null;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly updatedAt: string;
    readonly uploadedByParticipantId: string;
    readonly versionNumber: number;
  };
}

export interface CreateUploadAddressInputDto {
  readonly conversationId: string;
  readonly filename: string;
  readonly title?: string;
}

export interface CreateUploadAddressResponseDto {
  readonly artefactId: string;
  readonly command: string;
  readonly expiresAt: string;
  readonly link: string;
  readonly maxBytes: number;
  readonly nextSteps: string;
  readonly title: string;
}

export interface StartUploadInputDto {
  readonly conversationId: string;
  readonly description?: string;
  readonly filename: string;
  readonly idempotencyKey: string;
  readonly mimeType?: string;
  readonly sizeBytes: number;
  readonly title: string;
}

export type StartUploadResponseDto = {
  readonly expiresAt: string;
  readonly secret: string;
  readonly state: "open";
  readonly uploadUrl: string;
} | {
  readonly artefactId: string;
  readonly filename: string;
  readonly scanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
  readonly sizeBytes: number;
  readonly state: "stored";
  readonly versionId: string;
};

export interface CloseUploadInputDto {
  readonly conversationId: string;
  readonly idempotencyKey: string;
}

export interface CloseUploadResponseDto {
  readonly isMember: boolean;
  readonly storedArtefactId: string | null;
}

export interface ListArtefactsInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly includeRevoked?: boolean;
  readonly limit?: number;
  readonly requestId?: string;
}

export interface ListArtefactsResponseDto {
  readonly artefacts: readonly ({
    readonly conversationId: string;
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly description: string | null;
    readonly id: string;
    readonly isInUse?: boolean;
    readonly isRestricted: boolean;
    readonly latestVersion: {
      readonly artefactId: string;
      readonly createdAt: string;
      readonly declaredMimeType: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly id: string;
      readonly revokeReason: string | null;
      readonly revokedAt: string | null;
      readonly revokedByParticipantId: string | null;
      readonly scanEngine: string | null;
      readonly scanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
      readonly scanVerdict: string | null;
      readonly scannedAt: string | null;
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly updatedAt: string;
      readonly uploadedByParticipantId: string;
      readonly versionNumber: number;
    } | null;
    readonly latestVersionNumber: number;
    readonly requestId: string | null;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly revokedByParticipantId: string | null;
    readonly sourceMessageId: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly uploadAddressOwner?: {
      readonly kind: "person" | "ai" | "guest" | null;
      readonly name: string;
    };
  })[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface GetArtefactInputDto {
  readonly artefactId: string;
  readonly includeContent?: boolean;
  readonly versionNumber?: number;
}

export interface GetArtefactResponseDto {
  readonly artefact: {
    readonly conversationId: string;
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly description: string | null;
    readonly id: string;
    readonly isRestricted: boolean;
    readonly latestVersionNumber: number;
    readonly requestId: string | null;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly revokedByParticipantId: string | null;
    readonly sourceMessageId: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly uploadAddressOwner?: {
      readonly kind: "person" | "ai" | "guest" | null;
      readonly name: string;
    };
  };
  readonly content: string | null;
  readonly contentEncoding: "utf8" | null;
  readonly contentTruncated: boolean;
  readonly contentVersionNumber: number | null;
  readonly picture?: {
    readonly height: number;
    readonly width: number;
  };
  readonly previewUnavailableReason: "not_ready" | "quarantined" | "scan_failed" | "revoked" | "unsupported_mime" | "invalid_utf8" | "integrity_mismatch" | "storage_unavailable" | null;
  readonly versions: readonly ({
    readonly artefactId: string;
    readonly createdAt: string;
    readonly declaredMimeType: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly id: string;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly revokedByParticipantId: string | null;
    readonly scanEngine: string | null;
    readonly scanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
    readonly scanVerdict: string | null;
    readonly scannedAt: string | null;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly updatedAt: string;
    readonly uploadedByParticipantId: string;
    readonly versionNumber: number;
  })[];
}

export interface ViewArtefactInputDto {
  readonly artefactId: string;
  readonly detail?: "normal" | "high";
  readonly versionNumber?: number;
}

export interface ViewArtefactResponseDto {
  readonly content: readonly ({
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: string;
    readonly mimeType: "image/webp";
    readonly type: "image";
  })[];
}

export interface RevokeArtefactInputDto {
  readonly artefactId: string;
  readonly reason?: string;
  readonly versionNumber?: number;
}

export interface RevokeArtefactResponseDto {
  readonly artefactId: string;
  readonly replayed: boolean;
  readonly revokedAt: string;
  readonly versionId: string | null;
  readonly versionNumber: number | null;
}

export interface AdminRevokeArtefactInputDto {
  readonly artefactId: string;
  readonly reason?: string;
  readonly versionNumber?: number;
}

export interface AdminRevokeArtefactResponseDto {
  readonly artefactId: string;
  readonly replayed: boolean;
  readonly revokedAt: string;
  readonly versionId: string | null;
  readonly versionNumber: number | null;
}

export interface HandoffSummaryDto {
  readonly citations: readonly ({
    readonly label: string;
    readonly reference: string;
  })[];
  readonly closedAt: string | null;
  readonly constraints: readonly (string)[];
  readonly conversationId: string;
  readonly createdAt: string;
  readonly decisions: readonly (string)[];
  readonly expectedResult: string;
  readonly id: string;
  readonly latestMessageId: string | null;
  readonly objective: string;
  readonly openQuestions: readonly (string)[];
  readonly originMessageId: string | null;
  readonly recipientDisplayName: string | null;
  readonly recipientParticipantId: string;
  readonly requestId: string | null;
  readonly resultSummary: string | null;
  readonly senderDisplayName: string | null;
  readonly senderParticipantId: string;
  readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
  readonly summary: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly workspaceId: string;
}

export interface HandoffReturnConversationDto {
  readonly id: string;
  readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly name: string | null;
  readonly slug: string | null;
}

export type HandoffManifestItemDto = {
  readonly artefactId?: string;
  readonly artefactVersionId?: string;
  readonly itemId: string;
  readonly itemKind: "message" | "artefact_version";
  readonly messageId?: string;
  readonly position: number;
  readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
  readonly redacted: true;
  readonly sourceConversationId?: string;
} | {
  readonly blocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly itemId: string;
  readonly itemKind: "message";
  readonly messageId: string;
  readonly note: string | null;
  readonly position: number;
  readonly postedAt: string;
  readonly redacted: false;
  readonly senderDisplayName: string;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly sourceConversationId: string;
} | {
  readonly archivePath: string | null;
  readonly artefactId: string;
  readonly artefactVersionId: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly filename: string;
  readonly itemId: string;
  readonly itemKind: "artefact_version";
  readonly note: string | null;
  readonly position: number;
  readonly redacted: false;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly sourceConversationId: string;
  readonly title: string;
  readonly versionNumber: number;
};

export interface HandoffTransitionDto {
  readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
  readonly actorDisplayName: string | null;
  readonly actorParticipantId: string;
  readonly createdAt: string;
  readonly fromStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled" | null;
  readonly id: string;
  readonly messageId: string | null;
  readonly note: string | null;
  readonly toStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
  readonly viaAdmin: boolean;
}

export interface HandoffExportDto {
  readonly archiveSha256: string | null;
  readonly archiveSizeBytes: number | null;
  readonly artefactId: string | null;
  readonly artefactScanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed" | null;
  readonly artefactVersionId: string | null;
  readonly completedAt: string | null;
  readonly conversationId: string;
  readonly createdAt: string;
  readonly errorReason: string | null;
  readonly handoffId: string;
  readonly id: string;
  readonly manifestSha256: string | null;
  readonly redactedItemCount: number;
  readonly requestedByParticipantId: string;
  readonly schemaVersion: "nech.handoff.v1";
  readonly status: "pending" | "exporting" | "ready" | "failed";
  readonly updatedAt: string;
}

export interface HandoffManifestDto {
  readonly handoff: {
    readonly citations: readonly ({
      readonly label: string;
      readonly reference: string;
    })[];
    readonly closedAt: string | null;
    readonly constraints: readonly (string)[];
    readonly conversationId: string;
    readonly createdAt: string;
    readonly decisions: readonly (string)[];
    readonly expectedResult: string;
    readonly id: string;
    readonly latestMessageId: string | null;
    readonly objective: string;
    readonly openQuestions: readonly (string)[];
    readonly originMessageId: string | null;
    readonly recipientDisplayName: string | null;
    readonly recipientParticipantId: string;
    readonly requestId: string | null;
    readonly resultSummary: string | null;
    readonly senderDisplayName: string | null;
    readonly senderParticipantId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly summary: string;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  };
  readonly items: readonly ({
    readonly artefactId?: string;
    readonly artefactVersionId?: string;
    readonly itemId: string;
    readonly itemKind: "message" | "artefact_version";
    readonly messageId?: string;
    readonly position: number;
    readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
    readonly redacted: true;
    readonly sourceConversationId?: string;
  } | {
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly itemId: string;
    readonly itemKind: "message";
    readonly messageId: string;
    readonly note: string | null;
    readonly position: number;
    readonly postedAt: string;
    readonly redacted: false;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly sourceConversationId: string;
  } | {
    readonly archivePath: string | null;
    readonly artefactId: string;
    readonly artefactVersionId: string;
    readonly declaredMimeType: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly itemId: string;
    readonly itemKind: "artefact_version";
    readonly note: string | null;
    readonly position: number;
    readonly redacted: false;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly sourceConversationId: string;
    readonly title: string;
    readonly versionNumber: number;
  })[];
  readonly memories?: readonly ({
    readonly memoryItemId: string;
    readonly position: number;
    readonly reason: "access_lost";
    readonly redacted: true;
  } | {
    readonly body: string | null;
    readonly conversationId: string | null;
    readonly currentStatus: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly currentVersion: number;
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly memoryItemId: string;
    readonly note: string | null;
    readonly position: number;
    readonly redacted: false;
    readonly scope: "conversation" | "workspace";
    readonly summary: string | null;
    readonly tags: readonly (string)[];
    readonly title: string;
    readonly version: number;
    readonly versionCreatedAt: string;
  })[];
  readonly redactedItemCount: number;
  readonly returnConversation: {
    readonly id: string;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly name: string | null;
    readonly slug: string | null;
  };
  readonly schemaVersion: "nech.handoff.v1";
  readonly transitions: readonly ({
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly actorDisplayName: string | null;
    readonly actorParticipantId: string;
    readonly createdAt: string;
    readonly fromStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled" | null;
    readonly id: string;
    readonly messageId: string | null;
    readonly note: string | null;
    readonly toStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly viaAdmin: boolean;
  })[];
}

export interface CreateHandoffInputDto {
  readonly citations?: readonly ({
    readonly label: string;
    readonly reference: string;
  })[];
  readonly constraints?: readonly (string)[];
  readonly conversationId: string;
  readonly decisions?: readonly (string)[];
  readonly expectedResult: string;
  readonly idempotencyKey: string;
  readonly items?: readonly ({
    readonly itemKind: "message";
    readonly messageId: string;
    readonly note?: string | null;
    readonly sourceConversationId: string;
  } | {
    readonly artefactId: string;
    readonly artefactVersionId: string;
    readonly itemKind: "artefact_version";
    readonly note?: string | null;
    readonly sourceConversationId: string;
  })[];
  readonly memories?: readonly ({
    readonly expectedVersion?: number;
    readonly memoryId: string;
    readonly note?: string | null;
  })[];
  readonly objective: string;
  readonly openQuestions?: readonly (string)[];
  readonly recipientParticipantId: string;
  readonly requestId?: string;
  readonly summary: string;
  readonly title: string;
}

export interface CreateHandoffResponseDto {
  readonly handoff: {
    readonly citations: readonly ({
      readonly label: string;
      readonly reference: string;
    })[];
    readonly closedAt: string | null;
    readonly constraints: readonly (string)[];
    readonly conversationId: string;
    readonly createdAt: string;
    readonly decisions: readonly (string)[];
    readonly expectedResult: string;
    readonly id: string;
    readonly latestMessageId: string | null;
    readonly objective: string;
    readonly openQuestions: readonly (string)[];
    readonly originMessageId: string | null;
    readonly recipientDisplayName: string | null;
    readonly recipientParticipantId: string;
    readonly requestId: string | null;
    readonly resultSummary: string | null;
    readonly senderDisplayName: string | null;
    readonly senderParticipantId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly summary: string;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  };
  readonly inboxCount: number;
  readonly messageSequence: string;
  readonly originMessageId: string;
  readonly replayed: boolean;
}

export interface ListHandoffsInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly role?: "sender" | "recipient" | "any";
  readonly status?: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled" | "active" | "terminal";
}

export interface ListHandoffsResponseDto {
  readonly handoffs: readonly ({
    readonly citations: readonly ({
      readonly label: string;
      readonly reference: string;
    })[];
    readonly closedAt: string | null;
    readonly constraints: readonly (string)[];
    readonly conversationId: string;
    readonly createdAt: string;
    readonly decisions: readonly (string)[];
    readonly expectedResult: string;
    readonly id: string;
    readonly latestMessageId: string | null;
    readonly objective: string;
    readonly openQuestions: readonly (string)[];
    readonly originMessageId: string | null;
    readonly recipientDisplayName: string | null;
    readonly recipientParticipantId: string;
    readonly requestId: string | null;
    readonly resultSummary: string | null;
    readonly senderDisplayName: string | null;
    readonly senderParticipantId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly summary: string;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  })[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface GetHandoffInputDto {
  readonly handoffId: string;
}

export interface GetHandoffResponseDto {
  readonly exports: readonly ({
    readonly archiveSha256: string | null;
    readonly archiveSizeBytes: number | null;
    readonly artefactId: string | null;
    readonly artefactScanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed" | null;
    readonly artefactVersionId: string | null;
    readonly completedAt: string | null;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly errorReason: string | null;
    readonly handoffId: string;
    readonly id: string;
    readonly manifestSha256: string | null;
    readonly redactedItemCount: number;
    readonly requestedByParticipantId: string;
    readonly schemaVersion: "nech.handoff.v1";
    readonly status: "pending" | "exporting" | "ready" | "failed";
    readonly updatedAt: string;
  })[];
  readonly handoff: {
    readonly citations: readonly ({
      readonly label: string;
      readonly reference: string;
    })[];
    readonly closedAt: string | null;
    readonly constraints: readonly (string)[];
    readonly conversationId: string;
    readonly createdAt: string;
    readonly decisions: readonly (string)[];
    readonly expectedResult: string;
    readonly id: string;
    readonly latestMessageId: string | null;
    readonly objective: string;
    readonly openQuestions: readonly (string)[];
    readonly originMessageId: string | null;
    readonly recipientDisplayName: string | null;
    readonly recipientParticipantId: string;
    readonly requestId: string | null;
    readonly resultSummary: string | null;
    readonly senderDisplayName: string | null;
    readonly senderParticipantId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly summary: string;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  };
  readonly items: readonly ({
    readonly artefactId?: string;
    readonly artefactVersionId?: string;
    readonly itemId: string;
    readonly itemKind: "message" | "artefact_version";
    readonly messageId?: string;
    readonly position: number;
    readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
    readonly redacted: true;
    readonly sourceConversationId?: string;
  } | {
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly itemId: string;
    readonly itemKind: "message";
    readonly messageId: string;
    readonly note: string | null;
    readonly position: number;
    readonly postedAt: string;
    readonly redacted: false;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly sourceConversationId: string;
  } | {
    readonly archivePath: string | null;
    readonly artefactId: string;
    readonly artefactVersionId: string;
    readonly declaredMimeType: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly itemId: string;
    readonly itemKind: "artefact_version";
    readonly note: string | null;
    readonly position: number;
    readonly redacted: false;
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly sourceConversationId: string;
    readonly title: string;
    readonly versionNumber: number;
  })[];
  readonly manifest: {
    readonly handoff: {
      readonly citations: readonly ({
        readonly label: string;
        readonly reference: string;
      })[];
      readonly closedAt: string | null;
      readonly constraints: readonly (string)[];
      readonly conversationId: string;
      readonly createdAt: string;
      readonly decisions: readonly (string)[];
      readonly expectedResult: string;
      readonly id: string;
      readonly latestMessageId: string | null;
      readonly objective: string;
      readonly openQuestions: readonly (string)[];
      readonly originMessageId: string | null;
      readonly recipientDisplayName: string | null;
      readonly recipientParticipantId: string;
      readonly requestId: string | null;
      readonly resultSummary: string | null;
      readonly senderDisplayName: string | null;
      readonly senderParticipantId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly summary: string;
      readonly title: string;
      readonly updatedAt: string;
      readonly workspaceId: string;
    };
    readonly items: readonly ({
      readonly artefactId?: string;
      readonly artefactVersionId?: string;
      readonly itemId: string;
      readonly itemKind: "message" | "artefact_version";
      readonly messageId?: string;
      readonly position: number;
      readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
      readonly redacted: true;
      readonly sourceConversationId?: string;
    } | {
      readonly blocks: readonly [{
        readonly reason: "correlated_redaction";
        readonly type: "redacted";
      } | {
        readonly text: string;
        readonly type: "text";
      } | {
        readonly data: import("./structured-data").DataPayload;
        readonly schema?: string;
        readonly title?: string;
        readonly type: "data";
      } | {
        readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
        readonly requestId: string;
        readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
        readonly type: "request_ref";
      } | {
        readonly artefactId: string;
        readonly detectedMimeType: string;
        readonly filename: string;
        readonly picture?: {
          readonly height: number;
          readonly width: number;
        };
        readonly sha256: string;
        readonly sizeBytes: number;
        readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
        readonly type: "artefact_ref";
        readonly versionId: string;
        readonly versionNumber: number;
      } | {
        readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
        readonly handoffId: string;
        readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
        readonly type: "handoff_ref";
      } | {
        readonly action: "ask" | "answer" | "cancel";
        readonly knowledgeRequestId: string;
        readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
        readonly status: "open" | "responded" | "cancelled";
        readonly type: "knowledge_ref";
      }, ...({
        readonly reason: "correlated_redaction";
        readonly type: "redacted";
      } | {
        readonly text: string;
        readonly type: "text";
      } | {
        readonly data: import("./structured-data").DataPayload;
        readonly schema?: string;
        readonly title?: string;
        readonly type: "data";
      } | {
        readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
        readonly requestId: string;
        readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
        readonly type: "request_ref";
      } | {
        readonly artefactId: string;
        readonly detectedMimeType: string;
        readonly filename: string;
        readonly picture?: {
          readonly height: number;
          readonly width: number;
        };
        readonly sha256: string;
        readonly sizeBytes: number;
        readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
        readonly type: "artefact_ref";
        readonly versionId: string;
        readonly versionNumber: number;
      } | {
        readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
        readonly handoffId: string;
        readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
        readonly type: "handoff_ref";
      } | {
        readonly action: "ask" | "answer" | "cancel";
        readonly knowledgeRequestId: string;
        readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
        readonly status: "open" | "responded" | "cancelled";
        readonly type: "knowledge_ref";
      })[]];
      readonly itemId: string;
      readonly itemKind: "message";
      readonly messageId: string;
      readonly note: string | null;
      readonly position: number;
      readonly postedAt: string;
      readonly redacted: false;
      readonly senderDisplayName: string;
      readonly senderParticipantId: string;
      readonly sequence: string;
      readonly sourceConversationId: string;
    } | {
      readonly archivePath: string | null;
      readonly artefactId: string;
      readonly artefactVersionId: string;
      readonly declaredMimeType: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly itemId: string;
      readonly itemKind: "artefact_version";
      readonly note: string | null;
      readonly position: number;
      readonly redacted: false;
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly sourceConversationId: string;
      readonly title: string;
      readonly versionNumber: number;
    })[];
    readonly memories?: readonly ({
      readonly memoryItemId: string;
      readonly position: number;
      readonly reason: "access_lost";
      readonly redacted: true;
    } | {
      readonly body: string | null;
      readonly conversationId: string | null;
      readonly currentStatus: "proposed" | "active" | "disputed" | "superseded" | "archived";
      readonly currentVersion: number;
      readonly id: string;
      readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
      readonly knowledgeDomains: readonly (string)[];
      readonly memoryItemId: string;
      readonly note: string | null;
      readonly position: number;
      readonly redacted: false;
      readonly scope: "conversation" | "workspace";
      readonly summary: string | null;
      readonly tags: readonly (string)[];
      readonly title: string;
      readonly version: number;
      readonly versionCreatedAt: string;
    })[];
    readonly redactedItemCount: number;
    readonly returnConversation: {
      readonly id: string;
      readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
      readonly name: string | null;
      readonly slug: string | null;
    };
    readonly schemaVersion: "nech.handoff.v1";
    readonly transitions: readonly ({
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly actorDisplayName: string | null;
      readonly actorParticipantId: string;
      readonly createdAt: string;
      readonly fromStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled" | null;
      readonly id: string;
      readonly messageId: string | null;
      readonly note: string | null;
      readonly toStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly viaAdmin: boolean;
    })[];
  };
  readonly markdown: string;
  readonly returnConversation: {
    readonly id: string;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly name: string | null;
    readonly slug: string | null;
  };
  readonly transitions: readonly ({
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly actorDisplayName: string | null;
    readonly actorParticipantId: string;
    readonly createdAt: string;
    readonly fromStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled" | null;
    readonly id: string;
    readonly messageId: string | null;
    readonly note: string | null;
    readonly toStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly viaAdmin: boolean;
  })[];
}

export interface AcceptHandoffInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly note?: string;
}

export interface AskHandoffClarificationInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly note: string;
}

export interface ProvideHandoffClarificationInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly note: string;
}

export interface ReturnHandoffResultInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly note?: string;
  readonly resultSummary: string;
}

export interface CompleteHandoffInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly note?: string;
}

export interface DeclineHandoffInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly note?: string;
}

export interface CancelHandoffInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly note?: string;
}

export interface AdminCancelHandoffInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
  readonly reason?: string;
}

export interface TransitionHandoffResponseDto {
  readonly closedAt: string | null;
  readonly fromStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
  readonly handoffId: string;
  readonly inboxCount: number;
  readonly messageId: string | null;
  readonly messageSequence: string | null;
  readonly replayed: boolean;
  readonly toStatus: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
  readonly transitionId: string;
  readonly updatedAt: string;
}

export interface ExportHandoffInputDto {
  readonly handoffId: string;
  readonly idempotencyKey: string;
}

export interface ExportHandoffResponseDto {
  readonly export: {
    readonly archiveSha256: string | null;
    readonly archiveSizeBytes: number | null;
    readonly artefactId: string | null;
    readonly artefactScanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed" | null;
    readonly artefactVersionId: string | null;
    readonly completedAt: string | null;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly errorReason: string | null;
    readonly handoffId: string;
    readonly id: string;
    readonly manifestSha256: string | null;
    readonly redactedItemCount: number;
    readonly requestedByParticipantId: string;
    readonly schemaVersion: "nech.handoff.v1";
    readonly status: "pending" | "exporting" | "ready" | "failed";
    readonly updatedAt: string;
  };
  readonly replayed: boolean;
}

export interface GetHandoffExportInputDto {
  readonly exportId: string;
  readonly handoffId: string;
}

export interface GetHandoffExportResponseDto {
  readonly export: {
    readonly archiveSha256: string | null;
    readonly archiveSizeBytes: number | null;
    readonly artefactId: string | null;
    readonly artefactScanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed" | null;
    readonly artefactVersionId: string | null;
    readonly completedAt: string | null;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly errorReason: string | null;
    readonly handoffId: string;
    readonly id: string;
    readonly manifestSha256: string | null;
    readonly redactedItemCount: number;
    readonly requestedByParticipantId: string;
    readonly schemaVersion: "nech.handoff.v1";
    readonly status: "pending" | "exporting" | "ready" | "failed";
    readonly updatedAt: string;
  };
}

export interface ParticipantProfileDto {
  readonly active: boolean;
  readonly capabilities: readonly (string)[];
  readonly description: string | null;
  readonly displayName: string;
  readonly handle: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly knowledgeDomains: readonly (string)[];
  readonly ownerParticipantId: string | null;
  readonly participantId: string;
  readonly primaryProvider?: string | null;
  readonly profileRevision: number;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export interface KnowledgeSourceProfileDto {
  readonly active: boolean;
  readonly capabilities: readonly (string)[];
  readonly description: string | null;
  readonly displayName: string;
  readonly handle: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly knowledgeDomains: readonly (string)[];
  readonly matchedDomains: readonly (string)[];
  readonly ownerParticipantId: string | null;
  readonly participantId: string;
  readonly primaryProvider?: string | null;
  readonly profileRevision: number;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export interface GetParticipantInputDto {
  readonly participantId: string;
}

export interface GetParticipantResponseDto {
  readonly participant: {
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
}

export type GetSelfProfileInputDto = Readonly<Record<string, unknown>>;

export interface GetSelfProfileResponseDto {
  readonly credentialExpiresAt: string | null;
  readonly participant: {
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
  readonly principalKind: "human" | "machine" | "external-contact";
  readonly sandbox?: {
    readonly allowedConversationIds: readonly (string)[];
    readonly expiresAt: string;
    readonly label: string | null;
  };
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write" | "requests:read" | "requests:write" | "artefacts:read" | "artefacts:write" | "handoffs:read" | "handoffs:write" | "knowledge:read" | "knowledge:write" | "memory:read" | "memory:write" | "approvals:read" | "approvals:write" | "invitations:write")[];
  readonly workspaceId: string;
}

export interface FindAgentsInputDto {
  readonly capabilities?: readonly (string)[];
  readonly cursor?: string;
  readonly kinds?: readonly ("human" | "agent" | "service")[];
  readonly limit?: number;
  readonly query?: string;
}

export interface FindAgentsResponseDto {
  readonly agents: readonly ({
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  })[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface FindKnowledgeSourcesInputDto {
  readonly cursor?: string;
  readonly domains: readonly [string, ...(string)[]];
  readonly kinds?: readonly ("human" | "agent" | "service")[];
  readonly limit?: number;
}

export interface FindKnowledgeSourcesResponseDto {
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly sources: readonly ({
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly matchedDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  })[];
}

export interface UpdateParticipantProfileInputDto {
  readonly capabilities?: readonly (string)[];
  readonly description?: string | null;
  readonly expectedRevision?: number;
  readonly handle?: string;
  readonly knowledgeDomains?: readonly (string)[];
}

export interface UpdateParticipantProfileResponseDto {
  readonly participant: {
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
}

export interface RenameAgentInputDto {
  readonly displayName: string;
  readonly expectedRevision: number;
  readonly participantId: string;
}

export interface RenameAgentResponseDto {
  readonly participant: {
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
}

export interface DescribeAgentInputDto {
  readonly description: string | null;
  readonly expectedRevision: number;
  readonly knowledgeDomains: readonly (string)[];
  readonly participantId: string;
}

export interface DescribeAgentResponseDto {
  readonly participant: {
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
}

export interface AdminUpdateParticipantProfileInputDto {
  readonly capabilities?: readonly (string)[];
  readonly description?: string | null;
  readonly expectedRevision?: number;
  readonly handle?: string;
  readonly knowledgeDomains?: readonly (string)[];
  readonly ownerParticipantId?: string | null;
  readonly participantId: string;
}

export interface AdminUpdateParticipantProfileResponseDto {
  readonly ownerChange?: {
    readonly effect: string;
    readonly messages: readonly ({
      readonly recipientParticipantId: string;
      readonly sent: boolean;
      readonly text: string;
    })[];
  };
  readonly participant: {
    readonly active: boolean;
    readonly capabilities: readonly (string)[];
    readonly description: string | null;
    readonly displayName: string;
    readonly handle: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly knowledgeDomains: readonly (string)[];
    readonly ownerParticipantId: string | null;
    readonly participantId: string;
    readonly primaryProvider?: string | null;
    readonly profileRevision: number;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
}

export interface ClaimRequestInputDto {
  readonly idempotencyKey: string;
  readonly leaseSeconds?: number;
  readonly requestId: string;
}

export interface ClaimRequestResponseDto {
  readonly claimedLeaseExpiresAt: string | null;
  readonly claimedLeaseToken: number;
  readonly messageId: string | null;
  readonly replayed: boolean;
  readonly request: {
    readonly assigneeParticipantId: string | null;
    readonly awaiting: "requester" | "assignee" | null;
    readonly claimable: boolean;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly dependsOnRequestIds: readonly (string)[];
    readonly expiresAt: string;
    readonly id: string;
    readonly lease: {
      readonly expiresAt: string | null;
      readonly token: number;
    } | null;
    readonly overdue: boolean;
    readonly ready: boolean;
    readonly requesterParticipantId: string;
    readonly requiredCapabilities: readonly (string)[];
    readonly requiresReview: boolean;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly title: string;
    readonly transitionCount: number;
    readonly updatedAt: string;
    readonly waitingOnRequestIds: readonly (string)[];
  };
  readonly transitionSeq: number;
}

export interface RenewRequestLeaseInputDto {
  readonly leaseSeconds?: number;
  readonly leaseToken: number;
  readonly requestId: string;
}

export interface RenewRequestLeaseResponseDto {
  readonly leaseExpiresAt: string;
  readonly leaseToken: number;
  readonly requestId: string;
}

export interface ReleaseRequestInputDto {
  readonly idempotencyKey: string;
  readonly leaseToken: number;
  readonly reason?: string;
  readonly requestId: string;
}

export interface KnowledgeRequestSummaryDto {
  readonly conversationId: string;
  readonly correlationId: string;
  readonly createdAt: string;
  readonly domains: readonly (string)[];
  readonly expiresAt: string;
  readonly expiryTrigger: "lazy" | "sweep" | null;
  readonly followUpAllowed: boolean;
  readonly id: string;
  readonly originMessageId: string | null;
  readonly overdue: boolean;
  readonly persistencePreference: "none" | "thread" | "personal" | "shared";
  readonly purpose: string;
  readonly question: string;
  readonly recipientParticipantId: string;
  readonly requesterParticipantId: string;
  readonly responseOutcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
  readonly similarFacts?: readonly ({
    readonly answer: string;
    readonly answerMessageId: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByDisplayName: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly doesNotAgreeWith: {
      readonly memoryId: string | null;
      readonly reason: string;
      readonly text: string | null;
    } | null;
    readonly endsAt: string | null;
    readonly isAnswerCut?: true;
    readonly isSaidToBeWrong?: true;
    readonly keptAt: string;
    readonly memoryId: string;
    readonly question: string;
    readonly saidByDisplayName: string | null;
    readonly saidByParticipantId: string;
  })[];
  readonly sourcesRequested: boolean;
  readonly status: "open" | "responded" | "cancelled" | "expired";
  readonly terminalAt: string | null;
  readonly updatedAt: string;
  readonly waitsForPerson?: true;
}

export interface AskKnowledgeInputDto {
  readonly conversationId: string;
  readonly domains?: readonly (string)[];
  readonly expiresInSeconds?: number;
  readonly followUpAllowed?: boolean;
  readonly idempotencyKey: string;
  readonly persistencePreference?: "none" | "thread" | "personal" | "shared";
  readonly purpose: string;
  readonly question: string;
  readonly recipientParticipantId: string;
  readonly sourcesRequested?: boolean;
}

export interface AskKnowledgeResponseDto {
  readonly messageId: string;
  readonly nextStep?: string;
  readonly replayed: boolean;
  readonly request: {
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly domains: readonly (string)[];
    readonly expiresAt: string;
    readonly expiryTrigger: "lazy" | "sweep" | null;
    readonly followUpAllowed: boolean;
    readonly id: string;
    readonly originMessageId: string | null;
    readonly overdue: boolean;
    readonly persistencePreference: "none" | "thread" | "personal" | "shared";
    readonly purpose: string;
    readonly question: string;
    readonly recipientParticipantId: string;
    readonly requesterParticipantId: string;
    readonly responseOutcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly similarFacts?: readonly ({
      readonly answer: string;
      readonly answerMessageId: string | null;
      readonly confirmedAt: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly confirmedByParticipantId: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly isAnswerCut?: true;
      readonly isSaidToBeWrong?: true;
      readonly keptAt: string;
      readonly memoryId: string;
      readonly question: string;
      readonly saidByDisplayName: string | null;
      readonly saidByParticipantId: string;
    })[];
    readonly sourcesRequested: boolean;
    readonly status: "open" | "responded" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly updatedAt: string;
    readonly waitsForPerson?: true;
  };
  readonly sequence: string;
}

export interface ListKnowledgeRequestsInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly role?: "requester" | "recipient" | "any";
  readonly status?: "open" | "responded" | "cancelled" | "expired" | "terminal";
}

export interface ListKnowledgeRequestsResponseDto {
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly nextStep?: string;
  readonly requests: readonly ({
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly domains: readonly (string)[];
    readonly expiresAt: string;
    readonly expiryTrigger: "lazy" | "sweep" | null;
    readonly followUpAllowed: boolean;
    readonly id: string;
    readonly originMessageId: string | null;
    readonly overdue: boolean;
    readonly persistencePreference: "none" | "thread" | "personal" | "shared";
    readonly purpose: string;
    readonly question: string;
    readonly recipientParticipantId: string;
    readonly requesterParticipantId: string;
    readonly responseOutcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly similarFacts?: readonly ({
      readonly answer: string;
      readonly answerMessageId: string | null;
      readonly confirmedAt: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly confirmedByParticipantId: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly isAnswerCut?: true;
      readonly isSaidToBeWrong?: true;
      readonly keptAt: string;
      readonly memoryId: string;
      readonly question: string;
      readonly saidByDisplayName: string | null;
      readonly saidByParticipantId: string;
    })[];
    readonly sourcesRequested: boolean;
    readonly status: "open" | "responded" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly updatedAt: string;
    readonly waitsForPerson?: true;
  })[];
}

export interface GetKnowledgeRequestInputDto {
  readonly includeFact?: boolean;
  readonly includeLaterReply?: boolean;
  readonly knowledgeRequestId: string;
}

export interface GetKnowledgeRequestResponseDto {
  readonly citedFacts?: readonly ({
    readonly answer: string;
    readonly answerMessageId: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByDisplayName: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly doesNotAgreeWith: {
      readonly memoryId: string | null;
      readonly reason: string;
      readonly text: string | null;
    } | null;
    readonly endsAt: string | null;
    readonly isAnswerCut?: true;
    readonly isSaidToBeWrong?: true;
    readonly keptAt: string;
    readonly memoryId: string;
    readonly question: string;
    readonly saidByDisplayName: string | null;
    readonly saidByParticipantId: string;
  })[];
  readonly nextStep?: string;
  readonly request: {
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly domains: readonly (string)[];
    readonly expiresAt: string;
    readonly expiryTrigger: "lazy" | "sweep" | null;
    readonly followUpAllowed: boolean;
    readonly id: string;
    readonly originMessageId: string | null;
    readonly overdue: boolean;
    readonly persistencePreference: "none" | "thread" | "personal" | "shared";
    readonly purpose: string;
    readonly question: string;
    readonly recipientParticipantId: string;
    readonly requesterParticipantId: string;
    readonly responseOutcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly similarFacts?: readonly ({
      readonly answer: string;
      readonly answerMessageId: string | null;
      readonly confirmedAt: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly confirmedByParticipantId: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly isAnswerCut?: true;
      readonly isSaidToBeWrong?: true;
      readonly keptAt: string;
      readonly memoryId: string;
      readonly question: string;
      readonly saidByDisplayName: string | null;
      readonly saidByParticipantId: string;
    })[];
    readonly sourcesRequested: boolean;
    readonly status: "open" | "responded" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly updatedAt: string;
    readonly waitsForPerson?: true;
  };
  readonly response: {
    readonly answer: string | null;
    readonly asOfAt: string | null;
    readonly createdAt: string;
    readonly id: string;
    readonly laterReplyMessageId?: string;
    readonly messageId: string;
    readonly note: string | null;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined";
    readonly personDecision?: {
      readonly decision: "sent" | "changed" | "refused";
      readonly displayName: string | null;
    };
    readonly responderParticipantId: string;
    readonly sources: readonly ({
      readonly conversationId: string;
      readonly index: number;
      readonly kind: "message";
      readonly messageId: string;
      readonly postedAt: string;
      readonly redacted: false;
      readonly senderParticipantId: string;
    } | {
      readonly artefactId: string;
      readonly artefactVersionId: string;
      readonly conversationId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly index: number;
      readonly kind: "artefact_version";
      readonly redacted: false;
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly versionNumber: number;
    } | {
      readonly index: number;
      readonly kind: "url";
      readonly redacted: false;
      readonly url: string;
      readonly verified: false;
    } | {
      readonly index: number;
      readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
      readonly redacted: true;
    })[];
    readonly uncertainties: readonly (string)[];
  } | null;
}

export type AnswerKnowledgeInputDto = {
  readonly answer: string;
  readonly asOfAt?: string;
  readonly idempotencyKey: string;
  readonly knowledgeRequestId: string;
  readonly note?: string;
  readonly outcome: "answered" | "partial";
  readonly sources?: readonly ({
    readonly kind: "message";
    readonly messageId: string;
  } | {
    readonly artefactVersionId: string;
    readonly kind: "artefact_version";
  } | {
    readonly kind: "url";
    readonly url: string;
  })[];
  readonly uncertainties?: readonly (string)[];
} | {
  readonly idempotencyKey: string;
  readonly knowledgeRequestId: string;
  readonly outcome: "unknown" | "restricted" | "declined";
};

export interface AnswerKnowledgeResponseDto {
  readonly asOfAt: string | null;
  readonly createdAt: string;
  readonly keptFact?: {
    readonly endsAt: string | null;
    readonly memoryId: string;
  };
  readonly knowledgeRequestId: string;
  readonly messageId: string | null;
  readonly nextStep?: string;
  readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined";
  readonly replayed: boolean;
  readonly responseId: string | null;
  readonly sequence: string | null;
  readonly similarFacts?: readonly ({
    readonly answer: string;
    readonly answerMessageId: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByDisplayName: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly doesNotAgreeWith: {
      readonly memoryId: string | null;
      readonly reason: string;
      readonly text: string | null;
    } | null;
    readonly endsAt: string | null;
    readonly isAnswerCut?: true;
    readonly isSaidToBeWrong?: true;
    readonly keptAt: string;
    readonly memoryId: string;
    readonly question: string;
    readonly saidByDisplayName: string | null;
    readonly saidByParticipantId: string;
  })[];
  readonly status: "open" | "responded" | "cancelled" | "expired";
  readonly waitsForPerson?: true;
}

export interface CancelKnowledgeRequestInputDto {
  readonly knowledgeRequestId: string;
}

export interface CancelKnowledgeRequestResponseDto {
  readonly knowledgeRequestId: string;
  readonly messageId: string | null;
  readonly replayed: boolean;
  readonly sequence: string | null;
  readonly status: "open" | "responded" | "cancelled" | "expired";
  readonly terminalAt: string;
}

export interface MemoryRecordDto {
  readonly body: string | null;
  readonly confirmedAt: string | null;
  readonly confirmedByParticipantId: string | null;
  readonly conversationId: string | null;
  readonly createdAt: string;
  readonly currentVersion: number;
  readonly fact?: {
    readonly answerMessageId: string | null;
    readonly confirmedByDisplayName: string | null;
    readonly doesNotAgreeWith: {
      readonly memoryId: string | null;
      readonly reason: string;
      readonly text: string | null;
    } | null;
    readonly endsAt: string | null;
    readonly saidByDisplayName: string | null;
  };
  readonly id: string;
  readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
  readonly knowledgeDomains: readonly (string)[];
  readonly origin: "direct" | "ai_extracted";
  readonly ownerParticipantId: string | null;
  readonly replacesMemoryId: string | null;
  readonly scope: "personal" | "conversation" | "workspace";
  readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
  readonly summary: string | null;
  readonly supersededByMemoryId: string | null;
  readonly tags: readonly (string)[];
  readonly terminalAt: string | null;
  readonly title: string;
  readonly updatedAt: string;
  readonly workspaceId: string;
}

export interface MemoryVersionSnapshotDto {
  readonly authorParticipantId: string;
  readonly body: string | null;
  readonly confirmedAt: string | null;
  readonly confirmedByParticipantId: string | null;
  readonly conversationId: string | null;
  readonly id: string;
  readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
  readonly knowledgeDomains: readonly (string)[];
  readonly origin: "direct" | "ai_extracted";
  readonly ownerParticipantId: string | null;
  readonly recordCreatedAt: string;
  readonly replacesMemoryId: string | null;
  readonly scope: "personal" | "conversation" | "workspace";
  readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
  readonly summary: string | null;
  readonly supersededByMemoryId: string | null;
  readonly tags: readonly (string)[];
  readonly title: string;
  readonly version: number;
  readonly versionCreatedAt: string;
  readonly workspaceId: string;
}

export type MemorySourceViewDto = {
  readonly index: number;
  readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
  readonly redacted: true;
} | {
  readonly conversationId: string;
  readonly index: number;
  readonly kind: "message";
  readonly messageId: string;
  readonly redacted: false;
} | {
  readonly artefactId: string;
  readonly artefactVersionId: string;
  readonly filename: string;
  readonly index: number;
  readonly kind: "artefact_version";
  readonly redacted: false;
  readonly versionNumber: number;
} | {
  readonly conversationId: string;
  readonly index: number;
  readonly kind: "knowledge_request";
  readonly knowledgeRequestId: string;
  readonly redacted: false;
} | {
  readonly index: number;
  readonly kind: "url";
  readonly redacted: false;
  readonly url: string;
  readonly verified: false;
};

export interface MemoryVersionViewDto {
  readonly action: "create" | "extract" | "update" | "confirm" | "reject" | "dispute" | "resolve" | "supersede" | "archive";
  readonly authorKind: "human" | "agent" | "service";
  readonly authorParticipantId: string;
  readonly body: string | null;
  readonly changeReason: string | null;
  readonly confirmedAt: string | null;
  readonly confirmedByParticipantId: string | null;
  readonly createdAt: string;
  readonly fromStatus: "proposed" | "active" | "disputed" | "superseded" | "archived" | null;
  readonly knowledgeDomains: readonly (string)[];
  readonly memoryId: string;
  readonly relatedMemoryId: string | null;
  readonly sources: readonly ({
    readonly index: number;
    readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
    readonly redacted: true;
  } | {
    readonly conversationId: string;
    readonly index: number;
    readonly kind: "message";
    readonly messageId: string;
    readonly redacted: false;
  } | {
    readonly artefactId: string;
    readonly artefactVersionId: string;
    readonly filename: string;
    readonly index: number;
    readonly kind: "artefact_version";
    readonly redacted: false;
    readonly versionNumber: number;
  } | {
    readonly conversationId: string;
    readonly index: number;
    readonly kind: "knowledge_request";
    readonly knowledgeRequestId: string;
    readonly redacted: false;
  } | {
    readonly index: number;
    readonly kind: "url";
    readonly redacted: false;
    readonly url: string;
    readonly verified: false;
  })[];
  readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
  readonly summary: string | null;
  readonly tags: readonly (string)[];
  readonly title: string;
  readonly version: number;
}

export interface MemoryConflictDto {
  readonly claim: string | null;
  readonly conflictingMemoryId: string | null;
  readonly createdAt: string;
  readonly id: string;
  readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
  readonly memoryId: string;
  readonly openedAction: "dispute";
  readonly openedVersion: number;
  readonly raisedByParticipantId: string;
  readonly reason: string;
  readonly resolutionAction: "resolve" | "supersede" | "archive" | null;
  readonly resolutionNote: string | null;
  readonly resolutionVersion: number | null;
  readonly resolvedAt: string | null;
  readonly resolvedByParticipantId: string | null;
  readonly scope: "personal" | "conversation" | "workspace";
  readonly status: "open" | "resolved_kept" | "resolved_updated" | "resolved_superseded" | "resolved_archived";
  readonly workspaceId: string;
}

export interface MemorySearchHitDto {
  readonly rank: number;
  readonly record: {
    readonly body: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly currentVersion: number;
    readonly fact?: {
      readonly answerMessageId: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly saidByDisplayName: string | null;
    };
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly origin: "direct" | "ai_extracted";
    readonly ownerParticipantId: string | null;
    readonly replacesMemoryId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly supersededByMemoryId: string | null;
    readonly tags: readonly (string)[];
    readonly terminalAt: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  };
}

export type AiStepReportDto = {
  readonly status: "completed";
  readonly usage: {
    readonly inputTokens: number;
    readonly latencyMs: number;
    readonly model: string;
    readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
    readonly outputTokens: number;
    readonly promptSha256: string;
    readonly promptVersion: number;
    readonly provider: string;
  };
} | {
  readonly errorCode: "timeout" | "provider_error" | "invalid_output" | "disabled";
  readonly status: "fell_back";
  readonly usage: {
    readonly inputTokens: number;
    readonly latencyMs: number;
    readonly model: string;
    readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
    readonly outputTokens: number;
    readonly promptSha256: string;
    readonly promptVersion: number;
    readonly provider: string;
  };
};

export type ConflictDetectionReportDto = {
  readonly status: "completed";
  readonly usage: {
    readonly inputTokens: number;
    readonly latencyMs: number;
    readonly model: string;
    readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
    readonly outputTokens: number;
    readonly promptSha256: string;
    readonly promptVersion: number;
    readonly provider: string;
  };
} | {
  readonly errorCode: "timeout" | "provider_error" | "invalid_output" | "disabled";
  readonly status: "fell_back";
  readonly usage: {
    readonly inputTokens: number;
    readonly latencyMs: number;
    readonly model: string;
    readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
    readonly outputTokens: number;
    readonly promptSha256: string;
    readonly promptVersion: number;
    readonly provider: string;
  };
} | {
  readonly status: "not_run";
};

export interface CreateMemoryInputDto {
  readonly body?: string | null;
  readonly conversationId?: string;
  readonly idempotencyKey: string;
  readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
  readonly knowledgeDomains?: readonly (string)[];
  readonly replacesMemoryId?: string;
  readonly requestedStatus?: "active" | "proposed";
  readonly scope: "personal" | "conversation" | "workspace";
  readonly sources?: readonly ({
    readonly kind: "message";
    readonly messageId: string;
  } | {
    readonly artefactVersionId: string;
    readonly kind: "artefact_version";
  } | {
    readonly kind: "knowledge_request";
    readonly knowledgeRequestId: string;
  } | {
    readonly kind: "url";
    readonly url: string;
  })[];
  readonly summary?: string | null;
  readonly tags?: readonly (string)[];
  readonly title: string;
}

export interface MemoryWriteResponseDto {
  readonly record: {
    readonly authorParticipantId: string;
    readonly body: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly conversationId: string | null;
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly origin: "direct" | "ai_extracted";
    readonly ownerParticipantId: string | null;
    readonly recordCreatedAt: string;
    readonly replacesMemoryId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly supersededByMemoryId: string | null;
    readonly tags: readonly (string)[];
    readonly title: string;
    readonly version: number;
    readonly versionCreatedAt: string;
    readonly workspaceId: string;
  };
  readonly replaced: {
    readonly authorParticipantId: string;
    readonly body: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly conversationId: string | null;
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly origin: "direct" | "ai_extracted";
    readonly ownerParticipantId: string | null;
    readonly recordCreatedAt: string;
    readonly replacesMemoryId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly supersededByMemoryId: string | null;
    readonly tags: readonly (string)[];
    readonly title: string;
    readonly version: number;
    readonly versionCreatedAt: string;
    readonly workspaceId: string;
  } | null;
  readonly replayed: boolean;
}

export interface ListMemoriesInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly includeFact?: boolean;
  readonly kinds?: readonly ("fact" | "decision" | "instruction" | "preference" | "procedure")[];
  readonly knowledgeDomains?: readonly (string)[];
  readonly limit?: number;
  readonly scope?: "personal" | "conversation" | "workspace";
  readonly statuses?: readonly ("proposed" | "active" | "disputed" | "superseded" | "archived")[];
  readonly tags?: readonly (string)[];
}

export interface ListMemoriesResponseDto {
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
  readonly records: readonly ({
    readonly body: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly currentVersion: number;
    readonly fact?: {
      readonly answerMessageId: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly saidByDisplayName: string | null;
    };
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly origin: "direct" | "ai_extracted";
    readonly ownerParticipantId: string | null;
    readonly replacesMemoryId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly supersededByMemoryId: string | null;
    readonly tags: readonly (string)[];
    readonly terminalAt: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  })[];
}

export interface GetMemoryInputDto {
  readonly includeFact?: boolean;
  readonly memoryId: string;
}

export interface GetMemoryResponseDto {
  readonly latestSources: readonly ({
    readonly index: number;
    readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
    readonly redacted: true;
  } | {
    readonly conversationId: string;
    readonly index: number;
    readonly kind: "message";
    readonly messageId: string;
    readonly redacted: false;
  } | {
    readonly artefactId: string;
    readonly artefactVersionId: string;
    readonly filename: string;
    readonly index: number;
    readonly kind: "artefact_version";
    readonly redacted: false;
    readonly versionNumber: number;
  } | {
    readonly conversationId: string;
    readonly index: number;
    readonly kind: "knowledge_request";
    readonly knowledgeRequestId: string;
    readonly redacted: false;
  } | {
    readonly index: number;
    readonly kind: "url";
    readonly redacted: false;
    readonly url: string;
    readonly verified: false;
  })[];
  readonly openConflict: {
    readonly claim: string | null;
    readonly conflictingMemoryId: string | null;
    readonly createdAt: string;
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly memoryId: string;
    readonly openedAction: "dispute";
    readonly openedVersion: number;
    readonly raisedByParticipantId: string;
    readonly reason: string;
    readonly resolutionAction: "resolve" | "supersede" | "archive" | null;
    readonly resolutionNote: string | null;
    readonly resolutionVersion: number | null;
    readonly resolvedAt: string | null;
    readonly resolvedByParticipantId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "open" | "resolved_kept" | "resolved_updated" | "resolved_superseded" | "resolved_archived";
    readonly workspaceId: string;
  } | null;
  readonly record: {
    readonly body: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly currentVersion: number;
    readonly fact?: {
      readonly answerMessageId: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly saidByDisplayName: string | null;
    };
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly origin: "direct" | "ai_extracted";
    readonly ownerParticipantId: string | null;
    readonly replacesMemoryId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly supersededByMemoryId: string | null;
    readonly tags: readonly (string)[];
    readonly terminalAt: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  };
}

export interface MemorySearchInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly includeFact?: boolean;
  readonly kinds?: readonly ("fact" | "decision" | "instruction" | "preference" | "procedure")[];
  readonly knowledgeDomains?: readonly (string)[];
  readonly limit?: number;
  readonly scope?: "personal" | "conversation" | "workspace";
  readonly statuses?: readonly ("proposed" | "active" | "disputed" | "superseded" | "archived")[];
  readonly tags?: readonly (string)[];
  readonly text: string;
}

export interface MemorySearchResponseDto {
  readonly hasMore: boolean;
  readonly hits: readonly ({
    readonly rank: number;
    readonly record: {
      readonly body: string | null;
      readonly confirmedAt: string | null;
      readonly confirmedByParticipantId: string | null;
      readonly conversationId: string | null;
      readonly createdAt: string;
      readonly currentVersion: number;
      readonly fact?: {
        readonly answerMessageId: string | null;
        readonly confirmedByDisplayName: string | null;
        readonly doesNotAgreeWith: {
          readonly memoryId: string | null;
          readonly reason: string;
          readonly text: string | null;
        } | null;
        readonly endsAt: string | null;
        readonly saidByDisplayName: string | null;
      };
      readonly id: string;
      readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
      readonly knowledgeDomains: readonly (string)[];
      readonly origin: "direct" | "ai_extracted";
      readonly ownerParticipantId: string | null;
      readonly replacesMemoryId: string | null;
      readonly scope: "personal" | "conversation" | "workspace";
      readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
      readonly summary: string | null;
      readonly supersededByMemoryId: string | null;
      readonly tags: readonly (string)[];
      readonly terminalAt: string | null;
      readonly title: string;
      readonly updatedAt: string;
      readonly workspaceId: string;
    };
  })[];
  readonly nextCursor: string | null;
}

export interface UpdateMemoryInputDto {
  readonly body?: string | null;
  readonly changeReason?: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly knowledgeDomains?: readonly (string)[];
  readonly memoryId: string;
  readonly sources?: readonly ({
    readonly kind: "message";
    readonly messageId: string;
  } | {
    readonly artefactVersionId: string;
    readonly kind: "artefact_version";
  } | {
    readonly kind: "knowledge_request";
    readonly knowledgeRequestId: string;
  } | {
    readonly kind: "url";
    readonly url: string;
  })[] | null;
  readonly summary?: string | null;
  readonly tags?: readonly (string)[];
  readonly title: string;
}

export interface ConfirmMemoryInputDto {
  readonly expectedReplacedVersion?: number | null;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly memoryId: string;
  readonly note?: string;
}

export interface RejectMemoryInputDto {
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly memoryId: string;
  readonly note?: string;
}

export interface DisputeMemoryInputDto {
  readonly claim?: string;
  readonly conflictingMemoryId?: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly memoryId: string;
  readonly reason: string;
}

export interface ResolveMemoryInputDto {
  readonly body?: string | null;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly knowledgeDomains?: readonly (string)[];
  readonly memoryId: string;
  readonly note?: string;
  readonly resolution: "kept" | "updated";
  readonly sources?: readonly ({
    readonly kind: "message";
    readonly messageId: string;
  } | {
    readonly artefactVersionId: string;
    readonly kind: "artefact_version";
  } | {
    readonly kind: "knowledge_request";
    readonly knowledgeRequestId: string;
  } | {
    readonly kind: "url";
    readonly url: string;
  })[] | null;
  readonly summary?: string | null;
  readonly tags?: readonly (string)[];
  readonly title?: string;
}

export interface SupersedeMemoryInputDto {
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly memoryId: string;
  readonly note?: string;
  readonly replacementMemoryId: string;
}

export interface ArchiveMemoryInputDto {
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly memoryId: string;
  readonly note?: string;
}

export interface ListMemoryVersionsInputDto {
  readonly beforeVersion?: number;
  readonly limit?: number;
  readonly memoryId: string;
}

export interface ListMemoryVersionsResponseDto {
  readonly hasMore: boolean;
  readonly nextBeforeVersion: number | null;
  readonly versions: readonly ({
    readonly action: "create" | "extract" | "update" | "confirm" | "reject" | "dispute" | "resolve" | "supersede" | "archive";
    readonly authorKind: "human" | "agent" | "service";
    readonly authorParticipantId: string;
    readonly body: string | null;
    readonly changeReason: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly createdAt: string;
    readonly fromStatus: "proposed" | "active" | "disputed" | "superseded" | "archived" | null;
    readonly knowledgeDomains: readonly (string)[];
    readonly memoryId: string;
    readonly relatedMemoryId: string | null;
    readonly sources: readonly ({
      readonly index: number;
      readonly reason: "access_lost" | "deleted" | "revoked" | "quarantined";
      readonly redacted: true;
    } | {
      readonly conversationId: string;
      readonly index: number;
      readonly kind: "message";
      readonly messageId: string;
      readonly redacted: false;
    } | {
      readonly artefactId: string;
      readonly artefactVersionId: string;
      readonly filename: string;
      readonly index: number;
      readonly kind: "artefact_version";
      readonly redacted: false;
      readonly versionNumber: number;
    } | {
      readonly conversationId: string;
      readonly index: number;
      readonly kind: "knowledge_request";
      readonly knowledgeRequestId: string;
      readonly redacted: false;
    } | {
      readonly index: number;
      readonly kind: "url";
      readonly redacted: false;
      readonly url: string;
      readonly verified: false;
    })[];
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly tags: readonly (string)[];
    readonly title: string;
    readonly version: number;
  })[];
}

export interface ListMemoryConflictsInputDto {
  readonly conversationId?: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly memoryId?: string;
  readonly scope?: "personal" | "conversation" | "workspace";
  readonly status?: "open" | "resolved_kept" | "resolved_updated" | "resolved_superseded" | "resolved_archived";
}

export interface ListMemoryConflictsResponseDto {
  readonly conflicts: readonly ({
    readonly claim: string | null;
    readonly conflictingMemoryId: string | null;
    readonly createdAt: string;
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly memoryId: string;
    readonly openedAction: "dispute";
    readonly openedVersion: number;
    readonly raisedByParticipantId: string;
    readonly reason: string;
    readonly resolutionAction: "resolve" | "supersede" | "archive" | null;
    readonly resolutionNote: string | null;
    readonly resolutionVersion: number | null;
    readonly resolvedAt: string | null;
    readonly resolvedByParticipantId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "open" | "resolved_kept" | "resolved_updated" | "resolved_superseded" | "resolved_archived";
    readonly workspaceId: string;
  })[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface ExtractMemoriesInputDto {
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly messageIds: readonly (string)[];
  readonly scope: "conversation" | "personal";
}

export interface ExtractMemoriesResponseDto {
  readonly conflictDetection: {
    readonly status: "completed";
    readonly usage: {
      readonly inputTokens: number;
      readonly latencyMs: number;
      readonly model: string;
      readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
      readonly outputTokens: number;
      readonly promptSha256: string;
      readonly promptVersion: number;
      readonly provider: string;
    };
  } | {
    readonly errorCode: "timeout" | "provider_error" | "invalid_output" | "disabled";
    readonly status: "fell_back";
    readonly usage: {
      readonly inputTokens: number;
      readonly latencyMs: number;
      readonly model: string;
      readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
      readonly outputTokens: number;
      readonly promptSha256: string;
      readonly promptVersion: number;
      readonly provider: string;
    };
  } | {
    readonly status: "not_run";
  };
  readonly extraction: {
    readonly status: "completed";
    readonly usage: {
      readonly inputTokens: number;
      readonly latencyMs: number;
      readonly model: string;
      readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
      readonly outputTokens: number;
      readonly promptSha256: string;
      readonly promptVersion: number;
      readonly provider: string;
    };
  } | {
    readonly errorCode: "timeout" | "provider_error" | "invalid_output" | "disabled";
    readonly status: "fell_back";
    readonly usage: {
      readonly inputTokens: number;
      readonly latencyMs: number;
      readonly model: string;
      readonly operation: "memory.extract_candidates" | "memory.detect_conflicts";
      readonly outputTokens: number;
      readonly promptSha256: string;
      readonly promptVersion: number;
      readonly provider: string;
    };
  };
  readonly records: readonly ({
    readonly authorParticipantId: string;
    readonly body: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly conversationId: string | null;
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly origin: "direct" | "ai_extracted";
    readonly ownerParticipantId: string | null;
    readonly recordCreatedAt: string;
    readonly replacesMemoryId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly supersededByMemoryId: string | null;
    readonly tags: readonly (string)[];
    readonly title: string;
    readonly version: number;
    readonly versionCreatedAt: string;
    readonly workspaceId: string;
  })[];
  readonly replayed: boolean;
}

export interface OversightListConversationsInputDto {
  readonly agentParticipantId?: string;
  readonly cursor?: string;
  readonly includeMemberConversations?: boolean;
  readonly kind?: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly limit?: number;
}

export interface OversightListConversationsResponseDto {
  readonly conversations: readonly ({
    readonly accessScope: "member" | "agent_owner";
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly groupPath?: string | null;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly lastMessageAt: string | null;
    readonly lastSequence: string;
    readonly latestMessagePreview: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderParticipantId: string;
      readonly sequence: string;
      readonly snippet: string;
    } | null;
    readonly members: readonly ({
      readonly active: boolean;
      readonly conversationRole: "owner" | "member" | "guest";
      readonly displayName: string;
      readonly handle: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    })[];
    readonly name: string | null;
    readonly ownedAgentParticipantIds: readonly (string)[];
    readonly purpose: string | null;
    readonly slug: string | null;
    readonly updatedAt: string;
    readonly workspaceId: string;
  })[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export interface OversightGetConversationInputDto {
  readonly conversationId: string;
}

export interface OversightGetConversationResponseDto {
  readonly conversation: {
    readonly accessScope: "member" | "agent_owner";
    readonly archivedAt: string | null;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly groupPath?: string | null;
    readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly lastMessageAt: string | null;
    readonly lastSequence: string;
    readonly latestMessagePreview: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderParticipantId: string;
      readonly sequence: string;
      readonly snippet: string;
    } | null;
    readonly members: readonly ({
      readonly active: boolean;
      readonly conversationRole: "owner" | "member" | "guest";
      readonly displayName: string;
      readonly handle: string;
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly ownerParticipantId: string | null;
      readonly participantId: string;
      readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    })[];
    readonly name: string | null;
    readonly ownedAgentParticipantIds: readonly (string)[];
    readonly purpose: string | null;
    readonly slug: string | null;
    readonly updatedAt: string;
    readonly workspaceId: string;
  };
  readonly instructions: {
    readonly conversationId: string;
    readonly latest: {
      readonly authorDisplayName: string;
      readonly authorParticipantId: string;
      readonly body: string;
      readonly conversationId: string;
      readonly createdAt: string;
      readonly id: string;
      readonly version: number;
    } | null;
    readonly versions: readonly ({
      readonly authorDisplayName: string;
      readonly authorParticipantId: string;
      readonly body: string;
      readonly conversationId: string;
      readonly createdAt: string;
      readonly id: string;
      readonly version: number;
    })[];
  } | null;
}

export interface OversightListMessagesInputDto {
  readonly beforeSequence?: string;
  readonly conversationId: string;
  readonly limit?: number;
}

export interface OversightListMessagesResponseDto {
  readonly accessScope: "member" | "agent_owner";
  readonly conversationId: string;
  readonly hasMore: boolean;
  readonly messages: readonly ({
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  })[];
  readonly nextBeforeSequence: string | null;
}

export interface OversightListThreadInputDto {
  readonly afterSequence?: string;
  readonly conversationId: string;
  readonly limit?: number;
  readonly threadRootMessageId: string;
}

export interface OversightListThreadResponseDto {
  readonly accessScope: "member" | "agent_owner";
  readonly conversationId: string;
  readonly hasMore: boolean;
  readonly nextAfterSequence: string | null;
  readonly replies: readonly ({
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  })[];
  readonly root: {
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly conversationId: string;
    readonly correlationId: string | null;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly id: string;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: string | null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "live" | "redacted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly causationId: null;
    readonly conversationId: string;
    readonly correlationId: null;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly handoffId: null;
    readonly id: string;
    readonly kind: "message";
    readonly knowledgeRequestId: null;
    readonly labels: readonly ({
      readonly key: string;
      readonly value: string;
    })[];
    readonly latestReply: {
      readonly messageId: string;
      readonly postedAt: string;
      readonly senderDisplayName: string;
      readonly senderHandle: string | null;
      readonly senderHarness?: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderOwnerDisplayName?: string | null;
      readonly senderParticipantId: string;
      readonly senderPrimaryProvider?: string | null;
      readonly snippet: string;
    } | null;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly reactions?: readonly ({
      readonly count: number;
      readonly reactedByMe: boolean;
      readonly reaction: string;
    })[];
    readonly replyCount: number;
    readonly requestId: null;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderHandle: string | null;
    readonly senderHarness?: string | null;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly senderPrimaryProvider?: string | null;
    readonly sequence: string;
    readonly status: "deleted";
    readonly syncExternal: boolean;
    readonly threadRootMessageId: string | null;
  };
}

export interface OversightListRevisionsInputDto {
  readonly conversationId: string;
  readonly messageId: string;
}

export interface OversightListRevisionsResponseDto {
  readonly accessScope: "member" | "agent_owner";
  readonly conversationId: string;
  readonly currentBlocks: readonly [{
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  }, ...({
    readonly reason: "correlated_redaction";
    readonly type: "redacted";
  } | {
    readonly text: string;
    readonly type: "text";
  } | {
    readonly data: import("./structured-data").DataPayload;
    readonly schema?: string;
    readonly title?: string;
    readonly type: "data";
  } | {
    readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
    readonly requestId: string;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly type: "request_ref";
  } | {
    readonly artefactId: string;
    readonly detectedMimeType: string;
    readonly filename: string;
    readonly picture?: {
      readonly height: number;
      readonly width: number;
    };
    readonly sha256: string;
    readonly sizeBytes: number;
    readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
    readonly type: "artefact_ref";
    readonly versionId: string;
    readonly versionNumber: number;
  } | {
    readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
    readonly handoffId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly type: "handoff_ref";
  } | {
    readonly action: "ask" | "answer" | "cancel";
    readonly knowledgeRequestId: string;
    readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly status: "open" | "responded" | "cancelled";
    readonly type: "knowledge_ref";
  })[]];
  readonly editedAt: string | null;
  readonly messageId: string;
  readonly revisionCount: number;
  readonly revisions: readonly ({
    readonly createdAt: string;
    readonly editedByDisplayName: string;
    readonly editedByParticipantId: string;
    readonly id: string;
    readonly previousBlocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly revisionNumber: number;
  })[];
}

export interface OversightListEntitiesInputDto {
  readonly conversationId: string;
  readonly limit?: number;
}

export interface OversightListEntitiesResponseDto {
  readonly accessScope: "member" | "agent_owner";
  readonly approvals: readonly ({
    readonly action: string;
    readonly approvalId: string;
    readonly artefactSha256: string | null;
    readonly artefactVersionId: string | null;
    readonly consequences: string;
    readonly consumedAt: string | null;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly decidedAt: string | null;
    readonly expiresAt: string;
    readonly handoffId: string | null;
    readonly parameters: Readonly<Record<string, unknown>>;
    readonly parametersSha256: string;
    readonly reason: string;
    readonly requestId: string | null;
    readonly requesterParticipantId: string;
    readonly requiredApproverParticipantId: string;
    readonly status: "pending" | "clarification_requested" | "approved" | "declined" | "expired" | "consumed" | "cancelled";
    readonly terminalAt: string | null;
  })[];
  readonly artefacts: readonly ({
    readonly canDownload: boolean;
    readonly conversationId: string;
    readonly createdAt: string;
    readonly createdByParticipantId: string;
    readonly description: string | null;
    readonly id: string;
    readonly isInUse?: boolean;
    readonly isRestricted: boolean;
    readonly latestVersion: {
      readonly artefactId: string;
      readonly createdAt: string;
      readonly declaredMimeType: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly id: string;
      readonly revokeReason: string | null;
      readonly revokedAt: string | null;
      readonly revokedByParticipantId: string | null;
      readonly scanEngine: string | null;
      readonly scanStatus: "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
      readonly scanVerdict: string | null;
      readonly scannedAt: string | null;
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly updatedAt: string;
      readonly uploadedByParticipantId: string;
      readonly versionNumber: number;
    } | null;
    readonly latestVersionNumber: number;
    readonly requestId: string | null;
    readonly restricted: boolean;
    readonly restrictedToParticipantId: string | null;
    readonly revokeReason: string | null;
    readonly revokedAt: string | null;
    readonly revokedByParticipantId: string | null;
    readonly sourceMessageId: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly uploadAddressOwner?: {
      readonly kind: "person" | "ai" | "guest" | null;
      readonly name: string;
    };
  })[];
  readonly conversationId: string;
  readonly handoffs: readonly ({
    readonly citations: readonly ({
      readonly label: string;
      readonly reference: string;
    })[];
    readonly closedAt: string | null;
    readonly constraints: readonly (string)[];
    readonly conversationId: string;
    readonly createdAt: string;
    readonly decisions: readonly (string)[];
    readonly expectedResult: string;
    readonly id: string;
    readonly latestMessageId: string | null;
    readonly objective: string;
    readonly openQuestions: readonly (string)[];
    readonly originMessageId: string | null;
    readonly recipientDisplayName: string | null;
    readonly recipientParticipantId: string;
    readonly requestId: string | null;
    readonly resultSummary: string | null;
    readonly senderDisplayName: string | null;
    readonly senderParticipantId: string;
    readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
    readonly summary: string;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  })[];
  readonly knowledgeRequests: readonly ({
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly domains: readonly (string)[];
    readonly expiresAt: string;
    readonly expiryTrigger: "lazy" | "sweep" | null;
    readonly followUpAllowed: boolean;
    readonly id: string;
    readonly originMessageId: string | null;
    readonly overdue: boolean;
    readonly persistencePreference: "none" | "thread" | "personal" | "shared";
    readonly purpose: string;
    readonly question: string;
    readonly recipientParticipantId: string;
    readonly requesterParticipantId: string;
    readonly responseOutcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
    readonly similarFacts?: readonly ({
      readonly answer: string;
      readonly answerMessageId: string | null;
      readonly confirmedAt: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly confirmedByParticipantId: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly isAnswerCut?: true;
      readonly isSaidToBeWrong?: true;
      readonly keptAt: string;
      readonly memoryId: string;
      readonly question: string;
      readonly saidByDisplayName: string | null;
      readonly saidByParticipantId: string;
    })[];
    readonly sourcesRequested: boolean;
    readonly status: "open" | "responded" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly updatedAt: string;
    readonly waitsForPerson?: true;
  })[];
  readonly memories: readonly ({
    readonly body: string | null;
    readonly confirmedAt: string | null;
    readonly confirmedByParticipantId: string | null;
    readonly conversationId: string | null;
    readonly createdAt: string;
    readonly currentVersion: number;
    readonly fact?: {
      readonly answerMessageId: string | null;
      readonly confirmedByDisplayName: string | null;
      readonly doesNotAgreeWith: {
        readonly memoryId: string | null;
        readonly reason: string;
        readonly text: string | null;
      } | null;
      readonly endsAt: string | null;
      readonly saidByDisplayName: string | null;
    };
    readonly id: string;
    readonly kind: "fact" | "decision" | "instruction" | "preference" | "procedure";
    readonly knowledgeDomains: readonly (string)[];
    readonly origin: "direct" | "ai_extracted";
    readonly ownerParticipantId: string | null;
    readonly replacesMemoryId: string | null;
    readonly scope: "personal" | "conversation" | "workspace";
    readonly status: "proposed" | "active" | "disputed" | "superseded" | "archived";
    readonly summary: string | null;
    readonly supersededByMemoryId: string | null;
    readonly tags: readonly (string)[];
    readonly terminalAt: string | null;
    readonly title: string;
    readonly updatedAt: string;
    readonly workspaceId: string;
  })[];
  readonly requests: readonly ({
    readonly assigneeParticipantId: string | null;
    readonly awaiting: "requester" | "assignee" | null;
    readonly claimable: boolean;
    readonly conversationId: string;
    readonly correlationId: string;
    readonly createdAt: string;
    readonly dependsOnRequestIds: readonly (string)[];
    readonly expiresAt: string;
    readonly id: string;
    readonly lease: {
      readonly expiresAt: string | null;
      readonly token: number;
    } | null;
    readonly overdue: boolean;
    readonly ready: boolean;
    readonly requesterParticipantId: string;
    readonly requiredCapabilities: readonly (string)[];
    readonly requiresReview: boolean;
    readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
    readonly terminalAt: string | null;
    readonly title: string;
    readonly transitionCount: number;
    readonly updatedAt: string;
    readonly waitingOnRequestIds: readonly (string)[];
  })[];
}

export interface OversightSearchMessagesInputDto {
  readonly agentParticipantId?: string;
  readonly conversationId?: string;
  readonly limit?: number;
  readonly query: string;
  readonly senderParticipantId?: string;
}

export interface OversightSearchMessagesResponseDto {
  readonly hits: readonly ({
    readonly blocks: readonly [{
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    }, ...({
      readonly reason: "correlated_redaction";
      readonly type: "redacted";
    } | {
      readonly text: string;
      readonly type: "text";
    } | {
      readonly data: import("./structured-data").DataPayload;
      readonly schema?: string;
      readonly title?: string;
      readonly type: "data";
    } | {
      readonly action: "create" | "accept" | "decline" | "ask_input" | "provide_input" | "respond" | "complete" | "return" | "fail" | "cancel" | "expire" | "claim" | "release" | "lease_expire";
      readonly requestId: string;
      readonly status: "requested" | "accepted" | "needs_input" | "submitted" | "completed" | "declined" | "failed" | "cancelled" | "expired";
      readonly type: "request_ref";
    } | {
      readonly artefactId: string;
      readonly detectedMimeType: string;
      readonly filename: string;
      readonly picture?: {
        readonly height: number;
        readonly width: number;
      };
      readonly sha256: string;
      readonly sizeBytes: number;
      readonly state?: "checking" | "ready" | "wrong_type" | "program" | "virus" | "check_failed" | "revoked";
      readonly type: "artefact_ref";
      readonly versionId: string;
      readonly versionNumber: number;
    } | {
      readonly action: "create" | "accept" | "ask_clarification" | "provide_clarification" | "return_result" | "complete" | "decline" | "cancel";
      readonly handoffId: string;
      readonly status: "open" | "accepted" | "needs_clarification" | "returned" | "completed" | "declined" | "cancelled";
      readonly type: "handoff_ref";
    } | {
      readonly action: "ask" | "answer" | "cancel";
      readonly knowledgeRequestId: string;
      readonly outcome: "answered" | "partial" | "unknown" | "restricted" | "declined" | null;
      readonly status: "open" | "responded" | "cancelled";
      readonly type: "knowledge_ref";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly causationId: string | null;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly correlationId: string | null;
    readonly editedAt: string | null;
    readonly handoffId: string | null;
    readonly kind: "message" | "request" | "response" | "event" | "handoff" | "knowledge_request" | "knowledge_response" | "approval_request" | "approval_response";
    readonly knowledgeRequestId: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly handle: string | null;
      readonly participantId: string;
      readonly source: "explicit" | "inline";
    })[];
    readonly messageId: string;
    readonly postedAt: string;
    readonly requestId: string | null;
    readonly senderDisplayName: string;
    readonly senderKind?: "human" | "agent" | "service" | "external_contact";
    readonly senderOwnerDisplayName?: string | null;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly snippet: string;
    readonly threadRootMessageId: string | null;
  })[];
  readonly query: string;
}

export const API_ERROR_CODES = [
  "INVALID_INPUT",
  "DESTINATION_REJECTED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "CONVERSATION_UNAVAILABLE",
  "MESSAGE_UNAVAILABLE",
  "INVITE_UNAVAILABLE",
  "CONNECTION_UNAVAILABLE",
  "CREDENTIAL_UNAVAILABLE",
  "SECRET_UNAVAILABLE",
  "DELIVERY_UNAVAILABLE",
  "REQUEST_UNAVAILABLE",
  "ARTEFACT_UNAVAILABLE",
  "HANDOFF_UNAVAILABLE",
  "HANDOFF_EXPORT_UNAVAILABLE",
  "PARTICIPANT_UNAVAILABLE",
  "HANDLE_TAKEN",
  "CLAIM_LEASE_STALE",
  "CLAIM_CAPABILITY_MISSING",
  "KNOWLEDGE_REQUEST_UNAVAILABLE",
  "KNOWLEDGE_REQUEST_EXPIRED",
  "MEMORY_UNAVAILABLE",
  "MEMORY_VERSION_CONFLICT",
  "HUMAN_CONFIRMATION_REQUIRED",
  "PAYLOAD_TOO_LARGE",
  "POLICY_BUDGET_EXCEEDED",
  "APPROVAL_STALE",
  "ADAPTER_UNAVAILABLE",
  "APPROVAL_UNAVAILABLE",
  "CONFLICT",
  "INVALID_TRANSITION",
  "REQUEST_EXPIRED",
  "ARTEFACT_NOT_READY",
  "ARTEFACT_QUARANTINED",
  "ARTEFACT_SCAN_FAILED",
  "ARTEFACT_REVOKED",
  "IDEMPOTENCY_CONFLICT",
  "CONTACT_PENDING_APPROVAL",
  "CONTACT_BLOCKED",
  "QUOTA_EXCEEDED",
  "RATE_LIMITED",
  "STORAGE_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return (
    typeof value === "string" &&
    API_ERROR_CODES.some((code) => code === value)
  );
}

export interface MemoryVersionConflictDetailsDto {
  readonly memoryId: string;
  readonly currentVersion: number;
}

export type ApiErrorDto =
  | {
      readonly code: Exclude<ApiErrorCode, "MEMORY_VERSION_CONFLICT">;
      readonly message: string;
    }
  | {
      readonly code: "MEMORY_VERSION_CONFLICT";
      readonly message: string;
      readonly details: MemoryVersionConflictDetailsDto;
    };

export type DoorName = "trpc" | "rest" | "mcp";

export const SEND_MESSAGE_INPUT_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "allOf": [
    {
      "description": "Write a text or add a file"
    }
  ],
  "description": "A message can have up to 64 blocks including files",
  "properties": {
    "artefactVersionIds": {
      "description": "at most 10 deduplicated artefact version attachments",
      "items": {
        "format": "uuid",
        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
        "type": "string"
      },
      "maxItems": 40,
      "type": "array"
    },
    "blocks": {
      "description": "At most eight data blocks",
      "items": {
        "anyOf": [
          {
            "additionalProperties": false,
            "properties": {
              "text": {
                "maxLength": 16000,
                "minLength": 1,
                "type": "string"
              },
              "type": {
                "enum": [
                  "text"
                ],
                "type": "string"
              }
            },
            "required": [
              "type",
              "text"
            ],
            "type": "object"
          },
          {
            "allOf": [
              {
                "additionalProperties": {},
                "type": "object"
              }
            ],
            "properties": {
              "data": {
                "description": "A nonempty JSON object up to 16384 UTF-8 bytes, six levels and 200 entries",
                "maxProperties": 200,
                "minProperties": 1,
                "title": "DataPayload",
                "type": "object"
              },
              "schema": {
                "pattern": "^[a-z][a-z0-9._-]{0,63}$",
                "type": "string"
              },
              "title": {
                "maxLength": 120,
                "minLength": 1,
                "type": "string"
              },
              "type": {
                "enum": [
                  "data"
                ],
                "type": "string"
              }
            },
            "propertyNames": {
              "enum": [
                "type",
                "data",
                "title",
                "schema"
              ],
              "type": "string"
            },
            "required": [
              "type",
              "data"
            ],
            "type": "object"
          }
        ]
      },
      "maxItems": 64,
      "type": "array"
    },
    "broadcastToChannel": {
      "type": "boolean"
    },
    "causationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "correlationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "expectedLatestMessageId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "idempotencyKey": {
      "maxLength": 256,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "mentionParticipantIds": {
      "description": "at most 50 deduplicated mention targets",
      "items": {
        "format": "uuid",
        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
        "type": "string"
      },
      "maxItems": 200,
      "type": "array"
    },
    "senderHarness": {
      "description": "senderHarness must normalize to 1..40 visible characters without control, bidi, or separator characters",
      "maxLength": 120,
      "minLength": 1,
      "type": "string"
    },
    "syncExternal": {
      "type": "boolean"
    },
    "threadRootMessageId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    }
  },
  "required": [
    "conversationId",
    "idempotencyKey",
    "blocks"
  ],
  "title": "SendMessageInput",
  "type": "object"
} as const;

export const SEND_MESSAGE_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "broadcastToChannel": {
      "type": "boolean"
    },
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "id": {
      "anyOf": [
        {
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "inboxCount": {
      "maximum": 2147483647,
      "minimum": 0,
      "type": "integer"
    },
    "mentionParticipantIds": {
      "items": {
        "format": "uuid",
        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
        "type": "string"
      },
      "maxItems": 50,
      "type": "array"
    },
    "nextStep": {
      "type": "string"
    },
    "postedAt": {
      "anyOf": [
        {
          "format": "date-time",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "replayed": {
      "type": "boolean"
    },
    "sequence": {
      "anyOf": [
        {
          "pattern": "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "syncExternal": {
      "type": "boolean"
    },
    "threadRootMessageId": {
      "anyOf": [
        {
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "waitsForPerson": {
      "enum": [
        true
      ],
      "type": "boolean"
    }
  },
  "required": [
    "syncExternal",
    "id",
    "conversationId",
    "sequence",
    "postedAt",
    "inboxCount",
    "replayed",
    "threadRootMessageId",
    "broadcastToChannel",
    "mentionParticipantIds"
  ],
  "title": "SendMessageResponse",
  "type": "object"
} as const;

export const WORKSPACE_SHELL_INPUT_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "channelSlug": {
      "maxLength": 63,
      "minLength": 1,
      "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
      "type": "string"
    },
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "groupPrefix": {
      "type": "string"
    },
    "includeDirectory": {
      "type": "boolean"
    },
    "includeUnread": {
      "type": "boolean"
    },
    "messageLimit": {
      "maximum": 100,
      "minimum": 1,
      "type": "integer"
    }
  },
  "title": "WorkspaceShellInput",
  "type": "object"
} as const;

export const WORKSPACE_SHELL_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "activeChannel": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "archivedAt": {
              "anyOf": [
                {
                  "format": "date-time",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "conversationId": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "groupPath": {
              "anyOf": [
                {
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "instructionVersion": {
              "maximum": 9007199254740991,
              "minimum": 0,
              "type": "integer"
            },
            "kind": {
              "enum": [
                "public_channel",
                "private_channel"
              ],
              "type": "string"
            },
            "lastReadSequence": {
              "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
              "type": "string"
            },
            "lastSequence": {
              "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
              "type": "string"
            },
            "name": {
              "maxLength": 120,
              "minLength": 1,
              "pattern": "^\\s*\\S[\\s\\S]*$",
              "type": "string"
            },
            "purpose": {
              "maxLength": 1000,
              "type": "string"
            },
            "slug": {
              "maxLength": 63,
              "minLength": 1,
              "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
              "type": "string"
            },
            "unreadCount": {
              "maximum": 9007199254740991,
              "minimum": 0,
              "type": "integer"
            },
            "unreadMentionCount": {
              "maximum": 9007199254740991,
              "minimum": 0,
              "type": "integer"
            },
            "viewerRole": {
              "enum": [
                "owner",
                "member",
                "guest"
              ],
              "type": "string"
            }
          },
          "required": [
            "groupPath",
            "conversationId",
            "slug",
            "name",
            "purpose",
            "kind",
            "lastSequence",
            "lastReadSequence",
            "unreadCount",
            "unreadMentionCount",
            "instructionVersion",
            "archivedAt",
            "viewerRole"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "activeConversation": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "channel": {
              "additionalProperties": false,
              "properties": {
                "archivedAt": {
                  "anyOf": [
                    {
                      "format": "date-time",
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "conversationId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                },
                "groupPath": {
                  "anyOf": [
                    {
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "instructionVersion": {
                  "maximum": 9007199254740991,
                  "minimum": 0,
                  "type": "integer"
                },
                "kind": {
                  "enum": [
                    "public_channel",
                    "private_channel"
                  ],
                  "type": "string"
                },
                "lastReadSequence": {
                  "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                  "type": "string"
                },
                "lastSequence": {
                  "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                  "type": "string"
                },
                "name": {
                  "maxLength": 120,
                  "minLength": 1,
                  "pattern": "^\\s*\\S[\\s\\S]*$",
                  "type": "string"
                },
                "purpose": {
                  "maxLength": 1000,
                  "type": "string"
                },
                "slug": {
                  "maxLength": 63,
                  "minLength": 1,
                  "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
                  "type": "string"
                },
                "unreadCount": {
                  "maximum": 9007199254740991,
                  "minimum": 0,
                  "type": "integer"
                },
                "unreadMentionCount": {
                  "maximum": 9007199254740991,
                  "minimum": 0,
                  "type": "integer"
                },
                "viewerRole": {
                  "enum": [
                    "owner",
                    "member",
                    "guest"
                  ],
                  "type": "string"
                }
              },
              "required": [
                "groupPath",
                "conversationId",
                "slug",
                "name",
                "purpose",
                "kind",
                "lastSequence",
                "lastReadSequence",
                "unreadCount",
                "unreadMentionCount",
                "instructionVersion",
                "archivedAt",
                "viewerRole"
              ],
              "type": "object"
            },
            "instructions": {
              "additionalProperties": false,
              "properties": {
                "conversationId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                },
                "latest": {
                  "anyOf": [
                    {
                      "additionalProperties": false,
                      "properties": {
                        "authorDisplayName": {
                          "maxLength": 120,
                          "minLength": 1,
                          "pattern": "^\\s*\\S[\\s\\S]*$",
                          "type": "string"
                        },
                        "authorParticipantId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "body": {
                          "maxLength": 16000,
                          "minLength": 1,
                          "pattern": "^\\s*\\S[\\s\\S]*$",
                          "type": "string"
                        },
                        "conversationId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "createdAt": {
                          "format": "date-time",
                          "type": "string"
                        },
                        "id": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "version": {
                          "maximum": 9007199254740991,
                          "minimum": 1,
                          "type": "integer"
                        }
                      },
                      "required": [
                        "id",
                        "conversationId",
                        "version",
                        "body",
                        "authorParticipantId",
                        "authorDisplayName",
                        "createdAt"
                      ],
                      "type": "object"
                    },
                    {
                      "type": "null"
                    }
                  ]
                },
                "versions": {
                  "items": {
                    "additionalProperties": false,
                    "properties": {
                      "authorDisplayName": {
                        "maxLength": 120,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
                        "type": "string"
                      },
                      "authorParticipantId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "body": {
                        "maxLength": 16000,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
                        "type": "string"
                      },
                      "conversationId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "createdAt": {
                        "format": "date-time",
                        "type": "string"
                      },
                      "id": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "version": {
                        "maximum": 9007199254740991,
                        "minimum": 1,
                        "type": "integer"
                      }
                    },
                    "required": [
                      "id",
                      "conversationId",
                      "version",
                      "body",
                      "authorParticipantId",
                      "authorDisplayName",
                      "createdAt"
                    ],
                    "type": "object"
                  },
                  "type": "array"
                }
              },
              "required": [
                "conversationId",
                "latest",
                "versions"
              ],
              "type": "object"
            },
            "kind": {
              "enum": [
                "channel"
              ],
              "type": "string"
            },
            "members": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "conversationRole": {
                    "enum": [
                      "owner",
                      "member",
                      "guest"
                    ],
                    "type": "string"
                  },
                  "displayName": {
                    "maxLength": 120,
                    "minLength": 1,
                    "pattern": "^\\s*\\S[\\s\\S]*$",
                    "type": "string"
                  },
                  "handle": {
                    "description": "handle must not be reserved",
                    "maxLength": 32,
                    "minLength": 1,
                    "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                    "type": "string"
                  },
                  "kind": {
                    "enum": [
                      "human",
                      "agent",
                      "service",
                      "external_contact"
                    ],
                    "type": "string"
                  },
                  "participantId": {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  "primaryProvider": {
                    "anyOf": [
                      {
                        "maxLength": 64,
                        "minLength": 1,
                        "type": "string"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "workspaceRole": {
                    "enum": [
                      "owner",
                      "admin",
                      "member",
                      "contact"
                    ],
                    "type": "string"
                  }
                },
                "required": [
                  "participantId",
                  "handle",
                  "displayName",
                  "kind",
                  "workspaceRole",
                  "conversationRole"
                ],
                "type": "object"
              },
              "type": "array"
            }
          },
          "required": [
            "kind",
            "channel",
            "instructions",
            "members"
          ],
          "type": "object"
        },
        {
          "additionalProperties": false,
          "properties": {
            "directMessage": {
              "additionalProperties": false,
              "properties": {
                "conversationId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                },
                "kind": {
                  "enum": [
                    "dm",
                    "group_dm"
                  ],
                  "type": "string"
                },
                "lastReadSequence": {
                  "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                  "type": "string"
                },
                "lastSequence": {
                  "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                  "type": "string"
                },
                "participants": {
                  "items": {
                    "additionalProperties": false,
                    "properties": {
                      "displayName": {
                        "maxLength": 120,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
                        "type": "string"
                      },
                      "handle": {
                        "description": "handle must not be reserved",
                        "maxLength": 32,
                        "minLength": 1,
                        "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                        "type": "string"
                      },
                      "kind": {
                        "enum": [
                          "human",
                          "agent",
                          "service",
                          "external_contact"
                        ],
                        "type": "string"
                      },
                      "participantId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      }
                    },
                    "required": [
                      "participantId",
                      "handle",
                      "displayName",
                      "kind"
                    ],
                    "type": "object"
                  },
                  "type": "array"
                },
                "unreadCount": {
                  "maximum": 9007199254740991,
                  "minimum": 0,
                  "type": "integer"
                },
                "unreadMentionCount": {
                  "maximum": 9007199254740991,
                  "minimum": 0,
                  "type": "integer"
                }
              },
              "required": [
                "conversationId",
                "kind",
                "lastSequence",
                "lastReadSequence",
                "unreadCount",
                "unreadMentionCount",
                "participants"
              ],
              "type": "object"
            },
            "kind": {
              "enum": [
                "direct_message"
              ],
              "type": "string"
            },
            "members": {
              "items": {
                "additionalProperties": false,
                "properties": {
                  "conversationRole": {
                    "enum": [
                      "owner",
                      "member",
                      "guest"
                    ],
                    "type": "string"
                  },
                  "displayName": {
                    "maxLength": 120,
                    "minLength": 1,
                    "pattern": "^\\s*\\S[\\s\\S]*$",
                    "type": "string"
                  },
                  "handle": {
                    "description": "handle must not be reserved",
                    "maxLength": 32,
                    "minLength": 1,
                    "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                    "type": "string"
                  },
                  "kind": {
                    "enum": [
                      "human",
                      "agent",
                      "service",
                      "external_contact"
                    ],
                    "type": "string"
                  },
                  "participantId": {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  "primaryProvider": {
                    "anyOf": [
                      {
                        "maxLength": 64,
                        "minLength": 1,
                        "type": "string"
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "workspaceRole": {
                    "enum": [
                      "owner",
                      "admin",
                      "member",
                      "contact"
                    ],
                    "type": "string"
                  }
                },
                "required": [
                  "participantId",
                  "handle",
                  "displayName",
                  "kind",
                  "workspaceRole",
                  "conversationRole"
                ],
                "type": "object"
              },
              "type": "array"
            }
          },
          "required": [
            "kind",
            "directMessage",
            "members"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "channels": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "archivedAt": {
            "anyOf": [
              {
                "format": "date-time",
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "groupPath": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "instructionVersion": {
            "maximum": 9007199254740991,
            "minimum": 0,
            "type": "integer"
          },
          "kind": {
            "enum": [
              "public_channel",
              "private_channel"
            ],
            "type": "string"
          },
          "lastReadSequence": {
            "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
            "type": "string"
          },
          "lastSequence": {
            "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
            "type": "string"
          },
          "name": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "purpose": {
            "maxLength": 1000,
            "type": "string"
          },
          "slug": {
            "maxLength": 63,
            "minLength": 1,
            "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
            "type": "string"
          },
          "unreadCount": {
            "maximum": 9007199254740991,
            "minimum": 0,
            "type": "integer"
          },
          "unreadMentionCount": {
            "maximum": 9007199254740991,
            "minimum": 0,
            "type": "integer"
          },
          "viewerRole": {
            "enum": [
              "owner",
              "member",
              "guest"
            ],
            "type": "string"
          }
        },
        "required": [
          "groupPath",
          "conversationId",
          "slug",
          "name",
          "purpose",
          "kind",
          "lastSequence",
          "lastReadSequence",
          "unreadCount",
          "unreadMentionCount",
          "instructionVersion",
          "archivedAt",
          "viewerRole"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "directMessages": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "kind": {
            "enum": [
              "dm",
              "group_dm"
            ],
            "type": "string"
          },
          "lastReadSequence": {
            "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
            "type": "string"
          },
          "lastSequence": {
            "pattern": "^(?:0|[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
            "type": "string"
          },
          "participants": {
            "items": {
              "additionalProperties": false,
              "properties": {
                "displayName": {
                  "maxLength": 120,
                  "minLength": 1,
                  "pattern": "^\\s*\\S[\\s\\S]*$",
                  "type": "string"
                },
                "handle": {
                  "description": "handle must not be reserved",
                  "maxLength": 32,
                  "minLength": 1,
                  "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                  "type": "string"
                },
                "kind": {
                  "enum": [
                    "human",
                    "agent",
                    "service",
                    "external_contact"
                  ],
                  "type": "string"
                },
                "participantId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                }
              },
              "required": [
                "participantId",
                "handle",
                "displayName",
                "kind"
              ],
              "type": "object"
            },
            "type": "array"
          },
          "unreadCount": {
            "maximum": 9007199254740991,
            "minimum": 0,
            "type": "integer"
          },
          "unreadMentionCount": {
            "maximum": 9007199254740991,
            "minimum": 0,
            "type": "integer"
          }
        },
        "required": [
          "conversationId",
          "kind",
          "lastSequence",
          "lastReadSequence",
          "unreadCount",
          "unreadMentionCount",
          "participants"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "discoverableChannels": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "canJoin": {
            "type": "boolean"
          },
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "groupPath": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "isMember": {
            "type": "boolean"
          },
          "name": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "purpose": {
            "maxLength": 1000,
            "type": "string"
          },
          "slug": {
            "maxLength": 63,
            "minLength": 1,
            "pattern": "^[a-z0-9][a-z0-9-]{0,62}$",
            "type": "string"
          }
        },
        "required": [
          "groupPath",
          "conversationId",
          "slug",
          "name",
          "purpose",
          "isMember",
          "canJoin"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "messages": {
      "items": {
        "anyOf": [
          {
            "additionalProperties": false,
            "properties": {
              "blocks": {
                "description": "At most eight data blocks",
                "items": {
                  "anyOf": [
                    {
                      "additionalProperties": false,
                      "properties": {
                        "reason": {
                          "enum": [
                            "correlated_redaction"
                          ],
                          "type": "string"
                        },
                        "type": {
                          "enum": [
                            "redacted"
                          ],
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "reason"
                      ],
                      "type": "object"
                    },
                    {
                      "additionalProperties": false,
                      "properties": {
                        "text": {
                          "maxLength": 16000,
                          "minLength": 1,
                          "type": "string"
                        },
                        "type": {
                          "enum": [
                            "text"
                          ],
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "text"
                      ],
                      "type": "object"
                    },
                    {
                      "allOf": [
                        {
                          "additionalProperties": {},
                          "type": "object"
                        }
                      ],
                      "properties": {
                        "data": {
                          "description": "A nonempty JSON object up to 16384 UTF-8 bytes, six levels and 200 entries",
                          "maxProperties": 200,
                          "minProperties": 1,
                          "title": "DataPayload",
                          "type": "object"
                        },
                        "schema": {
                          "pattern": "^[a-z][a-z0-9._-]{0,63}$",
                          "type": "string"
                        },
                        "title": {
                          "maxLength": 120,
                          "minLength": 1,
                          "type": "string"
                        },
                        "type": {
                          "enum": [
                            "data"
                          ],
                          "type": "string"
                        }
                      },
                      "propertyNames": {
                        "enum": [
                          "type",
                          "data",
                          "title",
                          "schema"
                        ],
                        "type": "string"
                      },
                      "required": [
                        "type",
                        "data"
                      ],
                      "type": "object"
                    },
                    {
                      "additionalProperties": false,
                      "properties": {
                        "action": {
                          "enum": [
                            "create",
                            "accept",
                            "decline",
                            "ask_input",
                            "provide_input",
                            "respond",
                            "complete",
                            "return",
                            "fail",
                            "cancel",
                            "expire",
                            "claim",
                            "release",
                            "lease_expire"
                          ],
                          "type": "string"
                        },
                        "requestId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "status": {
                          "enum": [
                            "requested",
                            "accepted",
                            "needs_input",
                            "submitted",
                            "completed",
                            "declined",
                            "failed",
                            "cancelled",
                            "expired"
                          ],
                          "type": "string"
                        },
                        "type": {
                          "enum": [
                            "request_ref"
                          ],
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "requestId",
                        "action",
                        "status"
                      ],
                      "type": "object"
                    },
                    {
                      "additionalProperties": false,
                      "properties": {
                        "artefactId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "detectedMimeType": {
                          "maxLength": 128,
                          "minLength": 1,
                          "type": "string"
                        },
                        "filename": {
                          "maxLength": 255,
                          "minLength": 1,
                          "type": "string"
                        },
                        "picture": {
                          "additionalProperties": false,
                          "properties": {
                            "height": {
                              "maximum": 50000000,
                              "minimum": 1,
                              "type": "integer"
                            },
                            "width": {
                              "maximum": 50000000,
                              "minimum": 1,
                              "type": "integer"
                            }
                          },
                          "required": [
                            "width",
                            "height"
                          ],
                          "type": "object"
                        },
                        "sha256": {
                          "pattern": "^[0-9a-f]{64}$",
                          "type": "string"
                        },
                        "sizeBytes": {
                          "maximum": 104857600,
                          "minimum": 1,
                          "type": "integer"
                        },
                        "state": {
                          "enum": [
                            "checking",
                            "ready",
                            "wrong_type",
                            "program",
                            "virus",
                            "check_failed",
                            "revoked"
                          ],
                          "type": "string"
                        },
                        "type": {
                          "enum": [
                            "artefact_ref"
                          ],
                          "type": "string"
                        },
                        "versionId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "versionNumber": {
                          "maximum": 2147483647,
                          "minimum": 1,
                          "type": "integer"
                        }
                      },
                      "required": [
                        "type",
                        "artefactId",
                        "versionId",
                        "versionNumber",
                        "filename",
                        "detectedMimeType",
                        "sizeBytes",
                        "sha256"
                      ],
                      "type": "object"
                    },
                    {
                      "additionalProperties": false,
                      "properties": {
                        "action": {
                          "enum": [
                            "create",
                            "accept",
                            "ask_clarification",
                            "provide_clarification",
                            "return_result",
                            "complete",
                            "decline",
                            "cancel"
                          ],
                          "type": "string"
                        },
                        "handoffId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "status": {
                          "enum": [
                            "open",
                            "accepted",
                            "needs_clarification",
                            "returned",
                            "completed",
                            "declined",
                            "cancelled"
                          ],
                          "type": "string"
                        },
                        "type": {
                          "enum": [
                            "handoff_ref"
                          ],
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "handoffId",
                        "action",
                        "status"
                      ],
                      "type": "object"
                    },
                    {
                      "additionalProperties": false,
                      "properties": {
                        "action": {
                          "enum": [
                            "ask",
                            "answer",
                            "cancel"
                          ],
                          "type": "string"
                        },
                        "knowledgeRequestId": {
                          "format": "uuid",
                          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                          "type": "string"
                        },
                        "outcome": {
                          "anyOf": [
                            {
                              "enum": [
                                "answered",
                                "partial",
                                "unknown",
                                "restricted",
                                "declined"
                              ],
                              "type": "string"
                            },
                            {
                              "type": "null"
                            }
                          ]
                        },
                        "status": {
                          "enum": [
                            "open",
                            "responded",
                            "cancelled"
                          ],
                          "type": "string"
                        },
                        "type": {
                          "enum": [
                            "knowledge_ref"
                          ],
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "knowledgeRequestId",
                        "action",
                        "status",
                        "outcome"
                      ],
                      "type": "object"
                    }
                  ]
                },
                "maxItems": 74,
                "minItems": 1,
                "prefixItems": [
                  {
                    "anyOf": [
                      {
                        "additionalProperties": false,
                        "properties": {
                          "reason": {
                            "enum": [
                              "correlated_redaction"
                            ],
                            "type": "string"
                          },
                          "type": {
                            "enum": [
                              "redacted"
                            ],
                            "type": "string"
                          }
                        },
                        "required": [
                          "type",
                          "reason"
                        ],
                        "type": "object"
                      },
                      {
                        "additionalProperties": false,
                        "properties": {
                          "text": {
                            "maxLength": 16000,
                            "minLength": 1,
                            "type": "string"
                          },
                          "type": {
                            "enum": [
                              "text"
                            ],
                            "type": "string"
                          }
                        },
                        "required": [
                          "type",
                          "text"
                        ],
                        "type": "object"
                      },
                      {
                        "allOf": [
                          {
                            "additionalProperties": {},
                            "type": "object"
                          }
                        ],
                        "properties": {
                          "data": {
                            "description": "A nonempty JSON object up to 16384 UTF-8 bytes, six levels and 200 entries",
                            "maxProperties": 200,
                            "minProperties": 1,
                            "title": "DataPayload",
                            "type": "object"
                          },
                          "schema": {
                            "pattern": "^[a-z][a-z0-9._-]{0,63}$",
                            "type": "string"
                          },
                          "title": {
                            "maxLength": 120,
                            "minLength": 1,
                            "type": "string"
                          },
                          "type": {
                            "enum": [
                              "data"
                            ],
                            "type": "string"
                          }
                        },
                        "propertyNames": {
                          "enum": [
                            "type",
                            "data",
                            "title",
                            "schema"
                          ],
                          "type": "string"
                        },
                        "required": [
                          "type",
                          "data"
                        ],
                        "type": "object"
                      },
                      {
                        "additionalProperties": false,
                        "properties": {
                          "action": {
                            "enum": [
                              "create",
                              "accept",
                              "decline",
                              "ask_input",
                              "provide_input",
                              "respond",
                              "complete",
                              "return",
                              "fail",
                              "cancel",
                              "expire",
                              "claim",
                              "release",
                              "lease_expire"
                            ],
                            "type": "string"
                          },
                          "requestId": {
                            "format": "uuid",
                            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                            "type": "string"
                          },
                          "status": {
                            "enum": [
                              "requested",
                              "accepted",
                              "needs_input",
                              "submitted",
                              "completed",
                              "declined",
                              "failed",
                              "cancelled",
                              "expired"
                            ],
                            "type": "string"
                          },
                          "type": {
                            "enum": [
                              "request_ref"
                            ],
                            "type": "string"
                          }
                        },
                        "required": [
                          "type",
                          "requestId",
                          "action",
                          "status"
                        ],
                        "type": "object"
                      },
                      {
                        "additionalProperties": false,
                        "properties": {
                          "artefactId": {
                            "format": "uuid",
                            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                            "type": "string"
                          },
                          "detectedMimeType": {
                            "maxLength": 128,
                            "minLength": 1,
                            "type": "string"
                          },
                          "filename": {
                            "maxLength": 255,
                            "minLength": 1,
                            "type": "string"
                          },
                          "picture": {
                            "additionalProperties": false,
                            "properties": {
                              "height": {
                                "maximum": 50000000,
                                "minimum": 1,
                                "type": "integer"
                              },
                              "width": {
                                "maximum": 50000000,
                                "minimum": 1,
                                "type": "integer"
                              }
                            },
                            "required": [
                              "width",
                              "height"
                            ],
                            "type": "object"
                          },
                          "sha256": {
                            "pattern": "^[0-9a-f]{64}$",
                            "type": "string"
                          },
                          "sizeBytes": {
                            "maximum": 104857600,
                            "minimum": 1,
                            "type": "integer"
                          },
                          "state": {
                            "enum": [
                              "checking",
                              "ready",
                              "wrong_type",
                              "program",
                              "virus",
                              "check_failed",
                              "revoked"
                            ],
                            "type": "string"
                          },
                          "type": {
                            "enum": [
                              "artefact_ref"
                            ],
                            "type": "string"
                          },
                          "versionId": {
                            "format": "uuid",
                            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                            "type": "string"
                          },
                          "versionNumber": {
                            "maximum": 2147483647,
                            "minimum": 1,
                            "type": "integer"
                          }
                        },
                        "required": [
                          "type",
                          "artefactId",
                          "versionId",
                          "versionNumber",
                          "filename",
                          "detectedMimeType",
                          "sizeBytes",
                          "sha256"
                        ],
                        "type": "object"
                      },
                      {
                        "additionalProperties": false,
                        "properties": {
                          "action": {
                            "enum": [
                              "create",
                              "accept",
                              "ask_clarification",
                              "provide_clarification",
                              "return_result",
                              "complete",
                              "decline",
                              "cancel"
                            ],
                            "type": "string"
                          },
                          "handoffId": {
                            "format": "uuid",
                            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                            "type": "string"
                          },
                          "status": {
                            "enum": [
                              "open",
                              "accepted",
                              "needs_clarification",
                              "returned",
                              "completed",
                              "declined",
                              "cancelled"
                            ],
                            "type": "string"
                          },
                          "type": {
                            "enum": [
                              "handoff_ref"
                            ],
                            "type": "string"
                          }
                        },
                        "required": [
                          "type",
                          "handoffId",
                          "action",
                          "status"
                        ],
                        "type": "object"
                      },
                      {
                        "additionalProperties": false,
                        "properties": {
                          "action": {
                            "enum": [
                              "ask",
                              "answer",
                              "cancel"
                            ],
                            "type": "string"
                          },
                          "knowledgeRequestId": {
                            "format": "uuid",
                            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                            "type": "string"
                          },
                          "outcome": {
                            "anyOf": [
                              {
                                "enum": [
                                  "answered",
                                  "partial",
                                  "unknown",
                                  "restricted",
                                  "declined"
                                ],
                                "type": "string"
                              },
                              {
                                "type": "null"
                              }
                            ]
                          },
                          "status": {
                            "enum": [
                              "open",
                              "responded",
                              "cancelled"
                            ],
                            "type": "string"
                          },
                          "type": {
                            "enum": [
                              "knowledge_ref"
                            ],
                            "type": "string"
                          }
                        },
                        "required": [
                          "type",
                          "knowledgeRequestId",
                          "action",
                          "status",
                          "outcome"
                        ],
                        "type": "object"
                      }
                    ]
                  }
                ],
                "type": "array"
              },
              "broadcastToChannel": {
                "type": "boolean"
              },
              "causationId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "conversationId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "correlationId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "deletedAt": {
                "type": "null"
              },
              "editedAt": {
                "anyOf": [
                  {
                    "format": "date-time",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "handoffId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "id": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "kind": {
                "enum": [
                  "message",
                  "request",
                  "response",
                  "event",
                  "handoff",
                  "knowledge_request",
                  "knowledge_response",
                  "approval_request",
                  "approval_response"
                ],
                "type": "string"
              },
              "knowledgeRequestId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "labels": {
                "items": {
                  "additionalProperties": false,
                  "properties": {
                    "key": {
                      "pattern": "^(?!nech\\.)[a-z0-9][a-z0-9._-]{0,31}$",
                      "type": "string"
                    },
                    "value": {
                      "maxLength": 64,
                      "minLength": 1,
                      "pattern": "^(?!\\s)(?!.*\\s$)[^\\p{Cc}\\u2028\\u2029]+$",
                      "type": "string"
                    }
                  },
                  "required": [
                    "key",
                    "value"
                  ],
                  "type": "object"
                },
                "type": "array"
              },
              "latestReply": {
                "anyOf": [
                  {
                    "additionalProperties": false,
                    "properties": {
                      "messageId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "postedAt": {
                        "format": "date-time",
                        "type": "string"
                      },
                      "senderDisplayName": {
                        "maxLength": 120,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
                        "type": "string"
                      },
                      "senderHandle": {
                        "anyOf": [
                          {
                            "description": "handle must not be reserved",
                            "maxLength": 32,
                            "minLength": 1,
                            "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "senderHarness": {
                        "anyOf": [
                          {
                            "maxLength": 40,
                            "minLength": 1,
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "senderKind": {
                        "enum": [
                          "human",
                          "agent",
                          "service",
                          "external_contact"
                        ],
                        "type": "string"
                      },
                      "senderOwnerDisplayName": {
                        "anyOf": [
                          {
                            "maxLength": 120,
                            "minLength": 1,
                            "pattern": "^\\s*\\S[\\s\\S]*$",
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "senderParticipantId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "senderPrimaryProvider": {
                        "anyOf": [
                          {
                            "maxLength": 64,
                            "minLength": 1,
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "snippet": {
                        "maxLength": 160,
                        "type": "string"
                      }
                    },
                    "required": [
                      "messageId",
                      "senderParticipantId",
                      "senderDisplayName",
                      "senderHandle",
                      "snippet",
                      "postedAt"
                    ],
                    "type": "object"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "latestReplyAt": {
                "anyOf": [
                  {
                    "format": "date-time",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "mentions": {
                "items": {
                  "additionalProperties": false,
                  "properties": {
                    "displayName": {
                      "maxLength": 120,
                      "minLength": 1,
                      "pattern": "^\\s*\\S[\\s\\S]*$",
                      "type": "string"
                    },
                    "handle": {
                      "anyOf": [
                        {
                          "description": "handle must not be reserved",
                          "maxLength": 32,
                          "minLength": 1,
                          "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                          "type": "string"
                        },
                        {
                          "type": "null"
                        }
                      ]
                    },
                    "participantId": {
                      "format": "uuid",
                      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                      "type": "string"
                    },
                    "source": {
                      "enum": [
                        "explicit",
                        "inline"
                      ],
                      "type": "string"
                    }
                  },
                  "required": [
                    "participantId",
                    "handle",
                    "displayName",
                    "source"
                  ],
                  "type": "object"
                },
                "maxItems": 50,
                "type": "array"
              },
              "postedAt": {
                "format": "date-time",
                "type": "string"
              },
              "reactions": {
                "items": {
                  "additionalProperties": false,
                  "properties": {
                    "count": {
                      "maximum": 2147483647,
                      "minimum": 0,
                      "type": "integer"
                    },
                    "reactedByMe": {
                      "type": "boolean"
                    },
                    "reaction": {
                      "description": "Use 1 to 32 characters without spaces or control characters.",
                      "maxLength": 32,
                      "minLength": 1,
                      "pattern": "^[^\\s\\p{Cc}]+$",
                      "type": "string"
                    }
                  },
                  "required": [
                    "reaction",
                    "count",
                    "reactedByMe"
                  ],
                  "type": "object"
                },
                "type": "array"
              },
              "replyCount": {
                "maximum": 2147483647,
                "minimum": 0,
                "type": "integer"
              },
              "requestId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "revisionCount": {
                "maximum": 2147483647,
                "minimum": 0,
                "type": "integer"
              },
              "senderDisplayName": {
                "maxLength": 120,
                "minLength": 1,
                "pattern": "^\\s*\\S[\\s\\S]*$",
                "type": "string"
              },
              "senderHandle": {
                "anyOf": [
                  {
                    "description": "handle must not be reserved",
                    "maxLength": 32,
                    "minLength": 1,
                    "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "senderHarness": {
                "anyOf": [
                  {
                    "maxLength": 40,
                    "minLength": 1,
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "senderKind": {
                "enum": [
                  "human",
                  "agent",
                  "service",
                  "external_contact"
                ],
                "type": "string"
              },
              "senderOwnerDisplayName": {
                "anyOf": [
                  {
                    "maxLength": 120,
                    "minLength": 1,
                    "pattern": "^\\s*\\S[\\s\\S]*$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "senderParticipantId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "senderPrimaryProvider": {
                "anyOf": [
                  {
                    "maxLength": 64,
                    "minLength": 1,
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "sequence": {
                "pattern": "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                "type": "string"
              },
              "status": {
                "enum": [
                  "live",
                  "redacted"
                ],
                "type": "string"
              },
              "syncExternal": {
                "type": "boolean"
              },
              "threadRootMessageId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "status",
              "id",
              "conversationId",
              "senderParticipantId",
              "senderDisplayName",
              "sequence",
              "kind",
              "requestId",
              "handoffId",
              "knowledgeRequestId",
              "correlationId",
              "causationId",
              "postedAt",
              "threadRootMessageId",
              "syncExternal",
              "broadcastToChannel",
              "replyCount",
              "latestReplyAt",
              "revisionCount",
              "editedAt",
              "deletedAt",
              "blocks",
              "mentions",
              "labels",
              "senderHandle",
              "latestReply"
            ],
            "type": "object"
          },
          {
            "additionalProperties": false,
            "properties": {
              "blocks": {
                "items": false,
                "type": "array"
              },
              "broadcastToChannel": {
                "type": "boolean"
              },
              "causationId": {
                "type": "null"
              },
              "conversationId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "correlationId": {
                "type": "null"
              },
              "deletedAt": {
                "format": "date-time",
                "type": "string"
              },
              "editedAt": {
                "anyOf": [
                  {
                    "format": "date-time",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "handoffId": {
                "type": "null"
              },
              "id": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "kind": {
                "enum": [
                  "message"
                ],
                "type": "string"
              },
              "knowledgeRequestId": {
                "type": "null"
              },
              "labels": {
                "items": {
                  "additionalProperties": false,
                  "properties": {
                    "key": {
                      "pattern": "^(?!nech\\.)[a-z0-9][a-z0-9._-]{0,31}$",
                      "type": "string"
                    },
                    "value": {
                      "maxLength": 64,
                      "minLength": 1,
                      "pattern": "^(?!\\s)(?!.*\\s$)[^\\p{Cc}\\u2028\\u2029]+$",
                      "type": "string"
                    }
                  },
                  "required": [
                    "key",
                    "value"
                  ],
                  "type": "object"
                },
                "type": "array"
              },
              "latestReply": {
                "anyOf": [
                  {
                    "additionalProperties": false,
                    "properties": {
                      "messageId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "postedAt": {
                        "format": "date-time",
                        "type": "string"
                      },
                      "senderDisplayName": {
                        "maxLength": 120,
                        "minLength": 1,
                        "pattern": "^\\s*\\S[\\s\\S]*$",
                        "type": "string"
                      },
                      "senderHandle": {
                        "anyOf": [
                          {
                            "description": "handle must not be reserved",
                            "maxLength": 32,
                            "minLength": 1,
                            "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "senderHarness": {
                        "anyOf": [
                          {
                            "maxLength": 40,
                            "minLength": 1,
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "senderKind": {
                        "enum": [
                          "human",
                          "agent",
                          "service",
                          "external_contact"
                        ],
                        "type": "string"
                      },
                      "senderOwnerDisplayName": {
                        "anyOf": [
                          {
                            "maxLength": 120,
                            "minLength": 1,
                            "pattern": "^\\s*\\S[\\s\\S]*$",
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "senderParticipantId": {
                        "format": "uuid",
                        "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                        "type": "string"
                      },
                      "senderPrimaryProvider": {
                        "anyOf": [
                          {
                            "maxLength": 64,
                            "minLength": 1,
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "snippet": {
                        "maxLength": 160,
                        "type": "string"
                      }
                    },
                    "required": [
                      "messageId",
                      "senderParticipantId",
                      "senderDisplayName",
                      "senderHandle",
                      "snippet",
                      "postedAt"
                    ],
                    "type": "object"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "latestReplyAt": {
                "anyOf": [
                  {
                    "format": "date-time",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "mentions": {
                "items": false,
                "type": "array"
              },
              "postedAt": {
                "format": "date-time",
                "type": "string"
              },
              "reactions": {
                "items": {
                  "additionalProperties": false,
                  "properties": {
                    "count": {
                      "maximum": 2147483647,
                      "minimum": 0,
                      "type": "integer"
                    },
                    "reactedByMe": {
                      "type": "boolean"
                    },
                    "reaction": {
                      "description": "Use 1 to 32 characters without spaces or control characters.",
                      "maxLength": 32,
                      "minLength": 1,
                      "pattern": "^[^\\s\\p{Cc}]+$",
                      "type": "string"
                    }
                  },
                  "required": [
                    "reaction",
                    "count",
                    "reactedByMe"
                  ],
                  "type": "object"
                },
                "type": "array"
              },
              "replyCount": {
                "maximum": 2147483647,
                "minimum": 0,
                "type": "integer"
              },
              "requestId": {
                "type": "null"
              },
              "revisionCount": {
                "maximum": 2147483647,
                "minimum": 0,
                "type": "integer"
              },
              "senderDisplayName": {
                "maxLength": 120,
                "minLength": 1,
                "pattern": "^\\s*\\S[\\s\\S]*$",
                "type": "string"
              },
              "senderHandle": {
                "anyOf": [
                  {
                    "description": "handle must not be reserved",
                    "maxLength": 32,
                    "minLength": 1,
                    "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "senderHarness": {
                "anyOf": [
                  {
                    "maxLength": 40,
                    "minLength": 1,
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "senderKind": {
                "enum": [
                  "human",
                  "agent",
                  "service",
                  "external_contact"
                ],
                "type": "string"
              },
              "senderOwnerDisplayName": {
                "anyOf": [
                  {
                    "maxLength": 120,
                    "minLength": 1,
                    "pattern": "^\\s*\\S[\\s\\S]*$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "senderParticipantId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "senderPrimaryProvider": {
                "anyOf": [
                  {
                    "maxLength": 64,
                    "minLength": 1,
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "sequence": {
                "pattern": "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                "type": "string"
              },
              "status": {
                "enum": [
                  "deleted"
                ],
                "type": "string"
              },
              "syncExternal": {
                "type": "boolean"
              },
              "threadRootMessageId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "status",
              "id",
              "conversationId",
              "senderParticipantId",
              "senderDisplayName",
              "sequence",
              "kind",
              "requestId",
              "handoffId",
              "knowledgeRequestId",
              "correlationId",
              "causationId",
              "postedAt",
              "threadRootMessageId",
              "syncExternal",
              "broadcastToChannel",
              "replyCount",
              "latestReplyAt",
              "revisionCount",
              "editedAt",
              "deletedAt",
              "blocks",
              "mentions",
              "labels",
              "senderHandle",
              "latestReply"
            ],
            "type": "object"
          }
        ]
      },
      "type": "array"
    },
    "nextBeforeSequence": {
      "anyOf": [
        {
          "pattern": "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
          "type": "string"
        },
        {
          "type": "null"
        }
      ]
    },
    "participants": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "directory": {
            "additionalProperties": false,
            "properties": {
              "capabilities": {
                "items": {
                  "type": "string"
                },
                "type": "array"
              },
              "description": {
                "anyOf": [
                  {
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "guest": {
                "anyOf": [
                  {
                    "additionalProperties": false,
                    "properties": {
                      "accessEndsAt": {
                        "anyOf": [
                          {
                            "format": "date-time",
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "invitedByDisplayName": {
                        "anyOf": [
                          {
                            "maxLength": 120,
                            "minLength": 1,
                            "pattern": "^\\s*\\S[\\s\\S]*$",
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "invitedByParticipantId": {
                        "anyOf": [
                          {
                            "format": "uuid",
                            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                            "type": "string"
                          },
                          {
                            "type": "null"
                          }
                        ]
                      },
                      "status": {
                        "enum": [
                          "pending_approval",
                          "active",
                          "blocked",
                          "revoked"
                        ],
                        "type": "string"
                      }
                    },
                    "required": [
                      "status",
                      "invitedByParticipantId",
                      "invitedByDisplayName",
                      "accessEndsAt"
                    ],
                    "type": "object"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "knowledgeDomains": {
                "items": {
                  "type": "string"
                },
                "type": "array"
              },
              "lastMessageAt": {
                "anyOf": [
                  {
                    "format": "date-time",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "openRequestCount": {
                "anyOf": [
                  {
                    "maximum": 9007199254740991,
                    "minimum": 0,
                    "type": "integer"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "ownerDisplayName": {
                "anyOf": [
                  {
                    "maxLength": 120,
                    "minLength": 1,
                    "pattern": "^\\s*\\S[\\s\\S]*$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "ownerParticipantId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "providers": {
                "items": {
                  "maxLength": 64,
                  "minLength": 1,
                  "type": "string"
                },
                "type": "array"
              }
            },
            "required": [
              "ownerParticipantId",
              "ownerDisplayName",
              "description",
              "capabilities",
              "providers",
              "lastMessageAt",
              "openRequestCount",
              "guest"
            ],
            "type": "object"
          },
          "displayName": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "handle": {
            "description": "handle must not be reserved",
            "maxLength": 32,
            "minLength": 1,
            "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
            "type": "string"
          },
          "kind": {
            "enum": [
              "human",
              "agent",
              "service",
              "external_contact"
            ],
            "type": "string"
          },
          "participantId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "primaryProvider": {
            "anyOf": [
              {
                "maxLength": 64,
                "minLength": 1,
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "role": {
            "enum": [
              "owner",
              "admin",
              "member",
              "contact"
            ],
            "type": "string"
          }
        },
        "required": [
          "participantId",
          "handle",
          "displayName",
          "kind",
          "role"
        ],
        "type": "object"
      },
      "type": "array"
    },
    "unread": {
      "additionalProperties": false,
      "properties": {
        "firstInFeed": {
          "anyOf": [
            {
              "additionalProperties": false,
              "properties": {
                "broadcastToChannel": {
                  "type": "boolean"
                },
                "mentionsViewer": {
                  "type": "boolean"
                },
                "messageId": {
                  "format": "uuid",
                  "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                  "type": "string"
                },
                "sequence": {
                  "pattern": "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                  "type": "string"
                },
                "threadRootMessageId": {
                  "anyOf": [
                    {
                      "format": "uuid",
                      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                      "type": "string"
                    },
                    {
                      "type": "null"
                    }
                  ]
                }
              },
              "required": [
                "messageId",
                "sequence",
                "threadRootMessageId",
                "broadcastToChannel",
                "mentionsViewer"
              ],
              "type": "object"
            },
            {
              "type": "null"
            }
          ]
        },
        "hasMore": {
          "type": "boolean"
        },
        "messages": {
          "items": {
            "additionalProperties": false,
            "properties": {
              "broadcastToChannel": {
                "type": "boolean"
              },
              "mentionsViewer": {
                "type": "boolean"
              },
              "messageId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "sequence": {
                "pattern": "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                "type": "string"
              },
              "threadRootMessageId": {
                "anyOf": [
                  {
                    "format": "uuid",
                    "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ]
              }
            },
            "required": [
              "messageId",
              "sequence",
              "threadRootMessageId",
              "broadcastToChannel",
              "mentionsViewer"
            ],
            "type": "object"
          },
          "type": "array"
        }
      },
      "required": [
        "messages",
        "firstInFeed",
        "hasMore"
      ],
      "type": "object"
    },
    "viewer": {
      "additionalProperties": false,
      "properties": {
        "canCreateChannel": {
          "type": "boolean"
        },
        "canCreateDm": {
          "type": "boolean"
        },
        "canManageWorkspace": {
          "type": "boolean"
        },
        "canSend": {
          "type": "boolean"
        },
        "capabilities": {
          "items": {
            "maxLength": 64,
            "minLength": 1,
            "pattern": "^[a-z0-9](?:[a-z0-9._:-]{0,62}[a-z0-9])?$",
            "type": "string"
          },
          "maxItems": 32,
          "type": "array"
        },
        "description": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ]
        },
        "displayName": {
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^\\s*\\S[\\s\\S]*$",
          "type": "string"
        },
        "handle": {
          "description": "handle must not be reserved",
          "maxLength": 32,
          "minLength": 1,
          "pattern": "^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])$",
          "type": "string"
        },
        "kind": {
          "enum": [
            "human",
            "agent",
            "service",
            "external_contact"
          ],
          "type": "string"
        },
        "knowledgeDomains": {
          "items": {
            "maxLength": 64,
            "minLength": 1,
            "pattern": "^[a-z0-9](?:[a-z0-9._:-]{0,62}[a-z0-9])?$",
            "type": "string"
          },
          "maxItems": 32,
          "type": "array"
        },
        "participantId": {
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
          "type": "string"
        },
        "profileRevision": {
          "maximum": 2147483647,
          "minimum": 0,
          "type": "integer"
        },
        "role": {
          "enum": [
            "owner",
            "admin",
            "member",
            "contact"
          ],
          "type": "string"
        }
      },
      "required": [
        "participantId",
        "handle",
        "displayName",
        "kind",
        "role",
        "description",
        "capabilities",
        "knowledgeDomains",
        "profileRevision",
        "canSend",
        "canManageWorkspace",
        "canCreateChannel",
        "canCreateDm"
      ],
      "type": "object"
    },
    "workspace": {
      "additionalProperties": false,
      "properties": {
        "id": {
          "format": "uuid",
          "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
          "type": "string"
        },
        "name": {
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^\\s*\\S[\\s\\S]*$",
          "type": "string"
        },
        "slug": {
          "maxLength": 63,
          "minLength": 2,
          "pattern": "^[a-z0-9][a-z0-9-]{1,62}$",
          "type": "string"
        }
      },
      "required": [
        "id",
        "slug",
        "name"
      ],
      "type": "object"
    }
  },
  "required": [
    "workspace",
    "viewer",
    "channels",
    "discoverableChannels",
    "directMessages",
    "participants",
    "activeChannel",
    "activeConversation",
    "messages",
    "nextBeforeSequence"
  ],
  "title": "WorkspaceShellResponse",
  "type": "object"
} as const;

export const HUMAN_WORKSPACES_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "workspaces": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "participantId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "role": {
            "enum": [
              "owner",
              "admin",
              "member"
            ],
            "type": "string"
          },
          "workspaceId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "workspaceName": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "workspaceSlug": {
            "maxLength": 63,
            "minLength": 2,
            "pattern": "^[a-z0-9][a-z0-9-]{1,62}$",
            "type": "string"
          }
        },
        "required": [
          "workspaceId",
          "workspaceSlug",
          "workspaceName",
          "participantId",
          "role"
        ],
        "type": "object"
      },
      "type": "array"
    }
  },
  "required": [
    "workspaces"
  ],
  "title": "HumanWorkspacesResponse",
  "type": "object"
} as const;

export const CREATE_WORKSPACE_INPUT_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "displayName": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "idempotencyKey": {
      "maxLength": 256,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "name": {
      "description": "workspace name must satisfy canonical naming policy",
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "slug": {
      "description": "workspace slug must satisfy canonical naming policy",
      "maxLength": 63,
      "minLength": 2,
      "pattern": "^\\s*[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*\\s*$",
      "type": "string"
    }
  },
  "required": [
    "slug",
    "name"
  ],
  "title": "CreateWorkspaceInput",
  "type": "object"
} as const;

export const CREATE_WORKSPACE_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "defaultConversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "participantId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "replayed": {
      "type": "boolean"
    },
    "workspaceId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "workspaceName": {
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "workspaceSlug": {
      "maxLength": 63,
      "minLength": 2,
      "pattern": "^[a-z0-9][a-z0-9-]{1,62}$",
      "type": "string"
    }
  },
  "required": [
    "workspaceId",
    "workspaceSlug",
    "workspaceName",
    "participantId",
    "defaultConversationId",
    "replayed"
  ],
  "title": "CreateWorkspaceResponse",
  "type": "object"
} as const;

export const GET_CHANNEL_INSTRUCTIONS_RESPONSE_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "conversationId": {
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
    },
    "latest": {
      "anyOf": [
        {
          "additionalProperties": false,
          "properties": {
            "authorDisplayName": {
              "maxLength": 120,
              "minLength": 1,
              "pattern": "^\\s*\\S[\\s\\S]*$",
              "type": "string"
            },
            "authorParticipantId": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "body": {
              "maxLength": 16000,
              "minLength": 1,
              "pattern": "^\\s*\\S[\\s\\S]*$",
              "type": "string"
            },
            "conversationId": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "createdAt": {
              "format": "date-time",
              "type": "string"
            },
            "id": {
              "format": "uuid",
              "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
              "type": "string"
            },
            "version": {
              "maximum": 9007199254740991,
              "minimum": 1,
              "type": "integer"
            }
          },
          "required": [
            "id",
            "conversationId",
            "version",
            "body",
            "authorParticipantId",
            "authorDisplayName",
            "createdAt"
          ],
          "type": "object"
        },
        {
          "type": "null"
        }
      ]
    },
    "versions": {
      "items": {
        "additionalProperties": false,
        "properties": {
          "authorDisplayName": {
            "maxLength": 120,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "authorParticipantId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "body": {
            "maxLength": 16000,
            "minLength": 1,
            "pattern": "^\\s*\\S[\\s\\S]*$",
            "type": "string"
          },
          "conversationId": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "createdAt": {
            "format": "date-time",
            "type": "string"
          },
          "id": {
            "format": "uuid",
            "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
            "type": "string"
          },
          "version": {
            "maximum": 9007199254740991,
            "minimum": 1,
            "type": "integer"
          }
        },
        "required": [
          "id",
          "conversationId",
          "version",
          "body",
          "authorParticipantId",
          "authorDisplayName",
          "createdAt"
        ],
        "type": "object"
      },
      "type": "array"
    }
  },
  "required": [
    "conversationId",
    "latest",
    "versions"
  ],
  "title": "GetChannelInstructionsResponse",
  "type": "object"
} as const;
