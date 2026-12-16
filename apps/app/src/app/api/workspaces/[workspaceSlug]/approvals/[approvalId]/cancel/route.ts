import type { NextRequest } from "next/server";
import {
  cancelApproval,
  governanceInputs,
} from "../../../../../../../lib/api-client";
import {
  resolveWorkspaceRouteContext,
  requireSameOrigin,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../lib/shared";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
type Params = {
  params: Promise<{ workspaceSlug: string; approvalId: string }>;
};

export async function POST(request: NextRequest, { params }: Params) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug, approvalId } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid CancelApproval input");
  if (!UUID_PATTERN.test(approvalId)) return invalid();
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) {
    return ctx.response;
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const data = parsed.body;
  if (!isRecord(data) || Object.hasOwn(data, "approvalId")) return invalid();
  const input = { ...data, approvalId };
  if (!governanceInputs.cancelApproval(input)) return invalid();
  const result = await cancelApproval({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
