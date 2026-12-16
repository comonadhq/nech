import type { NextRequest } from "next/server";
import {
  bindMyEmailAdapter,
  governanceInputs,
} from "../../../../../../../../lib/api-client";
import {
  resolveWorkspaceRouteContext,
  requireSameOrigin,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../../lib/shared";
import { UUID_PATTERN } from "../../../../../../../../lib/return-url";
type Params = { params: Promise<{ workspaceSlug: string; adapterId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug, adapterId } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid BindMyEmailAdapter input");
  if (!UUID_PATTERN.test(adapterId)) return invalid();
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) {
    return ctx.response;
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const data = parsed.body;
  if (!isRecord(data) || Object.hasOwn(data, "adapterId")) return invalid();
  const input = { ...data, adapterId };
  if (!governanceInputs.bindMyEmailAdapter(input)) return invalid();
  const result = await bindMyEmailAdapter({
    ctx,
    input,
    signal: request.signal,
  });

  return relayApiResult(result);
}
