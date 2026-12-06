import type {
  ConversationId,
  MessageId,
  ParticipantId,
  WorkspaceId,
} from "@nech/auth";
import { Effect, Schema } from "effect";
import {
  InvalidInput,
  IsoUtcTimestampSchema,
  SequenceStringSchema,
  TextBlockSchema,
  UuidStringSchema,
  type ConversationUnavailable,
  type Forbidden,
  type OutputEncodingFailure,
  type StorageUnavailable,
  type TextBlock,
  type Unauthenticated,
} from "./messaging";

export const DEFAULT_SHELL_MESSAGE_LIMIT = 50;
export const MAX_SHELL_MESSAGE_LIMIT = 100;

export const WorkspaceSlugSchema = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,62}$/, {
    toJsonSchema: () => ({ pattern: "^[a-z0-9][a-z0-9-]{1,62}$" }),
  }),
);

export const ChannelSlugSchema = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,62}$/, {
    toJsonSchema: () => ({ pattern: "^[a-z0-9][a-z0-9-]{0,62}$" }),
  }),
);

export const NonNegativeSequenceStringSchema = Schema.String.check(
  Schema.isPattern(/^(0|[1-9][0-9]*)$/, {
    toJsonSchema: () => ({ pattern: "^(0|[1-9][0-9]*)$" }),
  }),
);

export const HumanWorkspaceMembershipSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  workspaceSlug: WorkspaceSlugSchema,
  workspaceName: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(160),
  ),
  participantId: UuidStringSchema,
  role: Schema.Literals(["owner", "admin", "member"]),
});

export const HumanWorkspacesResponseSchema = Schema.Struct({
  workspaces: Schema.Array(HumanWorkspaceMembershipSchema),
});

export const WorkspaceShellInputSchema = Schema.Struct({
  channelSlug: Schema.optionalKey(ChannelSlugSchema),
  messageLimit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_SHELL_MESSAGE_LIMIT),
    ),
  ),
});

export const WorkspaceShellChannelSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  slug: ChannelSlugSchema,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  purpose: Schema.String.check(Schema.isMaxLength(1000)),
  kind: Schema.Literals(["public_channel", "private_channel"]),
  lastSequence: NonNegativeSequenceStringSchema,
});

export const WorkspaceShellMessageSchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  senderDisplayName: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(160),
  ),
  sequence: SequenceStringSchema,
  postedAt: IsoUtcTimestampSchema,
  blocks: Schema.Array(TextBlockSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(64),
  ),
});

export const WorkspaceShellViewerSchema = Schema.Struct({
  participantId: UuidStringSchema,
  displayName: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(160),
  ),
  kind: Schema.Literals(["human", "agent", "service", "external_contact"]),
  role: Schema.Literals(["owner", "admin", "member", "contact"]),
  canSend: Schema.Boolean,
});

export const WorkspaceShellWorkspaceSchema = Schema.Struct({
  id: UuidStringSchema,
  slug: WorkspaceSlugSchema,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
});

export const WorkspaceShellResponseSchema = Schema.Struct({
  workspace: WorkspaceShellWorkspaceSchema,
  viewer: WorkspaceShellViewerSchema,
  channels: Schema.Array(WorkspaceShellChannelSchema),
  activeChannel: Schema.NullOr(WorkspaceShellChannelSchema),
  messages: Schema.Array(WorkspaceShellMessageSchema),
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
export type WorkspaceShellMessage = Schema.Schema.Type<
  typeof WorkspaceShellMessageSchema
>;
export type WorkspaceShellViewer = Schema.Schema.Type<
  typeof WorkspaceShellViewerSchema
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
  readonly _tag: "LoadWorkspaceShellQuery";
  readonly channelSlug?: string | undefined;
  readonly messageLimit: number;
}

export interface WorkspaceShellChannelSnapshot {
  readonly conversationId: ConversationId;
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly kind: "public_channel" | "private_channel";
  readonly lastSequence: bigint;
}

export interface WorkspaceShellMessageSnapshot {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly sequence: bigint;
  readonly postedAt: Date;
  readonly blocks: readonly TextBlock[];
}

export interface WorkspaceShellSnapshot {
  readonly workspace: {
    readonly id: WorkspaceId;
    readonly slug: string;
    readonly name: string;
  };
  readonly viewer: {
    readonly participantId: ParticipantId;
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly role: "owner" | "admin" | "member" | "contact";
    readonly canSend: boolean;
  };
  readonly channels: readonly WorkspaceShellChannelSnapshot[];
  readonly activeChannel: WorkspaceShellChannelSnapshot | null;
  readonly messages: readonly WorkspaceShellMessageSnapshot[];
}

export function parseWorkspaceShellQuery(
  input: WorkspaceShellInput,
): Effect.Effect<LoadWorkspaceShellQuery, InvalidInput> {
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
    ...(input.channelSlug !== undefined
      ? { channelSlug: input.channelSlug }
      : {}),
    messageLimit: limit,
  });
}

function toShellChannelWire(
  channel: WorkspaceShellChannelSnapshot,
): WorkspaceShellChannel {
  return {
    conversationId: channel.conversationId,
    slug: channel.slug,
    name: channel.name,
    purpose: channel.purpose,
    kind: channel.kind,
    lastSequence: channel.lastSequence.toString(),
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
      displayName: snapshot.viewer.displayName,
      kind: snapshot.viewer.kind,
      role: snapshot.viewer.role,
      canSend: snapshot.viewer.canSend,
    },
    channels: snapshot.channels.map(toShellChannelWire),
    activeChannel:
      snapshot.activeChannel === null
        ? null
        : toShellChannelWire(snapshot.activeChannel),
    messages: snapshot.messages.map((message) => ({
      id: message.id,
      conversationId: message.conversationId,
      senderParticipantId: message.senderParticipantId,
      senderDisplayName: message.senderDisplayName,
      sequence: message.sequence.toString(),
      postedAt: message.postedAt.toISOString(),
      blocks: message.blocks,
    })),
  };
}
