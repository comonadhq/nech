import type { CreateConnectionInputDto } from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import {
  createConnection,
  listConnections,
} from "../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
} from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

interface ConnectionsRouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

function isTransport(
  value: unknown,
): value is CreateConnectionInputDto["transport"] {
  return (
    value === "mcp" ||
    value === "webhook" ||
    value === "rest" ||
    value === "a2a"
  );
}

export async function GET(
  request: NextRequest,
  context: ConnectionsRouteParams,
): Promise<NextResponse> {
  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const result = await listConnections(
    resolved.accessToken,
    resolved.workspaceId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function POST(
  request: NextRequest,
  context: ConnectionsRouteParams,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug } = await context.params;
  const resolved = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (
    !isRecord(body) ||
    !isTransport(body.transport) ||
    typeof body.provider !== "string"
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "transport and provider are required",
    );
  }

  const participantId =
    typeof body.participantId === "string" && body.participantId.trim() !== ""
      ? body.participantId.trim()
      : undefined;
  if (participantId !== undefined && !UUID_PATTERN.test(participantId)) {
    return jsonError(400, "INVALID_INPUT", "invalid participantId");
  }

  const displayName =
    typeof body.displayName === "string" && body.displayName.trim() !== ""
      ? body.displayName.trim()
      : undefined;
  const participantKind =
    body.participantKind === "agent" || body.participantKind === "service"
      ? body.participantKind
      : undefined;

  let destinationUrl: string | null | undefined;
  if (body.destinationUrl === null) {
    destinationUrl = null;
  } else if (typeof body.destinationUrl === "string") {
    destinationUrl =
      body.destinationUrl.trim() === "" ? null : body.destinationUrl.trim();
  } else if (body.destinationUrl !== undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "destinationUrl must be a string or null",
    );
  }

  const result = await createConnection(
    resolved.accessToken,
    resolved.workspaceId,
    {
      transport: body.transport,
      provider: body.provider.trim(),
      ...(participantId !== undefined ? { participantId } : {}),
      ...(displayName !== undefined ? { displayName } : {}),
      ...(participantKind !== undefined ? { participantKind } : {}),
      ...(destinationUrl !== undefined ? { destinationUrl } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}
