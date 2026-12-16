import type { NextRequest } from "next/server";
import {
  revokeAdapterBinding,
  governanceInputs,
} from "../../../../../../../lib/api-client";
import {
  resolveWorkspaceAdminRouteContext,
  requireSameOrigin,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../lib/shared";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
type Params = { params: Promise<{ workspaceSlug: string; bindingId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug, bindingId } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid RevokeAdapterBinding input");
  if (!UUID_PATTERN.test(bindingId)) return invalid();
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) {
    return ctx.response;
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const data = parsed.body;
  if (!isRecord(data) || Object.hasOwn(data, "bindingId")) return invalid();
  const input = { ...data, bindingId };
  if (!governanceInputs.revokeAdapterBinding(input)) return invalid();
  const result = await revokeAdapterBinding({
    ctx,
    input,
    signal: request.signal,
  });

  return relayApiResult(result);
}
