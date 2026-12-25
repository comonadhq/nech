import { NextResponse, type NextRequest } from "next/server";
import { fetchArtefactPicture } from "../../../../../../lib/api-client";
import { CONNECT_RESPONSE_HEADERS } from "../../../../../../lib/connect-route";
import {
  guestJsonError,
  resolveGuestSessionFromRequest,
} from "../../../../../../lib/guest-bff-helpers";
import {
  parsePictureQuery,
  pictureResponse,
} from "../../../../../../lib/picture-route";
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

function refuseInput(message: string): NextResponse {
  return jsonError(400, "INVALID_INPUT", message, CONNECT_RESPONSE_HEADERS);
}

export async function GET(
  request: NextRequest,
  context: RouteParams,
): Promise<NextResponse> {
  const dup = requireUniqueQueryParams(request, CONNECT_RESPONSE_HEADERS);
  if (dup !== null) return dup;

  const { artefactId } = await context.params;
  if (!UUID_PATTERN.test(artefactId)) return refuseInput("invalid artefactId");
  const { searchParams } = request.nextUrl;
  const query = parsePictureQuery(searchParams, ["contactId"]);
  if (!query.ok) return refuseInput(query.message);

  const ctx = resolveGuestSessionFromRequest(request);
  if (!ctx.ok) return ctx.response;

  const contactId = searchParams.get("contactId");
  if (contactId !== null && contactId !== ctx.session.contactId) {
    return guestJsonError(
      409,
      "GUEST_SESSION_REPLACED",
      "Another Share Link replaced the active guest session in this browser.",
    );
  }

  const picture = await fetchArtefactPicture(
    ctx.call.accessToken,
    ctx.call.workspaceId,
    artefactId,
    {
      size: query.size,
      versionNumber: query.versionNumber,
      knownTag: request.headers.get("if-none-match"),
    },
    { signal: request.signal },
  );
  return picture.ok
    ? pictureResponse(picture.data)
    : jsonError(
        picture.status,
        picture.code,
        picture.message,
        CONNECT_RESPONSE_HEADERS,
      );
}

export async function HEAD(): Promise<NextResponse> {
  return new NextResponse(null, {
    status: 405,
    headers: { ...CONNECT_RESPONSE_HEADERS, Allow: "GET" },
  });
}
