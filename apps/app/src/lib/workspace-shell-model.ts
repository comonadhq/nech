import type {
  ChannelInstructionVersionDto,
  GetChannelInstructionsResponseDto,
  HumanWorkspaceMembershipDto,
  HumanWorkspacesResponseDto,
  SendMessageInputDto,
  SendMessageResponseDto,
  WorkspaceShellActiveConversationDto,
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
  WorkspaceShellDiscoverableChannelDto,
  WorkspaceShellMessageDto,
  WorkspaceShellParticipantDto,
  WorkspaceShellResponseDto,
} from "@nech/contracts";
import { isRecord } from "./shared";

export interface WorkspaceShellView {
  readonly workspace: WorkspaceShellResponseDto["workspace"];
  readonly viewer: WorkspaceShellResponseDto["viewer"];
  readonly channels: WorkspaceShellResponseDto["channels"];
  readonly discoverableChannels: WorkspaceShellResponseDto["discoverableChannels"];
  readonly directMessages: WorkspaceShellResponseDto["directMessages"];
  readonly participants: WorkspaceShellResponseDto["participants"];
  readonly activeChannel: WorkspaceShellResponseDto["activeChannel"];
  readonly activeConversation: WorkspaceShellResponseDto["activeConversation"];
  readonly messages: WorkspaceShellResponseDto["messages"];
  readonly memberships: readonly HumanWorkspaceMembershipDto[];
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
    typeof value.name === "string" &&
    typeof value.purpose === "string" &&
    (value.kind === "public_channel" || value.kind === "private_channel") &&
    typeof value.lastSequence === "string" &&
    typeof value.instructionVersion === "number" &&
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
    typeof value.name === "string" &&
    typeof value.purpose === "string" &&
    typeof value.isMember === "boolean" &&
    typeof value.canJoin === "boolean"
  );
}

function isShellParticipant(
  value: unknown,
): value is WorkspaceShellParticipantDto {
  return (
    isRecord(value) &&
    typeof value.participantId === "string" &&
    typeof value.displayName === "string" &&
    isParticipantKind(value.kind) &&
    isWorkspaceRole(value.role)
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
    Array.isArray(value.participants) &&
    value.participants.every(
      (member) =>
        isRecord(member) &&
        typeof member.participantId === "string" &&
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

function isConversationMember(value: unknown): value is {
  readonly participantId: string;
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly workspaceRole: "owner" | "admin" | "member" | "contact";
  readonly conversationRole: "owner" | "member" | "guest";
} {
  return (
    isRecord(value) &&
    typeof value.participantId === "string" &&
    typeof value.displayName === "string" &&
    isParticipantKind(value.kind) &&
    isWorkspaceRole(value.workspaceRole) &&
    isConversationMemberRole(value.conversationRole)
  );
}

function parseActiveConversation(raw: unknown):
  | { readonly ok: true; readonly value: WorkspaceShellActiveConversationDto }
  | {
      readonly ok: false;
    } {
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (!isRecord(raw) || !Array.isArray(raw.members)) {
    return { ok: false };
  }
  const members: {
    readonly participantId: string;
    readonly displayName: string;
    readonly kind: "human" | "agent" | "service" | "external_contact";
    readonly workspaceRole: "owner" | "admin" | "member" | "contact";
    readonly conversationRole: "owner" | "member" | "guest";
  }[] = [];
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

function isShellMessage(value: unknown): value is WorkspaceShellMessageDto {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.conversationId !== "string" ||
    typeof value.senderParticipantId !== "string" ||
    typeof value.senderDisplayName !== "string" ||
    typeof value.sequence !== "string" ||
    typeof value.postedAt !== "string" ||
    !Array.isArray(value.blocks)
  ) {
    return false;
  }
  return value.blocks.every(
    (block) =>
      isRecord(block) &&
      block.type === "text" &&
      typeof block.text === "string",
  );
}

export function parseWorkspaceShellResponse(
  raw: unknown,
): WorkspaceShellResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !isRecord(raw.workspace) ||
    typeof raw.workspace.id !== "string" ||
    typeof raw.workspace.slug !== "string" ||
    typeof raw.workspace.name !== "string" ||
    !isRecord(raw.viewer) ||
    typeof raw.viewer.participantId !== "string" ||
    typeof raw.viewer.displayName !== "string" ||
    !isParticipantKind(raw.viewer.kind) ||
    !isWorkspaceRole(raw.viewer.role) ||
    typeof raw.viewer.canSend !== "boolean" ||
    typeof raw.viewer.canManageWorkspace !== "boolean" ||
    typeof raw.viewer.canCreateChannel !== "boolean" ||
    typeof raw.viewer.canCreateDm !== "boolean" ||
    !Array.isArray(raw.channels) ||
    !Array.isArray(raw.discoverableChannels) ||
    !Array.isArray(raw.directMessages) ||
    !Array.isArray(raw.participants) ||
    !Array.isArray(raw.messages)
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

  const messages: WorkspaceShellMessageDto[] = [];
  for (const msg of raw.messages) {
    if (!isShellMessage(msg)) return undefined;
    messages.push(msg);
  }
  return {
    workspace: {
      id: raw.workspace.id,
      slug: raw.workspace.slug,
      name: raw.workspace.name,
    },
    viewer: {
      participantId: raw.viewer.participantId,
      displayName: raw.viewer.displayName,
      kind: raw.viewer.kind,
      role: raw.viewer.role,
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

export function parseSendMessageResponse(
  raw: unknown,
): SendMessageResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.sequence !== "string" ||
    typeof raw.postedAt !== "string" ||
    typeof raw.inboxCount !== "number" ||
    typeof raw.replayed !== "boolean"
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

export type ComposeMessageResult =
  | { readonly ok: true; readonly input: SendMessageInputDto }
  | { readonly ok: false; readonly reason: string };

export function composeShellMessage(
  view: WorkspaceShellView,
  rawText: string,
  idempotencyKey: string,
): ComposeMessageResult {
  if (!view.viewer.canSend) {
    return {
      ok: false,
      reason: "Your account has read-only access in this conversation.",
    };
  }
  const targetConversationId = activeConversationIdOf(view);
  if (targetConversationId === null) {
    return {
      ok: false,
      reason: "Select a conversation before sending a message.",
    };
  }
  const text = rawText.trim();
  if (text.length === 0) {
    return { ok: false, reason: "Enter a message before sending." };
  }
  if (text.length > 16000) {
    return {
      ok: false,
      reason: "Message exceeds the 16,000 character limit.",
    };
  }
  const key = idempotencyKey.trim();
  if (key.length === 0 || key.length > 256) {
    return { ok: false, reason: "Missing message idempotency key." };
  }
  return {
    ok: true,
    input: {
      conversationId: targetConversationId,
      idempotencyKey: key,
      blocks: [{ type: "text", text }],
    },
  };
}
