import { NextResponse, type NextRequest } from "next/server";
import {
  connectLimiterOptions,
  connectRateLimited,
  getConnectManifest,
  redeemConnectInvitation,
  relayConnectResult,
} from "../../../../../lib/api-client";
import {
  clientKeyOf,
  CONNECT_RESPONSE_HEADERS,
  CONNECT_TOKEN_PATTERN,
  createClientLimiter,
  INVITATION_UNAVAILABLE,
} from "../../../../../lib/connect-route";
import {
  parseConnectPageManifest,
  parseRedemption,
} from "../../../../../lib/contacts-model";
import { guestJsonError } from "../../../../../lib/guest-bff-helpers";
import {
  buildGuestSessionCookieOptions,
  encodeGuestSessionCookie,
  getGuestSessionCookieName,
  truncateCodePoints,
  validateGuestSessionPreRedeem,
} from "../../../../../lib/guest-session-cookie";
import { getCanonicalWebOrigin } from "../../../../../lib/origin";
import { jsonError, requireSameOrigin } from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

const limiter = createClientLimiter({
  ...connectLimiterOptions,
  maxRequests: 5,
});
const maxBytes = 16384;

async function readRedemption(request: Request) {
  const tooLarge = () =>
    jsonError(
      413,
      "PAYLOAD_TOO_LARGE",
      "request exceeds 16 KiB",
      CONNECT_RESPONSE_HEADERS,
    );
  const malformed = () =>
    jsonError(
      400,
      "INVALID_INPUT",
      "expected a JSON object",
      CONNECT_RESPONSE_HEADERS,
    );
  if (Number(request.headers.get("content-length")) > maxBytes)
    return tooLarge();
  if (request.body === null) return malformed();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.byteLength > maxBytes) {
        void reader.cancel();
        return tooLarge();
      }
      bytes.set(chunk.value, size);
      size += chunk.value.byteLength;
    }
    const body: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)),
    );
    return isRecord(body) ? body : malformed();
  } catch {
    return malformed();
  } finally {
    reader.releaseLock();
  }
}

function stripGuestBffFields(
  body: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "guestSession" || key === "includeApiToken") continue;
    cleaned[key] = value;
  }
  return cleaned;
}

export async function POST(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly token: string }> },
) {
  const denied = requireSameOrigin(request, CONNECT_RESPONSE_HEADERS);
  if (denied !== null) return denied;
  const { token } = await context.params;
  if (!CONNECT_TOKEN_PATTERN.test(token))
    return Response.json(INVITATION_UNAVAILABLE, {
      status: 404,
      headers: CONNECT_RESPONSE_HEADERS,
    });
  const retry = limiter(clientKeyOf(request.headers));
  if (retry > 0) return relayConnectResult(connectRateLimited(retry));
  const body = await readRedemption(request);
  if (body instanceof Response) return body;

  const wantsGuestSession = body.guestSession === true;
  const includeApiToken = body.includeApiToken === true;
  const hasBffWrapper = "guestSession" in body || "includeApiToken" in body;
  const canonicalOrigin = getCanonicalWebOrigin();

  const manifestResult = await getConnectManifest(token, request.signal);
  if (manifestResult.status === 404) {
    const upstreamBody = hasBffWrapper ? stripGuestBffFields(body) : body;
    const replay = await redeemConnectInvitation(
      token,
      upstreamBody,
      request.signal,
    );
    if (replay.status === 201) {
      const parsedReplay = parseRedemption(replay.body);
      if (
        parsedReplay === undefined ||
        (parsedReplay.status === "redeemed" &&
          parsedReplay.contact.accessMode === "web_view")
      ) {
        return guestJsonError(
          503,
          "GUEST_SESSION_UNAVAILABLE",
          "Could not verify guest link metadata before redemption.",
        );
      }
    }
    return relayConnectResult(replay);
  }
  if (manifestResult.status !== 200) {
    return relayConnectResult(manifestResult);
  }

  const manifest = parseConnectPageManifest(
    manifestResult.body,
    canonicalOrigin,
  );
  if (manifest === undefined) {
    return guestJsonError(
      502,
      "MALFORMED_RESPONSE",
      "Invalid invitation manifest.",
    );
  }

  if (manifest.accessMode === "api") {
    if (wantsGuestSession) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "This invitation does not support browser guest sessions.",
        CONNECT_RESPONSE_HEADERS,
      );
    }
    const upstreamBody = hasBffWrapper ? stripGuestBffFields(body) : body;
    return relayConnectResult(
      await redeemConnectInvitation(token, upstreamBody, request.signal),
    );
  }

  const displayName =
    typeof body.displayName === "string" ? body.displayName.trim() : "";
  const handle =
    typeof body.handle === "string" ? body.handle.trim() : undefined;
  const exactSizeCheck = validateGuestSessionPreRedeem(
    {
      displayName: displayName || "External Guest",
      handle,
      workspaceName: manifest.workspace.name,
      conversationName: manifest.conversation.name,
      historyMode: manifest.grant.historyMode,
      pinnedThreadRootId: manifest.pinnedThreadRootId,
      scopes: manifest.grant.scopes,
      hardExpiresAt: manifest.hardExpiresAt ?? manifest.expiresAt,
    },
    { canonicalOrigin },
  );
  if (!exactSizeCheck.ok) {
    return guestJsonError(
      exactSizeCheck.reason === "secret_unavailable"
        ? 503
        : exactSizeCheck.reason === "expired"
          ? 410
          : 400,
      exactSizeCheck.reason === "secret_unavailable"
        ? "GUEST_SESSION_UNAVAILABLE"
        : exactSizeCheck.reason === "expired"
          ? "GUEST_SESSION_EXPIRED"
          : "GUEST_SESSION_TOO_LARGE",
      exactSizeCheck.reason === "secret_unavailable"
        ? "Guest browser sessions are not configured on this server."
        : exactSizeCheck.reason === "expired"
          ? "This share link has expired."
          : "Guest session metadata exceeds cookie size limits.",
    );
  }

  const upstreamBody = stripGuestBffFields(body);
  const redeemed = await redeemConnectInvitation(
    token,
    upstreamBody,
    request.signal,
  );
  if (redeemed.status !== 201) {
    return relayConnectResult(redeemed);
  }
  const parsed = parseRedemption(redeemed.body);
  if (
    parsed === undefined ||
    parsed.status !== "redeemed" ||
    parsed.contact.accessMode !== "web_view"
  ) {
    return guestJsonError(
      502,
      "MALFORMED_RESPONSE",
      "Invalid guest redemption response.",
    );
  }

  const hardExpiresAt =
    parsed.contact.hardExpiresAt ??
    parsed.credential.expiresAt ??
    manifest.hardExpiresAt ??
    manifest.expiresAt;
  const sealed = encodeGuestSessionCookie(
    {
      version: 1,
      contactId: parsed.contact.id,
      participantId: parsed.contact.participantId,
      workspaceId: parsed.contact.workspaceId,
      conversationId: parsed.contact.conversationId,
      token: parsed.credential.token,
      handle: truncateCodePoints(parsed.contact.handle, 80) || "guest",
      displayName:
        truncateCodePoints(displayName || parsed.contact.handle, 100) ||
        "External Guest",
      workspaceName:
        truncateCodePoints(manifest.workspace.name, 120) || "Workspace",
      conversationName:
        truncateCodePoints(manifest.conversation.name, 120) || "channel",
      accessMode: "web_view",
      historyMode: parsed.contact.historyMode,
      pinnedThreadRootId: parsed.contact.pinnedThreadRootId,
      scopes: parsed.contact.scopes,
      hardExpiresAt,
      issuedAtMs: Date.now(),
    },
    Date.now(),
    { canonicalOrigin },
  );
  if (!sealed.ok) {
    return guestJsonError(
      sealed.reason === "expired" ? 410 : 503,
      sealed.reason === "expired"
        ? "GUEST_SESSION_EXPIRED"
        : "GUEST_SESSION_UNAVAILABLE",
      sealed.reason === "expired"
        ? "This share link has expired."
        : "Could not establish guest browser session.",
    );
  }

  const responseBody = includeApiToken
    ? { ...parsed, guestSessionEstablished: true }
    : {
        status: "redeemed" as const,
        contact: parsed.contact,
        credential: {
          expiresAt: parsed.credential.expiresAt,
          token: null,
        },
        domainVerification: parsed.domainVerification,
        guestSessionEstablished: true,
      };
  const response = NextResponse.json(responseBody, {
    status: 201,
    headers: CONNECT_RESPONSE_HEADERS,
  });
  response.cookies.set(
    getGuestSessionCookieName(canonicalOrigin),
    sealed.value,
    buildGuestSessionCookieOptions(sealed.maxAge, canonicalOrigin),
  );
  return response;
}
