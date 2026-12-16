import type { NextRequest } from "next/server";
import {
  listAdapters,
  setAdapter,
  governanceInputs,
} from "../../../../../lib/api-client";
import {
  resolveWorkspaceAdminRouteContext,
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
    jsonError(400, "INVALID_INPUT", "Invalid ListAdapters input");

  const ctx = await resolveWorkspaceAdminRouteContext(
    workspaceSlug,
    request.signal,
  );
  if (!ctx.ok) {
    return ctx.response;
  }
  const data = Object.fromEntries(request.nextUrl.searchParams);
  if (!isRecord(data)) return invalid();
  const input = { ...data };
  if (!governanceInputs.listAdapters(input)) return invalid();
  const result = await listAdapters({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
export async function POST(request: NextRequest, { params }: Params) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await params;
  const invalid = () =>
    jsonError(400, "INVALID_INPUT", "Invalid SetAdapter input");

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
  if (!governanceInputs.setAdapter(input)) return invalid();
  const result = await setAdapter({ ctx, input, signal: request.signal });

  return relayApiResult(result);
}
