import { NextResponse, type NextRequest } from "next/server";
import { validateOAuthAuthorize } from "../../../../lib/api-client";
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

function readOptionalString(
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

  const clientId = readOptionalString(parsed.body, "client_id");
  const redirectUri = readOptionalString(parsed.body, "redirect_uri");
  const responseType = readOptionalString(parsed.body, "response_type");
  const codeChallenge = readOptionalString(parsed.body, "code_challenge");
  const codeChallengeMethod = readOptionalString(
    parsed.body,
    "code_challenge_method",
  );
  const scope = readOptionalString(parsed.body, "scope");
  const resource = readOptionalString(parsed.body, "resource");
  const state = readOptionalString(parsed.body, "state");

  if (
    clientId === undefined ||
    redirectUri === undefined ||
    responseType === undefined ||
    codeChallenge === undefined ||
    codeChallengeMethod === undefined
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "missing required OAuth authorization parameters",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const validated = await validateOAuthAuthorize(
    {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: responseType,
      code_challenge: codeChallenge,
      code_challenge_method: codeChallengeMethod,
      ...(scope !== undefined ? { scope } : {}),
      ...(resource !== undefined ? { resource } : {}),
      ...(state !== undefined ? { state } : {}),
    },
    { signal: request.signal },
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
    ...(scope !== undefined ? { scope } : {}),
    ...(resource !== undefined ? { resource } : {}),
    ...(state !== undefined ? { state } : {}),
    issuedAtMs: Date.now(),
  });
  if (encoded === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "OAuth request exceeds maximum pending state size",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const response = NextResponse.json(
    { ok: true, redirectTo: "/login?next=%2Foauth%2Fcontinue" },
    { status: 200, headers: OAUTH_SECURITY_HEADERS },
  );
  response.cookies.set(
    getPendingOAuthCookieName(),
    encoded,
    buildPendingOAuthCookieOptions(),
  );
  return response;
}
