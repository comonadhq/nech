import type { NextRequest } from "next/server";
import {
  listPolicies,
  setPolicy,
  governanceInputs,
} from "../../../../../lib/api-client";
import {
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
  requireSameOrigin,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

type Params = { params: Promise<{ workspaceSlug: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid ListPolicies input");

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) {
    return ctx.response;
  }
  const data = Object.fromEntries(request.nextUrl.searchParams);
  if (!isRecord(data)) return invalid();
  const input = {
    ...data,
    ...(data.limit !== undefined
      ? { limit: /^\d+$/.test(data.limit) ? Number(data.limit) : 0 }
      : {}),
  };
  if (!governanceInputs.listPolicies(input)) return invalid();
  const result = await listPolicies({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
export async function POST(request: NextRequest, { params }: Params) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid SetPolicy input");

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) {
    return ctx.response;
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const data = parsed.body;
  if (!isRecord(data)) return invalid();
  const input = { ...data };
  if (!governanceInputs.setPolicy(input)) return invalid();
  const result = await setPolicy({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
