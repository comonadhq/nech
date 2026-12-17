import type { NextRequest } from "next/server";
import {
  scheduleDeletion,
  cancelDeletion,
} from "../../../../../../lib/api-client";
import { complianceContext } from "../../../../../../lib/compliance-route";
import { relayApiResult } from "../../../../../../lib/route-helpers";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string }> },
) {
  const { workspaceSlug } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "empty",
    [],
    true,
  );
  if (!result.ok) return result.response;
  return relayApiResult(
    await scheduleDeletion(result.ctx, request.signal, result.body),
  );
}
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string }> },
) {
  const { workspaceSlug } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "empty",
    [],
    true,
  );
  if (!result.ok) return result.response;
  return relayApiResult(await cancelDeletion(result.ctx, request.signal));
}
