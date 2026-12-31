import { parseChannelGroupPath } from "./channel-group";
import type { QuotaExceeded } from "./billing";
import {
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceInviteId,
  type ChannelInstructionId,
  type ConversationId,
  type IdempotencyKey,
  type ParticipantId,
  type WorkspaceId,
  type WorkspaceInviteId,
} from "@nech/auth";
import {
  countCodePoints,
  describeWorkspaceNamingRejection,
  MAX_WORKSPACE_NAME_CODE_POINTS,
  MAX_WORKSPACE_SLUG_LENGTH,
  MIN_WORKSPACE_SLUG_LENGTH,
  normalizeLegacyWorkspaceSlugStructurally,
  normalizeWorkspaceNameStructurally,
  parseWorkspaceNaming,
  WORKSPACE_SLUG_INPUT_CANONICAL_PATTERN,
  WORKSPACE_SLUG_LEGACY_INPUT_PATTERN,
  WORKSPACE_SLUG_LEGACY_PATTERN,
} from "@nech/contracts";
import { Effect, Schema } from "effect";
import {
  Conflict,
  Forbidden,
  IdempotencyConflict,
  InvalidInput,
  InviteUnavailable,
  IsoUtcTimestampSchema,
  OutputEncodingFailure,
  RateLimited,
  StorageUnavailable,
  Unauthenticated,
  UuidStringSchema,
  type ConversationUnavailable,
} from "./messaging";

export const DEFAULT_INVITE_EXPIRY_HOURS = 72;
export const MAX_INVITE_EXPIRY_HOURS = 168;
export const DEFAULT_OWNER_DISPLAY_NAME = "Workspace Owner";
export const DEFAULT_MEMBER_DISPLAY_NAME = "Workspace Member";

const CHANNEL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CHANNEL_SLUG_INPUT_PATTERN = /^\s*[a-zA-Z0-9][a-zA-Z0-9-]{0,62}\s*$/;

export const WorkspaceSlugSchema = Schema.String.check(
  Schema.isMinCodePoints(MIN_WORKSPACE_SLUG_LENGTH),
  Schema.isMaxCodePoints(MAX_WORKSPACE_SLUG_LENGTH),
  Schema.isPattern(WORKSPACE_SLUG_LEGACY_PATTERN, {
    toJsonSchema: () => ({ pattern: "^[a-z0-9][a-z0-9-]{1,62}$" }),
  }),
);

export const WorkspaceSlugInputSchema = Schema.String.check(
  Schema.isMinCodePoints(MIN_WORKSPACE_SLUG_LENGTH),
  Schema.isMaxCodePoints(MAX_WORKSPACE_SLUG_LENGTH),
  Schema.isPattern(WORKSPACE_SLUG_INPUT_CANONICAL_PATTERN, {
    toJsonSchema: () => ({
      pattern: "^\\s*[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*\\s*$",
    }),
  }),
  Schema.makeFilter((value) => parseWorkspaceNaming({ slug: value }).ok, {
    description: "workspace slug must satisfy canonical naming policy",
    toJsonSchema: () => ({}),
  }),
);

export const WorkspaceNameInputSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_WORKSPACE_NAME_CODE_POINTS),
  Schema.isPattern(/^\s*\S[\s\S]*$/, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
  Schema.makeFilter((value) => parseWorkspaceNaming({ name: value }).ok, {
    description: "workspace name must satisfy canonical naming policy",
    toJsonSchema: () => ({}),
  }),
);

const WorkspaceSlugRenameInputSchema = Schema.String.check(
  Schema.isMinCodePoints(MIN_WORKSPACE_SLUG_LENGTH),
  Schema.isMaxCodePoints(MAX_WORKSPACE_SLUG_LENGTH),
  Schema.isPattern(WORKSPACE_SLUG_LEGACY_INPUT_PATTERN, {
    toJsonSchema: () => ({
      pattern: "^\\s*[a-zA-Z0-9][a-zA-Z0-9-]{1,62}\\s*$",
    }),
  }),
  Schema.makeFilter(
    (value) => normalizeLegacyWorkspaceSlugStructurally(value) !== undefined,
    {
      description: "workspace slug must be 2 to 63 ASCII slug characters",
      toJsonSchema: () => ({}),
    },
  ),
);

const WorkspaceNameRenameInputSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_WORKSPACE_NAME_CODE_POINTS),
  Schema.isPattern(/^\s*\S[\s\S]*$/, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
  Schema.makeFilter(
    (value) => normalizeWorkspaceNameStructurally(value) !== undefined,
    {
      description: "workspace name must be 1 to 120 visible characters",
      toJsonSchema: () => ({}),
    },
  ),
);

export const ChannelSlugSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(63),
  Schema.isPattern(CHANNEL_SLUG_PATTERN, {
    toJsonSchema: () => ({ pattern: "^[a-z0-9][a-z0-9-]{0,62}$" }),
  }),
);

export const ChannelSlugInputSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(63),
  Schema.isPattern(CHANNEL_SLUG_INPUT_PATTERN, {
    toJsonSchema: () => ({
      pattern: "^\\s*[a-zA-Z0-9][a-zA-Z0-9-]{0,62}\\s*$",
    }),
  }),
);

export const NonBlankNameSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(120),
  Schema.isPattern(/^\s*\S[\s\S]*$/, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

export const ChannelPurposeSchema = Schema.String.check(
  Schema.isMaxCodePoints(1000),
);

export const InstructionBodySchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(16000),
  Schema.isPattern(/^\s*\S[\s\S]*$/, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

export const NonBlankTokenSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(256),
  Schema.isPattern(/^\s*\S[\s\S]*$/, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

export const WorkspaceInviteRoleSchema = Schema.Literals(["admin", "member"]);
export const WorkspaceInviteStatusSchema = Schema.Literals([
  "active",
  "redeemed",
  "revoked",
  "expired",
  "issuer_invalid",
]);
export const ChannelKindSchema = Schema.Literals([
  "public_channel",
  "private_channel",
]);
export const ConversationKindSchema = Schema.Literals([
  "public_channel",
  "private_channel",
  "dm",
  "group_dm",
]);
export const ChannelMemberAssignableRoleSchema = Schema.Literals([
  "owner",
  "member",
]);
export const ConversationMemberRoleSchema = Schema.Literals([
  "owner",
  "member",
  "guest",
]);

export const CreateWorkspaceInputSchema = Schema.Struct({
  slug: WorkspaceSlugInputSchema,
  name: WorkspaceNameInputSchema,
  displayName: Schema.optionalKey(NonBlankNameSchema),
  idempotencyKey: Schema.optionalKey(NonBlankTokenSchema),
});

export const CreateWorkspaceResponseSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  workspaceSlug: WorkspaceSlugSchema,
  workspaceName: NonBlankNameSchema,
  participantId: UuidStringSchema,
  defaultConversationId: UuidStringSchema,
  replayed: Schema.Boolean,
});

export const RenameWorkspaceInputSchema = Schema.Struct({
  slug: Schema.optionalKey(WorkspaceSlugRenameInputSchema),
  name: Schema.optionalKey(WorkspaceNameRenameInputSchema),
}).check(
  Schema.makeFilter(
    (value) => value.slug !== undefined || value.name !== undefined,
    {
      description: "at least one of slug or name is required",
      toJsonSchema: () => ({}),
    },
  ),
);

export const RenameWorkspaceResponseSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  workspaceSlug: WorkspaceSlugSchema,
  workspaceName: NonBlankNameSchema,
  unchanged: Schema.Boolean,
});

export const PreviewWorkspaceInviteInputSchema = Schema.Struct({
  token: NonBlankTokenSchema,
});

export const PreviewWorkspaceInviteResponseSchema = Schema.Struct({
  workspaceSlug: WorkspaceSlugSchema,
  workspaceName: NonBlankNameSchema,
  role: WorkspaceInviteRoleSchema,
  expiresAt: IsoUtcTimestampSchema,
});

export const RedeemWorkspaceInviteInputSchema = Schema.Struct({
  token: NonBlankTokenSchema,
  displayName: Schema.optionalKey(NonBlankNameSchema),
});

export const RedeemWorkspaceInviteResponseSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  workspaceSlug: WorkspaceSlugSchema,
  workspaceName: NonBlankNameSchema,
  participantId: UuidStringSchema,
  role: WorkspaceInviteRoleSchema,
  defaultConversationId: Schema.NullOr(UuidStringSchema),
});

export const WorkspaceInviteSummarySchema = Schema.Struct({
  id: UuidStringSchema,
  role: WorkspaceInviteRoleSchema,
  createdByParticipantId: UuidStringSchema,
  redeemedByParticipantId: Schema.NullOr(UuidStringSchema),
  redeemedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
  expiresAt: IsoUtcTimestampSchema,
  createdAt: IsoUtcTimestampSchema,
  status: WorkspaceInviteStatusSchema,
});

export const IssueWorkspaceInviteInputSchema = Schema.Struct({
  role: Schema.optionalKey(WorkspaceInviteRoleSchema),
  expiresInHours: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_INVITE_EXPIRY_HOURS),
    ),
  ),
});

export const IssueWorkspaceInviteResponseSchema = Schema.Struct({
  invite: WorkspaceInviteSummarySchema,
  rawToken: Schema.String.check(
    Schema.isMinLength(16),
    Schema.isMaxLength(256),
  ),
});

export const ListWorkspaceInvitesInputSchema = Schema.Struct({});

export const ListWorkspaceInvitesResponseSchema = Schema.Struct({
  invites: Schema.Array(WorkspaceInviteSummarySchema),
});

export const RevokeWorkspaceInviteInputSchema = Schema.Struct({
  inviteId: UuidStringSchema,
});

export const RevokeWorkspaceInviteResponseSchema = Schema.Struct({
  invite: WorkspaceInviteSummarySchema,
});

export const ConversationMembershipResponseSchema = Schema.Struct({
  groupPath: Schema.NullOr(Schema.String),
  conversationId: UuidStringSchema,
  kind: ConversationKindSchema,
  slug: Schema.NullOr(ChannelSlugSchema),
  name: Schema.NullOr(NonBlankNameSchema),
  purpose: Schema.NullOr(ChannelPurposeSchema),
  instructionVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  archivedAt: Schema.NullOr(IsoUtcTimestampSchema),
  memberParticipantIds: Schema.Array(UuidStringSchema),
});

export const CreateChannelInputSchema = Schema.Struct({
  groupPath: Schema.optionalKey(Schema.String),
  slug: ChannelSlugInputSchema,
  name: NonBlankNameSchema,
  purpose: Schema.optionalKey(ChannelPurposeSchema),
  kind: Schema.optionalKey(ChannelKindSchema),
  initialInstructions: Schema.optionalKey(InstructionBodySchema),
  memberParticipantIds: Schema.optionalKey(
    Schema.Array(UuidStringSchema).check(Schema.isMaxLength(50)),
  ),
});

export const UpdateChannelInputSchema = Schema.Struct({
  groupPath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  conversationId: UuidStringSchema,
  slug: Schema.optionalKey(ChannelSlugInputSchema),
  name: Schema.optionalKey(NonBlankNameSchema),
  purpose: Schema.optionalKey(ChannelPurposeSchema),
});

export const ArchiveChannelInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
});

export const JoinChannelInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
});

export const LeaveConversationInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
});

export const LeaveConversationResponseSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  left: Schema.Literal(true),
});

export const AddConversationMemberInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  participantId: UuidStringSchema,
  role: Schema.optionalKey(ChannelMemberAssignableRoleSchema),
});

export const RemoveConversationMemberInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  participantId: UuidStringSchema,
});

export const UpdateChannelMemberRoleInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  participantId: UuidStringSchema,
  role: ChannelMemberAssignableRoleSchema,
});

export const ChannelInstructionVersionSchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  body: InstructionBodySchema,
  authorParticipantId: UuidStringSchema,
  authorDisplayName: NonBlankNameSchema,
  createdAt: IsoUtcTimestampSchema,
});

export const GetChannelInstructionsInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
});

export const GetChannelInstructionsResponseSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  latest: Schema.NullOr(ChannelInstructionVersionSchema),
  versions: Schema.Array(ChannelInstructionVersionSchema),
});

export const PublishChannelInstructionsInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  body: InstructionBodySchema,
});

export const PublishChannelInstructionsResponseSchema = Schema.Struct({
  instruction: ChannelInstructionVersionSchema,
});

export const CreateDirectMessageInputSchema = Schema.Struct({
  participantIds: Schema.Array(UuidStringSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(49),
  ),
});

export type WorkspaceInviteRole = Schema.Schema.Type<
  typeof WorkspaceInviteRoleSchema
>;
export type WorkspaceInviteStatus = Schema.Schema.Type<
  typeof WorkspaceInviteStatusSchema
>;
export type ChannelKind = Schema.Schema.Type<typeof ChannelKindSchema>;
export type ConversationKind = Schema.Schema.Type<
  typeof ConversationKindSchema
>;
export type ChannelMemberAssignableRole = Schema.Schema.Type<
  typeof ChannelMemberAssignableRoleSchema
>;
export type ConversationMemberRole = Schema.Schema.Type<
  typeof ConversationMemberRoleSchema
>;

export type CreateWorkspaceInput = Schema.Schema.Type<
  typeof CreateWorkspaceInputSchema
>;
export type CreateWorkspaceResponse = Schema.Schema.Type<
  typeof CreateWorkspaceResponseSchema
>;
export type RenameWorkspaceInput = Schema.Schema.Type<
  typeof RenameWorkspaceInputSchema
>;
export type RenameWorkspaceResponse = Schema.Schema.Type<
  typeof RenameWorkspaceResponseSchema
>;
export type PreviewWorkspaceInviteInput = Schema.Schema.Type<
  typeof PreviewWorkspaceInviteInputSchema
>;
export type PreviewWorkspaceInviteResponse = Schema.Schema.Type<
  typeof PreviewWorkspaceInviteResponseSchema
>;
export type RedeemWorkspaceInviteInput = Schema.Schema.Type<
  typeof RedeemWorkspaceInviteInputSchema
>;
export type RedeemWorkspaceInviteResponse = Schema.Schema.Type<
  typeof RedeemWorkspaceInviteResponseSchema
>;
export type WorkspaceInviteSummaryDto = Schema.Schema.Type<
  typeof WorkspaceInviteSummarySchema
>;
export type IssueWorkspaceInviteInput = Schema.Schema.Type<
  typeof IssueWorkspaceInviteInputSchema
>;
export type IssueWorkspaceInviteResponse = Schema.Schema.Type<
  typeof IssueWorkspaceInviteResponseSchema
>;
export type ListWorkspaceInvitesInput = Schema.Schema.Type<
  typeof ListWorkspaceInvitesInputSchema
>;
export type ListWorkspaceInvitesResponse = Schema.Schema.Type<
  typeof ListWorkspaceInvitesResponseSchema
>;
export type RevokeWorkspaceInviteInput = Schema.Schema.Type<
  typeof RevokeWorkspaceInviteInputSchema
>;
export type RevokeWorkspaceInviteResponse = Schema.Schema.Type<
  typeof RevokeWorkspaceInviteResponseSchema
>;
export type ConversationMembershipResponse = Schema.Schema.Type<
  typeof ConversationMembershipResponseSchema
>;
export type CreateChannelInput = Schema.Schema.Type<
  typeof CreateChannelInputSchema
>;
export type UpdateChannelInput = Schema.Schema.Type<
  typeof UpdateChannelInputSchema
>;
export type ArchiveChannelInput = Schema.Schema.Type<
  typeof ArchiveChannelInputSchema
>;
export type JoinChannelInput = Schema.Schema.Type<
  typeof JoinChannelInputSchema
>;
export type LeaveConversationInput = Schema.Schema.Type<
  typeof LeaveConversationInputSchema
>;
export type LeaveConversationResponse = Schema.Schema.Type<
  typeof LeaveConversationResponseSchema
>;
export type AddConversationMemberInput = Schema.Schema.Type<
  typeof AddConversationMemberInputSchema
>;
export type RemoveConversationMemberInput = Schema.Schema.Type<
  typeof RemoveConversationMemberInputSchema
>;
export type UpdateChannelMemberRoleInput = Schema.Schema.Type<
  typeof UpdateChannelMemberRoleInputSchema
>;
export type ChannelInstructionVersionDto = Schema.Schema.Type<
  typeof ChannelInstructionVersionSchema
>;
export type GetChannelInstructionsInput = Schema.Schema.Type<
  typeof GetChannelInstructionsInputSchema
>;
export type GetChannelInstructionsResponse = Schema.Schema.Type<
  typeof GetChannelInstructionsResponseSchema
>;
export type PublishChannelInstructionsInput = Schema.Schema.Type<
  typeof PublishChannelInstructionsInputSchema
>;
export type PublishChannelInstructionsResponse = Schema.Schema.Type<
  typeof PublishChannelInstructionsResponseSchema
>;
export type CreateDirectMessageInput = Schema.Schema.Type<
  typeof CreateDirectMessageInputSchema
>;

export type WorkspaceCreateDomainFailure =
  | InvalidInput
  | Unauthenticated
  | Conflict
  | IdempotencyConflict
  | RateLimited
  | StorageUnavailable
  | OutputEncodingFailure;

export type WorkspaceRenameDomainFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | Conflict
  | StorageUnavailable
  | OutputEncodingFailure;

export type InvitePreviewDomainFailure =
  | InvalidInput
  | Unauthenticated
  | InviteUnavailable
  | StorageUnavailable
  | OutputEncodingFailure;

export type InviteRedeemDomainFailure =
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | Conflict
  | InviteUnavailable
  | StorageUnavailable
  | OutputEncodingFailure;

export type InviteManageDomainFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | InviteUnavailable
  | StorageUnavailable
  | OutputEncodingFailure;

export type ConversationLifecycleDomainFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | Conflict
  | StorageUnavailable
  | OutputEncodingFailure;

export type WorkspaceOperationFailure =
  | QuotaExceeded
  | WorkspaceCreateDomainFailure
  | WorkspaceRenameDomainFailure
  | InvitePreviewDomainFailure
  | InviteRedeemDomainFailure
  | InviteManageDomainFailure
  | ConversationLifecycleDomainFailure;

export interface CreateWorkspaceCommand {
  readonly _tag: "CreateWorkspaceCommand";
  readonly slug: string;
  readonly name: string;
  readonly displayName: string;
  readonly idempotencyKey?: IdempotencyKey | undefined;
}

export interface CreatedWorkspaceSnapshot {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly participantId: ParticipantId;
  readonly defaultConversationId: ConversationId;
  readonly replayed: boolean;
}

export interface RenameWorkspaceCommand {
  readonly _tag: "RenameWorkspaceCommand";
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
}

export interface RenamedWorkspaceSnapshot {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly unchanged: boolean;
}

export interface PreviewWorkspaceInviteCommand {
  readonly _tag: "PreviewWorkspaceInviteCommand";
  readonly rawToken: string;
}

export interface WorkspaceInvitePreviewSnapshot {
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly role: WorkspaceInviteRole;
  readonly expiresAt: Date;
}

export interface RedeemWorkspaceInviteCommand {
  readonly _tag: "RedeemWorkspaceInviteCommand";
  readonly rawToken: string;
  readonly displayName: string;
}

export interface WorkspaceMembershipSnapshot {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly participantId: ParticipantId;
  readonly role: WorkspaceInviteRole;
  readonly defaultConversationId: ConversationId | null;
}

export interface WorkspaceInviteSnapshot {
  readonly id: WorkspaceInviteId;
  readonly role: WorkspaceInviteRole;
  readonly createdByParticipantId: ParticipantId;
  readonly redeemedByParticipantId: ParticipantId | null;
  readonly redeemedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly status: WorkspaceInviteStatus;
}

export interface IssuedWorkspaceInviteSnapshot {
  readonly invite: WorkspaceInviteSnapshot;
  readonly rawToken: string;
}

export interface IssueWorkspaceInviteCommand {
  readonly _tag: "IssueWorkspaceInviteCommand";
  readonly role: WorkspaceInviteRole;
  readonly expiresInHours: number;
}

export interface RevokeWorkspaceInviteCommand {
  readonly _tag: "RevokeWorkspaceInviteCommand";
  readonly inviteId: WorkspaceInviteId;
}

export interface ConversationMembershipSnapshot {
  readonly groupPath: string | null;
  readonly conversationId: ConversationId;
  readonly kind: ConversationKind;
  readonly slug: string | null;
  readonly name: string | null;
  readonly purpose: string | null;
  readonly instructionVersion: number;
  readonly archivedAt: Date | null;
  readonly memberParticipantIds: readonly ParticipantId[];
}

export interface CreateChannelCommand {
  readonly groupPath?: string | undefined;
  readonly _tag: "CreateChannelCommand";
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly kind: ChannelKind;
  readonly initialInstructions?: string | undefined;
  readonly memberParticipantIds?: readonly ParticipantId[] | undefined;
}

export interface UpdateChannelCommand {
  readonly groupPath?: string | null | undefined;
  readonly _tag: "UpdateChannelCommand";
  readonly conversationId: ConversationId;
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
  readonly purpose?: string | undefined;
}

export interface ConversationTargetCommand {
  readonly _tag: "ConversationTargetCommand";
  readonly conversationId: ConversationId;
}

export interface LeftConversationSnapshot {
  readonly conversationId: ConversationId;
  readonly left: true;
}

export interface AddConversationMemberCommand {
  readonly _tag: "AddConversationMemberCommand";
  readonly conversationId: ConversationId;
  readonly participantId: ParticipantId;
  readonly role?: ChannelMemberAssignableRole | undefined;
}

export interface RemoveConversationMemberCommand {
  readonly _tag: "RemoveConversationMemberCommand";
  readonly conversationId: ConversationId;
  readonly participantId: ParticipantId;
}

export interface UpdateChannelMemberRoleCommand {
  readonly _tag: "UpdateChannelMemberRoleCommand";
  readonly conversationId: ConversationId;
  readonly participantId: ParticipantId;
  readonly role: ChannelMemberAssignableRole;
}

export interface ChannelInstructionVersionSnapshot {
  readonly id: ChannelInstructionId;
  readonly conversationId: ConversationId;
  readonly version: number;
  readonly body: string;
  readonly authorParticipantId: ParticipantId;
  readonly authorDisplayName: string;
  readonly createdAt: Date;
}

export interface ChannelInstructionsSnapshot {
  readonly conversationId: ConversationId;
  readonly latest: ChannelInstructionVersionSnapshot | null;
  readonly versions: readonly ChannelInstructionVersionSnapshot[];
}

export interface PublishChannelInstructionsCommand {
  readonly _tag: "PublishChannelInstructionsCommand";
  readonly conversationId: ConversationId;
  readonly body: string;
}

export interface CreateDirectMessageCommand {
  readonly _tag: "CreateDirectMessageCommand";
  readonly participantIds: readonly ParticipantId[];
}

function failInvalid(reason: string): Effect.Effect<never, InvalidInput> {
  return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
}

export function parseCreateWorkspaceCommand(
  input: CreateWorkspaceInput,
): Effect.Effect<CreateWorkspaceCommand, InvalidInput> {
  const checked = parseWorkspaceNaming({
    slug: input.slug,
    name: input.name,
  });
  if (!checked.ok) {
    return failInvalid(describeWorkspaceNamingRejection(checked.rejection));
  }
  const normalizedSlug = checked.value.slug;
  const trimmedName = checked.value.name;
  if (normalizedSlug === undefined || trimmedName === undefined) {
    return failInvalid("workspace slug and name are required");
  }
  const resolvedDisplayName =
    input.displayName === undefined
      ? DEFAULT_OWNER_DISPLAY_NAME
      : input.displayName.trim();
  if (
    resolvedDisplayName.length === 0 ||
    (input.displayName !== undefined &&
      countCodePoints(input.displayName) > 120) ||
    countCodePoints(resolvedDisplayName) > 120
  ) {
    return failInvalid("display name must be 1 to 120 characters");
  }
  let parsedKey: IdempotencyKey | undefined;
  if (input.idempotencyKey !== undefined) {
    const checkedKey = parseIdempotencyKey(input.idempotencyKey);
    if (!checkedKey.ok) {
      return failInvalid("idempotencyKey must be between 1 and 256 characters");
    }
    parsedKey = checkedKey.value;
  }
  return Effect.succeed({
    _tag: "CreateWorkspaceCommand",
    slug: normalizedSlug,
    name: trimmedName,
    displayName: resolvedDisplayName,
    ...(parsedKey !== undefined ? { idempotencyKey: parsedKey } : {}),
  });
}

export function parseRenameWorkspaceCommand(
  input: RenameWorkspaceInput,
): Effect.Effect<RenameWorkspaceCommand, InvalidInput> {
  if (input.slug === undefined && input.name === undefined) {
    return failInvalid("at least one of slug or name is required");
  }
  let normalizedSlug: string | undefined;
  if (input.slug !== undefined) {
    normalizedSlug = normalizeLegacyWorkspaceSlugStructurally(input.slug);
    if (normalizedSlug === undefined) {
      return failInvalid(
        "workspace slug must be 2 to 63 lowercase letters, digits, or single interior hyphens",
      );
    }
  }
  let normalizedName: string | undefined;
  if (input.name !== undefined) {
    normalizedName = normalizeWorkspaceNameStructurally(input.name);
    if (normalizedName === undefined) {
      return failInvalid(
        "workspace name must be 1 to 120 visible characters without control characters",
      );
    }
  }
  return Effect.succeed({
    _tag: "RenameWorkspaceCommand",
    ...(normalizedSlug !== undefined ? { slug: normalizedSlug } : {}),
    ...(normalizedName !== undefined ? { name: normalizedName } : {}),
  });
}

export function parsePreviewWorkspaceInviteCommand(
  input: PreviewWorkspaceInviteInput,
): Effect.Effect<PreviewWorkspaceInviteCommand, InvalidInput> {
  const trimmed = input.token.trim();
  if (trimmed.length === 0 || trimmed.length > 256) {
    return failInvalid("invite token is required");
  }
  return Effect.succeed({
    _tag: "PreviewWorkspaceInviteCommand",
    rawToken: trimmed,
  });
}

export function parseRedeemWorkspaceInviteCommand(
  input: RedeemWorkspaceInviteInput,
): Effect.Effect<RedeemWorkspaceInviteCommand, InvalidInput> {
  const trimmedToken = input.token.trim();
  if (trimmedToken.length === 0 || trimmedToken.length > 256) {
    return failInvalid("invite token is required");
  }
  const resolvedDisplayName =
    input.displayName === undefined
      ? DEFAULT_MEMBER_DISPLAY_NAME
      : input.displayName.trim();
  if (
    resolvedDisplayName.length === 0 ||
    (input.displayName !== undefined &&
      countCodePoints(input.displayName) > 120) ||
    countCodePoints(resolvedDisplayName) > 120
  ) {
    return failInvalid("display name must be 1 to 120 characters");
  }
  return Effect.succeed({
    _tag: "RedeemWorkspaceInviteCommand",
    rawToken: trimmedToken,
    displayName: resolvedDisplayName,
  });
}

export function parseIssueWorkspaceInviteCommand(
  input: IssueWorkspaceInviteInput,
): Effect.Effect<IssueWorkspaceInviteCommand, InvalidInput> {
  const expiresInHours = input.expiresInHours ?? DEFAULT_INVITE_EXPIRY_HOURS;
  if (
    !Number.isSafeInteger(expiresInHours) ||
    expiresInHours < 1 ||
    expiresInHours > MAX_INVITE_EXPIRY_HOURS
  ) {
    return failInvalid(
      `expiresInHours must be between 1 and ${MAX_INVITE_EXPIRY_HOURS}`,
    );
  }
  return Effect.succeed({
    _tag: "IssueWorkspaceInviteCommand",
    role: input.role ?? "member",
    expiresInHours,
  });
}

export function parseRevokeWorkspaceInviteCommand(
  input: RevokeWorkspaceInviteInput,
): Effect.Effect<RevokeWorkspaceInviteCommand, InvalidInput> {
  const parsedId = parseWorkspaceInviteId(input.inviteId);
  if (!parsedId.ok) {
    return failInvalid("invalid workspace invite identifier");
  }
  return Effect.succeed({
    _tag: "RevokeWorkspaceInviteCommand",
    inviteId: parsedId.value,
  });
}

export function parseCreateChannelCommand(
  input: CreateChannelInput,
): Effect.Effect<CreateChannelCommand, InvalidInput> {
  const groupPath =
    typeof input.groupPath === "string"
      ? parseChannelGroupPath(input.groupPath)
      : input.groupPath;
  if (typeof input.groupPath === "string" && groupPath === null)
    return failInvalid("Use up to three group names such as ops/billing.");
  const normalizedSlug = input.slug.trim().toLowerCase();
  if (
    countCodePoints(input.slug) > 63 ||
    !CHANNEL_SLUG_PATTERN.test(normalizedSlug)
  ) {
    return failInvalid(
      "channel slug must use lowercase letters, digits, or hyphens (1-63 chars)",
    );
  }
  const trimmedName = input.name.trim();
  if (
    trimmedName.length === 0 ||
    countCodePoints(input.name) > 120 ||
    countCodePoints(trimmedName) > 120
  ) {
    return failInvalid("channel name must be 1 to 120 characters");
  }
  const purpose = (input.purpose ?? "").trim();
  if (
    (input.purpose !== undefined && countCodePoints(input.purpose) > 1000) ||
    countCodePoints(purpose) > 1000
  ) {
    return failInvalid("channel purpose must be 1000 characters or fewer");
  }
  if (
    input.initialInstructions !== undefined &&
    (input.initialInstructions.trim().length === 0 ||
      countCodePoints(input.initialInstructions) > 16000)
  ) {
    return failInvalid("channel instructions must be 1 to 16000 characters");
  }
  let memberIds: ParticipantId[] | undefined;
  if (input.memberParticipantIds !== undefined) {
    memberIds = [];
    for (const rawId of input.memberParticipantIds) {
      const parsed = parseParticipantId(rawId);
      if (!parsed.ok) {
        return failInvalid("invalid participant identifier");
      }
      memberIds.push(parsed.value);
    }
  }
  return Effect.succeed({
    _tag: "CreateChannelCommand",
    ...(groupPath != null ? { groupPath } : {}),
    slug: normalizedSlug,
    name: trimmedName,
    purpose,
    kind: input.kind ?? "public_channel",
    ...(input.initialInstructions !== undefined
      ? { initialInstructions: input.initialInstructions }
      : {}),
    ...(memberIds !== undefined ? { memberParticipantIds: memberIds } : {}),
  });
}

export function parseUpdateChannelCommand(
  input: UpdateChannelInput,
): Effect.Effect<UpdateChannelCommand, InvalidInput> {
  const groupPath =
    typeof input.groupPath === "string"
      ? parseChannelGroupPath(input.groupPath)
      : input.groupPath;
  if (typeof input.groupPath === "string" && groupPath === null)
    return failInvalid("Use up to three group names such as ops/billing.");
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return failInvalid("invalid conversation identifier");
  }
  if (
    input.groupPath === undefined &&
    input.slug === undefined &&
    input.name === undefined &&
    input.purpose === undefined
  ) {
    return failInvalid("at least one channel field must be provided");
  }
  let normalizedSlug: string | undefined;
  if (input.slug !== undefined) {
    normalizedSlug = input.slug.trim().toLowerCase();
    if (
      countCodePoints(input.slug) > 63 ||
      !CHANNEL_SLUG_PATTERN.test(normalizedSlug)
    ) {
      return failInvalid(
        "channel slug must use lowercase letters, digits, or hyphens (1-63 chars)",
      );
    }
  }
  let trimmedName: string | undefined;
  if (input.name !== undefined) {
    trimmedName = input.name.trim();
    if (
      trimmedName.length === 0 ||
      countCodePoints(input.name) > 120 ||
      countCodePoints(trimmedName) > 120
    ) {
      return failInvalid("channel name must be 1 to 120 characters");
    }
  }
  let trimmedPurpose: string | undefined;
  if (input.purpose !== undefined) {
    trimmedPurpose = input.purpose.trim();
    if (
      countCodePoints(input.purpose) > 1000 ||
      countCodePoints(trimmedPurpose) > 1000
    ) {
      return failInvalid("channel purpose must be 1000 characters or fewer");
    }
  }
  return Effect.succeed({
    _tag: "UpdateChannelCommand",
    ...(groupPath !== undefined ? { groupPath } : {}),
    conversationId: parsedConv.value,
    ...(normalizedSlug !== undefined ? { slug: normalizedSlug } : {}),
    ...(trimmedName !== undefined ? { name: trimmedName } : {}),
    ...(trimmedPurpose !== undefined ? { purpose: trimmedPurpose } : {}),
  });
}

export function parseConversationTargetCommand(input: {
  readonly conversationId: string;
}): Effect.Effect<ConversationTargetCommand, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return failInvalid("invalid conversation identifier");
  }
  return Effect.succeed({
    _tag: "ConversationTargetCommand",
    conversationId: parsedConv.value,
  });
}

export function parseAddConversationMemberCommand(
  input: AddConversationMemberInput,
): Effect.Effect<AddConversationMemberCommand, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return failInvalid("invalid conversation identifier");
  }
  const parsedPart = parseParticipantId(input.participantId);
  if (!parsedPart.ok) {
    return failInvalid("invalid participant identifier");
  }
  return Effect.succeed({
    _tag: "AddConversationMemberCommand",
    conversationId: parsedConv.value,
    participantId: parsedPart.value,
    ...(input.role !== undefined ? { role: input.role } : {}),
  });
}

export function parseRemoveConversationMemberCommand(
  input: RemoveConversationMemberInput,
): Effect.Effect<RemoveConversationMemberCommand, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return failInvalid("invalid conversation identifier");
  }
  const parsedPart = parseParticipantId(input.participantId);
  if (!parsedPart.ok) {
    return failInvalid("invalid participant identifier");
  }
  return Effect.succeed({
    _tag: "RemoveConversationMemberCommand",
    conversationId: parsedConv.value,
    participantId: parsedPart.value,
  });
}

export function parseUpdateChannelMemberRoleCommand(
  input: UpdateChannelMemberRoleInput,
): Effect.Effect<UpdateChannelMemberRoleCommand, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return failInvalid("invalid conversation identifier");
  }
  const parsedPart = parseParticipantId(input.participantId);
  if (!parsedPart.ok) {
    return failInvalid("invalid participant identifier");
  }
  return Effect.succeed({
    _tag: "UpdateChannelMemberRoleCommand",
    conversationId: parsedConv.value,
    participantId: parsedPart.value,
    role: input.role,
  });
}

export function parsePublishChannelInstructionsCommand(
  input: PublishChannelInstructionsInput,
): Effect.Effect<PublishChannelInstructionsCommand, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) {
    return failInvalid("invalid conversation identifier");
  }
  if (input.body.trim().length === 0 || countCodePoints(input.body) > 16000) {
    return failInvalid("channel instructions must be 1 to 16000 characters");
  }
  return Effect.succeed({
    _tag: "PublishChannelInstructionsCommand",
    conversationId: parsedConv.value,
    body: input.body,
  });
}

export function parseCreateDirectMessageCommand(
  input: CreateDirectMessageInput,
): Effect.Effect<CreateDirectMessageCommand, InvalidInput> {
  if (input.participantIds.length === 0 || input.participantIds.length > 49) {
    return failInvalid("direct message requires 1 to 49 other participants");
  }
  const parsedIds: ParticipantId[] = [];
  for (const rawId of input.participantIds) {
    const parsed = parseParticipantId(rawId);
    if (!parsed.ok) {
      return failInvalid("invalid participant identifier");
    }
    parsedIds.push(parsed.value);
  }
  return Effect.succeed({
    _tag: "CreateDirectMessageCommand",
    participantIds: parsedIds,
  });
}

export function toCreateWorkspaceWireRecord(
  record: CreatedWorkspaceSnapshot,
): CreateWorkspaceResponse {
  return {
    workspaceId: record.workspaceId,
    workspaceSlug: record.workspaceSlug,
    workspaceName: record.workspaceName,
    participantId: record.participantId,
    defaultConversationId: record.defaultConversationId,
    replayed: record.replayed,
  };
}

export function toRenameWorkspaceWireRecord(
  record: RenamedWorkspaceSnapshot,
): RenameWorkspaceResponse {
  return {
    workspaceId: record.workspaceId,
    workspaceSlug: record.workspaceSlug,
    workspaceName: record.workspaceName,
    unchanged: record.unchanged,
  };
}

export function toPreviewWorkspaceInviteWireRecord(
  preview: WorkspaceInvitePreviewSnapshot,
): PreviewWorkspaceInviteResponse {
  return {
    workspaceSlug: preview.workspaceSlug,
    workspaceName: preview.workspaceName,
    role: preview.role,
    expiresAt: preview.expiresAt.toISOString(),
  };
}

export function toRedeemWorkspaceInviteWireRecord(
  membership: WorkspaceMembershipSnapshot,
): RedeemWorkspaceInviteResponse {
  return {
    workspaceId: membership.workspaceId,
    workspaceSlug: membership.workspaceSlug,
    workspaceName: membership.workspaceName,
    participantId: membership.participantId,
    role: membership.role,
    defaultConversationId: membership.defaultConversationId,
  };
}

export function toWorkspaceInviteSummaryWireRecord(
  invite: WorkspaceInviteSnapshot,
): WorkspaceInviteSummaryDto {
  return {
    id: invite.id,
    role: invite.role,
    createdByParticipantId: invite.createdByParticipantId,
    redeemedByParticipantId: invite.redeemedByParticipantId,
    redeemedAt:
      invite.redeemedAt === null ? null : invite.redeemedAt.toISOString(),
    revokedAt:
      invite.revokedAt === null ? null : invite.revokedAt.toISOString(),
    expiresAt: invite.expiresAt.toISOString(),
    createdAt: invite.createdAt.toISOString(),
    status: invite.status,
  };
}

export function toIssueWorkspaceInviteWireRecord(
  issued: IssuedWorkspaceInviteSnapshot,
): IssueWorkspaceInviteResponse {
  return {
    invite: toWorkspaceInviteSummaryWireRecord(issued.invite),
    rawToken: issued.rawToken,
  };
}

export function toConversationMembershipWireRecord(
  state: ConversationMembershipSnapshot,
): ConversationMembershipResponse {
  return {
    conversationId: state.conversationId,
    kind: state.kind,
    slug: state.slug,
    groupPath: state.groupPath,
    name: state.name,
    purpose: state.purpose,
    instructionVersion: state.instructionVersion,
    archivedAt:
      state.archivedAt === null ? null : state.archivedAt.toISOString(),
    memberParticipantIds: [...state.memberParticipantIds],
  };
}

export function toChannelInstructionVersionWireRecord(
  version: ChannelInstructionVersionSnapshot,
): ChannelInstructionVersionDto {
  return {
    id: version.id,
    conversationId: version.conversationId,
    version: version.version,
    body: version.body,
    authorParticipantId: version.authorParticipantId,
    authorDisplayName: version.authorDisplayName,
    createdAt: version.createdAt.toISOString(),
  };
}

export function toChannelInstructionsWireRecord(
  list: ChannelInstructionsSnapshot,
): GetChannelInstructionsResponse {
  return {
    conversationId: list.conversationId,
    latest:
      list.latest === null
        ? null
        : toChannelInstructionVersionWireRecord(list.latest),
    versions: list.versions.map(toChannelInstructionVersionWireRecord),
  };
}
