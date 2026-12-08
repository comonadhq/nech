import type { NextRequest, NextResponse } from "next/server";
import {
  issueConnectionCredential,
  listConnectionCredentials,
  type ParticipantScopeDto,
} from "../../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../lib/shared";

const SECRET_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Referrer-Policy": "no-referrer",
};

interface ConnectionCredentialsRouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly connectionId: string;
  }>;
}

function isParticipantScope(value: unknown): value is ParticipantScopeDto {
  return (
    value === "messages:send" ||
    value === "messages:read" ||
    value === "channels:write" ||
    value === "conversations:write"
  );
}

export async function GET(
  request: NextRequest,
  context: ConnectionCredentialsRouteParams,
): Promise<NextResponse> {
  const { workspaceSlug, connectionId } = await context.params;
  if (!UUID_PATTERN.test(connectionId)) {
    return jsonError(400, "INVALID_INPUT", "invalid connectionId");
  }

  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await listConnectionCredentials(
    resolved.accessToken,
    resolved.workspaceId,
    connectionId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function POST(
  request: NextRequest,
  context: ConnectionCredentialsRouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, SECRET_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId } = await context.params;
  if (!UUID_PATTERN.test(connectionId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid connectionId",
      SECRET_RESPONSE_HEADERS,
    );
  }

  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
    SECRET_RESPONSE_HEADERS,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request, SECRET_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (
    !isRecord(body) ||
    !Array.isArray(body.scopes) ||
    body.scopes.length === 0
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "at least one scope is required",
      SECRET_RESPONSE_HEADERS,
    );
  }

  const scopes: ParticipantScopeDto[] = [];
  for (const item of body.scopes) {
    if (!isParticipantScope(item)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "unsupported participant scope",
        SECRET_RESPONSE_HEADERS,
      );
    }
    if (!scopes.includes(item)) {
      scopes.push(item);
    }
  }
  const firstScope = scopes[0];
  if (firstScope === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "at least one scope is required",
      SECRET_RESPONSE_HEADERS,
    );
  }

  let expiresAt: string | null | undefined;
  if (body.expiresAt === null) {
    expiresAt = null;
  } else if (typeof body.expiresAt === "string") {
    expiresAt =
      body.expiresAt.trim() === "" ? undefined : body.expiresAt.trim();
  } else if (body.expiresAt !== undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "expiresAt must be an ISO timestamp string or null",
      SECRET_RESPONSE_HEADERS,
    );
  }

  const result = await issueConnectionCredential(
    resolved.accessToken,
    resolved.workspaceId,
    {
      connectionId,
      scopes: [firstScope, ...scopes.slice(1)],
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result, SECRET_RESPONSE_HEADERS);
}
