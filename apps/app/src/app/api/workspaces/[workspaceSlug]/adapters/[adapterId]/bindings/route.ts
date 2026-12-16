import type { NextRequest } from "next/server";
import {
  listAdapterBindings,
  governanceInputs,
} from "../../../../../../../lib/api-client";
import {
  resolveWorkspaceAdminRouteContext,
  requireUniqueQueryParams,
  jsonError,
  relayApiResult,
} from "../../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../../lib/shared";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
type Params = { params: Promise<{ workspaceSlug: string; adapterId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug, adapterId } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid ListAdapterBindings input");
  if (!UUID_PATTERN.test(adapterId)) return invalid();
  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) {
    return ctx.response;
  }
  const data = Object.fromEntries(request.nextUrl.searchParams);
  if (!isRecord(data) || Object.hasOwn(data, "adapterId")) return invalid();
  const input = { ...data, adapterId };
  if (!governanceInputs.listAdapterBindings(input)) return invalid();
  const result = await listAdapterBindings({
    ctx,
    input,
    signal: request.signal,
  });

  return relayApiResult(result);
}
