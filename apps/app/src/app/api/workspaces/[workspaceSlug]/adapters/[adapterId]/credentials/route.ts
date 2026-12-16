import type { NextRequest } from "next/server";
import {
  setAdapterCredential,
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
type Params = { params: Promise<{ workspaceSlug: string; adapterId: string }> };
const headers = { "Referrer-Policy": "no-referrer" };
export async function POST(request: NextRequest, { params }: Params) {
  const denied = requireSameOrigin(request, headers);
  if (denied) return denied;
  const { workspaceSlug, adapterId } = await params;
  const invalid = () =>
    jsonError(
      400,
      "INVALID_INPUT",
      "Invalid SetAdapterCredential input",
      headers,
    );
  if (!UUID_PATTERN.test(adapterId)) return invalid();
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) {
    ctx.response.headers.set("Referrer-Policy", "no-referrer");
    return ctx.response;
  }
  const parsed = await readJsonBody(request, headers);
  if (!parsed.ok) return parsed.response;
  const data = parsed.body;
  if (!isRecord(data) || Object.hasOwn(data, "adapterId")) return invalid();
  const input = { ...data, adapterId };
  if (!governanceInputs.setAdapterCredential(input)) return invalid();
  const result = await setAdapterCredential({
    ctx,
    input,
    signal: request.signal,
  });
  if (!result.ok)
    return jsonError(result.status, result.code, "Request failed", headers);
  return relayApiResult(result, headers);
}
