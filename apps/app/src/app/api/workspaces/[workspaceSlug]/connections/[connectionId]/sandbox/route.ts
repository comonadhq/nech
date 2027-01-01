import type { NextRequest } from "next/server";
import {
  createSandboxToken,
  listSandboxTokens,
  revokeSandboxToken,
} from "../../../../../../../lib/api-client";
import { parseSandboxInput } from "../../../../../../../lib/sandbox-tokens";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "../../../../../../../lib/route-helpers";

const headers = {
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};
async function handle(
  request: NextRequest,
  context: { params: Promise<{ workspaceSlug: string; connectionId: string }> },
) {
  if (request.method !== "GET") {
    const denied = requireSameOrigin(request, headers);
    if (denied) return denied;
  }
  const { workspaceSlug, connectionId } = await context.params;
  if (!UUID_PATTERN.test(connectionId))
    return jsonError(400, "INVALID_INPUT", "Invalid connection", headers);
  const resolved = await resolveWorkspaceRouteContext(
    workspaceSlug,
    request.signal,
    headers,
  );
  if (!resolved.ok) return resolved.response;
  const { accessToken, workspaceId } = resolved;
  if (request.method === "GET")
    return relayApiResult(
      await listSandboxTokens(
        accessToken,
        workspaceId,
        connectionId,
        request.signal,
      ),
      headers,
    );
  if (request.method === "DELETE") {
    const id = request.nextUrl.searchParams.get("credentialId");
    if (!id || !UUID_PATTERN.test(id))
      return jsonError(400, "INVALID_INPUT", "Invalid token ID", headers);
    return relayApiResult(
      await revokeSandboxToken(accessToken, workspaceId, id, request.signal),
      headers,
    );
  }
  const body = await readJsonBody(request, headers);
  if (!body.ok) return body.response;
  const input = parseSandboxInput(body.body);
  if (!input)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Check the channels and permissions",
      headers,
    );
  return relayApiResult(
    await createSandboxToken(
      accessToken,
      workspaceId,
      { ...input, connectionId },
      request.signal,
    ),
    headers,
  );
}
export { handle as GET, handle as POST, handle as DELETE };
