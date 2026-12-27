import type { ApiErrorCode, ApiErrorDetailsDto } from "@nech/contracts";
import { headers } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import * as active from "./active-workspace";
import { listWorkspaces, type ApiCallResult } from "./api-client";
import { assertSameOriginMutation, NO_STORE_HEADERS } from "./origin";
import { UUID_PATTERN } from "./return-url";
import { getAccessToken } from "./supabase-server";

export const { EXPECTED_WORKSPACE_ID_HEADER } = active;

export type ExpectedWorkspaceCheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: 400 | 409;
      readonly code: "INVALID_INPUT" | "CONFLICT";
      readonly message: string;
    };

export type ExpectedWorkspaceHeaderParseResult =
  | { readonly ok: true; readonly workspaceId: string | null }
  | {
      readonly ok: false;
      readonly status: 400;
      readonly code: "INVALID_INPUT";
      readonly message: string;
    };

export function parseExpectedWorkspaceHeader(
  rawExpectedHeader: string | null | undefined,
): ExpectedWorkspaceHeaderParseResult {
  if (rawExpectedHeader === null || rawExpectedHeader === undefined) {
    return { ok: true, workspaceId: null };
  }
  const trimmed = rawExpectedHeader.trim();
  if (trimmed === "") {
    return { ok: true, workspaceId: null };
  }
  if (!UUID_PATTERN.test(trimmed)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_INPUT",
      message: "invalid expected workspace identifier",
    };
  }
  return { ok: true, workspaceId: trimmed.toLowerCase() };
}

export function checkExpectedWorkspaceId(
  resolvedWorkspaceId: string,
  rawExpectedHeader: string | null | undefined,
): ExpectedWorkspaceCheckResult {
  const parsed = parseExpectedWorkspaceHeader(rawExpectedHeader);
  if (!parsed.ok) {
    return parsed;
  }
  if (
    parsed.workspaceId !== null &&
    parsed.workspaceId !== resolvedWorkspaceId.toLowerCase()
  ) {
    return {
      ok: false,
      status: 409,
      code: "CONFLICT",
      message:
        "workspace slug now points to a different workspace; reload the page",
    };
  }
  return { ok: true };
}

export async function readExpectedWorkspaceHeader(): Promise<string | null> {
  try {
    const requestHeaders = await headers();
    return requestHeaders.get(EXPECTED_WORKSPACE_ID_HEADER);
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.toLowerCase().includes("request scope")
    ) {
      return null;
    }
    throw err;
  }
}

export function jsonError(
  status: number,
  code: ApiErrorCode,
  message: string,
  extraHeaders?: Readonly<Record<string, string>>,
  details?: ApiErrorDetailsDto,
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(code === "MEMORY_VERSION_CONFLICT" && details !== undefined
          ? { details }
          : {}),
      },
    },
    {
      status,
      headers: { ...NO_STORE_HEADERS, ...extraHeaders },
    },
  );
}

export function requireSameOrigin(
  request: NextRequest,
  extraHeaders?: Readonly<Record<string, string>>,
): NextResponse | null {
  const originCheck = assertSameOriginMutation(request);
  if (!originCheck.ok) {
    return jsonError(
      originCheck.status,
      "FORBIDDEN",
      originCheck.message,
      extraHeaders,
    );
  }
  return null;
}

export function requireUniqueQueryParams(
  request: NextRequest,
  extraHeaders?: Readonly<Record<string, string>>,
): NextResponse | null {
  const seen = new Set<string>();
  for (const [key] of request.nextUrl.searchParams.entries()) {
    if (seen.has(key)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        `duplicate query parameter: ${key}`,
        extraHeaders,
      );
    }
    seen.add(key);
  }
  return null;
}

export async function readJsonBody(
  request: NextRequest,
  extraHeaders?: Readonly<Record<string, string>>,
): Promise<
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly response: NextResponse }
> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return {
      ok: false,
      response: jsonError(
        400,
        "INVALID_INPUT",
        "malformed JSON body",
        extraHeaders,
      ),
    };
  }
}

export async function readOptionalJsonBody(
  request: NextRequest,
  extraHeaders?: Readonly<Record<string, string>>,
): Promise<
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly response: NextResponse }
> {
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonError(
        400,
        "INVALID_INPUT",
        "malformed JSON body",
        extraHeaders,
      ),
    };
  }
  if (raw.trim() === "") {
    return { ok: true, body: undefined };
  }
  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return {
      ok: false,
      response: jsonError(
        400,
        "INVALID_INPUT",
        "malformed JSON body",
        extraHeaders,
      ),
    };
  }
}

export function workspaceMoved(slug: string, extra?: Record<string, string>) {
  return jsonError(409, "CONFLICT", "This workspace has a new address.", {
    ...extra,
    [active.MOVED_HEADER]: slug,
  });
}

export async function resolveWorkspaceRouteContext(
  workspaceSlug: string,
  signal?: AbortSignal,
  extraHeaders?: Readonly<Record<string, string>>,
  expectedWorkspaceId?: string | null,
): Promise<
  | {
      readonly ok: true;
      readonly accessToken: string;
      readonly workspaceId: string;
      readonly participantId: string;
      readonly role: "owner" | "admin" | "member";
      readonly canManageWorkspace: boolean;
    }
  | { readonly ok: false; readonly response: NextResponse }
> {
  const rawExpected =
    expectedWorkspaceId !== undefined
      ? expectedWorkspaceId
      : await readExpectedWorkspaceHeader();
  const parsedExpected = parseExpectedWorkspaceHeader(rawExpected);
  if (!parsedExpected.ok) {
    return {
      ok: false,
      response: jsonError(
        parsedExpected.status,
        parsedExpected.code,
        parsedExpected.message,
        extraHeaders,
      ),
    };
  }

  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return {
        ok: false,
        response: jsonError(
          503,
          "STORAGE_UNAVAILABLE",
          "authentication service temporarily unavailable",
          extraHeaders,
        ),
      };
    }
    return {
      ok: false,
      response: jsonError(
        401,
        "UNAUTHENTICATED",
        "authentication required",
        extraHeaders,
      ),
    };
  }

  const discovered = await listWorkspaces(session.accessToken, { signal });
  if (!discovered.ok) {
    return {
      ok: false,
      response: jsonError(
        discovered.status,
        discovered.code,
        discovered.message,
        extraHeaders,
      ),
    };
  }

  const id = parsedExpected.workspaceId;
  const moved = active.newSlug(discovered.data.workspaces, id, workspaceSlug);
  if (moved)
    return { ok: false, response: workspaceMoved(moved, extraHeaders) };
  const membership = discovered.data.workspaces.find(
    (item) => item.workspaceSlug === workspaceSlug,
  );
  if (membership === undefined) {
    return {
      ok: false,
      response: jsonError(
        404,
        "CONVERSATION_UNAVAILABLE",
        "workspace not found",
        extraHeaders,
      ),
    };
  }

  const expectedCheck = checkExpectedWorkspaceId(
    membership.workspaceId,
    rawExpected,
  );
  if (!expectedCheck.ok) {
    return {
      ok: false,
      response: jsonError(
        expectedCheck.status,
        expectedCheck.code,
        expectedCheck.message,
        extraHeaders,
      ),
    };
  }

  return {
    ok: true,
    accessToken: session.accessToken,
    workspaceId: membership.workspaceId,
    participantId: membership.participantId,
    role: membership.role,
    canManageWorkspace:
      membership.role === "owner" || membership.role === "admin",
  };
}

export async function resolveWorkspaceAdminRouteContext(
  workspaceSlug: string,
  signal?: AbortSignal,
  extraHeaders?: Readonly<Record<string, string>>,
  expectedWorkspaceId?: string | null,
): Promise<
  | {
      readonly ok: true;
      readonly accessToken: string;
      readonly workspaceId: string;
      readonly participantId: string;
      readonly role: "owner" | "admin";
    }
  | { readonly ok: false; readonly response: NextResponse }
> {
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    signal,
    extraHeaders,
    expectedWorkspaceId,
  );
  if (!resolved.ok) {
    return resolved;
  }
  if (resolved.role !== "owner" && resolved.role !== "admin") {
    return {
      ok: false,
      response: jsonError(
        403,
        "FORBIDDEN",
        "Workspace owner or admin access is required.",
        extraHeaders,
      ),
    };
  }
  return {
    ok: true,
    accessToken: resolved.accessToken,
    workspaceId: resolved.workspaceId,
    participantId: resolved.participantId,
    role: resolved.role,
  };
}

export function relayApiResult<T>(
  result: ApiCallResult<T>,
  extraHeaders?: Readonly<Record<string, string>>,
): NextResponse {
  if (!result.ok) {
    return jsonError(
      result.status,
      result.code,
      result.message,
      result.retryAfter === undefined
        ? extraHeaders
        : { ...extraHeaders, "Retry-After": result.retryAfter },
      result.details,
    );
  }
  return NextResponse.json(result.data, {
    status: result.status,
    headers: { ...NO_STORE_HEADERS, ...extraHeaders },
  });
}
