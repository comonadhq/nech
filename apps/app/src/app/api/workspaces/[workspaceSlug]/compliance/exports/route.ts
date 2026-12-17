import type { NextRequest } from "next/server";
import { listExports, createExport } from "../../../../../../lib/api-client";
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
    "exports",
    [],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(
    await listExports(result.ctx, request.signal, result.query),
  );
}
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string }> },
) {
  const { workspaceSlug } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "create",
    [],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(
    await createExport(result.ctx, request.signal, result.body),
  );
}
