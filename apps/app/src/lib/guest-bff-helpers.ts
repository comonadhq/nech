import { NextResponse, type NextRequest } from "next/server";
import type { ApiCallResult } from "./api-client";
import { CONNECT_RESPONSE_HEADERS } from "./connect-route";
import {
  buildClearGuestSessionCookieOptions,
  decodeGuestSessionCookie,
  getGuestSessionCookieName,
  type GuestCookieCryptoOptions,
} from "./guest-session-cookie";
import {
  GUEST_CONTACT_HEADER,
  shouldPurgeGuestCookieForApiError,
  type GuestSessionPayload,
} from "./guest-session-model";
import { UUID_PATTERN } from "./return-url";
import { jsonError, requireSameOrigin } from "./route-helpers";

export type ResolvedGuestRequest =
  | {
      readonly ok: true;
      readonly session: GuestSessionPayload;
      readonly call: {
        readonly accessToken: string;
        readonly workspaceId: string;
      };
    }
  | { readonly ok: false; readonly response: NextResponse };

export function guestJsonError(
  status: number,
  code: string,
  message: string,
  extraHeaders?: Readonly<Record<string, string>>,
): NextResponse {
  return NextResponse.json(
    { error: { code, message } },
    {
      status,
      headers: {
        ...CONNECT_RESPONSE_HEADERS,
        ...extraHeaders,
      },
    },
  );
}

export function clearGuestSessionCookieOnResponse(
  response: NextResponse,
  options?: GuestCookieCryptoOptions,
): NextResponse {
  const name = getGuestSessionCookieName(options?.canonicalOrigin);
  response.cookies.set(
    name,
    "",
    buildClearGuestSessionCookieOptions(options?.canonicalOrigin),
  );
  return response;
}

export function applyGuestSecurityHeaders(headers: Headers): void {
  for (const [key, value] of Object.entries(CONNECT_RESPONSE_HEADERS)) {
    headers.set(key, value);
  }
}

export function resolveGuestSessionFromRequest(
  request: NextRequest,
  options?: {
    readonly requireMutationOrigin?: boolean | undefined;
    readonly enforceTabContactHeader?: boolean | undefined;
    readonly cryptoOptions?: GuestCookieCryptoOptions | undefined;
    readonly nowMs?: number | undefined;
  },
): ResolvedGuestRequest {
  if (options?.requireMutationOrigin) {
    const denied = requireSameOrigin(request, CONNECT_RESPONSE_HEADERS);
    if (denied !== null) {
      return { ok: false, response: denied };
    }
  }
  const cookieName = getGuestSessionCookieName(
    options?.cryptoOptions?.canonicalOrigin,
  );
  const rawCookie = request.cookies.get(cookieName)?.value;
  const decoded = decodeGuestSessionCookie(
    rawCookie,
    options?.nowMs,
    options?.cryptoOptions,
  );
  if (!decoded.ok) {
    const response = guestJsonError(
      401,
      decoded.reason === "expired"
        ? "GUEST_SESSION_EXPIRED"
        : "UNAUTHENTICATED",
      decoded.reason === "expired"
        ? "Guest session has expired."
        : "Guest session required.",
    );
    if (decoded.reason !== "missing") {
      clearGuestSessionCookieOnResponse(response, options?.cryptoOptions);
    }
    return { ok: false, response };
  }

  const expectedTabContactId = request.headers
    .get(GUEST_CONTACT_HEADER)
    ?.trim();
  if (
    expectedTabContactId !== undefined &&
    expectedTabContactId !== "" &&
    (!UUID_PATTERN.test(expectedTabContactId) ||
      expectedTabContactId !== decoded.value.contactId)
  ) {
    return {
      ok: false,
      response: guestJsonError(
        409,
        "GUEST_SESSION_REPLACED",
        "Another Share Link replaced the active guest session in this browser.",
      ),
    };
  }
  if (
    options?.enforceTabContactHeader &&
    (expectedTabContactId === undefined || expectedTabContactId === "")
  ) {
    return {
      ok: false,
      response: jsonError(
        400,
        "INVALID_INPUT",
        "Missing active guest session binding header.",
        CONNECT_RESPONSE_HEADERS,
      ),
    };
  }

  return {
    ok: true,
    session: decoded.value,
    call: {
      accessToken: decoded.value.token,
      workspaceId: decoded.value.workspaceId,
    },
  };
}

export type ResolvedIdempotencyKey =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly response: NextResponse };

export function resolveGuestIdempotencyKey(
  raw: unknown,
): ResolvedIdempotencyKey {
  if (raw === undefined) {
    return { ok: true, value: crypto.randomUUID() };
  }
  if (typeof raw !== "string") {
    return {
      ok: false,
      response: jsonError(
        400,
        "INVALID_INPUT",
        "idempotencyKey must be a string between 1 and 256 characters.",
        CONNECT_RESPONSE_HEADERS,
      ),
    };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 256) {
    return {
      ok: false,
      response: jsonError(
        400,
        "INVALID_INPUT",
        "idempotencyKey must be between 1 and 256 characters.",
        CONNECT_RESPONSE_HEADERS,
      ),
    };
  }
  return { ok: true, value: trimmed };
}

export function relayGuestApiResult<T>(
  result: ApiCallResult<T>,
  cryptoOptions?: GuestCookieCryptoOptions,
): NextResponse {
  if (result.ok) {
    return NextResponse.json(result.data, {
      status: result.status,
      headers: CONNECT_RESPONSE_HEADERS,
    });
  }
  const headers: Readonly<Record<string, string>> =
    result.retryAfter !== undefined
      ? { ...CONNECT_RESPONSE_HEADERS, "Retry-After": result.retryAfter }
      : CONNECT_RESPONSE_HEADERS;
  const response = jsonError(
    result.status,
    result.code,
    result.message,
    headers,
    result.details,
  );
  if (shouldPurgeGuestCookieForApiError(result.status, result.code)) {
    clearGuestSessionCookieOnResponse(response, cryptoOptions);
  }
  return response;
}
