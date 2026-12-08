export interface TextBlockDto {
  readonly text: string;
  readonly type: "text";
}

export interface MessageMentionDto {
  readonly displayName: string;
  readonly participantId: string;
}

export type ConversationMessageDto = {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
  })[]];
  readonly broadcastToChannel: boolean;
  readonly conversationId: string;
  readonly deletedAt: null;
  readonly editedAt: string | null;
  readonly id: string;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly ({
    readonly displayName: string;
    readonly participantId: string;
  })[];
  readonly postedAt: string;
  readonly replyCount: number;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly status: "live";
  readonly threadRootMessageId: string | null;
} | {
  readonly blocks: readonly [];
  readonly broadcastToChannel: boolean;
  readonly conversationId: string;
  readonly deletedAt: string;
  readonly editedAt: string | null;
  readonly id: string;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly [];
  readonly postedAt: string;
  readonly replyCount: number;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly status: "deleted";
  readonly threadRootMessageId: string | null;
};

export interface SendMessageInputDto {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
  })[]];
  readonly broadcastToChannel?: boolean;
  readonly conversationId: string;
  readonly idempotencyKey: string;
  readonly mentionParticipantIds?: readonly (string)[];
  readonly threadRootMessageId?: string;
}

export interface SendMessageResponseDto {
  readonly broadcastToChannel: boolean;
  readonly conversationId: string;
  readonly id: string;
  readonly inboxCount: number;
  readonly mentionParticipantIds: readonly (string)[];
  readonly postedAt: string;
  readonly replayed: boolean;
  readonly sequence: string;
  readonly threadRootMessageId: string | null;
}

export interface EditMessageInputDto {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
  })[]];
  readonly conversationId: string;
  readonly expectedRevision?: number;
  readonly mentionParticipantIds?: readonly (string)[];
  readonly messageId: string;
}

export interface EditMessageResponseDto {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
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
  readonly conversationId: string;
  readonly messageId: string;
}

export interface DeleteMessageResponseDto {
  readonly alreadyDeleted: boolean;
  readonly conversationId: string;
  readonly deletedAt: string;
  readonly deletedByParticipantId: string;
  readonly id: string;
  readonly sequence: string;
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
      readonly text: string;
      readonly type: "text";
    }, ...({
      readonly text: string;
      readonly type: "text";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly participantId: string;
    })[];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "live";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "deleted";
    readonly threadRootMessageId: string | null;
  })[];
  readonly root: {
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    }, ...({
      readonly text: string;
      readonly type: "text";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly participantId: string;
    })[];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "live";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "deleted";
    readonly threadRootMessageId: string | null;
  };
}

export interface MessageRevisionDto {
  readonly createdAt: string;
  readonly editedByDisplayName: string;
  readonly editedByParticipantId: string;
  readonly id: string;
  readonly previousBlocks: readonly [{
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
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
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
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
      readonly text: string;
      readonly type: "text";
    }, ...({
      readonly text: string;
      readonly type: "text";
    })[]];
    readonly revisionNumber: number;
  })[];
}

export interface SearchMessageHitDto {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
  })[]];
  readonly broadcastToChannel: boolean;
  readonly channelName: string | null;
  readonly channelSlug: string | null;
  readonly conversationId: string;
  readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly editedAt: string | null;
  readonly mentions: readonly ({
    readonly displayName: string;
    readonly participantId: string;
  })[];
  readonly messageId: string;
  readonly postedAt: string;
  readonly senderDisplayName: string;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly snippet: string;
  readonly threadRootMessageId: string | null;
}

export interface SearchMessagesInputDto {
  readonly conversationId?: string;
  readonly limit?: number;
  readonly query: string;
  readonly senderParticipantId?: string;
}

export interface SearchMessagesResponseDto {
  readonly hits: readonly ({
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    }, ...({
      readonly text: string;
      readonly type: "text";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly channelName: string | null;
    readonly channelSlug: string | null;
    readonly conversationId: string;
    readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
    readonly editedAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly participantId: string;
    })[];
    readonly messageId: string;
    readonly postedAt: string;
    readonly senderDisplayName: string;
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
  readonly instructionVersion: number;
  readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly memberParticipantIds: readonly (string)[];
  readonly name: string | null;
  readonly purpose: string | null;
  readonly slug: string | null;
}

export interface CreateChannelInputDto {
  readonly initialInstructions?: string;
  readonly kind?: "public_channel" | "private_channel";
  readonly memberParticipantIds?: readonly (string)[];
  readonly name: string;
  readonly purpose?: string;
  readonly slug: string;
}

export interface UpdateChannelInputDto {
  readonly conversationId: string;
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
}

export interface IssueStreamTicketResponseDto {
  readonly conversationId: string | null;
  readonly expiresAt: string;
  readonly streamExpiresAt: string;
  readonly ticket: string;
}

export interface WorkspaceShellInputDto {
  readonly channelSlug?: string;
  readonly conversationId?: string;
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
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export interface WorkspaceShellChannelDto {
  readonly archivedAt: string | null;
  readonly conversationId: string;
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
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
  })[];
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
}

export interface WorkspaceShellParticipantDto {
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly participantId: string;
  readonly role: "owner" | "admin" | "member" | "contact";
}

export type WorkspaceShellActiveConversationDto = {
  readonly channel: {
    readonly archivedAt: string | null;
    readonly conversationId: string;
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
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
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
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly workspaceRole: "owner" | "admin" | "member" | "contact";
  })[];
} | null;

export type WorkspaceShellMessageDto = {
  readonly blocks: readonly [{
    readonly text: string;
    readonly type: "text";
  }, ...({
    readonly text: string;
    readonly type: "text";
  })[]];
  readonly broadcastToChannel: boolean;
  readonly conversationId: string;
  readonly deletedAt: null;
  readonly editedAt: string | null;
  readonly id: string;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly ({
    readonly displayName: string;
    readonly participantId: string;
  })[];
  readonly postedAt: string;
  readonly replyCount: number;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly status: "live";
  readonly threadRootMessageId: string | null;
} | {
  readonly blocks: readonly [];
  readonly broadcastToChannel: boolean;
  readonly conversationId: string;
  readonly deletedAt: string;
  readonly editedAt: string | null;
  readonly id: string;
  readonly latestReplyAt: string | null;
  readonly mentions: readonly [];
  readonly postedAt: string;
  readonly replyCount: number;
  readonly revisionCount: number;
  readonly senderDisplayName: string;
  readonly senderParticipantId: string;
  readonly sequence: string;
  readonly status: "deleted";
  readonly threadRootMessageId: string | null;
};

export interface WorkspaceShellResponseDto {
  readonly activeChannel: {
    readonly archivedAt: string | null;
    readonly conversationId: string;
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
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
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
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
      readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    })[];
  } | null;
  readonly channels: readonly ({
    readonly archivedAt: string | null;
    readonly conversationId: string;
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
      readonly kind: "human" | "agent" | "service" | "external_contact";
      readonly participantId: string;
    })[];
    readonly unreadCount: number;
    readonly unreadMentionCount: number;
  })[];
  readonly discoverableChannels: readonly ({
    readonly canJoin: boolean;
    readonly conversationId: string;
    readonly isMember: boolean;
    readonly name: string;
    readonly purpose: string;
    readonly slug: string;
  })[];
  readonly messages: readonly ({
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    }, ...({
      readonly text: string;
      readonly type: "text";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly participantId: string;
    })[];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "live";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "deleted";
    readonly threadRootMessageId: string | null;
  })[];
  readonly participants: readonly ({
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly role: "owner" | "admin" | "member" | "contact";
  })[];
  readonly viewer: {
    readonly canCreateChannel: boolean;
    readonly canCreateDm: boolean;
    readonly canManageWorkspace: boolean;
    readonly canSend: boolean;
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly participantId: string;
    readonly role: "owner" | "admin" | "member" | "contact";
  };
  readonly workspace: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
  };
}

export interface CreateConnectionInputDto {
  readonly destinationUrl?: string | null;
  readonly displayName?: string;
  readonly participantId?: string;
  readonly participantKind?: "agent" | "service";
  readonly provider: string;
  readonly transport: "mcp" | "webhook" | "rest" | "a2a";
}

export interface CreateConnectionResponseDto {
  readonly connectionId: string;
  readonly createdAt: string;
  readonly destinationUrl: string | null;
  readonly participantDisplayName: string;
  readonly participantId: string;
  readonly participantKind: "agent" | "service";
  readonly provider: string;
  readonly status: "active" | "revoked";
  readonly transport: "mcp" | "webhook" | "rest" | "a2a";
  readonly workspaceId: string;
}

export interface ConnectionSummaryDto {
  readonly activeInboundSecretCount: number;
  readonly activeOutboundSecretCount: number;
  readonly connectionId: string;
  readonly createdAt: string;
  readonly destinationUrl: string | null;
  readonly participantDisplayName: string;
  readonly participantId: string;
  readonly participantKind: "agent" | "service";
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
    readonly createdAt: string;
    readonly destinationUrl: string | null;
    readonly participantDisplayName: string;
    readonly participantId: string;
    readonly participantKind: "agent" | "service";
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
  readonly destinationUrl: string | null;
}

export interface UpdateConnectionResponseDto {
  readonly connectionId: string;
  readonly destinationUrl: string | null;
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

export interface IssueCredentialInputDto {
  readonly connectionId: string;
  readonly expiresAt?: string | null;
  readonly scopes: readonly ["messages:send" | "messages:read" | "channels:write" | "conversations:write", ...("messages:send" | "messages:read" | "channels:write" | "conversations:write")[]];
}

export interface IssueCredentialResponseDto {
  readonly connectionId: string;
  readonly createdAt: string;
  readonly credentialId: string;
  readonly expiresAt: string | null;
  readonly participantId: string;
  readonly rawToken: string;
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write")[];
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
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write")[];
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
    readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write")[];
    readonly tokenHint: string | null;
    readonly tokenPrefix: string | null;
    readonly workspaceId: string;
  })[];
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
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write")[];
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
  readonly scopes: readonly ["messages:send" | "messages:read" | "channels:write" | "conversations:write", ...("messages:send" | "messages:read" | "channels:write" | "conversations:write")[]];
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
  readonly scopes: readonly ("messages:send" | "messages:read" | "channels:write" | "conversations:write")[];
}

export interface InboxPollInputDto {
  readonly afterCursor?: string;
  readonly limit?: number;
  readonly unreadOnly?: boolean;
}

export interface InboxItemDto {
  readonly channelName: string | null;
  readonly channelSlug: string | null;
  readonly conversationKind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly inboxCursor: string;
  readonly message: {
    readonly blocks: readonly [{
      readonly text: string;
      readonly type: "text";
    }, ...({
      readonly text: string;
      readonly type: "text";
    })[]];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: null;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly ({
      readonly displayName: string;
      readonly participantId: string;
    })[];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "live";
    readonly threadRootMessageId: string | null;
  } | {
    readonly blocks: readonly [];
    readonly broadcastToChannel: boolean;
    readonly conversationId: string;
    readonly deletedAt: string;
    readonly editedAt: string | null;
    readonly id: string;
    readonly latestReplyAt: string | null;
    readonly mentions: readonly [];
    readonly postedAt: string;
    readonly replyCount: number;
    readonly revisionCount: number;
    readonly senderDisplayName: string;
    readonly senderParticipantId: string;
    readonly sequence: string;
    readonly status: "deleted";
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
        readonly text: string;
        readonly type: "text";
      }, ...({
        readonly text: string;
        readonly type: "text";
      })[]];
      readonly broadcastToChannel: boolean;
      readonly conversationId: string;
      readonly deletedAt: null;
      readonly editedAt: string | null;
      readonly id: string;
      readonly latestReplyAt: string | null;
      readonly mentions: readonly ({
        readonly displayName: string;
        readonly participantId: string;
      })[];
      readonly postedAt: string;
      readonly replyCount: number;
      readonly revisionCount: number;
      readonly senderDisplayName: string;
      readonly senderParticipantId: string;
      readonly sequence: string;
      readonly status: "live";
      readonly threadRootMessageId: string | null;
    } | {
      readonly blocks: readonly [];
      readonly broadcastToChannel: boolean;
      readonly conversationId: string;
      readonly deletedAt: string;
      readonly editedAt: string | null;
      readonly id: string;
      readonly latestReplyAt: string | null;
      readonly mentions: readonly [];
      readonly postedAt: string;
      readonly replyCount: number;
      readonly revisionCount: number;
      readonly senderDisplayName: string;
      readonly senderParticipantId: string;
      readonly sequence: string;
      readonly status: "deleted";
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
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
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

export interface ApiErrorDto {
  readonly code: ApiErrorCode;
  readonly message: string;
}

export type DoorName = "trpc" | "rest" | "mcp";

export const SEND_MESSAGE_INPUT_JSON_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "additionalProperties": false,
  "properties": {
    "blocks": {
      "items": {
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
      "maxItems": 64,
      "minItems": 1,
      "prefixItems": [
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
        }
      ],
      "type": "array"
    },
    "broadcastToChannel": {
      "type": "boolean"
    },
    "conversationId": {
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
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
      "type": "string"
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
    "postedAt": {
      "format": "date-time",
      "type": "string"
    },
    "replayed": {
      "type": "boolean"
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
                "items": {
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
                "maxItems": 64,
                "minItems": 1,
                "prefixItems": [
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
                  }
                ],
                "type": "array"
              },
              "broadcastToChannel": {
                "type": "boolean"
              },
              "conversationId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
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
              "id": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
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
                    "participantId": {
                      "format": "uuid",
                      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                      "type": "string"
                    }
                  },
                  "required": [
                    "participantId",
                    "displayName"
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
              "replyCount": {
                "maximum": 2147483647,
                "minimum": 0,
                "type": "integer"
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
              "senderParticipantId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
              },
              "sequence": {
                "pattern": "^(?:[1-9][0-9]{0,17}|[1-8][0-9]{18}|9[01][0-9]{17}|92[01][0-9]{16}|922[0-2][0-9]{15}|9223[0-2][0-9]{14}|92233[0-6][0-9]{13}|922337[01][0-9]{12}|92233720[0-2][0-9]{10}|922337203[0-5][0-9]{9}|9223372036[0-7][0-9]{8}|92233720368[0-4][0-9]{7}|922337203685[0-3][0-9]{6}|9223372036854[0-6][0-9]{5}|92233720368547[0-6][0-9]{4}|922337203685477[0-4][0-9]{3}|9223372036854775[0-7][0-9]{2}|922337203685477580[0-7])$",
                "type": "string"
              },
              "status": {
                "enum": [
                  "live"
                ],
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
              "status",
              "id",
              "conversationId",
              "senderParticipantId",
              "senderDisplayName",
              "sequence",
              "postedAt",
              "threadRootMessageId",
              "broadcastToChannel",
              "replyCount",
              "latestReplyAt",
              "revisionCount",
              "editedAt",
              "deletedAt",
              "blocks",
              "mentions"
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
              "conversationId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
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
              "id": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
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
              "replyCount": {
                "maximum": 2147483647,
                "minimum": 0,
                "type": "integer"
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
              "senderParticipantId": {
                "format": "uuid",
                "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|[fF]{8}-[fF]{4}-[fF]{4}-[fF]{4}-[fF]{12})$",
                "type": "string"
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
              "postedAt",
              "threadRootMessageId",
              "broadcastToChannel",
              "replyCount",
              "latestReplyAt",
              "revisionCount",
              "editedAt",
              "deletedAt",
              "blocks",
              "mentions"
            ],
            "type": "object"
          }
        ]
      },
      "type": "array"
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
          "displayName",
          "kind",
          "role"
        ],
        "type": "object"
      },
      "type": "array"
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
        "displayName": {
          "maxLength": 120,
          "minLength": 1,
          "pattern": "^\\s*\\S[\\s\\S]*$",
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
        "displayName",
        "kind",
        "role",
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
    "messages"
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
      "maxLength": 120,
      "minLength": 1,
      "pattern": "^\\s*\\S[\\s\\S]*$",
      "type": "string"
    },
    "slug": {
      "allOf": [
        {
          "not": {
            "pattern": "^\\s*(?:[aA][dD][mM][iI][nN]|[aA][pP][iI]|[aA][uU][tT][hH]|[hH][eE][aA][lL][tT][hH]|[iI][nN][vV][iI][tT][eE]|[iI][nN][vV][iI][tT][eE][sS]|[lL][oO][gG][iI][nN]|[lL][oO][gG][oO][uU][tT]|[mM][cC][pP]|[nN][eE][wW]|[oO][nN][bB][oO][aA][rR][dD][iI][nN][gG]|[oO][pP][eE][nN][aA][pP][iI]|[sS][eE][tT][tT][iI][nN][gG][sS]|[sS][iI][gG][nN][uU][pP]|[tT][rR][pP][cC]|[vV]1|[wW][eE][bB][hH][oO][oO][kK][sS])\\s*$"
          }
        }
      ],
      "maxLength": 63,
      "minLength": 2,
      "pattern": "^\\s*[a-zA-Z0-9][a-zA-Z0-9-]{1,62}\\s*$",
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
