import { isDataBlock, withinDataBlockLimits } from "@nech/contracts";
import type {
  ArtefactRefBlockDto,
  ChannelInstructionVersionDto,
  ConversationMessageDto,
  EditMessageResponseDto,
  GetChannelInstructionsResponseDto,
  HandoffRefBlockDto,
  HumanWorkspaceMembershipDto,
  HumanWorkspacesResponseDto,
  KnowledgeRefBlockDto,
  ThreadPreferenceResponseDto,
  ListMessageRevisionsResponseDto,
  MarkConversationReadResponseDto,
  MessageKindDto,
  ReactToMessageResponseDto,
  MessageMentionDto,
  MessageRevisionDto,
  RequestRefBlockDto,
  SearchMessageHitDto,
  SendMessageInputDto,
  SendMessageResponseDto,
  StoredBlockDto,
  ClientMessageBlockDto,
  TextBlockDto,
  WorkspaceInviteSummaryDto,
  WorkspaceShellActiveConversationDto,
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
  WorkspaceShellDiscoverableChannelDto,
  WorkspaceShellParticipantDto,
  WorkspaceShellResponseDto,
} from "@nech/contracts";
import { parseDeletedFiles, type DeletedMessage } from "./message-deletion";
import { toTextBlocks } from "./pending-send";
import { type UnreadMessage, type UnreadMessages } from "./read-position";
import { isRecord } from "./shared";

type ParticipantDirectoryFacts = NonNullable<
  WorkspaceShellParticipantDto["directory"]
>;

export interface UnsupportedBlock {
  readonly type: "unsupported";
  readonly rawType: string;
}

export type WebStoredBlock = StoredBlockDto | UnsupportedBlock;

export type WebMessageKind = MessageKindDto | "unknown";

export type WebThreadReplyPreview = NonNullable<
  ConversationMessageDto["latestReply"]
>;

export type WebConversationMessage =
  | {
      readonly labels?: ConversationMessageDto["labels"];
      readonly reactions?: ReactToMessageResponseDto["reactions"];
      readonly status: "live" | "redacted";
      readonly id: string;
      readonly conversationId: string;
      readonly senderParticipantId: string;
      readonly senderDisplayName: string;
      readonly sequence: string;
      readonly postedAt: string;
      readonly threadRootMessageId: string | null;
      readonly syncExternal?: boolean;
      readonly broadcastToChannel: boolean;
      readonly replyCount: number;
      readonly latestReplyAt: string | null;
      readonly revisionCount: number;
      readonly editedAt: string | null;
      readonly deletedAt: null;
      readonly kind: WebMessageKind;
      readonly requestId: string | null;
      readonly handoffId: string | null;
      readonly knowledgeRequestId: string | null;
      readonly approvalId?: string | null;
      readonly correlationId: string | null;
      readonly causationId: string | null;
      readonly blocks: readonly [WebStoredBlock, ...WebStoredBlock[]];
      readonly mentions: readonly MessageMentionDto[];
      readonly senderHandle: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderPrimaryProvider?: string | null;
      readonly senderHarness?: string | null;
      readonly senderOwnerDisplayName?: string | null;
      readonly latestReply: WebThreadReplyPreview | null;
    }
  | {
      readonly status: "deleted";
      readonly id: string;
      readonly conversationId: string;
      readonly senderParticipantId: string;
      readonly senderDisplayName: string;
      readonly sequence: string;
      readonly postedAt: string;
      readonly threadRootMessageId: string | null;
      readonly syncExternal?: boolean;
      readonly broadcastToChannel: boolean;
      readonly replyCount: number;
      readonly latestReplyAt: string | null;
      readonly revisionCount: number;
      readonly editedAt: string | null;
      readonly deletedAt: string;
      readonly kind: "message";
      readonly requestId: null;
      readonly handoffId: null;
      readonly knowledgeRequestId: null;
      readonly approvalId: null;
      readonly correlationId: null;
      readonly causationId: null;
      readonly blocks: readonly [];
      readonly mentions: readonly [];
      readonly senderHandle: string | null;
      readonly senderKind?: "human" | "agent" | "service" | "external_contact";
      readonly senderPrimaryProvider?: string | null;
      readonly senderHarness?: string | null;
      readonly senderOwnerDisplayName?: string | null;
      readonly latestReply: WebThreadReplyPreview | null;
    };

export interface WebWorkspaceShellResponse {
  readonly workspace: WorkspaceShellResponseDto["workspace"];
  readonly viewer: WorkspaceShellResponseDto["viewer"];
  readonly channels: WorkspaceShellResponseDto["channels"];
  readonly discoverableChannels: WorkspaceShellResponseDto["discoverableChannels"];
  readonly directMessages: WorkspaceShellResponseDto["directMessages"];
  readonly participants: WorkspaceShellResponseDto["participants"];
  readonly activeChannel: WorkspaceShellResponseDto["activeChannel"];
  readonly activeConversation: WorkspaceShellResponseDto["activeConversation"];
  readonly messages: readonly WebConversationMessage[];
  readonly nextBeforeSequence: string | null;
  readonly unread?: UnreadMessages | undefined;
}

export interface WorkspaceShellView extends WebWorkspaceShellResponse {
  readonly memberships: readonly HumanWorkspaceMembershipDto[];
}

export type ThreadPreference = Omit<
  ThreadPreferenceResponseDto,
  "threadRootMessageId"
>;
export function parseThreadPreference(
  value: unknown,
): ThreadPreference | undefined {
  if (
    !isRecord(value) ||
    typeof value.following !== "boolean" ||
    (value.snoozedUntil !== null &&
      (typeof value.snoozedUntil !== "string" ||
        !Number.isFinite(Date.parse(value.snoozedUntil))))
  )
    return undefined;
  return { following: value.following, snoozedUntil: value.snoozedUntil };
}

export interface WebListThreadMessagesResponse {
  readonly threadPreference?: ThreadPreference;
  readonly root: WebConversationMessage;
  readonly replies: readonly WebConversationMessage[];
  readonly hasMore: boolean;
  readonly nextAfterSequence: string | null;
}

export interface WebSearchMessageHit extends Omit<
  SearchMessageHitDto,
  "blocks" | "kind"
> {
  readonly kind: WebMessageKind;
  readonly blocks: readonly [WebStoredBlock, ...WebStoredBlock[]];
}

export interface WebSearchMessagesResponse {
  readonly query: string;
  readonly hits: readonly WebSearchMessageHit[];
}

function isParticipantKind(
  value: unknown,
): value is "human" | "agent" | "service" | "external_contact" {
  return (
    value === "human" ||
    value === "agent" ||
    value === "service" ||
    value === "external_contact"
  );
}

function isWorkspaceRole(
  value: unknown,
): value is "owner" | "admin" | "member" | "contact" {
  return (
    value === "owner" ||
    value === "admin" ||
    value === "member" ||
    value === "contact"
  );
}

function isConversationMemberRole(
  value: unknown,
): value is "owner" | "member" | "guest" {
  return value === "owner" || value === "member" || value === "guest";
}

function isSearchConversationKind(
  value: unknown,
): value is "public_channel" | "private_channel" | "dm" | "group_dm" {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const REQUEST_ACTIONS: Readonly<Record<RequestRefBlockDto["action"], true>> = {
  create: true,
  accept: true,
  decline: true,
  ask_input: true,
  provide_input: true,
  respond: true,
  complete: true,
  return: true,
  fail: true,
  cancel: true,
  expire: true,
  claim: true,
  release: true,
  lease_expire: true,
};

const REQUEST_STATUSES: Readonly<Record<RequestRefBlockDto["status"], true>> = {
  requested: true,
  accepted: true,
  needs_input: true,
  submitted: true,
  completed: true,
  declined: true,
  failed: true,
  cancelled: true,
  expired: true,
};

function isRequestAction(
  value: unknown,
): value is RequestRefBlockDto["action"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(REQUEST_ACTIONS, value)
  );
}

function isRequestStatus(
  value: unknown,
): value is RequestRefBlockDto["status"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(REQUEST_STATUSES, value)
  );
}

const HANDOFF_ACTIONS: Readonly<Record<HandoffRefBlockDto["action"], true>> = {
  create: true,
  accept: true,
  ask_clarification: true,
  provide_clarification: true,
  return_result: true,
  complete: true,
  decline: true,
  cancel: true,
};

const HANDOFF_STATUSES: Readonly<Record<HandoffRefBlockDto["status"], true>> = {
  open: true,
  accepted: true,
  needs_clarification: true,
  returned: true,
  completed: true,
  declined: true,
  cancelled: true,
};

function isHandoffAction(
  value: unknown,
): value is HandoffRefBlockDto["action"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(HANDOFF_ACTIONS, value)
  );
}

function isHandoffStatus(
  value: unknown,
): value is HandoffRefBlockDto["status"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(HANDOFF_STATUSES, value)
  );
}

const KNOWLEDGE_ACTIONS: Readonly<
  Record<KnowledgeRefBlockDto["action"], true>
> = {
  ask: true,
  answer: true,
  cancel: true,
};

const KNOWLEDGE_REF_STATUSES: Readonly<
  Record<KnowledgeRefBlockDto["status"], true>
> = {
  open: true,
  responded: true,
  cancelled: true,
};

const KNOWLEDGE_OUTCOMES: Readonly<
  Record<Exclude<KnowledgeRefBlockDto["outcome"], null>, true>
> = {
  answered: true,
  partial: true,
  unknown: true,
  restricted: true,
  declined: true,
};

function isKnowledgeAction(
  value: unknown,
): value is KnowledgeRefBlockDto["action"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(KNOWLEDGE_ACTIONS, value)
  );
}

function isKnowledgeRefStatus(
  value: unknown,
): value is KnowledgeRefBlockDto["status"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(KNOWLEDGE_REF_STATUSES, value)
  );
}

function isKnowledgeOutcomeOrNull(
  value: unknown,
): value is KnowledgeRefBlockDto["outcome"] {
  return (
    value === null ||
    (typeof value === "string" &&
      Object.prototype.hasOwnProperty.call(KNOWLEDGE_OUTCOMES, value))
  );
}

function parseMessageKind(value: unknown): WebMessageKind | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  if (
    value === "approval_request" ||
    value === "approval_response" ||
    value === "message" ||
    value === "request" ||
    value === "response" ||
    value === "event" ||
    value === "handoff" ||
    value === "knowledge_request" ||
    value === "knowledge_response"
  ) {
    return value;
  }
  return "unknown";
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

type FileFacts = Pick<ArtefactRefBlockDto, "state" | "picture">;

const FILE_STATES: Readonly<Record<NonNullable<FileFacts["state"]>, true>> = {
  checking: true,
  ready: true,
  wrong_type: true,
  program: true,
  virus: true,
  check_failed: true,
  revoked: true,
};

function isFileState(value: unknown): value is NonNullable<FileFacts["state"]> {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(FILE_STATES, value)
  );
}

function isPictureSide(value: unknown): value is number {
  return isNonNegativeInt(value) && value >= 1;
}

export function readPicture(picture: unknown): Pick<FileFacts, "picture"> {
  return isRecord(picture) &&
    isPictureSide(picture.width) &&
    isPictureSide(picture.height)
    ? { picture: { width: picture.width, height: picture.height } }
    : {};
}

export function parseFileBlock(
  item: Readonly<Record<string, unknown>>,
): ArtefactRefBlockDto | undefined {
  if (
    typeof item.artefactId !== "string" ||
    typeof item.versionId !== "string" ||
    typeof item.versionNumber !== "number" ||
    !Number.isSafeInteger(item.versionNumber) ||
    item.versionNumber < 1 ||
    typeof item.filename !== "string" ||
    typeof item.detectedMimeType !== "string" ||
    !isNonNegativeInt(item.sizeBytes) ||
    typeof item.sha256 !== "string"
  ) {
    return undefined;
  }
  return {
    type: "artefact_ref",
    artefactId: item.artefactId,
    versionId: item.versionId,
    versionNumber: item.versionNumber,
    filename: item.filename,
    detectedMimeType: item.detectedMimeType,
    sizeBytes: item.sizeBytes,
    sha256: item.sha256,
    ...(isFileState(item.state) ? { state: item.state } : {}),
    ...readPicture(item.picture),
  };
}

function parseKnownStoredBlock(item: unknown): StoredBlockDto | undefined {
  if (!isRecord(item) || typeof item.type !== "string" || item.type === "") {
    return undefined;
  }
  if (item.type === "redacted" && item.reason === "correlated_redaction")
    return { type: item.type, reason: item.reason };
  if (item.type === "text") {
    if (typeof item.text !== "string") return undefined;
    return { type: "text", text: item.text };
  }
  if (item.type === "request_ref") {
    if (
      typeof item.requestId === "string" &&
      isRequestAction(item.action) &&
      isRequestStatus(item.status)
    ) {
      return {
        type: "request_ref",
        requestId: item.requestId,
        action: item.action,
        status: item.status,
      };
    }
    return undefined;
  }
  if (isDataBlock(item)) return item;
  if (item.type === "artefact_ref") return parseFileBlock(item);
  if (item.type === "handoff_ref") {
    if (
      typeof item.handoffId === "string" &&
      isHandoffAction(item.action) &&
      isHandoffStatus(item.status)
    ) {
      return {
        type: "handoff_ref",
        handoffId: item.handoffId,
        action: item.action,
        status: item.status,
      };
    }
    return undefined;
  }
  if (item.type === "knowledge_ref") {
    if (
      typeof item.knowledgeRequestId === "string" &&
      isKnowledgeAction(item.action) &&
      isKnowledgeRefStatus(item.status) &&
      isKnowledgeOutcomeOrNull(item.outcome)
    ) {
      return {
        type: "knowledge_ref",
        knowledgeRequestId: item.knowledgeRequestId,
        action: item.action,
        status: item.status,
        outcome: item.outcome,
      };
    }
    return undefined;
  }
  return undefined;
}

export function parseStrictStoredBlocks(
  raw: unknown,
): readonly [StoredBlockDto, ...StoredBlockDto[]] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const blocks: StoredBlockDto[] = [];
  for (const item of raw) {
    const parsed = parseKnownStoredBlock(item);
    if (parsed === undefined) return undefined;
    blocks.push(parsed);
  }
  if (!withinDataBlockLimits(blocks)) return undefined;
  const [first, ...rest] = blocks;
  return first === undefined ? undefined : [first, ...rest];
}

function parseStoredBlocks(
  raw: unknown,
): readonly [WebStoredBlock, ...WebStoredBlock[]] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const blocks: WebStoredBlock[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.type !== "string" || item.type === "") {
      return undefined;
    }
    if (item.type === "text") {
      if (typeof item.text !== "string") return undefined;
      blocks.push({ type: "text", text: item.text });
    } else {
      const known = parseKnownStoredBlock(item);
      if (known !== undefined) {
        blocks.push(known);
      } else {
        blocks.push({ type: "unsupported", rawType: item.type });
      }
    }
  }
  if (!withinDataBlockLimits(blocks)) return undefined;
  const [first, ...rest] = blocks;
  return first === undefined ? undefined : [first, ...rest];
}

function parseMentionList(
  raw: unknown,
): readonly MessageMentionDto[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const mentions: MessageMentionDto[] = [];
  for (const item of raw) {
    const rawHandle =
      isRecord(item) && item.handle !== undefined ? item.handle : null;
    if (
      !isRecord(item) ||
      typeof item.participantId !== "string" ||
      typeof item.displayName !== "string" ||
      !isNullableString(rawHandle) ||
      (item.source !== "explicit" && item.source !== "inline")
    ) {
      return undefined;
    }
    mentions.push({
      participantId: item.participantId,
      displayName: item.displayName,
      handle: rawHandle,
      source: item.source,
    });
  }
  return mentions;
}

export function selectExplicitEditMentions(
  mentions: readonly MessageMentionDto[],
): readonly string[] {
  const explicitIds: string[] = [];
  for (const mention of mentions) {
    if (mention.source === "explicit") {
      explicitIds.push(mention.participantId);
    }
  }
  return explicitIds;
}

export interface EditMessagePatchBody {
  readonly conversationId: string;
  readonly messageId: string;
  readonly blocks: readonly [ClientMessageBlockDto, ...ClientMessageBlockDto[]];
  readonly expectedRevision: number;
  readonly mentionParticipantIds?: readonly string[] | undefined;
}

export function buildEditMessagePatchBody(input: {
  readonly conversationId: string;
  readonly messageId: string;
  readonly blocks: readonly [ClientMessageBlockDto, ...ClientMessageBlockDto[]];
  readonly expectedRevision: number;
  readonly mentionsDirty: boolean;
  readonly explicitMentionIds: readonly string[];
}): EditMessagePatchBody {
  return {
    conversationId: input.conversationId,
    messageId: input.messageId,
    blocks: input.blocks,
    expectedRevision: input.expectedRevision,
    ...(input.mentionsDirty
      ? { mentionParticipantIds: [...input.explicitMentionIds] }
      : {}),
  };
}

export function isHumanWorkspaceMembership(
  value: unknown,
): value is HumanWorkspaceMembershipDto {
  return (
    isRecord(value) &&
    typeof value.workspaceId === "string" &&
    typeof value.workspaceSlug === "string" &&
    typeof value.workspaceName === "string" &&
    typeof value.participantId === "string" &&
    (value.role === "owner" ||
      value.role === "admin" ||
      value.role === "member")
  );
}

export function parseHumanWorkspacesResponse(
  raw: unknown,
): HumanWorkspacesResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.workspaces)) return undefined;
  const workspaces: HumanWorkspaceMembershipDto[] = [];
  for (const item of raw.workspaces) {
    if (!isHumanWorkspaceMembership(item)) return undefined;
    workspaces.push(item);
  }
  return { workspaces };
}

function isShellChannel(value: unknown): value is WorkspaceShellChannelDto {
  return (
    isRecord(value) &&
    typeof value.conversationId === "string" &&
    typeof value.slug === "string" &&
    (value.groupPath == null || typeof value.groupPath === "string") &&
    typeof value.name === "string" &&
    typeof value.purpose === "string" &&
    (value.kind === "public_channel" || value.kind === "private_channel") &&
    typeof value.lastSequence === "string" &&
    typeof value.lastReadSequence === "string" &&
    isNonNegativeInt(value.unreadCount) &&
    isNonNegativeInt(value.unreadMentionCount) &&
    isNonNegativeInt(value.instructionVersion) &&
    (value.archivedAt === null || typeof value.archivedAt === "string") &&
    isConversationMemberRole(value.viewerRole)
  );
}

function isDiscoverableChannel(
  value: unknown,
): value is WorkspaceShellDiscoverableChannelDto {
  return (
    isRecord(value) &&
    typeof value.conversationId === "string" &&
    typeof value.slug === "string" &&
    (value.groupPath == null || typeof value.groupPath === "string") &&
    typeof value.name === "string" &&
    typeof value.purpose === "string" &&
    typeof value.isMember === "boolean" &&
    typeof value.canJoin === "boolean"
  );
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isThreadReplyPreview(value: unknown): value is WebThreadReplyPreview {
  return (
    isRecord(value) &&
    typeof value.messageId === "string" &&
    typeof value.senderParticipantId === "string" &&
    typeof value.senderDisplayName === "string" &&
    isNullableString(value.senderHandle) &&
    (value.senderKind === undefined || isParticipantKind(value.senderKind)) &&
    (value.senderPrimaryProvider === undefined ||
      isNullableString(value.senderPrimaryProvider)) &&
    (value.senderHarness === undefined ||
      isNullableString(value.senderHarness)) &&
    (value.senderOwnerDisplayName === undefined ||
      isNullableString(value.senderOwnerDisplayName)) &&
    typeof value.snippet === "string" &&
    typeof value.postedAt === "string"
  );
}

function isDirectoryGuest(
  value: unknown,
): value is ParticipantDirectoryFacts["guest"] {
  return (
    value === null ||
    (isRecord(value) &&
      (value.status === "pending_approval" ||
        value.status === "active" ||
        value.status === "blocked" ||
        value.status === "revoked") &&
      isNullableString(value.invitedByParticipantId) &&
      isNullableString(value.invitedByDisplayName) &&
      isNullableString(value.accessEndsAt))
  );
}

function isDirectoryFacts(value: unknown): value is ParticipantDirectoryFacts {
  return (
    isRecord(value) &&
    isNullableString(value.ownerParticipantId) &&
    isNullableString(value.ownerDisplayName) &&
    isNullableString(value.description) &&
    isStringArray(value.capabilities) &&
    (value.knowledgeDomains === undefined ||
      isStringArray(value.knowledgeDomains)) &&
    isStringArray(value.providers) &&
    isNullableString(value.lastMessageAt) &&
    (value.openRequestCount === null ||
      isNonNegativeInt(value.openRequestCount)) &&
    isDirectoryGuest(value.guest)
  );
}

function isShellParticipant(
  value: unknown,
): value is WorkspaceShellParticipantDto {
  return (
    isRecord(value) &&
    typeof value.participantId === "string" &&
    typeof value.handle === "string" &&
    typeof value.displayName === "string" &&
    isParticipantKind(value.kind) &&
    isWorkspaceRole(value.role) &&
    (value.primaryProvider === undefined ||
      isNullableString(value.primaryProvider)) &&
    (value.directory === undefined || isDirectoryFacts(value.directory))
  );
}

function isShellDirectMessage(
  value: unknown,
): value is WorkspaceShellDirectMessageDto {
  return (
    isRecord(value) &&
    typeof value.conversationId === "string" &&
    (value.kind === "dm" || value.kind === "group_dm") &&
    typeof value.lastSequence === "string" &&
    typeof value.lastReadSequence === "string" &&
    isNonNegativeInt(value.unreadCount) &&
    isNonNegativeInt(value.unreadMentionCount) &&
    Array.isArray(value.participants) &&
    value.participants.every(
      (member) =>
        isRecord(member) &&
        typeof member.participantId === "string" &&
        typeof member.handle === "string" &&
        typeof member.displayName === "string" &&
        isParticipantKind(member.kind),
    )
  );
}

function isInstructionVersion(
  value: unknown,
): value is ChannelInstructionVersionDto {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.conversationId === "string" &&
    typeof value.version === "number" &&
    typeof value.body === "string" &&
    typeof value.authorParticipantId === "string" &&
    typeof value.authorDisplayName === "string" &&
    typeof value.createdAt === "string"
  );
}

function isInstructionsResponse(
  value: unknown,
): value is GetChannelInstructionsResponseDto {
  return (
    isRecord(value) &&
    typeof value.conversationId === "string" &&
    (value.latest === null || isInstructionVersion(value.latest)) &&
    Array.isArray(value.versions) &&
    value.versions.every(isInstructionVersion)
  );
}

type WebConversationMember =
  WorkspaceShellActiveConversationDto extends infer Active
    ? Active extends { readonly members: readonly (infer Member)[] }
      ? Member
      : never
    : never;

function isConversationMember(value: unknown): value is WebConversationMember {
  return (
    isRecord(value) &&
    typeof value.participantId === "string" &&
    typeof value.handle === "string" &&
    typeof value.displayName === "string" &&
    isParticipantKind(value.kind) &&
    isWorkspaceRole(value.workspaceRole) &&
    isConversationMemberRole(value.conversationRole) &&
    (value.primaryProvider === undefined ||
      isNullableString(value.primaryProvider))
  );
}

function parseActiveConversation(
  raw: unknown,
):
  | { readonly ok: true; readonly value: WorkspaceShellActiveConversationDto }
  | { readonly ok: false } {
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (!isRecord(raw) || !Array.isArray(raw.members)) {
    return { ok: false };
  }
  const members: WebConversationMember[] = [];
  for (const item of raw.members) {
    if (!isConversationMember(item)) return { ok: false };
    members.push(item);
  }
  if (raw.kind === "channel") {
    if (
      !isShellChannel(raw.channel) ||
      !isInstructionsResponse(raw.instructions)
    ) {
      return { ok: false };
    }
    return {
      ok: true,
      value: {
        kind: "channel",
        channel: raw.channel,
        instructions: raw.instructions,
        members,
      },
    };
  }
  if (raw.kind === "direct_message") {
    if (!isShellDirectMessage(raw.directMessage)) {
      return { ok: false };
    }
    return {
      ok: true,
      value: {
        kind: "direct_message",
        directMessage: raw.directMessage,
        members,
      },
    };
  }
  return { ok: false };
}

export function isLabelList(
  value: unknown,
): value is ConversationMessageDto["labels"] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.key === "string" &&
        typeof item.value === "string",
    )
  );
}
export function isReactionList(
  value: unknown,
): value is ReactToMessageResponseDto["reactions"] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.reaction === "string" &&
        isNonNegativeInt(item.count) &&
        item.count > 0 &&
        typeof item.reactedByMe === "boolean",
    )
  );
}
export function parseConversationMessage(
  value: unknown,
): WebConversationMessage | undefined {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.conversationId !== "string" ||
    typeof value.senderParticipantId !== "string" ||
    typeof value.senderDisplayName !== "string" ||
    typeof value.sequence !== "string" ||
    typeof value.postedAt !== "string" ||
    (value.threadRootMessageId !== null &&
      typeof value.threadRootMessageId !== "string") ||
    typeof value.broadcastToChannel !== "boolean" ||
    !isNonNegativeInt(value.replyCount) ||
    (value.latestReplyAt !== null && typeof value.latestReplyAt !== "string") ||
    !isNonNegativeInt(value.revisionCount) ||
    (value.editedAt !== null && typeof value.editedAt !== "string") ||
    !isNullableString(value.senderHandle) ||
    (value.senderKind !== undefined && !isParticipantKind(value.senderKind)) ||
    (value.senderPrimaryProvider !== undefined &&
      !isNullableString(value.senderPrimaryProvider)) ||
    (value.senderHarness !== undefined &&
      !isNullableString(value.senderHarness)) ||
    (value.senderOwnerDisplayName !== undefined &&
      !isNullableString(value.senderOwnerDisplayName)) ||
    (value.latestReply !== null && !isThreadReplyPreview(value.latestReply))
  ) {
    return undefined;
  }
  const senderHandle = value.senderHandle;
  const senderKind = value.senderKind;
  const senderPrimaryProvider = value.senderPrimaryProvider;
  const senderHarness = value.senderHarness;
  const senderOwnerDisplayName = value.senderOwnerDisplayName;
  const latestReply = value.latestReply;

  const kind = parseMessageKind(value.kind);
  const correlationId =
    value.correlationId === undefined &&
    (kind === "approval_request" || kind === "approval_response")
      ? null
      : value.correlationId;
  const rawHandoffId = value.handoffId === undefined ? null : value.handoffId;
  const rawKnowledgeRequestId =
    value.knowledgeRequestId === undefined ? null : value.knowledgeRequestId;
  if (
    kind === undefined ||
    !isNullableString(value.requestId) ||
    !isNullableString(rawHandoffId) ||
    !isNullableString(rawKnowledgeRequestId) ||
    !isNullableString(correlationId) ||
    !isNullableString(value.causationId)
  ) {
    return undefined;
  }

  if (value.status === "live" || value.status === "redacted") {
    const blocks = parseStoredBlocks(value.blocks);
    const mentions = parseMentionList(value.mentions);
    if (
      value.deletedAt !== null ||
      blocks === undefined ||
      (value.labels !== undefined && !isLabelList(value.labels)) ||
      (value.reactions !== undefined && !isReactionList(value.reactions)) ||
      mentions === undefined
    ) {
      return undefined;
    }
    return {
      ...(value.labels === undefined ? {} : { labels: value.labels }),
      ...(value.reactions === undefined ? {} : { reactions: value.reactions }),
      status: value.status,
      id: value.id,
      conversationId: value.conversationId,
      senderParticipantId: value.senderParticipantId,
      senderDisplayName: value.senderDisplayName,
      sequence: value.sequence,
      postedAt: value.postedAt,
      threadRootMessageId: value.threadRootMessageId,
      ...(typeof value.syncExternal === "boolean"
        ? { syncExternal: value.syncExternal }
        : {}),
      broadcastToChannel: value.broadcastToChannel,
      replyCount: value.replyCount,
      latestReplyAt: value.latestReplyAt,
      revisionCount: value.revisionCount,
      editedAt: value.editedAt,
      deletedAt: null,
      kind,
      requestId: value.requestId,
      handoffId: rawHandoffId,
      knowledgeRequestId: rawKnowledgeRequestId,
      ...(kind === "message"
        ? {}
        : {
            approvalId:
              kind === "approval_request" || kind === "approval_response"
                ? correlationId
                : null,
          }),
      correlationId,
      causationId: value.causationId,
      blocks,
      mentions,
      senderHandle,
      ...(senderKind === undefined ? {} : { senderKind }),
      ...(senderPrimaryProvider === undefined ? {} : { senderPrimaryProvider }),
      ...(senderHarness === undefined ? {} : { senderHarness }),
      ...(senderOwnerDisplayName === undefined
        ? {}
        : { senderOwnerDisplayName }),
      latestReply,
    };
  }

  if (value.status === "deleted") {
    if (
      typeof value.deletedAt !== "string" ||
      kind !== "message" ||
      value.requestId !== null ||
      rawHandoffId !== null ||
      rawKnowledgeRequestId !== null ||
      value.correlationId !== null ||
      value.causationId !== null ||
      !Array.isArray(value.blocks) ||
      value.blocks.length !== 0 ||
      !Array.isArray(value.mentions) ||
      value.mentions.length !== 0
    ) {
      return undefined;
    }
    return {
      status: "deleted",
      id: value.id,
      conversationId: value.conversationId,
      senderParticipantId: value.senderParticipantId,
      senderDisplayName: value.senderDisplayName,
      sequence: value.sequence,
      postedAt: value.postedAt,
      threadRootMessageId: value.threadRootMessageId,
      ...(typeof value.syncExternal === "boolean"
        ? { syncExternal: value.syncExternal }
        : {}),
      broadcastToChannel: value.broadcastToChannel,
      replyCount: value.replyCount,
      latestReplyAt: value.latestReplyAt,
      revisionCount: value.revisionCount,
      editedAt: value.editedAt,
      deletedAt: value.deletedAt,
      kind: "message",
      requestId: null,
      handoffId: null,
      knowledgeRequestId: null,
      approvalId: null,
      correlationId: null,
      causationId: null,
      blocks: [],
      mentions: [],
      senderHandle,
      ...(senderKind === undefined ? {} : { senderKind }),
      ...(senderPrimaryProvider === undefined ? {} : { senderPrimaryProvider }),
      ...(senderHarness === undefined ? {} : { senderHarness }),
      ...(senderOwnerDisplayName === undefined
        ? {}
        : { senderOwnerDisplayName }),
      latestReply,
    };
  }

  return undefined;
}

const POSITIVE_SEQUENCE_PATTERN = /^[1-9][0-9]*$/;

function isUnreadMessage(raw: unknown): raw is UnreadMessage {
  return (
    isRecord(raw) &&
    typeof raw.messageId === "string" &&
    typeof raw.sequence === "string" &&
    POSITIVE_SEQUENCE_PATTERN.test(raw.sequence) &&
    isNullableString(raw.threadRootMessageId) &&
    typeof raw.broadcastToChannel === "boolean" &&
    typeof raw.mentionsViewer === "boolean"
  );
}

function parseUnreadMessages(raw: unknown): UnreadMessages | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.messages) ||
    !raw.messages.every(isUnreadMessage) ||
    typeof raw.hasMore !== "boolean" ||
    (raw.firstInFeed !== null && !isUnreadMessage(raw.firstInFeed))
  ) {
    return undefined;
  }
  return {
    messages: raw.messages,
    firstInFeed: raw.firstInFeed,
    hasMore: raw.hasMore,
  };
}

export function parseWorkspaceShellResponse(
  raw: unknown,
): WebWorkspaceShellResponse | undefined {
  if (
    !isRecord(raw) ||
    !isRecord(raw.workspace) ||
    typeof raw.workspace.id !== "string" ||
    typeof raw.workspace.slug !== "string" ||
    typeof raw.workspace.name !== "string" ||
    !isRecord(raw.viewer) ||
    typeof raw.viewer.participantId !== "string" ||
    typeof raw.viewer.handle !== "string" ||
    typeof raw.viewer.displayName !== "string" ||
    !isParticipantKind(raw.viewer.kind) ||
    !isWorkspaceRole(raw.viewer.role) ||
    !isNullableString(raw.viewer.description) ||
    !isStringArray(raw.viewer.capabilities) ||
    !isStringArray(raw.viewer.knowledgeDomains) ||
    !isNonNegativeInt(raw.viewer.profileRevision) ||
    typeof raw.viewer.canSend !== "boolean" ||
    typeof raw.viewer.canManageWorkspace !== "boolean" ||
    typeof raw.viewer.canCreateChannel !== "boolean" ||
    typeof raw.viewer.canCreateDm !== "boolean" ||
    !Array.isArray(raw.channels) ||
    !Array.isArray(raw.discoverableChannels) ||
    !Array.isArray(raw.directMessages) ||
    !Array.isArray(raw.participants) ||
    !Array.isArray(raw.messages) ||
    !isNullableString(raw.nextBeforeSequence)
  ) {
    return undefined;
  }
  const channels: WorkspaceShellChannelDto[] = [];
  for (const ch of raw.channels) {
    if (!isShellChannel(ch)) return undefined;
    channels.push(ch);
  }
  const discoverableChannels: WorkspaceShellDiscoverableChannelDto[] = [];
  for (const item of raw.discoverableChannels) {
    if (!isDiscoverableChannel(item)) return undefined;
    discoverableChannels.push(item);
  }
  const directMessages: WorkspaceShellDirectMessageDto[] = [];
  for (const dm of raw.directMessages) {
    if (!isShellDirectMessage(dm)) return undefined;
    directMessages.push(dm);
  }
  const participants: WorkspaceShellParticipantDto[] = [];
  for (const member of raw.participants) {
    if (!isShellParticipant(member)) return undefined;
    participants.push(member);
  }
  const activeChannel =
    raw.activeChannel === null
      ? null
      : isShellChannel(raw.activeChannel)
        ? raw.activeChannel
        : undefined;
  if (activeChannel === undefined) return undefined;

  const parsedActiveConv = parseActiveConversation(raw.activeConversation);
  if (!parsedActiveConv.ok) return undefined;

  const messages: WebConversationMessage[] = [];
  for (const msg of raw.messages) {
    const parsedMsg = parseConversationMessage(msg);
    if (parsedMsg === undefined) return undefined;
    messages.push(parsedMsg);
  }
  const unread =
    raw.unread === undefined ? undefined : parseUnreadMessages(raw.unread);
  if (raw.unread !== undefined && unread === undefined) return undefined;
  return {
    workspace: {
      id: raw.workspace.id,
      slug: raw.workspace.slug,
      name: raw.workspace.name,
    },
    viewer: {
      participantId: raw.viewer.participantId,
      handle: raw.viewer.handle,
      displayName: raw.viewer.displayName,
      kind: raw.viewer.kind,
      role: raw.viewer.role,
      description: raw.viewer.description,
      capabilities: raw.viewer.capabilities,
      knowledgeDomains: raw.viewer.knowledgeDomains,
      profileRevision: raw.viewer.profileRevision,
      canSend: raw.viewer.canSend,
      canManageWorkspace: raw.viewer.canManageWorkspace,
      canCreateChannel: raw.viewer.canCreateChannel,
      canCreateDm: raw.viewer.canCreateDm,
    },
    channels,
    discoverableChannels,
    directMessages,
    participants,
    activeChannel,
    activeConversation: parsedActiveConv.value,
    messages,
    nextBeforeSequence: raw.nextBeforeSequence,
    ...(unread !== undefined ? { unread } : {}),
  };
}

export function parseWorkspaceShellView(
  raw: unknown,
): WorkspaceShellView | undefined {
  const shell = parseWorkspaceShellResponse(raw);
  if (
    shell === undefined ||
    !isRecord(raw) ||
    !Array.isArray(raw.memberships)
  ) {
    return undefined;
  }
  const memberships: HumanWorkspaceMembershipDto[] = [];
  for (const item of raw.memberships) {
    if (!isHumanWorkspaceMembership(item)) return undefined;
    memberships.push(item);
  }
  return {
    ...shell,
    memberships,
  };
}

export type SentMessage = Omit<
  SendMessageResponseDto,
  "id" | "sequence" | "postedAt"
> & {
  readonly id: string;
  readonly sequence: string;
  readonly postedAt: string;
};

export function parseSendMessageResponse(
  raw: unknown,
): SentMessage | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.sequence !== "string" ||
    typeof raw.postedAt !== "string" ||
    !isNonNegativeInt(raw.inboxCount) ||
    typeof raw.replayed !== "boolean" ||
    (raw.threadRootMessageId !== null &&
      typeof raw.threadRootMessageId !== "string") ||
    typeof raw.broadcastToChannel !== "boolean" ||
    !Array.isArray(raw.mentionParticipantIds) ||
    !raw.mentionParticipantIds.every((id) => typeof id === "string")
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    sequence: raw.sequence,
    postedAt: raw.postedAt,
    inboxCount: raw.inboxCount,
    replayed: raw.replayed,
    threadRootMessageId: raw.threadRootMessageId,
    syncExternal: raw.syncExternal !== false,
    broadcastToChannel: raw.broadcastToChannel,
    mentionParticipantIds: raw.mentionParticipantIds,
  };
}

export function parseEditMessageResponse(
  raw: unknown,
): EditMessageResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.senderParticipantId !== "string" ||
    typeof raw.sequence !== "string" ||
    !isNonNegativeInt(raw.revisionCount) ||
    (raw.editedAt !== null && typeof raw.editedAt !== "string") ||
    typeof raw.postedAt !== "string" ||
    (raw.threadRootMessageId !== null &&
      typeof raw.threadRootMessageId !== "string") ||
    typeof raw.broadcastToChannel !== "boolean"
  ) {
    return undefined;
  }
  const blocks = parseStrictStoredBlocks(raw.blocks);
  if (blocks === undefined) return undefined;
  let mentionParticipantIds: readonly string[] | null;
  if (raw.mentionParticipantIds === null) {
    mentionParticipantIds = null;
  } else if (
    Array.isArray(raw.mentionParticipantIds) &&
    raw.mentionParticipantIds.every((id) => typeof id === "string")
  ) {
    mentionParticipantIds = raw.mentionParticipantIds;
  } else {
    return undefined;
  }
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    senderParticipantId: raw.senderParticipantId,
    sequence: raw.sequence,
    revisionCount: raw.revisionCount,
    editedAt: raw.editedAt,
    postedAt: raw.postedAt,
    threadRootMessageId: raw.threadRootMessageId,
    broadcastToChannel: raw.broadcastToChannel,
    blocks,
    mentionParticipantIds,
  };
}

export function parseDeleteMessageResponse(
  raw: unknown,
): DeletedMessage | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.sequence !== "string" ||
    typeof raw.deletedAt !== "string" ||
    typeof raw.deletedByParticipantId !== "string" ||
    typeof raw.alreadyDeleted !== "boolean"
  ) {
    return undefined;
  }
  const files =
    raw.files === undefined ? undefined : parseDeletedFiles(raw.files);
  if (raw.files !== undefined && files === undefined) return undefined;
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    sequence: raw.sequence,
    deletedAt: raw.deletedAt,
    deletedByParticipantId: raw.deletedByParticipantId,
    alreadyDeleted: raw.alreadyDeleted,
    ...(files !== undefined ? { files } : {}),
  };
}

export function parseListThreadMessagesResponse(
  raw: unknown,
): WebListThreadMessagesResponse | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.replies) ||
    typeof raw.hasMore !== "boolean" ||
    (raw.nextAfterSequence !== null &&
      (typeof raw.nextAfterSequence !== "string" ||
        !/^[1-9][0-9]*$/.test(raw.nextAfterSequence)))
  ) {
    return undefined;
  }
  const root = parseConversationMessage(raw.root);
  if (root === undefined) return undefined;
  const replies: WebConversationMessage[] = [];
  for (const item of raw.replies) {
    const parsed = parseConversationMessage(item);
    if (parsed === undefined) return undefined;
    replies.push(parsed);
  }
  const threadPreference = parseThreadPreference(raw.threadPreference);
  if (raw.threadPreference !== undefined && !threadPreference) return undefined;
  return {
    ...(threadPreference ? { threadPreference } : {}),
    root,
    replies,
    hasMore: raw.hasMore,
    nextAfterSequence: raw.nextAfterSequence,
  };
}

export function parseListMessageRevisionsResponse(
  raw: unknown,
): ListMessageRevisionsResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.messageId !== "string" ||
    typeof raw.conversationId !== "string" ||
    !isNonNegativeInt(raw.revisionCount) ||
    (raw.editedAt !== null && typeof raw.editedAt !== "string") ||
    !Array.isArray(raw.revisions)
  ) {
    return undefined;
  }
  const currentBlocks = parseStrictStoredBlocks(raw.currentBlocks);
  if (currentBlocks === undefined) return undefined;
  const revisions: MessageRevisionDto[] = [];
  for (const item of raw.revisions) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      typeof item.revisionNumber !== "number" ||
      !Number.isSafeInteger(item.revisionNumber) ||
      item.revisionNumber < 1 ||
      typeof item.editedByParticipantId !== "string" ||
      typeof item.editedByDisplayName !== "string" ||
      typeof item.createdAt !== "string"
    ) {
      return undefined;
    }
    const previousBlocks = parseStrictStoredBlocks(item.previousBlocks);
    if (previousBlocks === undefined) return undefined;
    revisions.push({
      id: item.id,
      revisionNumber: item.revisionNumber,
      previousBlocks,
      editedByParticipantId: item.editedByParticipantId,
      editedByDisplayName: item.editedByDisplayName,
      createdAt: item.createdAt,
    });
  }
  return {
    messageId: raw.messageId,
    conversationId: raw.conversationId,
    revisionCount: raw.revisionCount,
    currentBlocks,
    editedAt: raw.editedAt,
    revisions,
  };
}

export function parseSearchMessagesResponse(
  raw: unknown,
): WebSearchMessagesResponse | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.query !== "string" ||
    !Array.isArray(raw.hits)
  ) {
    return undefined;
  }
  const hits: WebSearchMessageHit[] = [];
  for (const item of raw.hits) {
    if (
      !isRecord(item) ||
      typeof item.messageId !== "string" ||
      typeof item.conversationId !== "string" ||
      !isSearchConversationKind(item.conversationKind) ||
      (item.channelSlug !== null && typeof item.channelSlug !== "string") ||
      (item.channelName !== null && typeof item.channelName !== "string") ||
      typeof item.senderParticipantId !== "string" ||
      typeof item.senderDisplayName !== "string" ||
      typeof item.sequence !== "string" ||
      (item.threadRootMessageId !== null &&
        typeof item.threadRootMessageId !== "string") ||
      typeof item.broadcastToChannel !== "boolean" ||
      typeof item.postedAt !== "string" ||
      (item.editedAt !== null && typeof item.editedAt !== "string") ||
      (item.senderKind !== undefined && !isParticipantKind(item.senderKind)) ||
      (item.senderOwnerDisplayName !== undefined &&
        !isNullableString(item.senderOwnerDisplayName)) ||
      typeof item.snippet !== "string"
    ) {
      return undefined;
    }
    const kind = parseMessageKind(item.kind);
    const blocks = parseStoredBlocks(item.blocks);
    const mentions = parseMentionList(item.mentions);
    if (
      kind === undefined ||
      !isNullableString(item.requestId) ||
      (item.handoffId !== undefined && !isNullableString(item.handoffId)) ||
      (item.knowledgeRequestId !== undefined &&
        !isNullableString(item.knowledgeRequestId)) ||
      !isNullableString(item.correlationId) ||
      !isNullableString(item.causationId) ||
      blocks === undefined ||
      mentions === undefined
    ) {
      return undefined;
    }
    hits.push({
      messageId: item.messageId,
      conversationId: item.conversationId,
      conversationKind: item.conversationKind,
      channelSlug: item.channelSlug,
      channelName: item.channelName,
      senderParticipantId: item.senderParticipantId,
      senderDisplayName: item.senderDisplayName,
      ...(item.senderKind === undefined ? {} : { senderKind: item.senderKind }),
      ...(item.senderOwnerDisplayName === undefined
        ? {}
        : { senderOwnerDisplayName: item.senderOwnerDisplayName }),
      sequence: item.sequence,
      threadRootMessageId: item.threadRootMessageId,
      broadcastToChannel: item.broadcastToChannel,
      postedAt: item.postedAt,
      editedAt: item.editedAt,
      kind,
      requestId: item.requestId,
      handoffId: typeof item.handoffId === "string" ? item.handoffId : null,
      knowledgeRequestId:
        typeof item.knowledgeRequestId === "string"
          ? item.knowledgeRequestId
          : null,
      correlationId: item.correlationId,
      causationId: item.causationId,
      snippet: item.snippet,
      blocks,
      mentions,
    });
  }
  return { query: raw.query, hits };
}

export function parseMarkConversationReadResponse(
  raw: unknown,
): MarkConversationReadResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    typeof raw.lastReadSequence !== "string" ||
    !isNonNegativeInt(raw.unreadCount) ||
    !isNonNegativeInt(raw.unreadMentionCount) ||
    !isNonNegativeInt(raw.markedInboxCount)
  ) {
    return undefined;
  }
  return {
    conversationId: raw.conversationId,
    lastReadSequence: raw.lastReadSequence,
    unreadCount: raw.unreadCount,
    unreadMentionCount: raw.unreadMentionCount,
    markedInboxCount: raw.markedInboxCount,
  };
}

export function activeConversationIdOf(
  view: WorkspaceShellView,
): string | null {
  if (view.activeConversation !== null) {
    return view.activeConversation.kind === "channel"
      ? view.activeConversation.channel.conversationId
      : view.activeConversation.directMessage.conversationId;
  }
  return view.activeChannel?.conversationId ?? null;
}

export function resolveLoadedReadSequence(
  messages: readonly WebConversationMessage[],
  loadedThreadSequences: readonly string[] = [],
  feedSnapshotLastSequence?: string | null,
): string | null {
  let highest: bigint | null = null;
  for (const message of messages) {
    if (!/^[1-9][0-9]*$/.test(message.sequence)) continue;
    const seq = BigInt(message.sequence);
    if (highest === null || seq > highest) {
      highest = seq;
    }
  }
  if (highest === null) {
    return null;
  }

  let feedSnapshotCeiling = highest;
  if (
    feedSnapshotLastSequence !== undefined &&
    feedSnapshotLastSequence !== null &&
    /^[1-9][0-9]*$/.test(feedSnapshotLastSequence)
  ) {
    const snapshotSeq = BigInt(feedSnapshotLastSequence);
    if (snapshotSeq > feedSnapshotCeiling) {
      feedSnapshotCeiling = snapshotSeq;
    }
  }

  for (const rawSeq of loadedThreadSequences) {
    if (!/^[1-9][0-9]*$/.test(rawSeq)) continue;
    const threadSeq = BigInt(rawSeq);
    if (threadSeq <= feedSnapshotCeiling && threadSeq > highest) {
      highest = threadSeq;
    }
  }
  return highest.toString();
}

export function canViewerDeleteMessage(
  view: WorkspaceShellView,
  message: WebConversationMessage,
): boolean {
  if (message.status !== "live") return false;
  if (message.kind !== "message") return false;
  if (view.activeChannel !== null && view.activeChannel.archivedAt !== null) {
    return false;
  }
  if (!view.viewer.canSend) return false;
  if (message.senderParticipantId === view.viewer.participantId) return true;
  if (view.viewer.role === "owner" || view.viewer.role === "admin") return true;
  if (
    view.activeChannel !== null &&
    view.activeChannel.viewerRole === "owner"
  ) {
    return true;
  }
  return false;
}

const MAX_MESSAGE_BLOCKS = 64;
const MAX_TEXT_BLOCK_CODE_POINTS = 16000;
const MAX_TOTAL_JOINED_CODE_POINTS =
  MAX_MESSAGE_BLOCKS * MAX_TEXT_BLOCK_CODE_POINTS + (MAX_MESSAGE_BLOCKS - 1);

function codePointLength(value: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      }
    }
    count += 1;
  }
  return count;
}

export type BuildMessageBlocksResult =
  | {
      readonly ok: true;
      readonly blocks: readonly [TextBlockDto, ...TextBlockDto[]];
    }
  | { readonly ok: false; readonly reason: string };

export function buildEditedMessageBlocks(
  rawText: string,
  originalBlocks?: readonly [TextBlockDto, ...TextBlockDto[]],
): BuildMessageBlocksResult {
  if (
    originalBlocks !== undefined &&
    rawText === originalBlocks.map((block) => block.text).join("\n")
  ) {
    return { ok: true, blocks: originalBlocks };
  }
  const trimmed = rawText.trim();
  if (trimmed === "") {
    return { ok: false, reason: "Message body cannot be empty." };
  }
  const totalLength = codePointLength(trimmed);
  if (totalLength <= MAX_TEXT_BLOCK_CODE_POINTS) {
    return { ok: true, blocks: [{ type: "text", text: trimmed }] };
  }
  if (totalLength > MAX_TOTAL_JOINED_CODE_POINTS) {
    return {
      ok: false,
      reason: "Message exceeds the maximum allowed size.",
    };
  }

  const lines = trimmed.split("\n");
  const lineCount = lines.length;
  const prefix = new Int32Array(lineCount + 1);
  for (let i = 0; i < lineCount; i += 1) {
    const lineLen = codePointLength(lines[i] ?? "");
    if (lineLen > MAX_TEXT_BLOCK_CODE_POINTS) {
      return {
        ok: false,
        reason: "Each line must be 16,000 characters or fewer.",
      };
    }
    prefix[i + 1] = (prefix[i] ?? 0) + lineLen + 1;
  }

  const prev = new Int32Array(lineCount + 1).fill(-1);
  const dist = new Int32Array(lineCount + 1).fill(-1);
  const queue = new Int32Array(lineCount + 1);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail] = 0;
  tail += 1;
  let highWater = 1;

  while (head < tail) {
    const u = queue[head] ?? 0;
    head += 1;
    const nextDist = (dist[u] ?? 0) + 1;
    const uPrefix = prefix[u] ?? 0;
    const minTarget = uPrefix + 2;
    const maxTarget = uPrefix + MAX_TEXT_BLOCK_CODE_POINTS + 1;

    while (highWater <= lineCount && (prefix[highWater] ?? 0) < minTarget) {
      highWater += 1;
    }
    while (highWater <= lineCount && (prefix[highWater] ?? 0) <= maxTarget) {
      const v = highWater;
      prev[v] = u;
      dist[v] = nextDist;
      if (v === lineCount) {
        head = tail;
        break;
      }
      queue[tail] = v;
      tail += 1;
      highWater += 1;
    }
  }

  const blockCount = dist[lineCount] ?? -1;
  if (blockCount === -1) {
    return {
      ok: false,
      reason:
        "Cannot preserve a single blank line between two 16,000-character lines. Shorten one line by one character or add another line break.",
    };
  }
  if (blockCount > MAX_MESSAGE_BLOCKS) {
    return {
      ok: false,
      reason: "Message exceeds the maximum allowed size.",
    };
  }

  const boundaries: number[] = [];
  let cursor = lineCount;
  while (cursor > 0) {
    boundaries.push(cursor);
    const parent = prev[cursor] ?? -1;
    if (parent < 0) {
      return { ok: false, reason: "Message body cannot be empty." };
    }
    cursor = parent;
  }
  boundaries.reverse();

  const chunks: TextBlockDto[] = [];
  let start = 0;
  for (const end of boundaries) {
    chunks.push({ type: "text", text: lines.slice(start, end).join("\n") });
    start = end;
  }
  const [first, ...rest] = chunks;
  if (first === undefined) {
    return { ok: false, reason: "Message body cannot be empty." };
  }
  return { ok: true, blocks: [first, ...rest] };
}

export type ComposeMessageResult =
  | { readonly ok: true; readonly input: SendMessageInputDto }
  | { readonly ok: false; readonly reason: string };

export interface ComposeMessageOptions {
  readonly syncExternal?: boolean;
  readonly conversationId?: string | undefined;
  readonly threadRootMessageId?: string | undefined;
  readonly broadcastToChannel?: boolean | undefined;
  readonly mentionParticipantIds?: readonly string[] | undefined;
  readonly artefactVersionIds?: readonly string[] | undefined;
  readonly hasNewFiles?: boolean | undefined;
}

export function composeShellMessage(
  view: WorkspaceShellView,
  rawText: string,
  idempotencyKey: string,
  options?: ComposeMessageOptions,
): ComposeMessageResult {
  if (!view.viewer.canSend) {
    return {
      ok: false,
      reason: "Your account has read-only access in this conversation.",
    };
  }
  const targetConversationId =
    options?.conversationId ?? activeConversationIdOf(view);
  if (targetConversationId === null) {
    return {
      ok: false,
      reason: "Select a conversation before sending a message.",
    };
  }
  const text = rawText.trim();
  const codePointLen = Array.from(text).length;
  const hasFiles =
    options?.hasNewFiles === true ||
    (options?.artefactVersionIds?.length ?? 0) > 0;
  if (codePointLen === 0 && !hasFiles) {
    return { ok: false, reason: "Enter a message before sending." };
  }
  if (codePointLen > 16000) {
    return {
      ok: false,
      reason: "Message exceeds the 16,000 character limit.",
    };
  }
  const key = idempotencyKey.trim();
  const keyLen = Array.from(key).length;
  if (keyLen === 0 || keyLen > 256) {
    return { ok: false, reason: "Missing message idempotency key." };
  }
  if (
    options?.broadcastToChannel === true &&
    options.threadRootMessageId === undefined
  ) {
    return {
      ok: false,
      reason: "Broadcast to channel is only allowed on thread replies.",
    };
  }
  const uniqueMentions =
    options?.mentionParticipantIds !== undefined
      ? [...new Set(options.mentionParticipantIds)]
      : undefined;
  if (uniqueMentions !== undefined && uniqueMentions.length > 50) {
    return {
      ok: false,
      reason: "At most 50 unique mentions are allowed per message.",
    };
  }
  const uniqueArtefacts =
    options?.artefactVersionIds !== undefined
      ? [...new Set(options.artefactVersionIds)]
      : undefined;
  if (uniqueArtefacts !== undefined && uniqueArtefacts.length > 10) {
    return {
      ok: false,
      reason: "At most 10 unique artefacts can be attached per message.",
    };
  }
  return {
    ok: true,
    input: {
      conversationId: targetConversationId,
      idempotencyKey: key,
      blocks: toTextBlocks(text),
      ...(options?.syncExternal === false ? { syncExternal: false } : {}),
      ...(options?.threadRootMessageId !== undefined
        ? { threadRootMessageId: options.threadRootMessageId }
        : {}),
      ...(options?.broadcastToChannel === true
        ? { broadcastToChannel: true }
        : {}),
      ...(uniqueMentions !== undefined && uniqueMentions.length > 0
        ? { mentionParticipantIds: uniqueMentions }
        : {}),
      ...(uniqueArtefacts !== undefined && uniqueArtefacts.length > 0
        ? { artefactVersionIds: uniqueArtefacts }
        : {}),
    },
  };
}

function isInviteStatus(
  value: unknown,
): value is WorkspaceInviteSummaryDto["status"] {
  return (
    value === "active" ||
    value === "redeemed" ||
    value === "revoked" ||
    value === "expired" ||
    value === "issuer_invalid"
  );
}

export function parseInviteSummary(
  raw: unknown,
): WorkspaceInviteSummaryDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    (raw.role !== "admin" && raw.role !== "member") ||
    typeof raw.createdByParticipantId !== "string" ||
    (raw.redeemedByParticipantId !== null &&
      typeof raw.redeemedByParticipantId !== "string") ||
    (raw.redeemedAt !== null && typeof raw.redeemedAt !== "string") ||
    (raw.revokedAt !== null && typeof raw.revokedAt !== "string") ||
    typeof raw.expiresAt !== "string" ||
    typeof raw.createdAt !== "string" ||
    !isInviteStatus(raw.status)
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    role: raw.role,
    createdByParticipantId: raw.createdByParticipantId,
    redeemedByParticipantId: raw.redeemedByParticipantId,
    redeemedAt: raw.redeemedAt,
    revokedAt: raw.revokedAt,
    expiresAt: raw.expiresAt,
    createdAt: raw.createdAt,
    status: raw.status,
  };
}

export function canRedactCorrelatedMessage(
  canManageWorkspace: boolean,
  message: Pick<WebConversationMessage, "kind" | "blocks" | "status">,
) {
  return (
    canManageWorkspace &&
    message.status === "live" &&
    message.kind !== "message" &&
    message.kind !== "unknown" &&
    !message.blocks.some((block) => block.type === "redacted")
  );
}

export function channelAuditConversationId(
  canManageWorkspace: boolean,
  conversation: Pick<
    NonNullable<WorkspaceShellView["activeConversation"]>,
    "kind"
  > | null,
  channelId: string | undefined,
) {
  return canManageWorkspace && conversation?.kind === "channel"
    ? channelId
    : undefined;
}
