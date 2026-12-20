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
import { GUEST_GRANT_SCOPES } from "../../../../../lib/guest-session-model";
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

function preRedeemFailureResponse(
  reason: "secret_unavailable" | "expired" | "cookie_too_large",
): NextResponse {
  return guestJsonError(
    reason === "secret_unavailable" ? 503 : reason === "expired" ? 410 : 400,
    reason === "secret_unavailable"
      ? "GUEST_SESSION_UNAVAILABLE"
      : reason === "expired"
        ? "GUEST_SESSION_EXPIRED"
        : "GUEST_SESSION_TOO_LARGE",
    reason === "secret_unavailable"
      ? "Guest browser sessions are not configured on this server."
      : reason === "expired"
        ? "This share link has expired."
        : "Guest session metadata exceeds cookie size limits.",
  );
}

function sealWebViewRedemptionResponse(
  parsed: Extract<
    NonNullable<ReturnType<typeof parseRedemption>>,
    { readonly status: "redeemed" }
  >,
  options: {
    readonly displayName: string;
    readonly workspaceName: string;
    readonly conversationName: string;
    readonly fallbackExpiresAt: string;
    readonly canonicalOrigin: string;
    readonly includeApiToken: boolean;
  },
): NextResponse {
  const hardExpiresAt =
    parsed.contact.hardExpiresAt ??
    parsed.credential.expiresAt ??
    options.fallbackExpiresAt;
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
        truncateCodePoints(options.displayName || parsed.contact.handle, 100) ||
        "External Guest",
      workspaceName:
        truncateCodePoints(options.workspaceName, 120) || "Workspace",
      conversationName:
        truncateCodePoints(options.conversationName, 120) || "channel",
      accessMode: "web_view",
      historyMode: parsed.contact.historyMode,
      pinnedThreadRootId: parsed.contact.pinnedThreadRootId,
      scopes: parsed.contact.scopes,
      hardExpiresAt,
      issuedAtMs: Date.now(),
    },
    Date.now(),
    { canonicalOrigin: options.canonicalOrigin },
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

  const responseBody = options.includeApiToken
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
    getGuestSessionCookieName(options.canonicalOrigin),
    sealed.value,
    buildGuestSessionCookieOptions(sealed.maxAge, options.canonicalOrigin),
  );
  return response;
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
  const displayName =
    typeof body.displayName === "string" ? body.displayName.trim() : "";
  const handle =
    typeof body.handle === "string" ? body.handle.trim() : undefined;
  const canonicalOrigin = getCanonicalWebOrigin();

  const manifestResult = await getConnectManifest(token, request.signal);
  if (manifestResult.status === 404) {
    if (wantsGuestSession) {
      const replayPreCheck = validateGuestSessionPreRedeem(
        {
          displayName: displayName || "External Guest",
          handle,
          workspaceName: "W".repeat(120),
          conversationName: "C".repeat(120),
          scopes: GUEST_GRANT_SCOPES,
        },
        { canonicalOrigin },
      );
      if (!replayPreCheck.ok) {
        return preRedeemFailureResponse(replayPreCheck.reason);
      }
    }
    const upstreamBody = hasBffWrapper ? stripGuestBffFields(body) : body;
    const replay = await redeemConnectInvitation(
      token,
      upstreamBody,
      request.signal,
    );
    if (replay.status !== 201) {
      return relayConnectResult(replay);
    }
    const parsedReplay = parseRedemption(replay.body);
    if (parsedReplay === undefined || parsedReplay.status !== "redeemed") {
      return guestJsonError(
        502,
        "MALFORMED_RESPONSE",
        "Invalid redemption response.",
      );
    }
    if (parsedReplay.contact.accessMode === "web_view") {
      return sealWebViewRedemptionResponse(parsedReplay, {
        displayName,
        workspaceName: "Workspace",
        conversationName: "channel",
        fallbackExpiresAt:
          parsedReplay.contact.hardExpiresAt ??
          parsedReplay.credential.expiresAt ??
          "",
        canonicalOrigin,
        includeApiToken,
      });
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
    return preRedeemFailureResponse(exactSizeCheck.reason);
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

  return sealWebViewRedemptionResponse(parsed, {
    displayName,
    workspaceName: manifest.workspace.name,
    conversationName: manifest.conversation.name,
    fallbackExpiresAt: manifest.hardExpiresAt ?? manifest.expiresAt,
    canonicalOrigin,
    includeApiToken,
  });
}
