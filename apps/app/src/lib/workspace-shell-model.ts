import type {
  HumanWorkspaceMembershipDto,
  HumanWorkspacesResponseDto,
  SendMessageInputDto,
  SendMessageResponseDto,
  WorkspaceShellChannelDto,
  WorkspaceShellMessageDto,
  WorkspaceShellResponseDto,
} from "@nech/contracts";
import { isRecord } from "./shared";

export interface WorkspaceShellView {
  readonly workspace: WorkspaceShellResponseDto["workspace"];
  readonly viewer: WorkspaceShellResponseDto["viewer"];
  readonly channels: WorkspaceShellResponseDto["channels"];
  readonly activeChannel: WorkspaceShellResponseDto["activeChannel"];
  readonly messages: WorkspaceShellResponseDto["messages"];
  readonly memberships: readonly HumanWorkspaceMembershipDto[];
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
    typeof value.lastSequence === "string"
  );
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
    (raw.viewer.kind !== "human" &&
      raw.viewer.kind !== "agent" &&
      raw.viewer.kind !== "service" &&
      raw.viewer.kind !== "external_contact") ||
    (raw.viewer.role !== "owner" &&
      raw.viewer.role !== "admin" &&
      raw.viewer.role !== "member" &&
      raw.viewer.role !== "contact") ||
    typeof raw.viewer.canSend !== "boolean" ||
    !Array.isArray(raw.channels) ||
    !Array.isArray(raw.messages)
  ) {
    return undefined;
  }
  const channels: WorkspaceShellChannelDto[] = [];
  for (const ch of raw.channels) {
    if (!isShellChannel(ch)) return undefined;
    channels.push(ch);
  }
  const activeChannel =
    raw.activeChannel === null
      ? null
      : isShellChannel(raw.activeChannel)
        ? raw.activeChannel
        : undefined;
  if (activeChannel === undefined) return undefined;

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
    },
    channels,
    activeChannel,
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
      reason: "Your account has read-only access in this workspace.",
    };
  }
  if (view.activeChannel === null) {
    return {
      ok: false,
      reason: "Select a channel before sending a message.",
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
      conversationId: view.activeChannel.conversationId,
      idempotencyKey: key,
      blocks: [{ type: "text", text }],
    },
  };
}
