import type { NextRequest } from "next/server";
import { redactMessage } from "../../../../../../../../lib/api-client";
import { complianceContext } from "../../../../../../../../lib/compliance-route";
import { relayApiResult } from "../../../../../../../../lib/route-helpers";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string; messageId: string }> },
) {
  const { workspaceSlug, messageId } = await params;
  const result = await complianceContext(
    request,
    workspaceSlug,
    "redaction",
    [messageId],
    false,
  );
  if (!result.ok) return result.response;
  return relayApiResult(
    await redactMessage(result.ctx, request.signal, messageId, result.body),
  );
}
