import type { NextRequest } from "next/server";
import {
  readWorkspaceData,
  writeWorkspaceData,
} from "../../../../../../lib/api-client";
import * as model from "../../../../../../lib/m5-client-model";
import { readWithNewFields } from "../../../../../../lib/read-with-fact";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

const NEW_FLAGS = ["includeAlsoWrote", "includeWhatGoesOut"];
const FLAGS = ["includeMessages", ...NEW_FLAGS];

export async function GET(request: NextRequest, context: RouteParams) {
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const query = new URLSearchParams(
    FLAGS.filter(
      (flag) => request.nextUrl.searchParams.get(flag) === "true",
    ).map((flag) => [flag, "true"]),
  );
  return relayApiResult(
    await readWithNewFields(NEW_FLAGS, query, (form) =>
      readWorkspaceData(
        ctx,
        request.signal,
        "/v1/knowledge/pending-answers",
        form,
        model.parseListPendingAnswersResponse,
      ),
    ),
  );
}

export async function POST(request: NextRequest, context: RouteParams) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const payload = await readJsonBody(request);
  if (!payload.ok) return payload.response;
  const input = model.parseDecidePendingAnswerInput(payload.body);
  if (!input) return jsonError(400, "INVALID_INPUT", "Invalid decision");
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  return relayApiResult(
    await writeWorkspaceData(
      ctx,
      request.signal,
      "/v1/knowledge/pending-answers/decide",
      input,
      model.parseDecidePendingAnswerResponse,
    ),
  );
}
