import {
  isApiErrorCode,
  type ApiErrorCode,
  type HumanWorkspaceMembershipDto,
  type HumanWorkspacesResponseDto,
  type SendMessageInputDto,
  type SendMessageResponseDto,
  type WorkspaceShellChannelDto,
  type WorkspaceShellInputDto,
  type WorkspaceShellMessageDto,
  type WorkspaceShellResponseDto,
} from "@nech/contracts";
import { getApiBaseUrl } from "./env";
import { getAccessToken } from "./supabase-server";

export type ApiCallResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: ApiErrorCode;
      readonly message: string;
    };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseErrorPayload(
  raw: unknown,
  fallbackStatus: number,
): { readonly code: ApiErrorCode; readonly message: string } {
  if (
    isRecord(raw) &&
    isRecord(raw.error) &&
    isApiErrorCode(raw.error.code) &&
    typeof raw.error.message === "string"
  ) {
    return { code: raw.error.code, message: raw.error.message };
  }
  if (fallbackStatus === 401) {
    return { code: "UNAUTHENTICATED", message: "authentication required" };
  }
  if (fallbackStatus === 403) {
    return { code: "FORBIDDEN", message: "access denied" };
  }
  if (fallbackStatus === 404) {
    return { code: "CONVERSATION_UNAVAILABLE", message: "not found" };
  }
  if (fallbackStatus === 409) {
    return { code: "IDEMPOTENCY_CONFLICT", message: "idempotency conflict" };
  }
  return {
    code: "STORAGE_UNAVAILABLE",
    message: "workspace service temporarily unavailable",
  };
}

function isHumanWorkspaceMembership(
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

function parseHumanWorkspacesResponse(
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

function parseWorkspaceShellResponse(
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

function parseSendMessageResponse(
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

async function readJsonSafely(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export async function listWorkspaces(
  accessToken: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<HumanWorkspacesResponseDto>> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/v1/me/workspaces`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
      },
      cache: "no-store",
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const raw = await readJsonSafely(response);
    if (!response.ok) {
      const err = parseErrorPayload(raw, response.status);
      return { ok: false, status: response.status, ...err };
    }
    const parsed = parseHumanWorkspacesResponse(raw);
    if (parsed === undefined) {
      return {
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "malformed workspace discovery response",
      };
    }
    return { ok: true, status: response.status, data: parsed };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "workspace service temporarily unavailable",
    };
  }
}

export async function loadShell(
  accessToken: string,
  workspaceId: string,
  query?: WorkspaceShellInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<WorkspaceShellResponseDto>> {
  try {
    const url = new URL("/v1/workspace-shell", getApiBaseUrl());
    if (query?.channelSlug !== undefined) {
      url.searchParams.set("channelSlug", query.channelSlug);
    }
    if (query?.messageLimit !== undefined) {
      url.searchParams.set("messageLimit", String(query.messageLimit));
    }
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "x-nech-workspace-id": workspaceId,
        accept: "application/json",
      },
      cache: "no-store",
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const raw = await readJsonSafely(response);
    if (!response.ok) {
      const err = parseErrorPayload(raw, response.status);
      return { ok: false, status: response.status, ...err };
    }
    const parsed = parseWorkspaceShellResponse(raw);
    if (parsed === undefined) {
      return {
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "malformed workspace shell response",
      };
    }
    return { ok: true, status: response.status, data: parsed };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "workspace service temporarily unavailable",
    };
  }
}

export async function sendMessage(
  accessToken: string,
  workspaceId: string,
  input: SendMessageInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<SendMessageResponseDto>> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/v1/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "x-nech-workspace-id": workspaceId,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(input),
      cache: "no-store",
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const raw = await readJsonSafely(response);
    if (!response.ok) {
      const err = parseErrorPayload(raw, response.status);
      return { ok: false, status: response.status, ...err };
    }
    const parsed = parseSendMessageResponse(raw);
    if (parsed === undefined) {
      return {
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "malformed send message response",
      };
    }
    return { ok: true, status: response.status, data: parsed };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "workspace service temporarily unavailable",
    };
  }
}

export type SubmitShellMessageOutcome =
  | { readonly kind: "ok"; readonly message: SendMessageResponseDto }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "not_found" }
  | {
      readonly kind: "error";
      readonly status: number;
      readonly code: ApiErrorCode;
      readonly message: string;
    };

export async function submitShellMessage(
  workspaceSlug: string,
  input: SendMessageInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<SubmitShellMessageOutcome> {
  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return {
        kind: "error",
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "authentication service temporarily unavailable",
      };
    }
    return { kind: "unauthenticated" };
  }

  const discovered = await listWorkspaces(session.accessToken, options);
  if (!discovered.ok) {
    if (discovered.status === 401) {
      return { kind: "unauthenticated" };
    }
    return {
      kind: "error",
      status: discovered.status,
      code: discovered.code,
      message: discovered.message,
    };
  }

  const membership = discovered.data.workspaces.find(
    (item) => item.workspaceSlug === workspaceSlug,
  );
  if (membership === undefined) {
    return { kind: "not_found" };
  }

  const posted = await sendMessage(
    session.accessToken,
    membership.workspaceId,
    input,
    options,
  );
  if (!posted.ok) {
    if (posted.status === 401) {
      return { kind: "unauthenticated" };
    }
    return {
      kind: "error",
      status: posted.status,
      code: posted.code,
      message: posted.message,
    };
  }

  return { kind: "ok", message: posted.data };
}
