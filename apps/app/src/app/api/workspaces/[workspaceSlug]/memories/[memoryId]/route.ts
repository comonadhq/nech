import * as model from "../../../../../../lib/m5-client-model";
import {
  readWorkspaceData,
  writeWorkspaceData,
} from "../../../../../../lib/api-client";
import type { NextRequest } from "next/server";
import {
  jsonError,
  relayApiResult,
  resolveWorkspaceRouteContext,
  requireUniqueQueryParams,
  requireSameOrigin,
  readJsonBody,
} from "../../../../../../lib/route-helpers";
import { readWithFact } from "../../../../../../lib/read-with-fact";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly memoryId: string;
  }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug, memoryId } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  if (!UUID_PATTERN.test(memoryId) || query.has("memoryId"))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  if (query.size !== (query.get("includeFact") === "true" ? 1 : 0))
    return jsonError(400, "INVALID_INPUT", "Unexpected detail query");
  query.set("memoryId", memoryId);
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWithFact(query, (form) =>
      readWorkspaceData(
        ctx,
        request.signal,
        "/v1/memories/detail",
        form,
        model.parseGetMemoryResponse,
      ),
    ),
  );
}
export async function POST(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug, memoryId } = await context.params;
  if (!UUID_PATTERN.test(memoryId))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseMemoryActionBody(payload.body);
  if (!input)
    return jsonError(400, "INVALID_INPUT", "Invalid memories/[memoryId] body");
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const { action, ...body } = input;
  return relayApiResult(
    await writeWorkspaceData(
      ctx,
      request.signal,
      "/v1/memories/" + action,
      { ...body, memoryId },
      model.parseMemoryWriteResponse,
    ),
  );
}
