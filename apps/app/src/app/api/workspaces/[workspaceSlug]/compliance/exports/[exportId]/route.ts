import type { NextRequest } from "next/server";
import { getExport } from "../../../../../../../lib/api-client";
import { complianceContext } from "../../../../../../../lib/compliance-route";
import { relayApiResult } from "../../../../../../../lib/route-helpers";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string; exportId: string }> },
) {
  const { workspaceSlug, exportId } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "empty",
    [exportId],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(await getExport(result.ctx, request.signal, exportId));
}
