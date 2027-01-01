import {
  parseConversationId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type WorkspaceId,
} from "@nech/auth";
import { Effect, Schema } from "effect";
import {
  ConversationMessageSchema,
  HandleSchema,
  InvalidInput,
  parseGroupFilter,
  IsoUtcTimestampSchema,
  MAX_FEED_PAGE_LIMIT,
  NonNegativeSequenceStringSchema,
  PrimaryProviderSchema,
  SequenceStringSchema,
  toConversationMessageWireRecord,
  UuidStringSchema,
  type ConversationMessage,
  type ConversationMessageSnapshot,
  type ConversationUnavailable,
  type Forbidden,
  type OutputEncodingFailure,
  type StorageUnavailable,
  type Unauthenticated,
} from "./messaging";
import { ParticipantProfileSchema } from "./participant-profiles";
import {
  ChannelKindSchema,
  ChannelPurposeSchema,
  ChannelSlugSchema,
  ConversationMemberRoleSchema,
  GetChannelInstructionsResponseSchema,
  NonBlankNameSchema,
  toChannelInstructionsWireRecord,
  WorkspaceSlugSchema,
  type ChannelInstructionsSnapshot,
  type ChannelKind,
  type ConversationMemberRole,
} from "./workspaces";

export {
  ChannelSlugSchema,
  NonNegativeSequenceStringSchema,
  WorkspaceSlugSchema,
};

export const DEFAULT_SHELL_MESSAGE_LIMIT = 50;
export const MAX_SHELL_MESSAGE_LIMIT = MAX_FEED_PAGE_LIMIT;

const NonNegativeIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const ShellParticipantKindSchema = Schema.Literals([
  "human",
  "agent",
  "service",
  "external_contact",
]);

export const ShellParticipantRoleSchema = Schema.Literals([
  "owner",
  "admin",
  "member",
  "contact",
]);

export const ShellDirectMessageKindSchema = Schema.Literals(["dm", "group_dm"]);

export const HumanWorkspaceMembershipSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  workspaceSlug: WorkspaceSlugSchema,
  workspaceName: NonBlankNameSchema,
  participantId: UuidStringSchema,
  role: Schema.Literals(["owner", "admin", "member"]),
});

export const HumanWorkspacesResponseSchema = Schema.Struct({
  workspaces: Schema.Array(HumanWorkspaceMembershipSchema),
});

export const WorkspaceShellInputSchema = Schema.Struct({
  groupPrefix: Schema.optionalKey(Schema.String),
  channelSlug: Schema.optionalKey(ChannelSlugSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
  messageLimit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_SHELL_MESSAGE_LIMIT),
    ),
  ),
  includeDirectory: Schema.optionalKey(Schema.Boolean),
  includeUnread: Schema.optionalKey(Schema.Boolean),
});

export const WorkspaceShellChannelSchema = Schema.Struct({
  groupPath: Schema.NullOr(Schema.String),
  conversationId: UuidStringSchema,
  slug: ChannelSlugSchema,
  name: NonBlankNameSchema,
  purpose: ChannelPurposeSchema,
  kind: ChannelKindSchema,
  lastSequence: NonNegativeSequenceStringSchema,
  lastReadSequence: NonNegativeSequenceStringSchema,
  unreadCount: NonNegativeIntSchema,
  unreadMentionCount: NonNegativeIntSchema,
  instructionVersion: NonNegativeIntSchema,
  archivedAt: Schema.NullOr(IsoUtcTimestampSchema),
  viewerRole: ConversationMemberRoleSchema,
});

export const WorkspaceShellDiscoverableChannelSchema = Schema.Struct({
  groupPath: Schema.NullOr(Schema.String),
  conversationId: UuidStringSchema,
  slug: ChannelSlugSchema,
  name: NonBlankNameSchema,
  purpose: ChannelPurposeSchema,
  isMember: Schema.Boolean,
  canJoin: Schema.Boolean,
});

export const ParticipantDirectoryFactsSchema = Schema.Struct({
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  ownerDisplayName: Schema.NullOr(NonBlankNameSchema),
  description: Schema.NullOr(Schema.String),
  capabilities: Schema.Array(Schema.String),
  knowledgeDomains: Schema.optionalKey(Schema.Array(Schema.String)),
  providers: Schema.Array(PrimaryProviderSchema),
  lastMessageAt: Schema.NullOr(IsoUtcTimestampSchema),
  openRequestCount: Schema.NullOr(NonNegativeIntSchema),
  guest: Schema.NullOr(
    Schema.Struct({
      status: Schema.Literals([
        "pending_approval",
        "active",
        "blocked",
        "revoked",
      ]),
      invitedByParticipantId: Schema.NullOr(UuidStringSchema),
      invitedByDisplayName: Schema.NullOr(NonBlankNameSchema),
      accessEndsAt: Schema.NullOr(IsoUtcTimestampSchema),
    }),
  ),
});

export const WorkspaceShellParticipantSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: HandleSchema,
  displayName: NonBlankNameSchema,
  kind: ShellParticipantKindSchema,
  role: ShellParticipantRoleSchema,
  primaryProvider: Schema.optionalKey(Schema.NullOr(PrimaryProviderSchema)),
  directory: Schema.optionalKey(ParticipantDirectoryFactsSchema),
});

export const WorkspaceShellConversationMemberSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: HandleSchema,
  displayName: NonBlankNameSchema,
  kind: ShellParticipantKindSchema,
  workspaceRole: ShellParticipantRoleSchema,
  conversationRole: ConversationMemberRoleSchema,
  primaryProvider: Schema.optionalKey(Schema.NullOr(PrimaryProviderSchema)),
});

export const WorkspaceShellDirectMessageParticipantSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: HandleSchema,
  displayName: NonBlankNameSchema,
  kind: ShellParticipantKindSchema,
});

export const WorkspaceShellDirectMessageSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  kind: ShellDirectMessageKindSchema,
  lastSequence: NonNegativeSequenceStringSchema,
  lastReadSequence: NonNegativeSequenceStringSchema,
  unreadCount: NonNegativeIntSchema,
  unreadMentionCount: NonNegativeIntSchema,
  participants: Schema.Array(WorkspaceShellDirectMessageParticipantSchema),
});

export const WorkspaceShellActiveChannelSchema = Schema.Struct({
  kind: Schema.Literal("channel"),
  channel: WorkspaceShellChannelSchema,
  instructions: GetChannelInstructionsResponseSchema,
  members: Schema.Array(WorkspaceShellConversationMemberSchema),
});

export const WorkspaceShellActiveDirectMessageSchema = Schema.Struct({
  kind: Schema.Literal("direct_message"),
  directMessage: WorkspaceShellDirectMessageSchema,
  members: Schema.Array(WorkspaceShellConversationMemberSchema),
});

export const WorkspaceShellActiveConversationSchema = Schema.Union([
  WorkspaceShellActiveChannelSchema,
  WorkspaceShellActiveDirectMessageSchema,
]);

export const WorkspaceShellMessageSchema = ConversationMessageSchema;

export const WorkspaceShellViewerSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: HandleSchema,
  displayName: NonBlankNameSchema,
  kind: ShellParticipantKindSchema,
  role: ShellParticipantRoleSchema,
  description: ParticipantProfileSchema.fields.description,
  capabilities: ParticipantProfileSchema.fields.capabilities,
  knowledgeDomains: ParticipantProfileSchema.fields.knowledgeDomains,
  profileRevision: ParticipantProfileSchema.fields.profileRevision,
  canSend: Schema.Boolean,
  canManageWorkspace: Schema.Boolean,
  canCreateChannel: Schema.Boolean,
  canCreateDm: Schema.Boolean,
});

export const WorkspaceShellWorkspaceSchema = Schema.Struct({
  id: UuidStringSchema,
  slug: WorkspaceSlugSchema,
  name: NonBlankNameSchema,
});

export const WorkspaceShellUnreadMessageSchema = Schema.Struct({
  messageId: UuidStringSchema,
  sequence: SequenceStringSchema,
  threadRootMessageId: Schema.NullOr(UuidStringSchema),
  broadcastToChannel: Schema.Boolean,
  mentionsViewer: Schema.Boolean,
});

export const WorkspaceShellUnreadSchema = Schema.Struct({
  messages: Schema.Array(WorkspaceShellUnreadMessageSchema),
  firstInFeed: Schema.NullOr(WorkspaceShellUnreadMessageSchema),
  hasMore: Schema.Boolean,
});

export const WorkspaceShellResponseSchema = Schema.Struct({
  workspace: WorkspaceShellWorkspaceSchema,
  viewer: WorkspaceShellViewerSchema,
  channels: Schema.Array(WorkspaceShellChannelSchema),
  discoverableChannels: Schema.Array(WorkspaceShellDiscoverableChannelSchema),
  directMessages: Schema.Array(WorkspaceShellDirectMessageSchema),
  participants: Schema.Array(WorkspaceShellParticipantSchema),
  activeChannel: Schema.NullOr(WorkspaceShellChannelSchema),
  activeConversation: Schema.NullOr(WorkspaceShellActiveConversationSchema),
  messages: Schema.Array(WorkspaceShellMessageSchema),
  nextBeforeSequence: Schema.NullOr(SequenceStringSchema),
  unread: Schema.optionalKey(WorkspaceShellUnreadSchema),
});

export type HumanWorkspaceMembershipDto = Schema.Schema.Type<
  typeof HumanWorkspaceMembershipSchema
>;
export type HumanWorkspacesResponse = Schema.Schema.Type<
  typeof HumanWorkspacesResponseSchema
>;
export type WorkspaceShellInput = Schema.Schema.Type<
  typeof WorkspaceShellInputSchema
>;
export type WorkspaceShellChannel = Schema.Schema.Type<
  typeof WorkspaceShellChannelSchema
>;
export type WorkspaceShellDiscoverableChannel = Schema.Schema.Type<
  typeof WorkspaceShellDiscoverableChannelSchema
>;
export type ParticipantDirectoryFacts = Schema.Schema.Type<
  typeof ParticipantDirectoryFactsSchema
>;
export type WorkspaceShellParticipant = Schema.Schema.Type<
  typeof WorkspaceShellParticipantSchema
>;
export type WorkspaceShellConversationMember = Schema.Schema.Type<
  typeof WorkspaceShellConversationMemberSchema
>;
export type WorkspaceShellDirectMessage = Schema.Schema.Type<
  typeof WorkspaceShellDirectMessageSchema
>;
export type WorkspaceShellActiveConversation = Schema.Schema.Type<
  typeof WorkspaceShellActiveConversationSchema
>;
export type WorkspaceShellMessage = ConversationMessage;
export type WorkspaceShellViewer = Schema.Schema.Type<
  typeof WorkspaceShellViewerSchema
>;
export type WorkspaceShellUnread = Schema.Schema.Type<
  typeof WorkspaceShellUnreadSchema
>;
export type WorkspaceShellResponse = Schema.Schema.Type<
  typeof WorkspaceShellResponseSchema
>;

export type WorkspaceShellLoadFailure =
  Forbidden | ConversationUnavailable | StorageUnavailable;

export type LoadWorkspaceShellFailure =
  | InvalidInput
  | Unauthenticated
  | WorkspaceShellLoadFailure
  | OutputEncodingFailure;

export interface LoadWorkspaceShellQuery {
  readonly groupPrefix?: string | undefined;
  readonly _tag: "LoadWorkspaceShellQuery";
  readonly channelSlug?: string | undefined;
  readonly conversationId?: ConversationId | undefined;
  readonly messageLimit: number;
  readonly includeDirectory: boolean;
  readonly includeUnread: boolean;
}

export interface WorkspaceShellChannelSnapshot {
  readonly groupPath: string | null;
  readonly conversationId: ConversationId;
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly kind: ChannelKind;
  readonly lastSequence: bigint;
  readonly lastReadSequence: bigint;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
  readonly instructionVersion: number;
  readonly archivedAt: Date | null;
  readonly viewerRole: ConversationMemberRole;
}

export interface WorkspaceShellDiscoverableChannelSnapshot {
  readonly groupPath: string | null;
  readonly conversationId: ConversationId;
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly isMember: boolean;
  readonly canJoin: boolean;
}

export interface ParticipantDirectorySnapshot extends Omit<
  ParticipantDirectoryFacts,
  "lastMessageAt" | "guest"
> {
  readonly lastMessageAt: Date | null;
  readonly guest:
    | (Omit<NonNullable<ParticipantDirectoryFacts["guest"]>, "accessEndsAt"> & {
        readonly accessEndsAt: Date | null;
      })
    | null;
}

export interface WorkspaceShellParticipantSnapshot {
  readonly participantId: ParticipantId;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly role: "owner" | "admin" | "member" | "contact";
  readonly primaryProvider?: string | null | undefined;
  readonly directory?: ParticipantDirectorySnapshot | undefined;
}

export interface WorkspaceShellConversationMemberSnapshot {
  readonly participantId: ParticipantId;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly workspaceRole: "owner" | "admin" | "member" | "contact";
  readonly conversationRole: ConversationMemberRole;
  readonly primaryProvider?: string | null | undefined;
}

export interface WorkspaceShellDirectMessageSnapshot {
  readonly conversationId: ConversationId;
  readonly kind: "dm" | "group_dm";
  readonly lastSequence: bigint;
  readonly lastReadSequence: bigint;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
  readonly participants: readonly {
    readonly participantId: ParticipantId;
    readonly handle: string;
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
  }[];
}

export type WorkspaceShellActiveConversationSnapshot =
  | {
      readonly kind: "channel";
      readonly channel: WorkspaceShellChannelSnapshot;
      readonly instructions: ChannelInstructionsSnapshot;
      readonly members: readonly WorkspaceShellConversationMemberSnapshot[];
    }
  | {
      readonly kind: "direct_message";
      readonly directMessage: WorkspaceShellDirectMessageSnapshot;
      readonly members: readonly WorkspaceShellConversationMemberSnapshot[];
    };

export type WorkspaceShellMessageSnapshot = ConversationMessageSnapshot;

export interface WorkspaceShellUnreadMessageSnapshot {
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly threadRootMessageId: MessageId | null;
  readonly broadcastToChannel: boolean;
  readonly mentionsViewer: boolean;
}

export interface WorkspaceShellUnreadSnapshot {
  readonly messages: readonly WorkspaceShellUnreadMessageSnapshot[];
  readonly firstInFeed: WorkspaceShellUnreadMessageSnapshot | null;
  readonly hasMore: boolean;
}

export interface WorkspaceShellSnapshot {
  readonly workspace: {
    readonly id: WorkspaceId;
    readonly slug: string;
    readonly name: string;
  };
  readonly viewer: {
    readonly participantId: ParticipantId;
    readonly handle: string;
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly role: "owner" | "admin" | "member" | "contact";
    readonly description: string | null;
    readonly capabilities: readonly string[];
    readonly knowledgeDomains: readonly string[];
    readonly profileRevision: number;
    readonly canSend: boolean;
    readonly canManageWorkspace: boolean;
    readonly canCreateChannel: boolean;
    readonly canCreateDm: boolean;
  };
  readonly channels: readonly WorkspaceShellChannelSnapshot[];
  readonly discoverableChannels: readonly WorkspaceShellDiscoverableChannelSnapshot[];
  readonly directMessages: readonly WorkspaceShellDirectMessageSnapshot[];
  readonly participants: readonly WorkspaceShellParticipantSnapshot[];
  readonly activeChannel: WorkspaceShellChannelSnapshot | null;
  readonly activeConversation: WorkspaceShellActiveConversationSnapshot | null;
  readonly messages: readonly WorkspaceShellMessageSnapshot[];
  readonly nextBeforeSequence: bigint | null;
  readonly unread?: WorkspaceShellUnreadSnapshot | undefined;
}

export function parseWorkspaceShellQuery(
  input: WorkspaceShellInput,
): Effect.Effect<LoadWorkspaceShellQuery, InvalidInput> {
  const groupPrefix = parseGroupFilter(input.groupPrefix);
  if (groupPrefix instanceof InvalidInput) return Effect.fail(groupPrefix);
  if (input.channelSlug !== undefined && input.conversationId !== undefined) {
    return Effect.fail(
      new InvalidInput({
        reason: "specify either channelSlug or conversationId, not both",
        issues: ["specify either channelSlug or conversationId, not both"],
      }),
    );
  }
  let parsedConvId: ConversationId | undefined;
  if (input.conversationId !== undefined) {
    const checked = parseConversationId(input.conversationId);
    if (!checked.ok) {
      return Effect.fail(
        new InvalidInput({
          reason: "invalid conversation identifier",
          issues: ["invalid conversation identifier"],
        }),
      );
    }
    parsedConvId = checked.value;
  }
  const limit = input.messageLimit ?? DEFAULT_SHELL_MESSAGE_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_SHELL_MESSAGE_LIMIT
  ) {
    return Effect.fail(
      new InvalidInput({
        reason: `messageLimit must be between 1 and ${MAX_SHELL_MESSAGE_LIMIT}`,
        issues: [
          `messageLimit must be between 1 and ${MAX_SHELL_MESSAGE_LIMIT}`,
        ],
      }),
    );
  }
  return Effect.succeed({
    _tag: "LoadWorkspaceShellQuery",
    ...(groupPrefix !== undefined ? { groupPrefix } : {}),
    ...(input.channelSlug !== undefined
      ? { channelSlug: input.channelSlug }
      : {}),
    ...(parsedConvId !== undefined ? { conversationId: parsedConvId } : {}),
    messageLimit: limit,
    includeDirectory: input.includeDirectory === true,
    includeUnread: input.includeUnread === true,
  });
}

function toShellChannelWire(
  channel: WorkspaceShellChannelSnapshot,
): WorkspaceShellChannel {
  return {
    conversationId: channel.conversationId,
    slug: channel.slug,
    groupPath: channel.groupPath,
    name: channel.name,
    purpose: channel.purpose,
    kind: channel.kind,
    lastSequence: channel.lastSequence.toString(),
    lastReadSequence: channel.lastReadSequence.toString(),
    unreadCount: channel.unreadCount,
    unreadMentionCount: channel.unreadMentionCount,
    instructionVersion: channel.instructionVersion,
    archivedAt:
      channel.archivedAt === null ? null : channel.archivedAt.toISOString(),
    viewerRole: channel.viewerRole,
  };
}

function toShellDirectMessageWire(
  dm: WorkspaceShellDirectMessageSnapshot,
): WorkspaceShellDirectMessage {
  return {
    conversationId: dm.conversationId,
    kind: dm.kind,
    lastSequence: dm.lastSequence.toString(),
    lastReadSequence: dm.lastReadSequence.toString(),
    unreadCount: dm.unreadCount,
    unreadMentionCount: dm.unreadMentionCount,
    participants: dm.participants.map((member) => ({
      participantId: member.participantId,
      handle: member.handle,
      displayName: member.displayName,
      kind: member.kind,
    })),
  };
}

function toShellConversationMemberWire(
  member: WorkspaceShellConversationMemberSnapshot,
): WorkspaceShellConversationMember {
  return {
    participantId: member.participantId,
    handle: member.handle,
    displayName: member.displayName,
    kind: member.kind,
    workspaceRole: member.workspaceRole,
    conversationRole: member.conversationRole,
    ...(member.primaryProvider !== undefined
      ? { primaryProvider: member.primaryProvider }
      : {}),
  };
}

function toParticipantDirectoryWire(
  directory: ParticipantDirectorySnapshot,
): ParticipantDirectoryFacts {
  return {
    ownerParticipantId: directory.ownerParticipantId,
    ownerDisplayName: directory.ownerDisplayName,
    description: directory.description,
    capabilities: [...directory.capabilities],
    knowledgeDomains: [...(directory.knowledgeDomains ?? [])],
    providers: [...directory.providers],
    lastMessageAt: directory.lastMessageAt?.toISOString() ?? null,
    openRequestCount: directory.openRequestCount,
    guest:
      directory.guest === null
        ? null
        : {
            status: directory.guest.status,
            invitedByParticipantId: directory.guest.invitedByParticipantId,
            invitedByDisplayName: directory.guest.invitedByDisplayName,
            accessEndsAt: directory.guest.accessEndsAt?.toISOString() ?? null,
          },
  };
}

function toActiveConversationWire(
  active: WorkspaceShellActiveConversationSnapshot,
): WorkspaceShellActiveConversation {
  switch (active.kind) {
    case "channel":
      return {
        kind: "channel",
        channel: toShellChannelWire(active.channel),
        instructions: toChannelInstructionsWireRecord(active.instructions),
        members: active.members.map(toShellConversationMemberWire),
      };
    case "direct_message":
      return {
        kind: "direct_message",
        directMessage: toShellDirectMessageWire(active.directMessage),
        members: active.members.map(toShellConversationMemberWire),
      };
    default: {
      const unhandled: never = active;
      return unhandled;
    }
  }
}

function toUnreadMessageWire(message: WorkspaceShellUnreadMessageSnapshot) {
  return {
    messageId: message.messageId,
    sequence: message.sequence.toString(),
    threadRootMessageId: message.threadRootMessageId,
    broadcastToChannel: message.broadcastToChannel,
    mentionsViewer: message.mentionsViewer,
  };
}

export function toWorkspaceShellWireRecord(
  snapshot: WorkspaceShellSnapshot,
): WorkspaceShellResponse {
  return {
    workspace: {
      id: snapshot.workspace.id,
      slug: snapshot.workspace.slug,
      name: snapshot.workspace.name,
    },
    viewer: {
      participantId: snapshot.viewer.participantId,
      handle: snapshot.viewer.handle,
      displayName: snapshot.viewer.displayName,
      kind: snapshot.viewer.kind,
      role: snapshot.viewer.role,
      description: snapshot.viewer.description,
      capabilities: [...snapshot.viewer.capabilities],
      knowledgeDomains: [...snapshot.viewer.knowledgeDomains],
      profileRevision: snapshot.viewer.profileRevision,
      canSend: snapshot.viewer.canSend,
      canManageWorkspace: snapshot.viewer.canManageWorkspace,
      canCreateChannel: snapshot.viewer.canCreateChannel,
      canCreateDm: snapshot.viewer.canCreateDm,
    },
    channels: snapshot.channels.map(toShellChannelWire),
    discoverableChannels: snapshot.discoverableChannels.map((channel) => ({
      conversationId: channel.conversationId,
      slug: channel.slug,
      groupPath: channel.groupPath,
      name: channel.name,
      purpose: channel.purpose,
      isMember: channel.isMember,
      canJoin: channel.canJoin,
    })),
    directMessages: snapshot.directMessages.map(toShellDirectMessageWire),
    participants: snapshot.participants.map((participant) => ({
      participantId: participant.participantId,
      handle: participant.handle,
      displayName: participant.displayName,
      kind: participant.kind,
      role: participant.role,
      ...(participant.primaryProvider !== undefined
        ? { primaryProvider: participant.primaryProvider }
        : {}),
      ...(participant.directory !== undefined
        ? { directory: toParticipantDirectoryWire(participant.directory) }
        : {}),
    })),
    activeChannel:
      snapshot.activeChannel === null
        ? null
        : toShellChannelWire(snapshot.activeChannel),
    activeConversation:
      snapshot.activeConversation === null
        ? null
        : toActiveConversationWire(snapshot.activeConversation),
    messages: snapshot.messages.map(toConversationMessageWireRecord),
    nextBeforeSequence:
      snapshot.nextBeforeSequence === null
        ? null
        : snapshot.nextBeforeSequence.toString(),
    ...(snapshot.unread !== undefined
      ? {
          unread: {
            messages: snapshot.unread.messages.map(toUnreadMessageWire),
            firstInFeed:
              snapshot.unread.firstInFeed === null
                ? null
                : toUnreadMessageWire(snapshot.unread.firstInFeed),
            hasMore: snapshot.unread.hasMore,
          },
        }
      : {}),
  };
}
