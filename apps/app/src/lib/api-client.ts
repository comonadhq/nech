import {
  isApiErrorCode,
  type ApiErrorCode,
  type HumanWorkspacesResponseDto,
  type SendMessageInputDto,
  type SendMessageResponseDto,
  type WorkspaceShellInputDto,
  type WorkspaceShellResponseDto,
} from "@nech/contracts";
import { getApiBaseUrl } from "./env";
import { isRecord } from "./shared";
import { getAccessToken } from "./supabase-server";
import {
  parseHumanWorkspacesResponse,
  parseSendMessageResponse,
  parseWorkspaceShellResponse,
} from "./workspace-shell-model";

export type ApiCallResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: ApiErrorCode;
      readonly message: string;
    };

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
