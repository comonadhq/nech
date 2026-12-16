import type { NextRequest } from "next/server";
import {
  releaseHeldWake,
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

type Params = { params: Promise<{ workspaceSlug: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid ReleaseHeldWake input");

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
  if (!isRecord(data)) return invalid();
  const input = { ...data };
  if (!governanceInputs.releaseHeldWake(input)) return invalid();
  const result = await releaseHeldWake({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
