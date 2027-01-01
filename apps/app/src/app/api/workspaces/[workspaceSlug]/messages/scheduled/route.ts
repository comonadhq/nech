import type { NextRequest } from "next/server";
import {
  scheduleMessage,
  listScheduledMessages,
  cancelScheduledMessage,
} from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import { isRecord } from "../../../../../../lib/shared";
import {
  jsonError,
  relayApiResult,
  readJsonBody,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";

type Context = { readonly params: Promise<{ readonly workspaceSlug: string }> };
async function handle(request: NextRequest, context: Context) {
  const denied =
    request.method === "GET"
      ? requireUniqueQueryParams(request)
      : requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const params = request.nextUrl.searchParams;
  if (request.method === "GET") {
    const conversationId = params.get("conversationId");
    if (!conversationId || !UUID_PATTERN.test(conversationId))
      return jsonError(400, "INVALID_INPUT", "Choose a conversation.");
    return relayApiResult(
      await listScheduledMessages(
        ctx,
        { conversationId, status: "pending", limit: 250 },
        request.signal,
      ),
    );
  }
  if (request.method === "DELETE") {
    const id = params.get("scheduledMessageId");
    if (!id || !UUID_PATTERN.test(id))
      return jsonError(400, "INVALID_INPUT", "Choose a scheduled message.");
    return relayApiResult(
      await cancelScheduledMessage(ctx, id, request.signal),
    );
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const { body } = parsed;
  if (
    !isRecord(body) ||
    typeof body.conversationId !== "string" ||
    typeof body.idempotencyKey !== "string" ||
    typeof body.text !== "string" ||
    typeof body.sendAt !== "string" ||
    typeof body.broadcastToChannel !== "boolean" ||
    (body.threadRootMessageId !== undefined &&
      typeof body.threadRootMessageId !== "string")
  )
    return jsonError(400, "INVALID_INPUT", "Check the message and time.");
  return relayApiResult(
    await scheduleMessage(
      ctx,
      {
        conversationId: body.conversationId,
        idempotencyKey: body.idempotencyKey,
        blocks: [{ type: "text", text: body.text }],
        sendAt: body.sendAt,
        broadcastToChannel: body.broadcastToChannel,
        ...(body.threadRootMessageId
          ? { threadRootMessageId: body.threadRootMessageId }
          : {}),
      },
      request.signal,
    ),
  );
}
export { handle as POST, handle as DELETE, handle as GET };
