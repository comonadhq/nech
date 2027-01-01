import {
  requireSameOrigin,
  resolveWorkspaceRouteContext,
  relayApiResult,
  jsonError,
} from "../../../../../../lib/route-helpers";
import type { NextRequest } from "next/server";
import {
  reactToMessage,
  unreactToMessage,
} from "../../../../../../lib/api-client";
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
    typeof body.reaction !== "string"
  )
    return jsonError(400, "INVALID_INPUT", "Choose a message and a reaction.");
  const write = request.method === "POST" ? reactToMessage : unreactToMessage;
  return relayApiResult(
    await write(
      accessToken,
      workspaceId,
      { messageId: body.messageId, reaction: body.reaction },
      request.signal,
    ),
  );
}
export { change as POST, change as DELETE };
