import type { NextRequest } from "next/server";
import { getAudit } from "../../../../../../../lib/api-client";
import { complianceContext } from "../../../../../../../lib/compliance-route";
import { relayApiResult } from "../../../../../../../lib/route-helpers";
export async function GET(
  request: NextRequest,
  {
    params,
  }: { params: Promise<{ workspaceSlug: string; auditEventId: string }> },
) {
  const { workspaceSlug, auditEventId } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "empty",
    [auditEventId],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(
    await getAudit(result.ctx, request.signal, auditEventId),
  );
}
