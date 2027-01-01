import { NextResponse, type NextRequest } from "next/server";
import { CONNECT_RESPONSE_HEADERS } from "../../../../lib/connect-route";
import { getApiBaseUrl } from "../../../../lib/env";
import {
  clearGuestSessionCookieOnResponse,
  guestJsonError,
  resolveGuestSessionFromRequest,
} from "../../../../lib/guest-bff-helpers";
import {
  decodeGuestSessionCookie,
  getGuestSessionCookieName,
} from "../../../../lib/guest-session-cookie";
import {
  GUEST_CONTACT_HEADER,
  GUEST_EXPIRES_AT_HEADER,
  guestDeadline,
  isGuestSessionExpired,
  isTransientGuestBootError,
  parseContactSelfDto,
  parseGuestGrantScopes,
  shouldPurgeGuestCookieForApiError,
  type GuestSessionPublicView,
} from "../../../../lib/guest-session-model";
import { UUID_PATTERN } from "../../../../lib/return-url";
import { jsonError, requireSameOrigin } from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";

function readApiErrorBody(raw: unknown): {
  readonly code: string;
  readonly message: string;
} {
  if (
    isRecord(raw) &&
    isRecord(raw.error) &&
    typeof raw.error.code === "string" &&
    typeof raw.error.message === "string"
  ) {
    return { code: raw.error.code, message: raw.error.message };
  }
  return {
    code: "UPSTREAM_ERROR",
    message: "Unable to verify guest session.",
  };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = resolveGuestSessionFromRequest(request);
  if (!ctx.ok) return ctx.response;

  const { session } = ctx;
  let upstream: Response;
  try {
    upstream = await fetch(new URL("/v1/contact", getApiBaseUrl()).href, {
      method: "GET",
      cache: "no-store",
      redirect: "manual",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${session.token}`,
        "x-nech-workspace-id": session.workspaceId,
      },
      signal: request.signal,
    });
  } catch {
    return jsonError(
      503,
      "STORAGE_UNAVAILABLE",
      "Guest session service is temporarily unavailable.",
      {
        ...CONNECT_RESPONSE_HEADERS,
        [GUEST_CONTACT_HEADER]: session.contactId,
        [GUEST_EXPIRES_AT_HEADER]: session.hardExpiresAt,
      },
    );
  }

  let body: unknown = null;
  try {
    body = await upstream.json();
  } catch {
    body = null;
  }

  if (upstream.status === 200) {
    const contact = parseContactSelfDto(body);
    if (contact === undefined) {
      return guestJsonError(
        502,
        "MALFORMED_RESPONSE",
        "Invalid guest contact profile.",
        {
          [GUEST_CONTACT_HEADER]: session.contactId,
          [GUEST_EXPIRES_AT_HEADER]: session.hardExpiresAt,
        },
      );
    }
    if (contact.status === "revoked" || contact.status === "blocked") {
      return jsonError(
        contact.status === "blocked" ? 403 : 401,
        contact.status === "blocked" ? "CONTACT_BLOCKED" : "UNAUTHENTICATED",
        contact.status === "blocked"
          ? "This guest access has been blocked."
          : "This guest access has been revoked.",
        {
          ...CONNECT_RESPONSE_HEADERS,
          [GUEST_CONTACT_HEADER]: session.contactId,
        },
      );
    }
    const liveScopes = parseGuestGrantScopes(contact.scopes) ?? session.scopes;
    const publicView: GuestSessionPublicView = {
      state: contact.status === "active" ? "active" : "pending_approval",
      contactId: session.contactId,
      participantId: session.participantId,
      workspaceId: session.workspaceId,
      conversationId: contact.conversationId ?? session.conversationId,
      handle: contact.handle,
      displayName: contact.displayName,
      workspaceName: session.workspaceName,
      conversationName: session.conversationName,
      accessMode: "web_view",
      historyMode: contact.historyMode,
      pinnedThreadRootId: contact.pinnedThreadRootId,
      scopes: liveScopes,
      hardExpiresAt: guestDeadline(
        guestDeadline(session.hardExpiresAt, contact.hardExpiresAt),
        contact.credentialExpiresAt,
      ),
      retryAfterSeconds: null,
    };
    return NextResponse.json(publicView, {
      status: 200,
      headers: CONNECT_RESPONSE_HEADERS,
    });
  }

  if (upstream.status === 401) {
    const serverTime = Date.parse(
      upstream.headers.get("x-nech-server-time") ?? "",
    );
    if (
      isGuestSessionExpired(
        session.hardExpiresAt,
        Math.max(Date.now(), Number.isFinite(serverTime) ? serverTime : 0),
      )
    )
      return guestJsonError(
        401,
        "GUEST_SESSION_EXPIRED",
        "Guest session has expired.",
        {
          [GUEST_CONTACT_HEADER]: session.contactId,
        },
      );
  }
  const error = readApiErrorBody(body);
  if (upstream.status === 403 && error.code === "CONTACT_PENDING_APPROVAL") {
    const publicView: GuestSessionPublicView = {
      state: "pending_approval",
      contactId: session.contactId,
      participantId: session.participantId,
      workspaceId: session.workspaceId,
      conversationId: session.conversationId,
      handle: session.handle,
      displayName: session.displayName,
      workspaceName: session.workspaceName,
      conversationName: session.conversationName,
      accessMode: "web_view",
      historyMode: session.historyMode,
      pinnedThreadRootId: session.pinnedThreadRootId,
      scopes: session.scopes,
      hardExpiresAt: session.hardExpiresAt,
      retryAfterSeconds: null,
    };
    return NextResponse.json(publicView, {
      status: 200,
      headers: CONNECT_RESPONSE_HEADERS,
    });
  }

  const retryAfter = upstream.headers.get("Retry-After");
  const isTransient = isTransientGuestBootError(upstream.status, error.code);
  const isTerminalPurge = shouldPurgeGuestCookieForApiError(
    upstream.status,
    error.code,
  );
  const extraHeaders: Record<string, string> = {};
  if (retryAfter !== null) extraHeaders["Retry-After"] = retryAfter;
  if (isTransient || isTerminalPurge) {
    extraHeaders[GUEST_CONTACT_HEADER] = session.contactId;
  }
  if (isTransient) {
    extraHeaders[GUEST_EXPIRES_AT_HEADER] = session.hardExpiresAt;
  }
  return guestJsonError(
    upstream.status,
    error.code,
    error.message,
    Object.keys(extraHeaders).length > 0 ? extraHeaders : undefined,
  );
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const denied = requireSameOrigin(request, CONNECT_RESPONSE_HEADERS);
  if (denied !== null) return denied;

  const cookieName = getGuestSessionCookieName();
  const rawCookie = request.cookies.get(cookieName)?.value;
  const decoded = decodeGuestSessionCookie(rawCookie);
  if (!decoded.ok) {
    const response = NextResponse.json(
      { ok: true },
      { status: 200, headers: CONNECT_RESPONSE_HEADERS },
    );
    if (decoded.reason !== "missing") {
      clearGuestSessionCookieOnResponse(response);
    }
    return response;
  }

  const expectedTabContactId = request.headers
    .get(GUEST_CONTACT_HEADER)
    ?.trim();
  if (expectedTabContactId === undefined || expectedTabContactId === "") {
    return jsonError(
      400,
      "INVALID_INPUT",
      "Missing active guest session binding header.",
      CONNECT_RESPONSE_HEADERS,
    );
  }
  if (
    !UUID_PATTERN.test(expectedTabContactId) ||
    expectedTabContactId !== decoded.value.contactId
  ) {
    return guestJsonError(
      409,
      "GUEST_SESSION_REPLACED",
      "Another Share Link replaced the active guest session in this browser.",
    );
  }

  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: CONNECT_RESPONSE_HEADERS },
  );
  return clearGuestSessionCookieOnResponse(response);
}
