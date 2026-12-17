import type { NextRequest } from "next/server";
import { listBillingPlans } from "../../../../../../lib/api-client";
import {
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
  relayApiResult,
} from "../../../../../../lib/route-helpers";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string }> },
) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const ctx = await resolveWorkspaceRouteContext(
    (await params).workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await listBillingPlans({ ctx, signal: request.signal }),
  );
}
