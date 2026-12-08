import type { NextRequest, NextResponse } from "next/server";
import {
  adminRevokeArtefact,
  getArtefact,
  revokeArtefact,
} from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly artefactId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  const { workspaceSlug, artefactId } = await context.params;
  if (!UUID_PATTERN.test(artefactId)) {
    return jsonError(400, "INVALID_INPUT", "invalid artefactId");
  }

  const sp = request.nextUrl.searchParams;
  const rawVersion = sp.get("versionNumber") ?? undefined;
  let versionNumber: number | undefined;
  if (rawVersion !== undefined) {
    if (!/^[1-9]\d{0,9}$/.test(rawVersion)) {
      return jsonError(400, "INVALID_INPUT", "invalid versionNumber");
    }
    versionNumber = Number.parseInt(rawVersion, 10);
  }
  const rawIncludeContent = sp.get("includeContent") ?? undefined;
  let includeContent: boolean | undefined;
  if (rawIncludeContent !== undefined) {
    if (rawIncludeContent !== "true" && rawIncludeContent !== "false") {
      return jsonError(400, "INVALID_INPUT", "invalid includeContent");
    }
    includeContent = rawIncludeContent === "true";
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  return relayApiResult(
    await getArtefact(
      ctx.accessToken,
      ctx.workspaceId,
      {
        artefactId,
        ...(versionNumber !== undefined ? { versionNumber } : {}),
        ...(includeContent !== undefined ? { includeContent } : {}),
      },
      { signal: request.signal },
    ),
  );
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;

  const { workspaceSlug, artefactId } = await context.params;
  if (!UUID_PATTERN.test(artefactId)) {
    return jsonError(400, "INVALID_INPUT", "invalid artefactId");
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.body) || typeof parsed.body.action !== "string") {
    return jsonError(400, "INVALID_INPUT", "action is required");
  }

  const body = parsed.body;
  const reason =
    typeof body.reason === "string" && body.reason.trim() !== ""
      ? body.reason.trim()
      : undefined;
  let versionNumber: number | undefined;
  if (body.versionNumber !== undefined) {
    if (
      typeof body.versionNumber !== "number" ||
      !Number.isSafeInteger(body.versionNumber) ||
      body.versionNumber < 1
    ) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "versionNumber must be a positive integer",
      );
    }
    versionNumber = body.versionNumber;
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const payload = {
    artefactId,
    ...(reason !== undefined ? { reason } : {}),
    ...(versionNumber !== undefined ? { versionNumber } : {}),
  };

  if (body.action === "revoke") {
    return relayApiResult(
      await revokeArtefact(ctx.accessToken, ctx.workspaceId, payload, {
        signal: request.signal,
      }),
    );
  }
  if (body.action === "admin_revoke") {
    if (!ctx.canManageWorkspace) {
      return jsonError(
        403,
        "FORBIDDEN",
        "Workspace owner or admin access is required.",
      );
    }
    return relayApiResult(
      await adminRevokeArtefact(ctx.accessToken, ctx.workspaceId, payload, {
        signal: request.signal,
      }),
    );
  }
  return jsonError(400, "INVALID_INPUT", "unsupported artefact action");
}
