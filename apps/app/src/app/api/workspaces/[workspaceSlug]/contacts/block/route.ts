import type { NextRequest } from "next/server";
import { blockContact } from "../../../../../../lib/api-client";
import { parseContactInput } from "../../../../../../lib/contacts-model";

import {
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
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
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) return ctx.response;
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const input = parseContactInput(parsed.body, true);
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid contact input.");
  return relayApiResult(await blockContact(ctx, input, request.signal));
}
