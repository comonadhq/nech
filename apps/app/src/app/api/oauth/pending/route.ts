import { NextResponse, type NextRequest } from "next/server";
import { validateOAuthAuthorize } from "../../../../lib/api-client";
import { extractOriginalClientIp } from "../../../../lib/client-ip-attestation";
import {
  buildPendingOAuthCookieOptions,
  encodePendingOAuthCookie,
  getPendingOAuthCookieName,
  OAUTH_SECURITY_HEADERS,
} from "../../../../lib/oauth-cookie";
import {
  jsonError,
  readJsonBody,
  requireSameOrigin,
} from "../../../../lib/route-helpers";
import { isRecord } from "../../../../lib/shared";

function readStrictOptionalString(
  record: Readonly<Record<string, unknown>>,
  key: string,
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false } {
  const value = record[key];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "string" || value === "") {
    return { ok: false };
  }
  return { ok: true, value };
}

function readRequiredString(
  record: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, OAUTH_SECURITY_HEADERS);
  if (originDenied !== null) return originDenied;

  const parsed = await readJsonBody(request, OAUTH_SECURITY_HEADERS);
  if (!parsed.ok) return parsed.response;
  if (!isRecord(parsed.body)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "OAuth authorization payload must be a JSON object",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const clientId = readRequiredString(parsed.body, "client_id");
  const redirectUri = readRequiredString(parsed.body, "redirect_uri");
  const responseType = readRequiredString(parsed.body, "response_type");
  const codeChallenge = readRequiredString(parsed.body, "code_challenge");
  const codeChallengeMethod = readRequiredString(
    parsed.body,
    "code_challenge_method",
  );
  const scope = readStrictOptionalString(parsed.body, "scope");
  const resource = readStrictOptionalString(parsed.body, "resource");
  const state = readStrictOptionalString(parsed.body, "state");

  if (
    clientId === undefined ||
    redirectUri === undefined ||
    responseType === undefined ||
    codeChallenge === undefined ||
    codeChallengeMethod === undefined ||
    !scope.ok ||
    !resource.ok ||
    !state.ok
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "missing or invalid OAuth authorization parameters",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const clientIp = extractOriginalClientIp(request.headers);
  const validated = await validateOAuthAuthorize(
    {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: responseType,
      code_challenge: codeChallenge,
      code_challenge_method: codeChallengeMethod,
      ...(scope.value !== undefined ? { scope: scope.value } : {}),
      ...(resource.value !== undefined ? { resource: resource.value } : {}),
      ...(state.value !== undefined ? { state: state.value } : {}),
    },
    {
      signal: request.signal,
      ...(clientIp !== undefined ? { clientIp } : {}),
    },
  );
  if (!validated.ok) {
    return jsonError(
      validated.status,
      validated.code,
      validated.message,
      OAUTH_SECURITY_HEADERS,
    );
  }
  if (!validated.data.valid) {
    if (validated.data.redirectAllowed) {
      return NextResponse.json(
        { ok: true, redirectTo: validated.data.redirectTo },
        { status: 200, headers: OAUTH_SECURITY_HEADERS },
      );
    }
    return jsonError(
      400,
      "INVALID_INPUT",
      validated.data.errorDescription,
      OAUTH_SECURITY_HEADERS,
    );
  }

  const encoded = encodePendingOAuthCookie({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: responseType,
    code_challenge: codeChallenge,
    code_challenge_method: codeChallengeMethod,
    ...(scope.value !== undefined ? { scope: scope.value } : {}),
    ...(resource.value !== undefined ? { resource: resource.value } : {}),
    ...(state.value !== undefined ? { state: state.value } : {}),
    issuedAtMs: Date.now(),
  });
  if (!encoded.ok) {
    switch (encoded.reason) {
      case "signing_unavailable":
        return jsonError(
          503,
          "STORAGE_UNAVAILABLE",
          "OAuth session signing is temporarily unavailable",
          OAUTH_SECURITY_HEADERS,
        );
      case "too_large":
        return jsonError(
          400,
          "INVALID_INPUT",
          "OAuth request exceeds maximum pending state size",
          OAUTH_SECURITY_HEADERS,
        );
      default: {
        const exhaustive: never = encoded.reason;
        return exhaustive;
      }
    }
  }

  const response = NextResponse.json(
    { ok: true, redirectTo: "/login?next=%2Foauth%2Fcontinue" },
    { status: 200, headers: OAUTH_SECURITY_HEADERS },
  );
  response.cookies.set(
    getPendingOAuthCookieName(),
    encoded.value,
    buildPendingOAuthCookieOptions(),
  );
  return response;
}
