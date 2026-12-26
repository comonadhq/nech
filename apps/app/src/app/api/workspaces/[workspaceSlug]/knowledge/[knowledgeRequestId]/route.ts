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
    readonly knowledgeRequestId: string;
  }>;
}

export async function GET(request: NextRequest, context: RouteParams) {
  const denied = requireUniqueQueryParams(request);
  if (denied) return denied;
  const { workspaceSlug, knowledgeRequestId } = await context.params;
  const query = new URLSearchParams(request.nextUrl.searchParams);
  if (!UUID_PATTERN.test(knowledgeRequestId) || query.has("knowledgeRequestId"))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  if (query.size !== (query.get("includeFact") === "true" ? 1 : 0))
    return jsonError(400, "INVALID_INPUT", "Unexpected detail query");
  query.set("knowledgeRequestId", knowledgeRequestId);
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await readWithFact(query, (form) =>
      readWorkspaceData(
        ctx,
        request.signal,
        "/v1/knowledge/requests/detail",
        form,
        model.parseGetKnowledgeRequestResponse,
      ),
    ),
  );
}
export async function POST(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug, knowledgeRequestId } = await context.params;
  if (!UUID_PATTERN.test(knowledgeRequestId))
    return jsonError(400, "INVALID_INPUT", "Invalid path id");
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseKnowledgeActionBody(payload.body);
  if (!input)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid knowledge/[knowledgeRequestId] body",
    );
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  if (input.action === "cancel")
    return relayApiResult(
      await writeWorkspaceData(
        ctx,
        request.signal,
        "/v1/knowledge/requests/cancel",
        { knowledgeRequestId },
        model.parseCancelKnowledgeRequestResponse,
      ),
    );
  const { action, ...answer } = input;
  return relayApiResult(
    await writeWorkspaceData(
      ctx,
      request.signal,
      "/v1/knowledge/requests/" + action,
      { ...answer, knowledgeRequestId },
      model.parseAnswerKnowledgeResponse,
    ),
  );
}
