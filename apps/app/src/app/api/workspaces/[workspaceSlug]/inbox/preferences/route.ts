import type { NextRequest } from "next/server";
import { changeThreadPreference } from "../../../../../../lib/api-client";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../lib/route-helpers";
import { isRecord } from "../../../../../../lib/shared";

export async function POST(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly workspaceSlug: string }> },
) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const { workspaceSlug } = await context.params;
  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const { body } = parsed;
  if (
    !isRecord(body) ||
    typeof body.threadRootMessageId !== "string" ||
    !UUID_PATTERN.test(body.threadRootMessageId)
  )
    return jsonError(400, "INVALID_INPUT", "Choose a thread.");
  const { threadRootMessageId, action, until } = body;
  const change =
    action === "snooze" && typeof until === "string"
      ? ({ action, until } as const)
      : action === "unsnooze" || action === "follow" || action === "unfollow"
        ? ({ action } as const)
        : undefined;
  if (!change)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Choose how you want to hear about replies.",
    );
  return relayApiResult(
    await changeThreadPreference(
      ctx.accessToken,
      ctx.workspaceId,
      threadRootMessageId,
      change,
      request.signal,
    ),
  );
}
