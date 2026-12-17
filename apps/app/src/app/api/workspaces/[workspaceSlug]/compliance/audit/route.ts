import type { NextRequest } from "next/server";
import { listAudit } from "../../../../../../lib/api-client";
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
    "audit",
    [],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(
    await listAudit(result.ctx, request.signal, result.query),
  );
}
