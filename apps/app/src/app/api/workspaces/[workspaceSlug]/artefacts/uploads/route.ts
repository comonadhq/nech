import type { StartUploadInputDto } from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import { startUpload } from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

function parseBody(raw: unknown): StartUploadInputDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    !UUID_PATTERN.test(raw.conversationId) ||
    typeof raw.idempotencyKey !== "string" ||
    typeof raw.title !== "string" ||
    typeof raw.filename !== "string" ||
    typeof raw.sizeBytes !== "number" ||
    !Number.isSafeInteger(raw.sizeBytes) ||
    (raw.mimeType !== undefined && typeof raw.mimeType !== "string") ||
    (raw.description !== undefined && typeof raw.description !== "string")
  )
    return undefined;
  return {
    conversationId: raw.conversationId,
    idempotencyKey: raw.idempotencyKey,
    title: raw.title,
    filename: raw.filename,
    sizeBytes: raw.sizeBytes,
    ...(raw.mimeType === undefined ? {} : { mimeType: raw.mimeType }),
    ...(raw.description === undefined ? {} : { description: raw.description }),
  };
}

export async function POST(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const input = parseBody(body.body);
  if (input === undefined)
    return jsonError(
      400,
      "INVALID_INPUT",
      "conversationId, idempotencyKey, title, filename and sizeBytes are required",
    );
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await startUpload(ctx.accessToken, ctx.workspaceId, input, {
      signal: request.signal,
    }),
  );
}
