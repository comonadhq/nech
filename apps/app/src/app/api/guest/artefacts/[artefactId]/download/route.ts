import { NextResponse, type NextRequest } from "next/server";
import { downloadArtefactBinary } from "../../../../../../lib/api-client";
import { CONNECT_RESPONSE_HEADERS } from "../../../../../../lib/connect-route";
import {
  clearGuestSessionCookieOnResponse,
  guestJsonError,
  resolveGuestSessionFromRequest,
} from "../../../../../../lib/guest-bff-helpers";
import { shouldPurgeGuestCookieForApiError } from "../../../../../../lib/guest-session-model";
import { UUID_PATTERN } from "../../../../../../lib/return-url";
import {
  jsonError,
  requireUniqueQueryParams,
} from "../../../../../../lib/route-helpers";

interface RouteParams {
  readonly params: Promise<{
    readonly artefactId: string;
  }>;
}

const POSITIVE_VERSION_PATTERN = /^[1-9]\d{0,9}$/;
const MAX_INT32 = 2_147_483_647;

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request, CONNECT_RESPONSE_HEADERS);
  if (dup !== null) return dup;

  const { artefactId } = await context.params;
  if (!UUID_PATTERN.test(artefactId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid artefactId.",
      CONNECT_RESPONSE_HEADERS,
    );
  }

  for (const key of request.nextUrl.searchParams.keys()) {
    if (key !== "version" && key !== "contactId") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Unknown query parameter.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
  }

  let versionNumber: number | undefined;
  const rawVersion = request.nextUrl.searchParams.get("version");
  if (rawVersion !== null) {
    if (!POSITIVE_VERSION_PATTERN.test(rawVersion)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Version must be a positive integer.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    const parsed = Number.parseInt(rawVersion, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_INT32) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "Version must be a positive integer.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    versionNumber = parsed;
  }

  const ctx = resolveGuestSessionFromRequest(request);
  if (!ctx.ok) return ctx.response;

  const queryContactId = request.nextUrl.searchParams.get("contactId");
  if (
    queryContactId !== null &&
    (!UUID_PATTERN.test(queryContactId) ||
      queryContactId !== ctx.session.contactId)
  ) {
    return guestJsonError(
      409,
      "GUEST_SESSION_REPLACED",
      "Another Share Link replaced the active guest session in this browser.",
    );
  }

  const downloaded = await downloadArtefactBinary(
    ctx.call.accessToken,
    ctx.call.workspaceId,
    artefactId,
    versionNumber,
    { signal: request.signal },
  );
  if (!downloaded.ok) {
    const response = jsonError(
      downloaded.status,
      downloaded.code,
      downloaded.message,
      CONNECT_RESPONSE_HEADERS,
      downloaded.details,
    );
    if (shouldPurgeGuestCookieForApiError(downloaded.status, downloaded.code)) {
      clearGuestSessionCookieOnResponse(response);
    }
    return response;
  }

  const headers = new Headers({
    ...CONNECT_RESPONSE_HEADERS,
    "Content-Type": downloaded.data.contentType,
    "Content-Disposition": downloaded.data.contentDisposition,
    "Accept-Ranges": "none",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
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
      ...CONNECT_RESPONSE_HEADERS,
      Allow: "GET",
    },
  });
}
