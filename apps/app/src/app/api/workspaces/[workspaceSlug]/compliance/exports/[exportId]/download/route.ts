import type { NextRequest } from "next/server";
import { downloadWorkspaceExport } from "../../../../../../../../lib/api-client";
import {
  complianceContext,
  exportDownloadResponse,
} from "../../../../../../../../lib/compliance-route";
import { jsonError } from "../../../../../../../../lib/route-helpers";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string; exportId: string }> },
) {
  const { workspaceSlug, exportId } = await params;
  const result = await complianceContext(request, workspaceSlug, "empty", [
    exportId,
  ]);
  if (!result.ok) return result.response;
  const file = await downloadWorkspaceExport(
    result.ctx,
    exportId,
    request.signal,
  );
  if (!file.ok) return jsonError(file.status, file.code, file.message);
  return exportDownloadResponse(file.data);
}
function methodDenied() {
  return new Response(null, {
    status: 405,
    headers: { Allow: "GET", "Cache-Control": "no-store, private" },
  });
}
export {
  methodDenied as HEAD,
  methodDenied as POST,
  methodDenied as PUT,
  methodDenied as PATCH,
  methodDenied as DELETE,
};
