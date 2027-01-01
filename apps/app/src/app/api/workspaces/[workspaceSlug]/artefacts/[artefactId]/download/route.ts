import { NextResponse, type NextRequest } from "next/server";
import { downloadArtefactBinary } from "../../../../../../../lib/api-client";
import {
  HELD_TEXT_QUERY_NAME,
  parseHeldTextQuery,
} from "../../../../../../../lib/held-text-query";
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

const POSITIVE_VERSION_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_INT32 = 2_147_483_647;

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

  for (const key of request.nextUrl.searchParams.keys()) {
    if (key !== "version" && key !== HELD_TEXT_QUERY_NAME) {
      return jsonError(400, "INVALID_INPUT", "unknown query parameter");
    }
  }

  const held = parseHeldTextQuery(request.nextUrl.searchParams);
  if (!held.ok) return jsonError(400, "INVALID_INPUT", held.message);

  let versionNumber: number | undefined;
  const rawVersion = request.nextUrl.searchParams.get("version");
  if (rawVersion !== null) {
    if (!POSITIVE_VERSION_PATTERN.test(rawVersion)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "version must be a positive integer",
      );
    }
    const parsed = Number.parseInt(rawVersion, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_INT32) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "version must be a positive integer",
      );
    }
    versionNumber = parsed;
  }

  const ctx = await resolveWorkspaceRouteContext(workspaceSlug, request.signal);
  if (!ctx.ok) return ctx.response;

  const downloaded = await downloadArtefactBinary(
    ctx.accessToken,
    ctx.workspaceId,
    artefactId,
    versionNumber,
    { signal: request.signal, pendingAnswerId: held.pendingAnswerId },
  );
  if (!downloaded.ok) {
    return jsonError(
      downloaded.status,
      downloaded.code,
      downloaded.message,
      undefined,
      downloaded.details,
    );
  }

  const headers = new Headers({
    "Content-Type": downloaded.data.contentType,
    "Content-Disposition": downloaded.data.contentDisposition,
    "Accept-Ranges": "none",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store, private",
    "Content-Security-Policy": "sandbox",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (downloaded.data.contentLength !== null) {
    headers.set("Content-Length", downloaded.data.contentLength);
  }
  if (downloaded.data.sha256 !== null) {
    headers.set("X-Nech-Sha256", downloaded.data.sha256);
  }
  if (downloaded.data.versionNumber !== null) {
    headers.set("X-Nech-Artefact-Version", downloaded.data.versionNumber);
  }

  return new NextResponse(downloaded.data.body, {
    status: 200,
    headers,
  });
}

export async function HEAD(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 405,
    headers: {
      Allow: "GET",
      "Cache-Control": "no-store, private",
    },
  });
}
