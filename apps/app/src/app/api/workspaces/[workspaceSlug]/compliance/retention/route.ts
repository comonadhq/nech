import type { NextRequest } from "next/server";
import {
  getRetention,
  updateRetention,
} from "../../../../../../lib/api-client";
import { complianceContext } from "../../../../../../lib/compliance-route";
import { relayApiResult } from "../../../../../../lib/route-helpers";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string }> },
) {
  const { workspaceSlug } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "empty",
    [],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(await getRetention(result.ctx, request.signal));
}
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string }> },
) {
  const { workspaceSlug } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "retention",
    [],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(
    await updateRetention(result.ctx, request.signal, result.body),
  );
}
