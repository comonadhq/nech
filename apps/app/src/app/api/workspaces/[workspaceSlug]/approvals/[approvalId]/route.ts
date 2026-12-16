import type { NextRequest } from "next/server";
import {
  getApproval,
  governanceInputs,
} from "../../../../../../lib/api-client";
import {
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
  jsonError,
  relayApiResult,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
type Params = {
  params: Promise<{ workspaceSlug: string; approvalId: string }>;
};

export async function GET(request: NextRequest, { params }: Params) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug, approvalId } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid GetApproval input");
  if (!UUID_PATTERN.test(approvalId)) return invalid();
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) {
    return ctx.response;
  }
  const data = Object.fromEntries(request.nextUrl.searchParams);
  if (!isRecord(data) || Object.hasOwn(data, "approvalId")) return invalid();
  const input = { ...data, approvalId };
  if (!governanceInputs.getApproval(input)) return invalid();
  const result = await getApproval({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
