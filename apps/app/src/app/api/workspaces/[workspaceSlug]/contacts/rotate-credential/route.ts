import type { NextRequest } from "next/server";
import { rotateContactCredential } from "../../../../../../lib/api-client";
import { parseContactInput } from "../../../../../../lib/contacts-model";
import { INVITE_RESPONSE_HEADERS } from "../../../../../../lib/invite-cookie";
import {
  requireSameOrigin,
  resolveWorkspaceRouteContext,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../../lib/route-helpers";

export async function POST(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly workspaceSlug: string }> },
) {
  const denied = requireSameOrigin(request, INVITE_RESPONSE_HEADERS);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
    INVITE_RESPONSE_HEADERS,
  );
  if (!ctx.ok) return ctx.response;
  const parsed = await readJsonBody(request, INVITE_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;
  const input = parseContactInput(parsed.body);
  if (!input)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid contact input.",
      INVITE_RESPONSE_HEADERS,
    );
  return relayApiResult(
    await rotateContactCredential(ctx, input, request.signal),
    INVITE_RESPONSE_HEADERS,
  );
}
