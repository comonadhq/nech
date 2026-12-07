import type { NextRequest, NextResponse } from "next/server";
import { createWorkspace } from "../../../lib/api-client";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
} from "../../../lib/route-helpers";
import { isRecord } from "../../../lib/shared";
import { getAccessToken } from "../../../lib/supabase-server";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return jsonError(
        503,
        "STORAGE_UNAVAILABLE",
        "authentication service temporarily unavailable",
      );
    }
    return jsonError(401, "UNAUTHENTICATED", "authentication required");
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  if (
    !isRecord(body) ||
    typeof body.slug !== "string" ||
    typeof body.name !== "string"
  ) {
    return jsonError(400, "INVALID_INPUT", "slug and name are required");
  }

  const displayName =
    typeof body.displayName === "string" && body.displayName.trim() !== ""
      ? body.displayName.trim()
      : undefined;
  const idempotencyKey =
    typeof body.idempotencyKey === "string" && body.idempotencyKey.trim() !== ""
      ? body.idempotencyKey.trim()
      : undefined;

  const result = await createWorkspace(
    session.accessToken,
    {
      slug: body.slug,
      name: body.name,
      ...(displayName !== undefined ? { displayName } : {}),
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    },
    { signal: request.signal },
  );

  return relayApiResult(result);
}
