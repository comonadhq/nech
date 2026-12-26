import { NextResponse, type NextRequest } from "next/server";
import { fetchArtefactPicture } from "../../../../../../../lib/api-client";
import {
  HELD_TEXT_QUERY_NAME,
  parseHeldTextQuery,
} from "../../../../../../../lib/held-text-query";
import { NO_STORE_HEADERS } from "../../../../../../../lib/origin";
import {
  parsePictureQuery,
  pictureResponse,
} from "../../../../../../../lib/picture-route";
import { UUID_PATTERN } from "../../../../../../../lib/return-url";
import {
  jsonError,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly artefactId: string;
  }>;
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request);
  if (dup !== null) return dup;

  const { workspaceSlug, artefactId } = await context.params;
  if (!UUID_PATTERN.test(artefactId)) {
    return jsonError(400, "INVALID_INPUT", "invalid artefactId");
  }
  const { searchParams } = request.nextUrl;
  const query = parsePictureQuery(searchParams, [HELD_TEXT_QUERY_NAME]);
  if (!query.ok) return jsonError(400, "INVALID_INPUT", query.message);
  const held = parseHeldTextQuery(searchParams);
  if (!held.ok) return jsonError(400, "INVALID_INPUT", held.message);

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const picture = await fetchArtefactPicture(
    ctx.accessToken,
    ctx.workspaceId,
    artefactId,
    {
      size: query.size,
      versionNumber: query.versionNumber,
      knownTag: request.headers.get("if-none-match"),
      pendingAnswerId: held.pendingAnswerId,
    },
    { signal: request.signal },
  );
  return picture.ok
    ? pictureResponse(picture.data)
    : jsonError(picture.status, picture.code, picture.message);
}

export async function HEAD(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 405,
    headers: { ...NO_STORE_HEADERS, Allow: "GET" },
  });
}
