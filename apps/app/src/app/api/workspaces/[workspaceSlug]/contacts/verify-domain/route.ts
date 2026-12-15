import type { NextRequest } from "next/server";
import { verifyContactDomain } from "../../../../../../lib/api-client";
import { parseContactInput } from "../../../../../../lib/contacts-model";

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
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const input = parseContactInput(parsed.body);
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid contact input.");
  return relayApiResult(await verifyContactDomain(ctx, input, request.signal));
}
