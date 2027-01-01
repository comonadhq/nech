import {
  resolveGuestSessionFromRequest,
  relayGuestApiResult,
  guestJsonError,
} from "../../../../../lib/guest-bff-helpers";
import type { NextRequest } from "next/server";
import {
  reactToMessage,
  unreactToMessage,
} from "../../../../../lib/api-client";
import { readJsonBody } from "../../../../../lib/route-helpers";
import { UUID_PATTERN } from "../../../../../lib/return-url";
import { isRecord } from "../../../../../lib/shared";
async function change(request: NextRequest) {
  const ctx = resolveGuestSessionFromRequest(request, {
    requireMutationOrigin: true,
    enforceTabContactHeader: true,
  });
  if (!ctx.ok) return ctx.response;
  const { accessToken, workspaceId } = ctx.call;

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (
    !isRecord(body) ||
    typeof body.messageId !== "string" ||
    !UUID_PATTERN.test(body.messageId) ||
    typeof body.reaction !== "string"
  )
    return guestJsonError(
      400,
      "INVALID_INPUT",
      "Choose a message and a reaction.",
    );
  const write = request.method === "POST" ? reactToMessage : unreactToMessage;
  return relayGuestApiResult(
    await write(
      accessToken,
      workspaceId,
      { messageId: body.messageId, reaction: body.reaction },
      request.signal,
    ),
  );
}
export { change as POST, change as DELETE };
