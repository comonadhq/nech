import {
  requireSameOrigin,
  resolveWorkspaceRouteContext,
  relayApiResult,
  jsonError,
} from "../../../../../../lib/route-helpers";
import type { NextRequest } from "next/server";
import { changeThreadLabel } from "../../../../../../lib/api-client";
import { readJsonBody } from "../../../../../../lib/route-helpers";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import { isRecord } from "../../../../../../lib/shared";
async function change(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly workspaceSlug: string }> },
) {
  const denied = requireSameOrigin(request);
  if (denied !== null) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const { accessToken, workspaceId } = ctx;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (
    !isRecord(body) ||
    typeof body.messageId !== "string" ||
    !UUID_PATTERN.test(body.messageId) ||
    typeof body.key !== "string" ||
    (body.expectedValue !== undefined &&
      typeof body.expectedValue !== "string") ||
    (request.method === "PUT" && typeof body.value !== "string")
  )
    return jsonError(400, "INVALID_INPUT", "Choose a thread and a label.");
  const target = {
    messageId: body.messageId,
    key: body.key,
    ...(body.expectedValue === undefined
      ? {}
      : { expectedValue: body.expectedValue }),
  };
  return relayApiResult(
    await changeThreadLabel(
      accessToken,
      workspaceId,
      request.method === "PUT" && typeof body.value === "string"
        ? {
            ...target,
            value: body.value,
            ifUnset: body.expectedValue === undefined,
          }
        : target,
      request.signal,
    ),
  );
}
export { change as PUT, change as DELETE };
