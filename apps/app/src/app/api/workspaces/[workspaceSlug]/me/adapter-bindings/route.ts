import type { NextRequest } from "next/server";
import {
  listMyAdapterBindings,
  governanceInputs,
} from "../../../../../../lib/api-client";
import {
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
  jsonError,
  relayApiResult,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

type Params = { params: Promise<{ workspaceSlug: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid ListMyAdapterBindings input");

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) {
    return ctx.response;
  }
  const data = Object.fromEntries(request.nextUrl.searchParams);
  if (!isRecord(data)) return invalid();
  const input = { ...data };
  if (!governanceInputs.listMyAdapterBindings(input)) return invalid();
  const result = await listMyAdapterBindings({
    ctx,
    input,
    signal: request.signal,
  });

  return relayApiResult(result);
}
