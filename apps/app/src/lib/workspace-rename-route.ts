import type { RenameWorkspaceInputDto } from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import { MOVED_HEADER } from "./active-workspace";
import { renameWorkspace } from "./api-client";
import {
  EXPECTED_WORKSPACE_ID_HEADER,
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "./route-helpers";
import { isRecord } from "./shared";

export interface WorkspaceRenameRouteDeps {
  readonly resolveContext?: typeof resolveWorkspaceRouteContext;
  readonly rename?: typeof renameWorkspace;
}

export async function handleRenameWorkspacePatch(
  request: NextRequest,
  workspaceSlug: string,
  deps: WorkspaceRenameRouteDeps = {},
): Promise<NextResponse> {
  const originError = requireSameOrigin(request);
  if (originError !== null) {
    return originError;
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return parsed.response;
  }
  if (!isRecord(parsed.body)) {
    return jsonError(400, "INVALID_INPUT", "request body must be an object");
  }
  for (const key of Object.keys(parsed.body)) {
    if (key !== "slug" && key !== "name") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "unsupported field in rename request",
      );
    }
  }
  const rawSlug = parsed.body.slug;
  const rawName = parsed.body.name;
  if (rawSlug !== undefined && typeof rawSlug !== "string") {
    return jsonError(400, "INVALID_INPUT", "slug must be a string");
  }
  if (rawName !== undefined && typeof rawName !== "string") {
    return jsonError(400, "INVALID_INPUT", "name must be a string");
  }
  if (rawSlug === undefined && rawName === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "at least one of slug or name is required",
    );
  }

  const expectedHeader = request.headers.get(EXPECTED_WORKSPACE_ID_HEADER);
  const resolveContext = deps.resolveContext ?? resolveWorkspaceRouteContext;
  const ctx = await resolveContext(
    workspaceSlug,
    request.signal,
    undefined,
    expectedHeader,
  );
  if (!ctx.ok) {
    return ctx.response;
  }
  if (ctx.role !== "owner") {
    return jsonError(
      403,
      "FORBIDDEN",
      "Only a workspace owner can rename the workspace.",
    );
  }

  const input: RenameWorkspaceInputDto = {
    ...(rawSlug !== undefined ? { slug: rawSlug } : {}),
    ...(rawName !== undefined ? { name: rawName } : {}),
  };
  const runRename = deps.rename ?? renameWorkspace;
  const result = await runRename(ctx.accessToken, ctx.workspaceId, input, {
    signal: request.signal,
  });
  if (result.ok && result.data.workspaceId === ctx.workspaceId) {
    const slug = result.data.workspaceSlug;
    if (slug !== workspaceSlug)
      return relayApiResult(result, { [MOVED_HEADER]: slug });
  }
  return relayApiResult(result);
}
